// Builds the no-JavaScript snapshot into <out>/lite/<slug>/ for GitHub Pages.
// Usage: OUTREACH_PASSPHRASE=… node engine/lite-build.mjs app
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { decryptJSON, liteSlug } from '../app/assets/js/core/crypto.js';
import { emptyActivity } from '../app/assets/js/core/schedule.js';
import { renderLite } from './lite.mjs';

const out = process.argv[2] || 'app';
const data = new URL('../data/', import.meta.url);
const passphrase = process.env.OUTREACH_PASSPHRASE;
const config = new URL('config.enc.json', data);
const activity = new URL('activity.enc.json', data);

if (!passphrase || !existsSync(config)) {
  console.log('Snapshot skipped: no passphrase secret or no data yet');
} else {
  const cfg = await decryptJSON(JSON.parse(await readFile(config, 'utf8')), passphrase);
  const act = existsSync(activity) ? await decryptJSON(JSON.parse(await readFile(activity, 'utf8')), passphrase) : emptyActivity();
  const dir = `${out}/lite/${await liteSlug(passphrase)}`;
  await mkdir(dir, { recursive: true });
  for (const [name, html] of Object.entries(renderLite(cfg, act))) await writeFile(`${dir}/${name}`, html);
  console.log(`Snapshot built: ${cfg.contacts.length} contacts`); // the folder name stays out of the public log
}
