import { createHash, randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import * as z from 'zod/v4';
import { parseVideoInput } from './video-production.mjs';

export const PART = 4 * 1024 * 1024,
  MAX_VIDEO = 5_000_000_000;
const digest = b => createHash('sha256').update(b).digest('hex');
const fail = (statusCode, message) => {
  throw Object.assign(Error(message), { statusCode });
};
export const beginSchema = z
  .object({
    project_id: z.uuid(),
    job_id: z.uuid().optional(),
    filename: z
      .string()
      .min(5)
      .max(160)
      .regex(/^[^/\\]+\.mp4$/i)
      .refine(s => Array.from(s).every(c => c.charCodeAt(0) >= 32)),
    title: z.string().trim().min(3).max(100),
    byte_size: z.number().int().min(32).max(MAX_VIDEO)
  })
  .strict();
export const sessionSchema = z.object({ import_id: z.uuid() }).strict();
export const partSchema = sessionSchema.extend({
  offset: z
    .number()
    .int()
    .min(0)
    .max(MAX_VIDEO - 1),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  data_base64: z
    .string()
    .min(4)
    .max(4 * Math.ceil(PART / 3))
});

// Walk top-level boxes without retaining mdat. Only the bounded moov payload is needed by the track parser.
export async function inspectParts(parts, size, inspectMovie) {
  let offset = 0,
    left = 0,
    type = '',
    movie,
    media = false,
    brand = false,
    count = 0;
  const header = Buffer.alloc(16),
    hash = createHash('sha256');
  let used = 0,
    needed = 8;
  for await (const body of parts) {
    hash.update(body);
    let pos = 0;
    while (pos < body.length) {
      if (left) {
        const n = Math.min(left, body.length - pos);
        if (type === 'moov') body.copy(movie, movie.length - left, pos, pos + n);
        pos += n;
        offset += n;
        left -= n;
        continue;
      }
      const n = Math.min(needed - used, body.length - pos);
      body.copy(header, used, pos, pos + n);
      used += n;
      pos += n;
      if (used < needed) continue;
      let length = header.readUInt32BE();
      if (length === 1 && needed === 8) {
        needed = 16;
        continue;
      }
      if (length === 1) length = Number(header.readBigUInt64BE(8));
      if (!length) length = size - offset;
      if (++count > 10000 || !Number.isSafeInteger(length) || length < needed || length > size - offset)
        fail(422, 'Ungültige MP4-Struktur.');
      type = header.toString('ascii', 4, 8);
      left = length - needed;
      offset += needed;
      used = 0;
      needed = 8;
      if (type === 'ftyp' && left >= 8) brand = true;
      if (type === 'mdat' && left) media = true;
      if (type === 'moov') {
        if (movie || left > 32 * 1024 * 1024) fail(422, 'Fehlerhafte oder zu große MP4-Metadaten.');
        movie = Buffer.alloc(left);
      }
    }
  }
  if (used || left || offset !== size || !movie || !brand || !media) fail(422, 'Unvollständige MP4-Datei.');
  return { ...inspectMovie(movie), sha256: hash.digest('hex') };
}

async function* readParts(db, id, start, end) {
  for (let i = Math.floor(start / PART); i <= Math.floor(end / PART); i++) {
    const [[part]] = await db.execute(
      'SELECT body,sha256 FROM video_import_parts WHERE import_id=? AND part_number=?',
      [id, i]
    );
    if (!part || digest(part.body) !== part.sha256) fail(409, 'Ein Videoteil fehlt oder wurde verändert.');
    yield part.body.subarray(Math.max(0, start - i * PART), Math.min(PART, end + 1 - i * PART));
  }
}
export function importedBody(db, id, start, end) {
  return Readable.toWeb(Readable.from(readParts(db, id, start, end), { objectMode: false, highWaterMark: 65536 }), {
    strategy: { highWaterMark: 1 }
  });
}

async function transaction(db, action) {
  const c = await db.getConnection();
  try {
    await c.beginTransaction();
    const result = await action(c);
    await c.commit();
    return result;
  } catch (e) {
    await c.rollback();
    throw e;
  } finally {
    c.release();
  }
}

export function createVideoImports({ db, getProject, getJob, inspectMovie }) {
  const lookup = async (c, id, lock = false) => {
    const [[row]] = await c.execute('SELECT * FROM video_imports WHERE id=?' + (lock ? ' FOR UPDATE' : ''), [id]);
    if (!row) fail(404, 'Import nicht gefunden oder abgelaufen. Bitte neu starten.');
    return row;
  };
  const progress = r => ({
    import_id: r.id,
    received: Number(r.received),
    byte_size: Number(r.byte_size),
    part_size: PART,
    job_id: r.completed_job
  });
  const cleanup = async () => {
    await db.query(
      'DELETE FROM video_imports WHERE completed_job IS NULL AND updated_at < NOW() - INTERVAL 48 HOUR LIMIT 4'
    );
  };
  async function begin(raw) {
    const x = parseVideoInput(beginSchema, raw);
    await getProject(x.project_id);
    if (x.job_id) {
      const job = await getJob(x.job_id);
      if (job.project_id !== x.project_id || job.deleted_at || job.status !== 'done')
        fail(409, 'Eine abgeschlossene Produktion im aktuellen Projekt auswählen.');
    }
    const id = randomUUID();
    await transaction(db, async c => {
      await c.execute('SELECT id FROM video_studio_projects WHERE id=? FOR UPDATE', [x.project_id]);
      const [[{ active }]] = await c.execute(
        'SELECT COUNT(*) AS active FROM video_imports WHERE project_id=? AND completed_job IS NULL',
        [x.project_id]
      );
      if (Number(active) >= 4) fail(409, 'Vier offene Importe. Bitte einen Import abschließen oder abbrechen.');
      await c.execute(
        'INSERT INTO video_imports(id,project_id,target_id,filename,title,byte_size) VALUES(?,?,?,?,?,?)',
        [id, x.project_id, x.job_id || null, x.filename, x.title, x.byte_size]
      );
    });
    return { import_id: id, part_size: PART, received: 0, byte_size: x.byte_size };
  }
  async function status(raw) {
    const { import_id: id } = parseVideoInput(sessionSchema, raw);
    const r = await lookup(db, id);
    const [parts] = await db.execute('SELECT sha256 FROM video_import_parts WHERE import_id=? ORDER BY part_number', [
      id
    ]);
    return {
      ...progress(r),
      project_id: r.project_id,
      target_id: r.target_id,
      filename: r.filename,
      hashes: parts.map(p => p.sha256)
    };
  }
  async function append(raw) {
    const x = parseVideoInput(partSchema, raw);
    const bytes = Buffer.from(x.data_base64, 'base64');
    if (bytes.toString('base64') !== x.data_base64 || digest(bytes) !== x.sha256)
      fail(422, 'Prüfsumme oder Kodierung des Videoteils stimmt nicht.');
    return transaction(db, async c => {
      const r = await lookup(c, x.import_id, true);
      if (
        r.completed_job ||
        x.offset % PART ||
        x.offset > r.received ||
        bytes.length !== Math.min(PART, r.byte_size - x.offset)
      )
        fail(409, 'Reihenfolge oder Größe des Videoteils stimmt nicht.');
      const index = x.offset / PART;
      if (x.offset < r.received) {
        const [[old]] = await c.execute('SELECT sha256 FROM video_import_parts WHERE import_id=? AND part_number=?', [
          r.id,
          index
        ]);
        if (old?.sha256 !== x.sha256) fail(409, 'Der bereits gespeicherte Videoteil weicht ab.');
        return progress(r);
      }
      await c.execute('INSERT INTO video_import_parts(import_id,part_number,sha256,body) VALUES(?,?,?,?)', [
        r.id,
        index,
        x.sha256,
        bytes
      ]);
      r.received = x.offset + bytes.length;
      await c.execute('UPDATE video_imports SET received=? WHERE id=?', [r.received, r.id]);
      return progress(r);
    });
  }
  async function cancel(raw) {
    const { import_id: id } = parseVideoInput(sessionSchema, raw);
    await db.execute('DELETE FROM video_imports WHERE id=? AND completed_job IS NULL', [id]);
    return { import_id: id };
  }
  async function complete(raw) {
    const { import_id: id } = parseVideoInput(sessionSchema, raw);
    const row = await lookup(db, id);
    if (row.completed_job) return progress(row);
    if (Number(row.received) !== Number(row.byte_size)) fail(409, 'Es fehlen Videoteile.');
    // Parts are immutable. Do not hold a connection or transaction open while hashing the movie.
    const info = await inspectParts(readParts(db, id, 0, row.byte_size - 1), Number(row.byte_size), inspectMovie);
    const { width, height, duration_seconds: duration, sha256 } = info;
    const project = await getProject(row.project_id);
    const format = height > width ? 'portrait' : 'landscape';
    return transaction(db, async c => {
      const r = await lookup(c, id, true);
      if (r.completed_job) return progress(r);
      const job = r.target_id || randomUUID();
      if (r.target_id) {
        const [[target]] = await c.execute(
          'SELECT project_id,format,status,deleted_at FROM video_studio_jobs WHERE id=? FOR UPDATE',
          [job]
        );
        if (
          !target ||
          target.deleted_at ||
          target.status !== 'done' ||
          target.project_id !== r.project_id ||
          target.format !== format
        )
          fail(409, 'Die Produktion ist nicht aktiv oder die Ausrichtung passt nicht.');
        const [[existing]] = await c.execute('SELECT id FROM video_studio_final_assets WHERE job_id=? AND sha256=?', [
          job,
          sha256
        ]);
        if (existing) fail(409, 'Diese Fassung ist bereits gespeichert. Den offenen Import abbrechen.');
      } else {
        const result = { files: ['video'], resolution: { width, height }, duration, imported: true };
        await c.execute(
          "INSERT INTO video_studio_jobs(id,project_id,title,script,scenes,format,status,render_settings,result) VALUES(?,?,?,'','[]',?,'done',?,?)",
          [job, r.project_id, r.title, format, JSON.stringify({ language: project.language }), JSON.stringify(result)]
        );
      }
      // An empty legacy body denotes a chunk-backed asset. IDs and content stay immutable across later edits.
      await c.execute(
        "INSERT INTO video_studio_final_assets(id,job_id,filename,sha256,byte_size,width,height,duration_seconds,body) VALUES(?,?,?,?,?,?,?,?,X'')",
        [id, job, r.filename, sha256, r.byte_size, width, height, duration]
      );
      await c.execute('UPDATE video_imports SET completed_job=? WHERE id=?', [job, id]);
      return { ...progress(r), job_id: job, sha256, width, height, duration };
    });
  }
  return { begin, status, append, cancel, complete, cleanup };
}
