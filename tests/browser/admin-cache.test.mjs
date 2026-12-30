import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { admin, environment } from '../harness.mjs';
import { chromium, until } from './chromium-cdp.mjs';
import { listenOnLoopback } from '../loopback-port.mjs';
import { WebSocketServer } from './socket-bridge.mjs';

test('repeat navigation reuses the private Admin bundle and fetches the new bundle when the HTML changes', {timeout:60000}, async t => {
  const hits = new Map();
  const env = environment({ ASSETS: { async fetch(req) {
    const path = new URL(req.url).pathname;
    hits.set(path, (hits.get(path) ?? 0) + 1);
    if (path.endsWith('.js')) return new Response("document.documentElement.dataset.ready = 'yes'", {headers:{'content-type':'text/javascript'}});
    if (path.endsWith('.css')) return new Response('body{color:#123}', {headers:{'content-type':'text/css'}});
    const hash = path === '/updated' ? 'Other123' : 'First123';
    return new Response(`<!doctype html><link rel="icon" href="data:,"><link rel="stylesheet" href="/assets/app-${hash}.css"><script defer src="/assets/app-${hash}.js"></script><h1>${hash}</h1>`,{headers:{'content-type':'text/html'}});
  } } });
  t.after(()=>env.DB.close());
  const server = http.createServer(async (req,res)=>{
    const result = await admin.fetch(new Request(env.ADMIN_ORIGIN+req.url),env);
    res.writeHead(result.status,Object.fromEntries(result.headers));
    res.end(Buffer.from(await result.arrayBuffer()));
  });
  await listenOnLoopback(server);
  t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();}));
  env.ADMIN_ORIGIN='http://127.0.0.1:'+server.address().port;
  const browser=await chromium();t.after(()=>browser.close());
  const page=await browser.page([env.ADMIN_ORIGIN]);
  for(const path of ['/first','/second','/updated']){
    await page.navigate(env.ADMIN_ORIGIN+path);
    await until(()=>page.evaluate(`location.pathname === ${JSON.stringify(path)} && document.readyState === 'complete' && document.documentElement.dataset.ready === 'yes'`),'Admin test page did not load');
  }
  for (const hash of ['First123','Other123']) for(const ext of ['js','css']) assert.equal(hits.get('/assets/app-'+hash+'.'+ext),1);
  assert.deepEqual(page.blocked,[]);
});

test('the built Admin monitor separates estimates from mapped samples and handles access and paused streams', {timeout:60000}, async t => {
  const assetRoot = new URL('../../apps/admin/dist/', import.meta.url);
  const env = environment({
    ANALYTICS_ENABLED: 'true',
    ANALYTICS_DATASET: 'fixture_clicks',
    CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32),
    ANALYTICS_API_TOKEN: 'local-fixture',
    ASSETS: {
      async fetch(request) {
        const path = new URL(request.url).pathname;
        const asset = path === '/' ? '/index.html' : path;
        if (!/^\/(?:index\.html|assets\/[\w.-]+\.(?:js|css|jpg))$/.test(asset)) return new Response(null, {status:404});
        const types = { '.js':'text/javascript', '.css':'text/css', '.jpg':'image/jpeg', '.html':'text/html' };
        return new Response(await readFile(new URL(asset.slice(1), assetRoot)), {
          headers: { 'Content-Type': types[asset.slice(asset.lastIndexOf('.'))] },
        });
      },
    },
  });
  t.after(() => env.DB.close());
  const requests = [];
  const sample = {
    ts: Date.now() - 600_000,
    slug: 'guide', lat: 35.44, lon: 139.63, has_coords: 1,
    country: 'JP', city: 'Yokohama', colo: 'NRT', ok: 1, status_code: 301, event_type: 'success',
  };
  const rows = ['go.example.com','links.example.com'].map((hostname,index) => ({
    ...sample, hostname, event_id: `00000000-0000-4000-8000-00000000000${index}`,
    colo: index ? 'ZZZ' : 'NRT',
  }));
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    assert.equal(new URL(url).hostname, 'api.cloudflare.com');
    const range = Number(/INTERVAL '(\d+)' MINUTE/.exec(options.body)?.[1]);
    const selected = /AND blob1 = '([^']*)'/.exec(options.body)?.[1];
    requests.push({range,selected});
    if (range === 30) return new Response(null, {status:429, headers:{'Retry-After':'30'}});
    if (options.body.includes('SUM(_sample_interval)')) {
      const endSecond = Number(/timestamp < toDateTime\((\d+)\)/.exec(options.body)[1]) - 1;
      return Response.json({data:[
        { country:'JP', pulse_second:endSecond, requests: selected ? 300 : 1200 },
        { country:'JP', pulse_second:0, requests: range === 15 ? 200 : 3000 },
      ]});
    }
    return Response.json({ data: selected ? rows.filter(row=>row.hostname===selected)
      : range === 15 ? rows.slice(0, 1) : rows });
  };
  t.after(() => { globalThis.fetch = originalFetch; });

  const ssePeers = new Set();
  const wsServer = new WebSocketServer({noServer:true});
  let analyticsAccess = 'granted';
  let failMonitorAsset = false;
  let liveCalls = 0;
  let holdLive;
  const server = http.createServer(async (req,res) => {
    try {
      if (failMonitorAsset && /^\/assets\/MonitorPage-[\w-]+\.js$/.test(req.url)) {
        res.writeHead(503).end();
        return;
      }
      if (req.url === '/traffic/live') {
        res.writeHead(200, {'Content-Type':'text/event-stream','Cache-Control':'no-store'});
        res.write(': connected\n\n');
        ssePeers.add(res);
        res.on('close', () => ssePeers.delete(res));
        return;
      }
      if (req.url.startsWith('/Linro/v1/stats/live?')) {
        liveCalls++;
        if (holdLive) await holdLive.promise;
        if (analyticsAccess === 'revoked') {
          res.writeHead(403, {'Content-Type':'application/json'});
          res.end(JSON.stringify({ok:false,error:{code:'forbidden'}}));
          return;
        }
      }
      const result = await admin.fetch(new Request(env.ADMIN_ORIGIN+req.url, {headers:req.headers}), env);
      res.writeHead(result.status, Object.fromEntries(result.headers));
      if (req.url === '/Linro/v1/session' && analyticsAccess === 'hidden') {
        const session = await result.json();
        session.data.scopes = session.data.scopes.filter(scope => scope !== 'analytics:read');
        res.end(JSON.stringify(session));
        return;
      }
      res.end(Buffer.from(await result.arrayBuffer()));
    } catch {
      res.writeHead(500).end();
    }
  });
  server.on('upgrade', (req,socket,head) => {
    if (req.url !== '/traffic/live' || req.headers.origin !== env.ADMIN_ORIGIN) return socket.destroy();
    wsServer.handleUpgrade(req,socket,head, () => {});
  });
  await listenOnLoopback(server);
  t.after(() => new Promise(resolve => {
    for (const peer of ssePeers) peer.end();
    for (const peer of wsServer.clients) peer.terminate();
    wsServer.close();
    server.close(resolve);
    server.closeAllConnections();
  }));
  env.ADMIN_ORIGIN = 'http://127.0.0.1:'+server.address().port;
  const browser = await chromium();
  t.after(() => browser.close());
  const page = await browser.page([env.ADMIN_ORIGIN]);
  const localLogin = `sessionStorage.setItem('cf-links-dev-token', ${JSON.stringify(env.LOCAL_DEV_TOKEN)});`;
  await page.send('Page.addScriptToEvaluateOnNewDocument', {
    source: localLogin,
  });
  await page.navigate(env.ADMIN_ORIGIN+'/#monitor');
  const total = () => page.evaluate("document.querySelector('.ta-monitor-visits-num')?.textContent");
  const select = (index,value) => page.evaluate(`(() => { const control=document.querySelectorAll('.ta-monitor-bar-select')[${index}];control.value=${JSON.stringify(value)};control.dispatchEvent(new Event('change',{bubbles:true})); })()`);
  await until(async () => await total() === '4,200', 'The total must come from weighted estimates');
  await until(() => page.evaluate("document.querySelector('.ta-monitor-visits-rate').textContent.includes('1,200')"), 'The real rate must exceed the feed row limit');
  assert.equal(await page.evaluate("document.querySelectorAll('.ta-monitor-feed-card').length"),2);
  const tree = await page.send('Accessibility.getFullAXTree');
  assert.ok(tree.nodes.some(node => node.role?.value === 'button' && /guide/.test(node.name?.value) &&
    /定位访问记录|Locate visit/.test(node.name?.value)));
  assert.equal(await page.evaluate("!!document.querySelector('[role=status] .ta-monitor-topbar-clock')"), false);
  assert.match(await page.evaluate("document.querySelector('.ta-monitor-feed-card:disabled')?.textContent"), /ZZZ/);
  assert.deepEqual(await page.evaluate("Array.from(document.querySelectorAll('.ta-monitor-bar-select')[1].options).filter(o=>o.value.includes('/')).map(o=>o.value)"), ['go.example.com/guide','links.example.com/guide']);
  await select(1, 'go.example.com/guide');
  await until(async () => await total() === '3,300', 'Filter must apply to the selected hostname and slug in the estimates');
  assert.ok(requests.some(query => query.selected === 'go.example.com'));
  await select(1, '');
  await select(0, '15');
  await until(async () => requests.some(query => query.range === 15) && await total() === '1,400', 'A shorter range must replace previous totals');
  const globe = await until(() => page.evaluate("document.querySelector('.ta-monitor-globe-host canvas') ? 'webgl' : (document.querySelector('.ta-monitor-stage > .empty') ? 'fallback' : '')"), 'Globe or WebGL fallback did not render');
  if (globe === 'webgl') {
    await until(() => page.responses.filter(r => /\/earth-(?:day|night)-[^/]+\.jpg$/.test(r.url) && r.status === 200).length === 2, 'Bundled day and night textures did not load');
    const motion = value => page.send('Emulation.setEmulatedMedia', {features:[{name:'prefers-reduced-motion',value}]});
    const orbit = () => page.evaluate("document.querySelector('.ta-monitor-stage-stats button')?.getAttribute('aria-pressed')");
    await motion('no-preference');
    await until(async () => await orbit() === 'true', 'Auto-orbit was not enabled');
    const orbitLabel = () => page.evaluate("document.querySelector('.ta-monitor-stage-stats button').textContent");
    const enabled = await orbitLabel();
    assert.match(enabled, /开启|On/);
    await page.evaluate("document.querySelector('.ta-monitor-feed-card:enabled').click()");
    await until(() => page.evaluate("!!document.querySelector('.ta-monitor-feed-card.is-focused')"), 'Visit was not located');
    const contrast = await page.evaluate(`(async () => {
      const card = document.querySelector('.ta-monitor-feed-card.is-focused:enabled');
      await Promise.all(card.getAnimations().map(animation => animation.finished));
      const time = getComputedStyle(card.querySelector('.ta-monitor-feed-time'));
      const rgb = color => color.match(/[0-9.]+/g).map(Number);
      const background = rgb(getComputedStyle(card).backgroundColor);
      const [r,g,b,alpha=1] = rgb(time.color);
      const foreground = [r,g,b].map((c,i) => background[i] + (c - background[i]) * alpha * time.opacity);
      const luminance = channels => {
        const [r,g,b] = channels.map(c => c / 255).map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
        return 0.2126*r + 0.7152*g + 0.0722*b;
      };
      return (luminance(background) + 0.05) / (luminance(foreground) + 0.05);
    })()`);
    assert.ok(contrast >= 4.5, 'Focused timestamp contrast was ' + contrast);
    // Observe a telemetry sample during the 3.4 s focus hold.
    await until(() => page.evaluate("/自动恢复|resume automatically/i.test(document.querySelector('.ta-monitor-stage-stats button').title)"), 'Temporary stop was not explained', 3000);
    assert.equal(await orbitLabel(), enabled);
    assert.equal(await orbit(), 'true');
    const focused = await page.send('Accessibility.getFullAXTree');
    assert.ok(focused.nodes.some(node => node.role?.value === 'button' && /^(自动自转|Auto-orbit)$/.test(node.name?.value) &&
      node.properties?.some(p => p.name === 'pressed' && p.value.value === 'true')));
    await page.evaluate("document.querySelector('.ta-monitor-stage-stats button').click()");
    await until(async () => await orbit() === 'false', 'Manual rotation pause failed');
    assert.match(await orbitLabel(), /关闭|Off/);
    await page.evaluate("document.querySelector('.ta-monitor-stage-stats button').click()");
    await motion('reduce');
    await until(async () => await orbit() === 'false', 'Globe ignored the reduced motion setting');
    await page.send('Emulation.setDeviceMetricsOverride', {width:390,height:844,deviceScaleFactor:1,mobile:true});
    await until(() => page.evaluate(`document.querySelector('.ta-monitor-dock').getBoundingClientRect().bottom <=
      document.querySelector('.ta-monitor-stage-bar').getBoundingClientRect().top`), 'Toolbar obscures globe status');
    await page.send('Emulation.clearDeviceMetricsOverride');
    await page.send('Emulation.setEmulatedMedia', {features:[]});
  }
  t.diagnostic('Monitor rendering: ' + globe);
  await select(0, '30');
  await until(() => page.evaluate("document.querySelector('.ta-monitor-topbar-center')?.innerText.match(/查询限流|Rate limited/)?.[0]"), 'The Analytics rate limit and wait must be visible');
  assert.deepEqual([...new Set(requests.map(query=>query.range))], [60,15,30]);
  assert.deepEqual(page.blocked, []);
  assert.deepEqual(await page.evaluate('window.__cflCSP'), []);
  assert.deepEqual(page.exceptions, []);

  await page.evaluate("document.querySelector('.ta-monitor-bar-btn-label').click()");
  const streamEvent = JSON.stringify({ ...sample, timestamp:Date.now(), colo:'ZZZ' });
  const togglePause = () => page.evaluate("document.querySelector('.ta-monitor-topbar-right button').click()");
  const scrollState = () => page.evaluate(`(() => {
    const button = document.querySelector('.ta-monitor-feed-scroll-btn');
    return [button.disabled, button.getAttribute('aria-pressed')];
  })()`);
  const toggleScroll = () => page.evaluate("document.querySelector('.ta-monitor-feed-scroll-btn').click()");
  for (const transport of ['sse', 'websocket']) {
    await page.evaluate(`(() => {
      const form = document.querySelector('.ta-monitor-source-form');
      const mode = form.querySelector('select');
      mode.value = ${JSON.stringify(transport)};
      mode.dispatchEvent(new Event('change',{bubbles:true}));
    })()`);
    await until(() => page.evaluate("!document.querySelector('.ta-monitor-source-form input').disabled"), 'The alternate source selector was not applied');
    await page.evaluate("document.querySelector('.ta-monitor-source-form').requestSubmit()");
    await until(() => transport === 'sse' ? ssePeers.size : wsServer.clients.size, transport + ' did not connect');
    const send = () => {
      if (transport === 'sse') for (const peer of ssePeers) peer.write(`data: ${streamEvent}\n\n`);
      else for (const peer of wsServer.clients) peer.send(streamEvent);
    };
    send();
    await until(async () => await total() === '1', transport + ' did not deliver the first event');
    if (transport === 'websocket') await toggleScroll();
    const beforePause = [false, String(transport === 'sse')];
    assert.deepEqual(await scrollState(), beforePause);
    await togglePause();
    assert.deepEqual(await scrollState(), [true, 'false']);
    await toggleScroll();
    assert.deepEqual(await scrollState(), [true, 'false']);
    send();
    send();
    assert.equal(await total(), '1', 'Paused display must not advance');
    await togglePause();
    await until(async () => await total() === '3', transport + ' lost queued events with matching contents');
    assert.deepEqual(await scrollState(), beforePause);
  }
  assert.deepEqual(await page.evaluate('window.__cflCSP'), []);
  assert.deepEqual(page.exceptions, []);
  await page.close();

  const limited = await browser.page([env.ADMIN_ORIGIN]);
  await limited.send('Page.addScriptToEvaluateOnNewDocument', {source:localLogin});
  analyticsAccess = 'hidden';
  const callsBefore = liveCalls;
  await limited.navigate(env.ADMIN_ORIGIN+'/#monitor');
  await until(() => limited.evaluate("location.hash === '#dashboard' && Boolean(document.querySelector('.page-heading h1'))"), 'A session without analytics scope must be sent to the dashboard');
  assert.equal(await limited.evaluate("Boolean(document.querySelector('.ta-sidebar [data-page=monitor]')) || Array.from(document.querySelectorAll('nav button')).some(b=>/实时监控|Live Monitor/.test(b.textContent))"),false);
  assert.equal(liveCalls,callsBefore);
  analyticsAccess = 'revoked';
  await limited.navigate(env.ADMIN_ORIGIN+'/?access=revoked#monitor');
  await until(() => limited.evaluate("document.querySelector('.ta-monitor-float-notice[role=alert]')?.textContent"), 'A revoked session must show the permission error');
  assert.match(await limited.evaluate("document.querySelector('.ta-monitor-float-notice[role=alert]').textContent"), /没有实时监控权限|lacks permission/);
  await limited.close();
  analyticsAccess = 'granted';

  const fallback = await browser.page([env.ADMIN_ORIGIN]);
  await fallback.send('Page.addScriptToEvaluateOnNewDocument', {
    source: `${localLogin}
      const getContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function(kind, ...options) {
        return kind === 'webgl2' ? null : getContext.call(this, kind, ...options);
      };`,
  });
  await fallback.navigate(env.ADMIN_ORIGIN+'/#monitor');
  await until(() => fallback.evaluate("Boolean(document.querySelector('.ta-monitor-stage > .empty') && document.querySelector('.ta-monitor-feed-card'))"), 'Monitor must retain its visit feed when WebGL 2 fails');
  assert.equal(await fallback.evaluate("document.querySelectorAll('.ta-monitor-stage [role=toolbar]').length"), 0);
  env.ANALYTICS_ENABLED = 'false';
  await fallback.evaluate("localStorage.setItem('cf-links-locale','en')");
  await fallback.navigate(env.ADMIN_ORIGIN+'/?preview#monitor');
  await until(() => fallback.evaluate("!!document.querySelector('.ta-monitor-stage > .empty') && !!document.querySelector('.ta-monitor-float-notice button:enabled')"), 'Preview without WebGL unavailable');
  const clearOfNotice = (tab,selector) => tab.evaluate(`(() => {
    const notice = document.querySelector('.ta-monitor-float-notice').getBoundingClientRect();
    const box = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
    return box.width > 0 && box.height > 0 && (notice.bottom <= box.top || box.bottom <= notice.top ||
      notice.right <= box.left || box.right <= notice.left);
  })()`);
  for (const width of [768, 1280]) {
    await fallback.send('Emulation.setDeviceMetricsOverride', {width,height:844,deviceScaleFactor:1,mobile:true});
    for (const tag of ['h3','p']) {
      assert.ok(await clearOfNotice(fallback,'.ta-monitor-stage > .empty ' + tag), 'Preview obscures WebGL fallback ' + tag + ' at ' + width);
    }
  }
  assert.deepEqual(fallback.exceptions, []);
  await fallback.close();

  const preview = await browser.page([env.ADMIN_ORIGIN]);
  await preview.send('Page.addScriptToEvaluateOnNewDocument', {source: localLogin + "localStorage.setItem('cf-links-locale','en');"});
  await preview.send('Emulation.setDeviceMetricsOverride', {width:768,height:1100,deviceScaleFactor:1,mobile:true});
  const position = () => preview.evaluate(`(() => {
    const control = document.querySelector('.ta-monitor-dock button:last-child, .ta-monitor-stage > .empty h3');
    if (!control) return null;
    const r = control.getBoundingClientRect();
    return [r.left + r.width/2, r.top + r.height/2];
  })()`);
  const previousCalls = liveCalls;
  holdLive = Promise.withResolvers();
  let initial;
  try {
    await preview.navigate(env.ADMIN_ORIGIN+'/#monitor');
    await until(() => liveCalls > previousCalls, 'Waiting for the first live request');
    initial = await until(position, 'Waiting for the globe or fallback');
    assert.equal(await preview.evaluate("!!document.querySelector('.ta-monitor-float-notice button:enabled')"),false);
  } finally {
    holdLive.resolve();
    holdLive = undefined;
  }
  await until(() => preview.evaluate("!!document.querySelector('.ta-monitor-float-notice button:enabled')"), 'Preview unavailable');
  assert.deepEqual(await position(), initial, 'The analytics notice moved the globe controls');
  assert.equal(liveCalls, previousCalls+1);
  await preview.evaluate("document.querySelectorAll('.ta-header button, .ta-breadcrumb > *').forEach(el => el.style.fontSize='20px')");
  for (const width of [320, 768, 1280, 601]) {
    await preview.send('Emulation.setDeviceMetricsOverride', {width,height:844,deviceScaleFactor:1,mobile:true});
    assert.equal(await preview.evaluate(`(() => {
      const exit = document.querySelector('.ta-signout'), r = exit.getBoundingClientRect();
      return r.right <= document.documentElement.clientWidth && r.left >= 0 &&
        exit.contains(document.elementFromPoint(r.right-2, r.top+r.height/2));
    })()`), true, 'Sign out must remain fully clickable at ' + width + 'px');
    assert.equal(await preview.evaluate(`(() => {
      const notice = document.querySelector('.ta-monitor-float-notice');
      if (innerWidth !== ${width}) return false;
      if (innerWidth === 601) {
        for (const child of notice.children) child.style.fontSize = '20px';
      }
      const panel = notice.getBoundingClientRect(), wrap = notice.parentElement.getBoundingClientRect();
      const button = notice.querySelector('button').getBoundingClientRect();
      return panel.left >= wrap.left && panel.right <= wrap.right && button.left >= panel.left &&
        button.right <= panel.right && notice.scrollWidth <= notice.clientWidth &&
        Array.from(notice.children).every(child => child.scrollWidth <= child.clientWidth && child.scrollHeight <= child.clientHeight) &&
        (innerWidth > 600 || panel.bottom <= document.querySelector('.ta-monitor-stage').getBoundingClientRect().top);
    })()`), true, 'Preview must fit its notice at ' + width + 'px');
    if (width >= 768) assert.ok(await clearOfNotice(preview,'.ta-monitor-feed-count'), 'Preview obscures event count');
  }
  await preview.evaluate("document.querySelector('.ta-monitor-float-notice button').click()");
  await until(() => preview.evaluate("document.querySelector('.ta-monitor-topbar-center').textContent.includes('Demo Stream')"), 'Explicit preview did not start');
  assert.deepEqual(preview.exceptions, []);
  await preview.close();
  env.ANALYTICS_ENABLED = 'true';

  failMonitorAsset = true;
  const broken = await browser.page([env.ADMIN_ORIGIN]);
  await broken.send('Page.addScriptToEvaluateOnNewDocument', {source:localLogin});
  await broken.navigate(env.ADMIN_ORIGIN+'/#monitor');
  await until(() => broken.evaluate("document.querySelector('.alert.error[role=alert]')?.textContent.match(/无法加载实时监控|live monitor could not load/)?.[0]"), 'The monitor must recover from an unavailable chunk');
  await broken.evaluate("location.hash='dashboard'");
  await until(() => broken.evaluate("Boolean(document.querySelector('.page-heading h1'))"), 'The rest of the dashboard must still be usable');
  await broken.close();
});
