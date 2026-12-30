// Runs everything SiteOps does on its own. A worker is a plain object, kept next to the code
// it runs:
//
//   {
//     name: 'coolify',                   shown in the log
//     every: 30_000,                     pause between two runs in ms
//     run: async () => …                 one round of work
//     lock: 'siteops:coolify-worker',    optional; only one SiteOps process runs it at a time
//     atStart: false                     optional; first run after one pause instead of at once
//   }
//
// The next run is planned when the previous one has ended, so rounds never overlap. A failing
// worker neither stops the process nor the other workers; it waits longer after each failure.

const MINUTE = 60_000;

/** Growing pauses per key, for single jobs that keep failing. */
export function createBackoff({ base, max, now = Date.now }) {
  const entries = new Map();
  return {
    due: key => !entries.has(key) || entries.get(key).until <= now(),
    failed(key) {
      const count = (entries.get(key)?.count || 0) + 1;
      const pause = Math.min(max, base * 2 ** (count - 1));
      entries.set(key, { count, until: now() + pause });
      return pause;
    },
    clear: key => entries.delete(key)
  };
}

// Messages can contain addresses or credentials of a provider, code and call stack cannot.
const describe = error => ({
  code: typeof error?.code === 'string' ? error.code : error?.name || 'ERROR',
  at: String(error?.stack || '')
    .split('\n')
    .filter(line => /^\s+at /.test(line))
    .slice(0, 4)
    .map(line => line.trim())
});

export function createScheduler({ locks, log = console, maxPause = 5 * MINUTE }) {
  const workers = new Map();
  let started = false,
    stopped = false;

  // The lock needs its own connection for the whole round, see locks in modules/core/database.mjs.
  async function locked(name, run) {
    const connection = await locks.getConnection();
    let healthy = false;
    try {
      const [[row]] = await connection.query('SELECT GET_LOCK(?,0) AS acquired', [name]);
      if (row.acquired)
        try {
          await run();
        } finally {
          await connection.query('SELECT RELEASE_LOCK(?)', [name]);
        }
      healthy = true;
    } finally {
      // A closed connection gives up its lock. Never return one that might still hold it.
      if (healthy) connection.release();
      else connection.destroy();
    }
  }

  async function round(worker) {
    try {
      await (worker.lock ? locked(worker.lock, worker.run) : worker.run());
      if (worker.failures) log.info(`Hintergrundaufgabe ${worker.name} läuft wieder.`);
      worker.failures = 0;
    } catch (error) {
      worker.failures++;
      log.error(`Hintergrundaufgabe ${worker.name} fehlgeschlagen (${worker.failures}x in Folge)`, describe(error));
    }
  }

  /** One round now. While one is running, returns that one. */
  function run(name) {
    const worker = workers.get(name);
    worker.active ||= round(worker).finally(() => {
      worker.active = null;
    });
    return worker.active;
  }

  const pause = ({ every, failures }) =>
    failures ? Math.min(every * 2 ** (failures - 1), Math.max(every, maxPause)) : every;

  function plan(worker, delay) {
    if (stopped) return;
    worker.timer = setTimeout(() => run(worker.name).then(() => plan(worker, pause(worker))), delay);
    worker.timer.unref();
  }

  return {
    run,
    add({ name, every, run: work, lock, atStart = true }) {
      if (!name || workers.has(name) || !(every > 0) || typeof work !== 'function')
        throw new TypeError('Ungültige Hintergrundaufgabe: ' + name);
      if (started) throw new Error('Die Steuerung läuft bereits.');
      workers.set(name, { name, every, run: work, lock, atStart, failures: 0, active: null, timer: null });
    },
    start() {
      started = true;
      for (const worker of workers.values()) plan(worker, worker.atStart ? 0 : worker.every);
    },
    /** No new rounds. Waits a little for the running ones. */
    async stop(grace = 5000) {
      stopped = true;
      for (const worker of workers.values()) clearTimeout(worker.timer);
      let timer;
      await Promise.race([
        Promise.all([...workers.values()].map(worker => worker.active)),
        new Promise(resolve => {
          timer = setTimeout(resolve, grace);
        })
      ]);
      clearTimeout(timer);
    }
  };
}
