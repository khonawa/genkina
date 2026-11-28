import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const root = new URL('../', import.meta.url);
const source = fs.readFileSync(new URL('resources/javascript/sync.js', root), 'utf8');
const apiSource = fs.readFileSync(new URL('api/progress.js', root), 'utf8');
const { default: handler } = await import('data:text/javascript;base64,' + Buffer.from(apiSource).toString('base64'));

test('Vercel canonicalizes directory URLs so edition-relative quiz links resolve correctly', () => {
  const config = JSON.parse(fs.readFileSync(new URL('vercel.json', root), 'utf8'));
  assert.equal(config.trailingSlash, true);
  const index = fs.readFileSync(new URL('lessons-3rd/index.html', root), 'utf8');
  const href = index.match(/href="([^"]*lesson-0\/hiragana-3\/)"/)[1];
  const target = new URL(href, 'https://genkina.vercel.app/lessons-3rd/');
  assert.equal(target.pathname, '/lessons-3rd/lesson-0/hiragana-3/');
  assert.ok(fs.existsSync(new URL('.' + target.pathname + 'index.html', root)));
});

function client(fetch) {
  const localStorage = {
    genki_sync_key: 'test-key',
    getItem(key) { return this[key] || null; },
    setItem(key, value) { this[key] = value; },
    removeItem(key) { delete this[key]; }
  };
  const events = [];
  const window = { dispatchEvent(event) { events.push(event.type); } };
  vm.runInNewContext(source, { window, localStorage, fetch, Event, console, alert() {}, prompt() { return null; }, document: {} });
  return { sync: window.GenkiSync, localStorage, events };
}
const response = progress => ({ ok: true, status: 200, json: async () => ({ progress }) });

test('load merges highest scores, uploads local-only results, and notifies the UI', async () => {
  const requests = [];
  const { sync, localStorage, events } = client(async (url, options) => {
    requests.push(options);
    return options.method === 'GET' ? response({ Results: { '2nd': { a: 80, b: 40 } } }) :
      response(JSON.parse(options.body).progress);
  });
  localStorage.Results = JSON.stringify({ '2nd': { a: 100, c: 60 }, '3rd': { d: 90 } });
  await Promise.all([sync.loadProgress(), sync.loadProgress()]);
  assert.deepEqual(requests.map(r => r.method), ['GET', 'POST']);
  assert.deepEqual(JSON.parse(localStorage.Results), { '2nd': { a: 100, b: 40, c: 60 }, '3rd': { d: 90 } });
  assert.equal(events.length, 2);
});

test('save reports rejected writes without deleting local results', async () => {
  let posts = 0;
  const { sync, localStorage } = client(async (url, options) => {
    if (options.method === 'POST' && ++posts > 1) {
      return { ok: false, status: 502, json: async () => ({ error: 'Storage unavailable' }) };
    }
    return response({ Results: { '2nd': { a: 80 } } });
  });
  await sync.loadProgress();
  await assert.rejects(sync.saveProgress({ Results: {} }), /Storage unavailable/);
  assert.equal(JSON.parse(localStorage.Results)['2nd'].a, 80);
});

test('wrong key is removed and the request rejects', async () => {
  const { sync, localStorage } = client(async () => ({ status: 401 }));
  await assert.rejects(sync.loadProgress(), /Wrong sync key/);
  assert.equal(localStorage.genki_sync_key, undefined);
});

test('API validates input, uses atomic merge, and exposes storage failures', async () => {
  const previousFetch = globalThis.fetch;
  const env = { ...process.env };
  const errors = [];
  const previousError = console.error;
  console.error = (...args) => errors.push(args);
  process.env.SYNC_SECRET_KEY = 'test-key';
  process.env.SYNC_SECRET_KEY_KV_REST_API_URL = 'https://redis.invalid';
  process.env.SYNC_SECRET_KEY_KV_REST_API_TOKEN = 'write-token';
  async function call(method, body, key = 'test-key') {
    const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(code) { this.code = code; return this; }, json(value) { this.body = value; return this; } };
    await handler({ method, body, headers: { 'x-sync-key': key } }, res);
    return res;
  }
  try {
    assert.equal((await call('GET', null, 'wrong')).code, 401);
    assert.equal((await call('DELETE')).code, 405);
    assert.equal((await call('POST', { progress: { Results: { '2nd': { a: 101 } } } })).code, 400);
    globalThis.fetch = async (url, options) => {
      const command = JSON.parse(options.body);
      assert.equal(command[0], 'EVAL');
      assert.match(command[1], /score > previous/);
      assert.equal(command[3], 'genki_study_progress');
      return { ok: true, json: async () => ({ result: JSON.stringify({ Results: { '2nd': { a: 100, b: 90 } } }) }) };
    };
    const saved = await call('POST', { progress: { Results: { '2nd': { b: 90 } } } });
    assert.equal(saved.code, 200);
    assert.equal(saved.body.progress.Results['2nd'].a, 100);
    globalThis.fetch = async () => ({ ok: false, json: async () => ({ error: 'Denied' }) });
    assert.equal((await call('POST', { progress: { Results: {} } })).code, 502);
    globalThis.fetch = async () => ({ ok: true, json: async () => ({ result: null }) });
    assert.deepEqual((await call('GET')).body, { progress: { Results: {} } });
    assert.equal(errors.length, 1);
  } finally {
    globalThis.fetch = previousFetch;
    console.error = previousError;
    process.env = env;
  }
});

test('every quiz page loads sync before source quiz code and existing paths resolve', () => {
  let pages = 0;
  function walk(directory) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (entry.name === '.git') continue;
      const file = new URL(entry.name + (entry.isDirectory() ? '/' : ''), directory);
      if (entry.isDirectory()) { walk(file); continue; }
      if (!entry.name.endsWith('.html')) continue;
      const html = fs.readFileSync(file, 'utf8');
      assert.ok(!/resources\/javascript\/genki\.min\.js/.test(html), file.href);
      if (!/resources\/javascript\/genki\.js/.test(html)) continue;
      const scripts = [...html.matchAll(/<script src="([^"]+)"[^>]*>/g)].map(match => match[1]);
      const quiz = scripts.findIndex(script => script.endsWith('/genki.js'));
      assert.ok(quiz > 0 && scripts[quiz - 1].endsWith('/sync.js'), file.href);
      assert.ok(fs.existsSync(new URL(scripts[quiz - 1], file)), file.href);
      pages++;
    }
  }
  walk(root);
  assert.ok(pages > 0);
});
