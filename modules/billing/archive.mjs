import crypto from 'node:crypto';
import { withBackupLock, branchState, gitBlobSha, gitTreeChangeFor, commitTreeChanges } from '../backup/github.mjs';

export async function archiveIssuedInvoice(snapshot, pdf) {
  return withBackupLock(async () => {
    const state = await branchState();
    const number = String(snapshot.number);
    if (!/^RE-[0-9]{4}-[0-9]{5}$/.test(number)) throw new Error('Ungültige Rechnungsnummer.');
    const prefix = 'invoices/' + number.slice(3, 7) + '/' + number + '/';
    const pdfPath = prefix + number + '.pdf';
    const archiveManifest = Buffer.from(
      JSON.stringify(
        {
          ...snapshot,
          archive: {
            pdf_sha256: crypto.createHash('sha256').update(pdf).digest('hex'),
            archived_file: pdfPath
          }
        },
        null,
        2
      ) + '\n'
    );
    const files = [
      [pdfPath, pdf],
      [prefix + number + '.json', archiveManifest]
    ];
    const changes = [];
    for (const [path, content] of files) {
      const existing = state.treeMap.get(path);
      if (existing) {
        if (existing.sha !== gitBlobSha(content))
          throw new Error('Rechnungsarchiv enthält unter diesem Pfad bereits andere Daten: ' + path);
      } else {
        changes.push(await gitTreeChangeFor(path, content));
      }
    }
    const saved = await commitTreeChanges(state, changes, '[invoice] Archive ' + number);
    return { commit: saved.sha, path: pdfPath };
  });
}
