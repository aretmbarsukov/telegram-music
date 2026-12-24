// Makes the page of the television app from the Mini App and tv/src/:
//   node tv/build.mjs            writes public/tv.html and public/tv/
//   node tv/build.mjs --check    says whether they are up to date
// The hosting serves plain files and older televisions do not know today's
// JavaScript, so the result is built here and committed.
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
/** webOS 5 (2020), the oldest one that Luna supports. */
const TARGET = 'chrome68';

async function bundle(entry) {
  const { outputFiles: [file] } = await build({
    absWorkingDir: root, entryPoints: [entry], bundle: true, write: false, minify: true, format: 'iife', target: TARGET,
    charset: 'utf8', legalComments: 'none', define: { globalThis: 'window' }, logLevel: 'error',
  });
  return file.text;
}

/** The files as { path: text }, paths from the root of the project. */
export async function buildTv() {
  const [script, style, page] = await Promise.all([bundle('tv/src/main.js'), bundle('tv/src/tv.css'), readFile(join(root, 'public/index.html'), 'utf8')]);
  const mark = createHash('sha256').update(script).update(style).digest('hex').slice(0, 10);
  const cut = (text, pattern, replacement = '') => {
    if (!pattern.test(text)) throw new Error(`index.html has changed: ${pattern} is not there`);
    return text.replace(pattern, replacement);
  };
  let html = page.replace(/\r\n/g, '\n');
  html = cut(html, /<!doctype html>/i, '<!doctype html>\n<!-- Made by tv/build.mjs from index.html: change that file or tv/src/, then run "npm run tv:build". -->');
  html = cut(html, /content="width=device-width[^"]*"/, 'content="width=device-width, initial-scale=1"');
  html = cut(html, / *<script src="https:\/\/telegram\.org[^\n]*\n/);
  html = cut(html, / *<script src="\/js\/theme-boot\.js[^\n]*\n/);
  html = cut(html, / *<link rel="stylesheet" href="css\/tokens[^\n]*\n/);
  html = cut(html, /<link rel="stylesheet" href="css\/app[^>]*>/, `<link rel="stylesheet" href="/tv/app.css?v=${mark}">`);
  html = cut(html, / *<script src="i18n\.js[^\n]*\n/);
  html = cut(html, /<script type="module"[^>]*><\/script>/, `<script src="/tv/app.js?v=${mark}"></script>`);
  return { 'public/tv.html': html, 'public/tv/app.js': script, 'public/tv/app.css': style };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const files = await buildTv();
  let stale = false;
  for (const [path, text] of Object.entries(files)) {
    const file = join(root, path);
    if (process.argv.includes('--check')) {
      if (await readFile(file, 'utf8').catch(() => '') !== text) { stale = true; console.error(`${path} is out of date: npm run tv:build`); }
      continue;
    }
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, text);
    console.log(path, `${Math.round(text.length / 1024)} KB`);
  }
  if (stale) process.exitCode = 1;
}
