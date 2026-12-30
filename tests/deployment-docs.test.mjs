import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, access } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Marked } from 'marked';
import { documentationFiles, headingSlug } from '../scripts/build-docs.mjs';
import { configs, validateConfig } from '../scripts/config-lib.mjs';
import { routes } from '../.build/apps/admin/src/worker/api.js';
import { SQLiteD1, setup, call, createLink, visit } from './harness.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const readme = await readFile(join(ROOT, 'docs/GUIDE.md'), 'utf8');
const pkg = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8'));
const blocks = [...readme.matchAll(/```([^\n]*)\n([\s\S]*?)```/g)];
const commands = blocks.filter(m => /^(?:bash|powershell)$/.test(m[1])).map(m => m[2]).join('\n');
// These tests inspect documented commands without contacting Cloudflare.

test('both API references enumerate each current method and route exactly once', async () => {
  for (const file of ['docs/API.md', 'docs/API.en-US.md']) {
    const text = await readFile(join(ROOT, file), 'utf8');
    const headings = [...text.matchAll(/^### (?:3\.(\d+) )?(GET|POST|PATCH|DELETE) (\/[a-z/{}_-]+)/gm)];
    assert.equal(headings.length, routes.length, file);
    assert.ok(text.includes('**' + routes.length + (file.endsWith('en-US.md') ? ' admin method/path' : ' 个管理方法')), file);
    const seen = new Set();
    for (const [index, [, number, method, path]] of headings.entries()) {
      if (file.endsWith('en-US.md')) assert.equal(Number(number), index + 1, file);
      const sample = path.replace('{id}', '11111111-1111-4111-8111-111111111111');
      const route = routes.find(r => r.method === method && r.pattern.test(sample));
      assert.ok(route, file + ' ' + method + ' ' + path);
      assert.ok(!seen.has(route.name), file + ' repeated ' + route.name);
      seen.add(route.name);
    }
  }
});

test('release summaries and browser license coverage match the lockfile', async () => {
  const lock = JSON.parse(await readFile(join(ROOT, 'package-lock.json'), 'utf8'));
  const notices = await readFile(join(ROOT, 'apps/admin/public/UI-Notices.txt'), 'utf8');
  for (const name of Object.keys(pkg.dependencies)) {
    const entry = lock.packages['node_modules/' + name];
    assert.ok(notices.includes(name + '@' + entry.version + ' | ' + entry.license + ' | '), name);
  }
  const rendered = [...notices.matchAll(/^([^|\n]+@\d[^|\n]*) \| ([^|\n]+) \| (both|Admin|demo)$/gm)];
  for (const suffix of ['', '.en-US']) {
    const guide = await readFile(join(ROOT, 'docs/LICENSING' + suffix + '.md'), 'utf8');
    const summary = await readFile(join(ROOT, 'docs/CHANGELOG' + suffix + '.md'), 'utf8');
    assert.ok(guide.includes(String(rendered.length) + (suffix ? ' npm packages' : ' 个 npm 包')));
    assert.ok(summary.includes('v' + pkg.version));
  }
});

test('bilingual documentation matches the shared release version', async () => {
  assert.equal(pkg.version, '1.0.2');
  for (const file of ['README.md', 'README.en-US.md', 'docs/GUIDE.md', 'docs/GUIDE.en-US.md', 'docs/API.md', 'docs/API.en-US.md']) {
    assert.ok((await readFile(join(ROOT, file), 'utf8')).includes(`v${pkg.version}`), file);
  }
  assert.ok((await readFile(join(ROOT, 'docs/RELEASE.md'), 'utf8')).includes(`release/Linro-v${pkg.version}/`));
});

test('documented initial configuration uses supported fields and the documented bootstrap override', async () => {
  const example = JSON.parse(await readFile(join(ROOT, 'deployment.example.json'), 'utf8'));
  const documented = JSON.parse(blocks.find(m => m[1] === 'json' && m[2].includes('"account_id"'))[2]);
  assert.ok(Object.keys(documented).every(key => Object.hasOwn(example, key) || ['admin_worker_name', 'redirect_worker_name'].includes(key)));
  assert.equal(documented.browser_timezone_enabled, false);
  assert.equal(documented.analytics_enabled, false);
  assert.equal(documented.source_url, '');
  assert.throws(() => validateConfig(documented), /real 32-character/);
  const c = { ...example, ...documented, account_id: 'a'.repeat(32), database_id: '11111111-1111-4111-8111-111111111111',
    access_issuer: 'https://test.cloudflareaccess.com', access_aud: 'b'.repeat(64) };
  assert.equal(validateConfig(c), c);
  assert.equal(configs(c).redirect.vars.BROWSER_TIMEZONE_ENABLED, 'false');
});

test('all runnable npm commands in README exist and remote migration is explicitly separate from deploy', () => {
  const referenced = [...commands.matchAll(/\bnpm run ([a-z0-9:_-]+)/g)].map(m => m[1]);
  assert.ok(referenced.length > 15);
  for (const name of referenced) assert.ok(Object.hasOwn(pkg.scripts, name), name);
  assert.ok(pkg.scripts['db:migrate'].includes('--remote'));
  assert.ok(pkg.scripts['db:migrate'].includes('--config apps/admin/wrangler.jsonc'));
  assert.ok(!pkg.scripts.deploy.includes('db:migrate'));
  assert.match(readme, /不自动创建数据库，也不自动执行迁移/);
  assert.match(readme, /不是原子操作/);
});

test('documented names, isolation, static gate, shared database, and optional analytics match the generator', () => {
  const c = { account_id: 'c'.repeat(32), database_id: '11111111-1111-4111-8111-111111111111',
    database_name: 'cf-links', admin_host: 'admin.example.com', redirect_hosts: ['go.example.com'],
    access_issuer: 'https://test.cloudflareaccess.com', access_aud: 'd'.repeat(64), owner_email: 'owner@example.com' };
  for (const enabled of [false, true]) {
    const { admin, redirect } = configs({ ...c, analytics_enabled: enabled });
    assert.equal(admin.name, 'linro-admin'); assert.equal(redirect.name, 'linro-redirect');
    assert.equal(admin.assets.run_worker_first, true); assert.equal(admin.assets.binding, 'ASSETS');
    assert.equal(admin.d1_databases[0].database_id, redirect.d1_databases[0].database_id);
    for (const worker of [admin, redirect]) {
      assert.equal(worker.workers_dev, false); assert.equal(worker.preview_urls, false);
      assert.equal(worker.vars.ENVIRONMENT, 'production');
      assert.equal(worker.vars.ANALYTICS_ENABLED, String(enabled));
    }
    if (enabled) {
      assert.deepEqual(admin.triggers.crons, ['*/15 * * * *']);
      assert.equal(redirect.analytics_engine_datasets[0].binding, 'ANALYTICS');
    } else { assert.equal(admin.triggers, undefined); assert.equal(redirect.analytics_engine_datasets, undefined); }
  }
});

test('all documented diagnostic SQL executes as read-only against the actual schema', () => {
  const db = new SQLiteD1();
  try {
    // Wrangler owns this bookkeeping table; the application harness applies
    // migration SQL directly and therefore does not create it automatically.
    db.sqlite.exec('CREATE TABLE d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP)');
    const sqls = [...commands.matchAll(/--command "([^"\n]+)"/g)].map(m => m[1]);
    assert.ok(sqls.length >= 6);
    const before = db.sqlite.prepare('SELECT total_changes() AS n').get().n;
    for (const sql of sqls) {
      assert.match(sql, /^(?:SELECT |PRAGMA foreign_key_check;)/i);
      assert.doesNotThrow(() => db.sqlite.prepare(sql).all(), sql);
    }
    assert.equal(db.sqlite.prepare('SELECT total_changes() AS n').get().n, before);
  } finally { db.close(); }
});

test('every bilingual document link resolves in the release, including Markdown headings and language queries', async () => {
 const parser = new Marked();
 for (const file of new Set(documentationFiles(pkg.version).map(doc => doc.file))) {
  const document = await readFile(join(ROOT, file), 'utf8');
  const links = [];
  parser.walkTokens(parser.lexer(document), token => {
    if (token.type === 'link' || token.type === 'image') links.push(token.href);
  });
  for (const target of links) {
    if (/^(?:https?:|mailto:)/.test(target)) continue;
    assert.doesNotMatch(target, /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i, `${file}: unsafe link scheme`);
    const destination = new URL(target, new URL(file, new URL('../', import.meta.url)));
    const anchor = decodeURIComponent(destination.hash.slice(1));
    destination.hash = ''; destination.search = '';
    await access(destination);
    if (anchor) {
      const content = await readFile(destination, 'utf8');
      const fragments = new Set([...content.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]));
      if (destination.pathname.endsWith('.md')) {
        const seen = new Map();
        parser.walkTokens(parser.lexer(content), token => {
          if (token.type !== 'heading') return;
          const base = headingSlug(token.text), count = seen.get(base) ?? 0;
          seen.set(base, count + 1);
          fragments.add(base + (count ? '-' + count : ''));
        });
      }
      assert.ok(fragments.has(anchor), `${file}: ${target}`);
    }
  }
 }
  const html = await readFile(join(ROOT, 'docs/index.html'), 'utf8');
  assert.match(html, /^<!doctype html>/i);
  assert.match(readme, /Windows/); assert.match(readme, /PowerShell/); assert.match(readme, /Bash/);
});



test('README installs committed dependencies without rewriting or resolving the lockfile', () => {
  assert.match(commands, /npm ci\s*\n(?:npm run toolchain:versions)/);
  assert.doesNotMatch(commands, /package-lock-only|npm update|npm install wrangler|writeFileSync\('package-lock/);
});

test('committed dependency lock matches the published package metadata and direct dependencies', async () => {
  const lock = JSON.parse(await readFile(join(ROOT, 'package-lock.json'), 'utf8'));
  assert.equal(lock.lockfileVersion, 3);
  assert.equal(lock.name, pkg.name); assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages[''].name, pkg.name); assert.equal(lock.packages[''].version, pkg.version);
  assert.deepEqual(lock.packages[''].dependencies, pkg.dependencies);
  assert.deepEqual(lock.packages[''].devDependencies, pkg.devDependencies);
});

test('documented domain default 302 preserves existing 301 links and governs newly created links', async t => {
  const { env, domain } = await setup(); t.after(() => env.DB.close());
  const old = await createLink(env, domain, { slug: 'before-change', redirect_code: 301 });
  const updated = await call(env, '/domains/' + domain.id, 'PATCH', { version: domain.version, default_redirect_code: 302 });
  assert.equal(updated.status, 200);
  const next = await createLink(env, domain, { slug: 'after-change' });
  assert.equal(next.redirect_code, 302);
  assert.equal((await call(env, '/links/' + old.id)).data.redirect_code, 301);
  assert.equal((await visit(env, '/before-change')).status, 301);
  assert.equal((await visit(env, '/after-change')).status, 302);
  const stored = await call(env, '/domains');
  assert.equal(stored.data.find(d => d.id === domain.id).default_redirect_code, 302);
});
