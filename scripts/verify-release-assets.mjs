import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { extname, join, relative, resolve, sep } from 'node:path';

const webAssets = new Set([
  '.html', '.css', '.js', '.mjs', '.webmanifest',
  '.png', '.jpg', '.jpeg', '.webp', '.avif', '.gif', '.svg', '.ico',
  '.ttf', '.otf', '.woff', '.woff2',
]);
const textAssets = new Set(['.html', '.css', '.js', '.mjs', '.svg', '.webmanifest', '.txt', '.json']);
const fontLicense = /^fonts\/(?:[a-z0-9_-]+-)?(?:OFL|LICENSE)\.txt$/i;
const sourceMapDirective = /(?:\/\/[#@]|\/\*[#@]|<!--[\s]*[#@])\s*sourceMappingURL\s*=/iu;
const privateKeyBlock = /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/u;
const privateSignatures = [
  Buffer.from('SQLite format 3\0'),
  Buffer.from([0x50, 0x4b, 0x03, 0x04]), // ZIP and derived file formats.
  Buffer.from([0x50, 0x4b, 0x05, 0x06]), // Empty ZIP.
  Buffer.from([0x1f, 0x8b]), // Gzip.
  Buffer.from([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]), // 7z.
  Buffer.from([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07]), // RAR.
];

function verifyAssets(root) {
  function reject(path, reason) {
    throw new Error(`${reason}: ${JSON.stringify(relative(root, path) || '.')}`);
  }

  function inspectFile(path) {
    const name = relative(root, path).split(sep).join('/');
    const extension = extname(name).toLowerCase();
    if (!webAssets.has(extension) && name !== 'solve-release.json' && name !== 'robots.txt' && !fontLicense.test(name)) {
      reject(path, 'File type is not approved for the frontend');
    }
    const contents = readFileSync(path);
    if (privateSignatures.some((signature) => contents.subarray(0, signature.length).equals(signature)) ||
        contents.subarray(257, 262).toString('ascii') === 'ustar') {
      reject(path, 'Database or archive content is not allowed in the frontend');
    }
    if (!textAssets.has(extension)) return;
    const text = contents.toString('utf8');
    if (sourceMapDirective.test(text)) reject(path, 'Source map directive is not allowed in the frontend');
    if (privateKeyBlock.test(text)) reject(path, 'Private key content is not allowed in the frontend');
  }

  function inspectDirectory(directory) {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.name.startsWith('.')) reject(path, 'Hidden files and directories are not allowed in the frontend');
      if (entry.isDirectory()) inspectDirectory(path);
      else if (entry.isFile()) inspectFile(path);
      else reject(path, 'Symbolic links and special files are not allowed in the frontend');
    }
  }

  if (!lstatSync(root).isDirectory()) reject(root, 'The frontend root must be a regular directory');
  inspectDirectory(root);
}

try {
  if (process.argv.length !== 3) throw new Error('Usage: node verify-release-assets.mjs <directory>');
  verifyAssets(resolve(process.argv[2]));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
