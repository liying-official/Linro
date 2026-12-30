import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { chromium, until } from './chromium-cdp.mjs';
import { listenOnLoopback } from '../loopback-port.mjs';

async function demoServer() {
  const requests = [];
  const server = createServer(async (request, response) => {
    const path = new URL(request.url, 'http://fixture.invalid').pathname;
    requests.push(path);
    if (path === '/favicon.ico') { response.writeHead(204); response.end(); return; }
    const file = path === '/demo/' ? 'index.html'
      : /^\/demo\/assets\/[A-Za-z0-9_.-]+$/.test(path) ? path.slice('/demo/'.length) : null;
    if (!file) { response.writeHead(404); response.end(); return; }
    try {
      const bytes = await readFile(new URL('../../docs/demo/' + file, import.meta.url));
      const type = file.endsWith('.js') ? 'text/javascript'
        : file.endsWith('.css') ? 'text/css' : file.endsWith('.jpg') ? 'image/jpeg' : 'text/html';
      response.writeHead(200, { 'content-type': type + '; charset=utf-8' }); response.end(bytes);
    } catch { response.writeHead(404); response.end(); }
  });
  await listenOnLoopback(server);
  return {
    origin: 'http://127.0.0.1:' + server.address().port, requests,
    close: () => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }),
  };
}

test('split admin pages and forms work in the isolated real-browser demo', { timeout: 120000 }, async t => {
  const fixture = await demoServer();
  let browser, page;
  t.after(async () => {
    try { await page?.close(); }
    finally {
      try { await browser?.close(); }
      finally { await fixture.close(); }
    }
  });
  browser = await chromium();
  page = await browser.page([fixture.origin]);
  console.log(JSON.stringify({ browser: browser.version, fixture: 'Built static demo; fictional in-memory data' }));
  await page.navigate(fixture.origin + '/demo/');
  await until(() => page.evaluate("!!document.querySelector('.demo-login input[name=code]')"), 'Demo login missing');
  await page.evaluate("[...document.querySelectorAll('.demo-languages button')].find(button => button.textContent === 'English').click();document.querySelector('input[name=code]').value=document.querySelector('#demo-access-code').textContent;document.querySelector('.demo-login form').requestSubmit();");
  const ready = name => until(() => page.evaluate(`document.querySelector('.page-heading h1')?.textContent === ${JSON.stringify(name)} && !!document.querySelector('[aria-busy="false"]')`), 'Page did not become ready: ' + name);
  await ready('Dashboard');
  const pages = {
    dashboard: 'Dashboard', links: 'Links', domains: 'Domains', analytics: 'Analytics',
    tokens: 'API Tokens', users: 'Users & Roles', audit: 'Audit Log', settings: 'Settings & Backups',
  };
  for (const [id, title] of Object.entries(pages)) await t.test('renders ' + id, async () => {
    await page.evaluate(`location.hash=${JSON.stringify(id)}`);
    await ready(title);
    assert.equal(await page.evaluate("document.querySelector('.alert.error')?.textContent ?? ''"), '');
    assert.equal(await page.evaluate("document.querySelector('#main-content')?.innerText.length > 30"), true);
  });
  await t.test('analytics picker preserves a selection across searches and applies it to the chart', async () => {
    await page.evaluate("location.hash='analytics'"); await ready('Analytics');
    await page.evaluate("document.querySelectorAll('input[name=stats-scope]')[1].click()");
    await until(() => page.evaluate("document.querySelectorAll('.link-picker input').length > 0"), 'Picker did not load');
    await page.evaluate("document.querySelector('.link-picker input').click();document.querySelector('.analytics-selection .search-form input').focus()");
    await page.send('Input.insertText', { text: 'definitely-absent-slug' });
    await page.evaluate("document.querySelector('.analytics-selection .search-form').requestSubmit()");
    await until(() => page.evaluate("document.querySelector('.link-picker p')?.textContent==='No matching links.'"), 'Search did not update results');
    assert.equal(await page.evaluate("document.querySelectorAll('.selected-links button').length"), 1);
    await page.evaluate("document.querySelector('.analytics-selection button.primary').click()");
    await until(() => page.evaluate("document.querySelector('.analytics-selection [role=status]')?.textContent.includes('Links currently viewed: 1')"), 'The selected link was not applied');
  });
  await t.test('narrow links keep actions visible, clear an empty search and reveal the invalid field', async () => {
    await page.send('Emulation.setDeviceMetricsOverride', { width: 320, height: 740, deviceScaleFactor: 1, mobile: true });
    await page.evaluate("location.hash='links'");
    await ready('Links');
    assert.ok(await page.evaluate(`document.querySelector('.links-table tbody tr') && [...document.querySelectorAll('.links-table tbody tr')].every(row =>
      [...row.querySelectorAll('a,button')].every(item => {
        const box = item.getBoundingClientRect();
        return box.width > 0 && box.left >= 0 && box.right <= innerWidth;
      }))`));
    await page.evaluate("document.querySelector('.filters .search-form input').focus()");
    await page.send('Input.insertText', { text: 'definitely-absent-slug' });
    await page.evaluate("document.querySelector('.filters .search-form').requestSubmit()");
    await until(() => page.evaluate("document.querySelector('.empty h3')?.textContent === 'No matching links'"), 'Wrong empty state');
    await page.evaluate("document.querySelector('.empty button').click()");
    await until(() => page.evaluate("document.querySelector('.links-table tbody tr') && !document.querySelector('.filters input').value"), 'Filters did not reset');
    await page.evaluate("document.querySelector('.heading-actions .primary').click()");
    await until(() => page.evaluate("!!document.querySelector('.expiry-trigger')"), 'Editor missing');
    assert.ok(await page.evaluate(`(() => {
      const modal = document.querySelector('.modal');
      return modal.scrollWidth <= modal.clientWidth && modal.scrollLeft === 0;
    })()`));
    await page.evaluate(`(() => {
      document.querySelector('[name=target_url]').value = 'https://example.org/draft';
      document.querySelector('[name=kv_cache_ttl]').value = '12';
      const save = document.querySelector('.modal-footer .primary');
      save.scrollIntoView();
      save.focus();
      save.click();
    })()`);
    await until(() => page.evaluate(`(() => {
      const input = document.activeElement;
      const message = document.getElementById(input.getAttribute('aria-describedby'));
      const panel = document.querySelector('.modal').getBoundingClientRect();
      return input.name === 'kv_cache_ttl' && input.getAttribute('aria-invalid') === 'true' &&
        message?.getBoundingClientRect().bottom <= panel.bottom && input.getBoundingClientRect().top >= panel.top;
    })()`), 'KV error or input is outside the visible dialog');
    assert.equal(await page.evaluate("document.querySelector('[name=target_url]').value"), 'https://example.org/draft');
    await page.evaluate("document.querySelector('.modal-header button').click()");
    await page.evaluate("document.querySelector('.lang-switch button:first-child').click()");
    await ready('短链管理');
    assert.equal(await page.evaluate(`(() => {
      const label = document.createRange();
      label.selectNodeContents(document.querySelector('.filters .search-form button'));
      return label.getClientRects().length;
    })()`), 1);
    await page.evaluate("document.querySelector('.lang-switch button:last-child').click()");
    await ready('Links');
    await page.send('Emulation.clearDeviceMetricsOverride');
  });
  await t.test('calendar and sortable rules preserve the link draft and handle Escape independently', async () => {
    const key = async (code, key, windowsVirtualKeyCode) => {
      for (const type of ['keyDown', 'keyUp'])
        await page.send('Input.dispatchKeyEvent', { type, code, key, windowsVirtualKeyCode });
    };
    const escape = () => key('Escape', 'Escape', 27);
    const space = () => key('Space', ' ', 32);
    const moveDown = async () => {
      await space();
      await until(() => page.evaluate("!!document.querySelector('.geo-rule[data-dragging]')"), 'Keyboard drag did not start');
      // The keyboard sensor attaches on the next task. Let it measure the rows before moving.
      await page.evaluate("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))");
      await key('ArrowDown', 'ArrowDown', 40);
      await until(() => page.evaluate("document.querySelector('.geo-rule:last-child').style.transform.includes('-')"), 'Second rule did not move up');
    };
    const rules = () => page.evaluate("JSON.parse(document.querySelector('[name=geo_rules_json]').value)");
    const expiry = () => page.evaluate("document.querySelector('[name=expires_at]').value");
    const openCalendar = async () => {
      await page.evaluate("document.querySelector('.expiry-trigger').click()");
      await until(() => page.evaluate("!!document.querySelector('.expiry-calendar[open] .rdp-day_button')"), 'Calendar unavailable');
    };
    await page.evaluate("location.hash='links'");
    await ready('Links');
    await page.evaluate("document.querySelector('.heading-actions .primary').click()");
    await until(() => page.evaluate("!!document.querySelector('.expiry-trigger')"), 'Link form missing');
    await page.evaluate("document.querySelector('[name=expires_at]').value='2030-11-03T12:34:56'");
    await openCalendar();
    await page.evaluate(`document.querySelector('.rdp-day[data-day="2030-11-04"] button').click()`);
    await escape();
    assert.equal(await expiry(), '2030-11-03T12:34:56');
    assert.ok(await page.evaluate("document.activeElement.matches('.expiry-trigger')"));
    await openCalendar();
    await page.evaluate(`document.querySelector('.rdp-day[data-day="2030-11-04"] button').click()`);
    await page.evaluate("document.querySelector('.expiry-apply').click()");
    assert.equal(await expiry(), '2030-11-04T12:34:56');
    for (const country of ['JP', 'FR']) {
      await page.evaluate("document.querySelector('.link-options > button').click()");
      await page.evaluate("document.querySelector('.geo-rule:last-child input[maxlength=\"2\"]').focus()");
      await page.send('Input.insertText', {text: country});
    }
    const before = await rules();
    assert.deepEqual(before.map(rule => rule.code), ['JP', 'FR']);
    await page.evaluate("document.querySelector('.geo-rules').scrollIntoView({block:'center'});document.querySelector('.geo-sort-handle').focus()");
    await moveDown();
    await escape();
    await until(() => page.evaluate("!document.querySelector('.geo-rule[data-dragging]')"), 'Escape did not cancel');
    assert.deepEqual(await rules(), before);
    await moveDown();
    await space();
    await until(async () => (await rules())[0]?.code === 'FR', 'Keyboard sorting failed');
    assert.deepEqual(await rules(), [before[1], before[0]]);
    assert.equal(await expiry(), '2030-11-04T12:34:56');
    await page.send('Emulation.setDeviceMetricsOverride', {width:390, height:844, deviceScaleFactor:1, mobile:true});
    await page.send('Emulation.setTouchEmulationEnabled', {enabled:true});
    // The URL input still has focus when a touch user scrolls down to the handles.
    await page.evaluate("document.querySelector('[name=target_url]').focus();document.querySelector('.geo-rules').scrollIntoView({block:'center'})");
    await page.evaluate("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))");
    const [first, second] = await page.evaluate(`Array.from(document.querySelectorAll('.geo-sort-handle'), handle => {
      const box = handle.getBoundingClientRect();
      return {x: box.left + box.width / 2, y: box.top + box.height / 2};
    })`);
    const top = await page.evaluate("document.querySelector('.modal').scrollTop");
    await page.send('Input.dispatchTouchEvent', {type:'touchStart', touchPoints:[first]});
    for (let i=1; i<=6; i++)
      await page.send('Input.dispatchTouchEvent', {type:'touchMove', touchPoints:[{x:first.x, y:first.y+(second.y-first.y)*i/6}]});
    await until(() => page.evaluate("document.querySelector('.geo-rule:last-child').style.transform.includes('-')"), 'First touch drag did not move the second rule');
    await page.send('Input.dispatchTouchEvent', {type:'touchEnd', touchPoints:[]});
    await until(async () => (await rules())[0]?.code === 'JP', 'First touch drag did not reorder');
    assert.deepEqual(await rules(), before);
    assert.ok(Math.abs(await page.evaluate("document.querySelector('.modal').scrollTop") - top) < 2);
    // dnd-kit captures the post-touch synthetic click for 50 ms before detaching.
    await page.evaluate("new Promise(resolve => setTimeout(() => resolve(true), 75))");
    await page.send('Emulation.setTouchEmulationEnabled', {enabled:false});
    await page.send('Emulation.clearDeviceMetricsOverride');
    await escape();
    await until(() => page.evaluate("!document.querySelector('.modal')"), 'Link form did not close');
  });
  await t.test('create/edit text modal preserves its draft and handles Escape', async () => {
    await page.evaluate("location.hash='links'"); await ready('Links');
    await page.evaluate("document.querySelector('.heading-actions .primary').click();");
    await until(() => page.evaluate("!!document.querySelector('.modal input[name=slug]')"), 'Link modal missing');
    await page.evaluate("document.querySelector('input[name=slug]').value='quality-smoke';const select=document.querySelector('select[name=response_mode]');select.value='text';select.dispatchEvent(new Event('change',{bubbles:true}));");
    await until(() => page.evaluate("!!document.querySelector('textarea[name=text_content]')"), 'Text mode missing');
    await page.evaluate("document.querySelector('textarea[name=text_content]').focus();");
    await page.send('Input.insertText', { text: 'Quality smoke\n<script>literal</script>' });
    await page.evaluate("document.querySelector('.modal form').requestSubmit();");
    await until(() => page.evaluate("!document.querySelector('.modal') && [...document.querySelectorAll('.links-table tr')].some(row => row.innerText.includes('quality-smoke'))"), 'Created text link missing');
    await page.evaluate("[...document.querySelectorAll('.links-table tr')].find(row => row.innerText.includes('quality-smoke')).querySelector('button.text-button').click();");
    await until(() => page.evaluate("document.querySelector('textarea[name=text_content]')?.value === 'Quality smoke\\n<script>literal</script>'"), 'Saved text draft changed');
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await until(() => page.evaluate("!document.querySelector('.modal')"), 'Escape failed to close the modal');
  });
  await t.test('the shared dialog contains keyboard focus and restores it to the opener on Escape', async () => {
    await page.evaluate("location.hash='links'"); await ready('Links');
    await page.evaluate("const trigger=document.querySelector('.heading-actions .primary');trigger.focus();trigger.click()");
    await until(()=>page.evaluate("document.querySelector('.modal')?.contains(document.activeElement)"),'Dialog did not receive focus');
    await page.evaluate("document.querySelector('.modal-header button').focus()");
    const key = async (name,code,modifiers=0) => {
      await page.send('Input.dispatchKeyEvent',{type:'keyDown',key:name,code:name,windowsVirtualKeyCode:code,modifiers});
      await page.send('Input.dispatchKeyEvent',{type:'keyUp',key:name,code:name,windowsVirtualKeyCode:code,modifiers});
    };
    await key('Tab',9,8);
    assert.equal(await page.evaluate("document.activeElement===document.querySelector('.modal-footer .primary')"),true);
    await key('Tab',9);
    assert.equal(await page.evaluate("document.activeElement===document.querySelector('.modal-header button')"),true);
    await key('Escape',27);
    await until(()=>page.evaluate("!document.querySelector('.modal') && document.activeElement===document.querySelector('.heading-actions .primary')"),'Focus did not return to the original button');
  });
  await t.test('nested settings page saves through demo transport and remains bilingual', async () => {
    await page.evaluate("location.hash='settings'"); await ready('Settings & Backups');
    await page.evaluate("[...document.querySelectorAll('button')].find(b=>b.textContent==='Check service health').click()");
    await until(() => page.evaluate("document.querySelector('pre[role=status]')?.textContent.includes('not_connected')"), 'Health details missing');
    await page.evaluate("const input=document.querySelector('input[name=site_name]');input.value='Quality workspace';input.form.requestSubmit();");
    await until(() => page.evaluate("document.querySelector('.ta-breadcrumb')?.textContent.includes('Quality workspace') && !!document.querySelector('[aria-busy=\"false\"]')"), 'Settings save failed');
    assert.equal(await page.evaluate("JSON.parse(document.querySelector('pre[role=status]').textContent).database"), 'not_connected');
    await page.evaluate("[...document.querySelectorAll('.lang-switch button')].find(button => button.textContent === '简体中文').click();");
    await ready('设置与备份');
    assert.equal(await page.evaluate('document.documentElement.lang'), 'zh-CN');
  });
  await t.test('the live monitor shows an isolated simulated stream in both languages', async () => {
    await page.evaluate("location.hash='monitor'");
    await until(() => page.evaluate("document.querySelector('.ta-monitor-live-dot') && document.querySelector('.ta-monitor-feed-card') && document.querySelector('.ta-monitor-topbar-center').innerText.includes('演示模拟')"), 'Simulated monitor data did not render');
    await page.evaluate("[...document.querySelectorAll('.lang-switch button')].find(b=>b.textContent==='English').click()");
    await until(() => page.evaluate("document.querySelector('.ta-monitor-topbar-center')?.innerText.includes('Demo Stream')"), 'Monitor did not switch to English');
    await page.evaluate("document.querySelector('.ta-monitor-bar-btn-label').click()");
    assert.equal(await page.evaluate("Array.from(document.querySelectorAll('.ta-monitor-source-form select option')).slice(1).every(o=>o.disabled)"),true);
    await page.evaluate("location.hash='dashboard'");
    await ready('Dashboard');
  });
  assert.deepEqual(fixture.requests.filter(path => path.startsWith('/Linro/v1')), []);
  assert.deepEqual(page.blocked, []);
  assert.deepEqual(await page.evaluate('window.__cflCSP'), []);
  assert.deepEqual(page.exceptions, []);
});
