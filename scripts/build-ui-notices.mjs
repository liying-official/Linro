// SPDX-License-Identifier: AGPL-3.0-only
// Recreate notices from the locked packages that contribute code to either browser build.
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const root = fileURLToPath(new URL('..', import.meta.url));
const output = resolve(root, 'apps/admin/public/UI-Notices.txt');
const read = (file) => readFile(resolve(root, file), 'utf8');
const { packages } = JSON.parse(await read('package-lock.json'));
const args = process.argv.slice(2);
if (args.length > 1 || (args.length && args[0] !== '--check')) {
  throw new Error('Usage: node scripts/build-ui-notices.mjs [--check]');
}

async function renderedPackages(app) {
  const result = await build({
    configFile: resolve(root, 'apps', app, 'vite.config.ts'),
    build: { write: false },
    logLevel: 'error',
  });
  const selected = new Set();
  for (const { output } of [result].flat()) {
    for (const part of output) {
      if (part.type !== 'chunk') continue;
      for (const [id, module] of Object.entries(part.modules)) {
        if (!module.renderedLength) continue;
        const name = id.replaceAll('\\', '/').split('?')[0];
        const start = name.indexOf('node_modules/');
        if (start < 0) continue;
        const key = name
          .slice(start)
          .match(/^(?:node_modules\/(?:@[^/]+\/)?[^/]+\/?)+/)[0]
          .replace(/\/$/, '');
        if (!Object.hasOwn(packages, key)) throw new Error('Unrecognized bundled package: ' + key);
        selected.add(key);
      }
    }
  }
  return selected;
}

const admin = await renderedPackages('admin');
const demo = await renderedPackages('demo');
const included = new Set([...admin, ...demo]);
// CSS, the Vite browser helper and the previously distributed tslib notice.
const supplemental = ['tailwindcss', 'vite', 'tslib'].map((name) => 'node_modules/' + name);
const groups = new Map();
function add(name, text) {
  const body = text
    .replaceAll('\r\n', '\n')
    .replace(/[ \t]+$/gm, '')
    .trimEnd();
  if (!body.trim()) throw new Error('Empty notice: ' + name);
  if (!groups.has(body)) groups.set(body, []);
  groups.get(body).push(name);
}
const lines = [
  'Linro v' + packages[''].version + ' | Third-party browser notices',
  '',
  'Linro is distributed under AGPL-3.0-only. Individual components retain their own licenses.',
  'The Admin and demo builds use the TailAdmin adaptation and local three-globe example textures.',
  'Linro removes runtime style injection from globe.gl, three-render-objects and float-tooltip.',
  'Package versions below come from package-lock.json. Identical license texts are grouped.',
  '',
  'Rendered JavaScript packages (Admin ' + admin.size + ', demo ' + demo.size + ')',
];
add('TailAdmin React v2.4.0 | MIT', await read('LICENSES/TailAdmin-MIT.txt'));
for (const key of new Set([...Array.from(included).sort(), ...supplemental])) {
  const { name, version, license } = JSON.parse(await read(key + '/package.json'));
  const pin = packages[key];
  if (!pin || version !== pin.version || license !== pin.license || !license)
    throw new Error('Check locked version and license: ' + name);
  const label = name + '@' + version;
  if (included.has(key)) {
    const scope = admin.has(key) && demo.has(key) ? 'both' : admin.has(key) ? 'Admin' : 'demo';
    lines.push(label + ' | ' + license + ' | ' + scope);
  }
  const files = (await readdir(resolve(root, key)))
    .filter((n) => /^(?:licen[cs]e|notice|copyrightnotice)(?:[.-]|$)/i.test(n))
    .sort();
  if (!files.length) throw new Error('Missing upstream notice for ' + label);
  for (const file of files) {
    let text = await read(key + '/' + file);
    if (name === 'vite') {
      // The release includes the client helper, not Vite's Node distribution.
      const first = text.split('# Licenses of bundled dependencies')[0];
      if (!first.includes('MIT License') || first === text)
        throw new Error('Check Vite license layout');
      text = first;
    }
    add(label + ' | ' + file, text);
  }
}
lines.push(
  '',
  'Additional credits: TailAdmin React, Tailwind CSS, Vite core and tslib.',
  'DOMPurify is offered under alternative terms. Both upstream texts follow.',
  'DOMPurify copyright Cure53 and other contributors.',
  'The globe, geographic data and source distribution are described in NOTICE.',
);
for (const [body, names] of groups) lines.push('', '='.repeat(72), ...names, '', body);
const document = lines.join('\n') + '\n';
if (args.length) {
  if ((await readFile(output, 'utf8')) !== document)
    throw new Error(
      'UI notices out of date. Run node scripts/build-ui-notices.mjs and npm run build:docs.',
    );
} else await writeFile(output, document, 'utf8');
console.log(
  'Checked ' + included.size + ' rendered packages, ' + groups.size + ' distinct notices.',
);
