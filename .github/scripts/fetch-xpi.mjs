// Waits until addons.mozilla.org has approved a version, then downloads its signed .xpi.
// Usage: node fetch-xpi.mjs <version> <output file> [minutes to wait, default 15]
import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';

const [version, output, minutes = '15'] = process.argv.slice(2);
if (!version || !output) {
  console.error('Usage: node fetch-xpi.mjs <version> <output file> [minutes]');
  process.exit(2);
}

const API = 'https://addons.mozilla.org/api/v5/addons/addon/youtube-autohide/versions';
const RETRY_MS = 30_000;
const deadline = Date.now() + Number(minutes) * 60_000;

async function download() {
  // The query string avoids AMO's cached "not found" answer.
  const res = await fetch(`${API}/${version}/?t=${Date.now()}`);
  // Until approval, the public API answers 401 or 404.
  if (!res.ok) throw new Error(`version not public yet (HTTP ${res.status})`);
  const { file } = await res.json();
  if (file.status !== 'public') throw new Error(`file status is "${file.status}"`);

  const xpi = await fetch(file.url);
  if (!xpi.ok) throw new Error(`download failed (HTTP ${xpi.status})`);
  const data = Buffer.from(await xpi.arrayBuffer());
  const hash = `sha256:${createHash('sha256').update(data).digest('hex')}`;
  if (hash !== file.hash) throw new Error(`checksum mismatch: ${hash}, expected ${file.hash}`);
  await writeFile(output, data);
  console.log(`Saved ${output} (${data.length} bytes, ${hash})`);
}

for (;;) {
  try {
    await download();
    break;
  } catch (err) {
    console.log(`${version}: ${err.message}`);
    if (Date.now() + RETRY_MS > deadline) {
      console.error(`Gave up on ${version}. Once AMO has approved it, run the "Attach .xpi" workflow.`);
      process.exitCode = 1;
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
  }
}
