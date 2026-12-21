// Builds the website (GitHub Pages) and, with --push, publishes it.
//   node tools/pages.mjs          web/ with its vendor files -> dist/chess-book-reader/
//   node tools/pages.mjs --push   ...and pushes that as the gh-pages branch (one commit, replaced each
//                                 time, so the large vendor files don't pile up in the history)
// Needs web/vendor (npm run vendor).
import { cpSync, readdirSync, rmSync, mkdirSync, existsSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const web = join(root, 'web');
const site = join(root, 'dist', 'chess-book-reader');
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

if (!existsSync(join(web, 'vendor', 'pyodide'))) throw new Error('web/vendor is missing: run npm run vendor first');
rmSync(site, { recursive: true, force: true });
mkdirSync(site, { recursive: true });
cpSync(web, site, { recursive: true, filter: (src) => !/^(_fixtures|__pycache__)$/.test(basename(src)) });
cpSync(join(root, 'LICENSE'), join(site, 'LICENSE'));
writeFileSync(join(site, '.nojekyll'), '');
// no book may ever be published with the site
const books = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? books(join(dir, e.name)) : /\.pdf$/i.test(e.name) ? [join(dir, e.name)] : []));
if (books(site).length) throw new Error('PDFs in the built site: ' + books(site).join(', '));
console.log('built', site);

if (process.argv.includes('--push')) {
  if (git(root, 'status', '--porcelain', 'web')) throw new Error('web/ has uncommitted changes: commit them first');
  const from = git(root, 'rev-parse', '--short', 'HEAD');
  const url = git(root, 'remote', 'get-url', 'origin');
  const who = ['user.name', 'user.email'].flatMap((k) => ['-c', `${k}=${git(root, 'config', k)}`]);
  git(site, 'init', '-q');
  git(site, '-c', 'core.autocrlf=false', 'add', '-A');
  git(site, ...who, 'commit', '-q', '-m', `Website built from ${from}`);
  git(site, 'push', '-q', '--force', url, 'HEAD:refs/heads/gh-pages');
  rmSync(join(site, '.git'), { recursive: true, force: true });
  console.log('pushed to gh-pages');
}
