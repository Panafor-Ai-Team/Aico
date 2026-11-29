import { createReadStream } from 'node:fs';
import { lstat, readdir, readlink } from 'node:fs/promises';
import path from 'node:path';

// Check both filenames and executable chunks. Production bundles often use
// hashed filenames, and a source map may contain the complete desktop module.
const desktopPath = (value) =>
  value.split(/[/\\]/).some((part) => /^(?:@openbot|open[-_]?bot)(?:[.-]|$)|^panabot|\.asar(?:\.unpacked)?$/i.test(part));
const desktopCode = /["']panabot(?:[-_][\w-]+)?["']|\/me\/panabot\b|features\/PanaBot|desktop\/panabot|openbot\/src\/backend|~common\/panabot|panabot(?:Browser|Device|Integrations|Speech)?Ctr|panabot[:/](?:run|device|scope|workspace)|PANABOT_ISOLATION_SENTINEL/i;
const executable = /\.(?:cjs|mjs|js|json|html|map|css)$/i;

async function checkText(file) {
  // Keep enough overlap for a marker split between two reads. Chunk data is
  // treated as latin1 so every input byte has one position.
  let tail = '';
  for await (const chunk of createReadStream(file, { encoding: 'latin1' })) {
    const text = tail + chunk;
    if (desktopCode.test(text)) throw new Error(`Desktop code in server artifact: ${file}`);
    tail = text.slice(-128);
  }
}

async function check(file, relative) {
  if (desktopPath(relative)) throw new Error(`Desktop path in server artifact: ${file}`);
  const entry = await lstat(file);
  if (entry.isSymbolicLink()) {
    if (desktopPath(await readlink(file))) throw new Error(`Desktop symlink in server artifact: ${file}`);
  } else if (entry.isDirectory()) {
    for (const name of await readdir(file)) {
      await check(path.join(file, name), path.join(relative, name));
    }
  } else if (entry.isFile() && executable.test(file)) {
    await checkText(file);
  }
}

const inputs = process.argv.slice(2);
if (!inputs.length) throw new Error('Pass at least one server build output directory.');
for (const input of inputs) await check(input, path.basename(input));
