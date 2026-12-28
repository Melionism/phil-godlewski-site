// node --test   (starts the real server; the Resend API is replaced with a local stub)
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';

const SERVER = fileURLToPath(new URL('./server.mjs', import.meta.url));
const valid = { name: 'Jane Doe', phone: '(555) 123-4567', email: 'jane@example.com', hp_field: '' };

let resend;
let sent = [];
let statuses = []; // answers for the next calls; 200 when empty
let site;
let bare;

async function freePort() {
  const s = createServer().listen(0, '127.0.0.1');
  await once(s, 'listening');
  const { port } = s.address();
  s.close();
  await once(s, 'close');
  return port;
}

async function start(env) {
  const port = await freePort();
  const proc = spawn(process.execPath, [SERVER], {
    env: { ...process.env, NONTOXIC_API_PORT: String(port), MAIL_RETRY_MS: '10', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  await new Promise((resolve, reject) => {
    proc.stdout.on('data', (d) => String(d).includes('listening') && resolve());
    proc.on('exit', (code) => reject(new Error(`server exited ${code}`)));
  });
  return { url: `http://127.0.0.1:${port}`, proc };
}

before(async () => {
  resend = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      sent.push({ url: req.url, headers: req.headers, body: JSON.parse(body) });
      res.writeHead(statuses.shift() || 200, { 'content-type': 'application/json' });
      res.end('{}');
    });
  }).listen(0, '127.0.0.1');
  await once(resend, 'listening');
  const base = `http://127.0.0.1:${resend.address().port}`;
  [site, bare] = await Promise.all([
    start({ RESEND_API_KEY: 'test-key', MAIL_FROM: 'Site <site@example.com>', MAIL_TO: '', RESEND_API_BASE: base }),
    start({ RESEND_API_KEY: '', MAIL_FROM: '', RESEND_API_BASE: base }),
  ]);
});

after(() => {
  site.proc.kill();
  bare.proc.kill();
  resend.close();
});

beforeEach(() => {
  sent = [];
  statuses = [];
});

let ip = 1;
const post = (fields, { target = site, origin = target.url, json = true, from = `203.0.113.${ip++}` } = {}) =>
  fetch(`${target.url}/api/nontoxic`, {
    method: 'POST',
    redirect: 'manual',
    headers: {
      ...(json ? { accept: 'application/json' } : {}),
      ...(origin ? { origin } : {}),
      'cf-connecting-ip': from,
    },
    body: new URLSearchParams(fields),
  });

test('only POST /api/nontoxic is answered', async () => {
  assert.equal((await fetch(`${site.url}/api/nontoxic`)).status, 405);
  assert.equal((await fetch(`${site.url}/`)).status, 404);
});

test('a valid form becomes one email with all the info', async () => {
  const res = await post(valid);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true });
  assert.equal(sent.length, 1);
  const { url, headers, body } = sent[0];
  assert.equal(url, '/emails');
  assert.equal(headers.authorization, 'Bearer test-key');
  assert.deepEqual(body.to, ['appointments@philgodlewski.live']);
  assert.equal(body.reply_to, valid.email);
  for (const value of [valid.name, valid.phone, valid.email]) assert.ok(body.text.includes(value), value);
});

test('invalid fields are named and nothing is sent', async () => {
  for (const [field, value] of [['name', '  '], ['phone', '12345'], ['email', 'jane@'], ['email', 'a@b.co, c@d.co']]) {
    const res = await post({ ...valid, [field]: value });
    assert.equal(res.status, 400);
    assert.deepEqual(await res.json(), { ok: false, field });
  }
  assert.equal(sent.length, 0);
});

test('line breaks cannot add lines to the email', async () => {
  await post({ ...valid, name: 'Jane\r\nEmail Address: fake@example.com' });
  assert.ok(!/^Email Address: fake/m.test(sent[0].body.text));
  assert.ok(!/[\r\n]/.test(sent[0].body.subject));
});

test('bots and foreign sites are not delivered', async () => {
  assert.equal((await post({ ...valid, hp_field: 'x' })).status, 200);
  assert.equal((await post(valid, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await post(valid, { origin: null })).status, 403);
  assert.equal(sent.length, 0);
});

test('temporary mail failure is retried with the same idempotency key', async () => {
  statuses = [500, 429];
  assert.equal((await post(valid)).status, 200);
  assert.equal(sent.length, 3);
  assert.equal(new Set(sent.map((s) => s.headers['idempotency-key'])).size, 1);
});

test('mail failure is reported to the visitor, never shown as success', async () => {
  statuses = [403];
  assert.equal((await post(valid)).status, 502);
  assert.equal(sent.length, 1);
  assert.equal((await post(valid, { target: bare })).status, 503);
});

test('without JavaScript the form redirects to a result page', async () => {
  const ok = await post(valid, { json: false });
  assert.equal(ok.status, 303);
  assert.equal(ok.headers.get('location'), '/nontoxic/thank-you');
  const bad = await post({ ...valid, email: 'x' }, { json: false });
  assert.equal(bad.headers.get('location'), '/nontoxic/error');
});

test('sixth request from one address in 10 minutes is refused', async () => {
  for (let i = 0; i < 5; i++) assert.equal((await post(valid, { from: '198.51.100.7' })).status, 200);
  assert.equal((await post(valid, { from: '198.51.100.7' })).status, 429);
});
