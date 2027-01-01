import { randomUUID, createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { createVideoStudio } from '../lib/video-studio.mjs';
import { PART } from '../lib/video-imports.mjs';

export async function checkVideoImportsMysql(db) {
  const project_id = randomUUID();
  await db.query("INSERT INTO video_studio_projects(id,name) VALUES(?,'Import test')", [project_id]);
  const studio = createVideoStudio({ db });
  const atom = (type, ...items) => {
    const data = Buffer.concat([Buffer.alloc(8), ...items]);
    data.writeUInt32BE(data.length);
    data.write(type, 4);
    return data;
  };
  const time = Buffer.alloc(20);
  time.writeUInt32BE(1000, 12);
  time.writeUInt32BE(600000, 16);
  const screen = Buffer.alloc(84);
  screen.writeUInt32BE(3840 * 65536, 76);
  screen.writeUInt32BE(2160 * 65536, 80);
  const track = type =>
    atom('trak', atom('tkhd', screen), atom('mdia', atom('hdlr', Buffer.alloc(8), Buffer.from(type))));
  const mp4 = Buffer.concat([
    atom('ftyp', Buffer.from('isom0000')),
    atom('mdat', Buffer.alloc(PART)),
    atom('moov', atom('mvhd', time), track('vide'), track('soun'))
  ]);
  const begin = { project_id, title: '4K test', filename: 'clip.mp4', byte_size: mp4.length };
  const checksum = b => createHash('sha256').update(b).digest('hex');
  try {
    const { import_id } = await studio.imports.begin(begin);
    const part = offset => {
      const b = mp4.subarray(offset, offset + PART);
      return { import_id, offset, sha256: checksum(b), data_base64: b.toString('base64') };
    };
    await assert.rejects(studio.imports.append(part(PART)));
    await assert.rejects(studio.imports.append({ ...part(0), sha256: '0'.repeat(64) }));
    await studio.imports.append(part(0));
    assert.equal((await studio.imports.append(part(0))).received, PART);
    await assert.rejects(studio.imports.complete({ import_id }));
    const restored = createVideoStudio({ db });
    assert.equal((await restored.imports.status({ import_id })).hashes.length, 1);
    await restored.imports.append(part(PART));
    const { job_id, sha256 } = await restored.imports.complete({ import_id });
    assert.equal(checksum(mp4), sha256);
    assert.equal((await studio.imports.complete({ import_id })).job_id, job_id);
    await studio.imports.cancel({ import_id });
    const source = await studio.mediaSource(job_id, 'video');
    const r = await studio.artifactResponse(job_id, 'video', { source, start: PART - 30, end: PART + 26 });
    assert.equal(r.status, 206);
    assert.deepEqual(Buffer.from(await r.arrayBuffer()), mp4.subarray(PART - 30, PART + 27));
    const pending = await studio.imports.begin({ ...begin, job_id });
    await studio.imports.cancel({ import_id: pending.import_id });
    await assert.rejects(studio.imports.status({ import_id: pending.import_id }));
  } finally {
    await db.query('DELETE FROM video_studio_jobs WHERE project_id=?', [project_id]);
    await db.query('DELETE FROM video_studio_projects WHERE id=?', [project_id]);
  }
}
