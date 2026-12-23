import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const read = file => readFileSync(join(ROOT, file), 'utf8');
const files = JSON.parse(read('app-files.json'));

test('the file list is complete: every script, style, icon and import is in it', () => {
  for (const file of files) assert.ok(existsSync(join(ROOT, file)), file);
  assert.equal(new Set(files).size, files.length);
  const used = new Set([
    ...[...read('index.html').matchAll(/(?:src|href)="([^"#]+)"/g)].map(m => m[1]),
    ...JSON.parse(read('manifest.json')).icons.map(icon => icon.src),
    ...readdirSync(join(ROOT, 'js'), { recursive: true }).filter(name => name.endsWith('.js')).map(name => `js/${name}`),
  ]);
  for (const file of files.filter(f => f.endsWith('.js'))) {
    for (const [, path] of read(file).matchAll(/(?:from|import)\s*\(?'(\.[^']+)'/g)) used.add(normalize(join(dirname(file), path)));
  }
  for (const file of used) assert.ok(files.includes(file), `${file} is missing from app-files.json`);
});

test('every address is relative, because the app lives in a folder of a shared origin', () => {
  assert.doesNotMatch(read('index.html'), /(?:src|href)="(?:\/|https?:)/);
  assert.doesNotMatch(read('manifest.json'), /": "\//);
  for (const file of files.filter(f => /\.(js|css)$/.test(f))) assert.doesNotMatch(read(file).replace('http://www.w3.org/2000/svg', ''), /https?:\/\/(?!\$\{pc\}|\/)[\w]|innerHTML|\balert\(|\bconfirm\(|(?<!installPrompt\?\.)\bprompt\(/, file);
});

test('the published folder holds the listed files, a stamped worker and nothing else', () => {
  const folder = mkdtempSync(join(tmpdir(), 'poco-site-'));
  try {
    execFileSync('sh', [join(ROOT, '.github/build-site.sh'), folder, 'abc123def456']);
    const built = readdirSync(folder, { recursive: true, withFileTypes: true }).filter(e => e.isFile()).map(e => join(e.parentPath, e.name).slice(folder.length + 1));
    assert.deepEqual(built.sort(), [...files, 'app-files.json', 'sw.js'].sort());
    assert.match(readFileSync(join(folder, 'sw.js'), 'utf8'), /const VERSION = 'abc123def456';/);
    const size = built.filter(f => !f.startsWith('icons/')).reduce((n, f) => n + gzipSync(readFileSync(join(folder, f))).length, 0);
    assert.ok(size < 110e3, `${size} bytes gzipped`);
  } finally { rmSync(folder, { recursive: true }); }
});
