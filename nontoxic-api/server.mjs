// Form handler for /nontoxic/customer: sends the form as an email through the Resend HTTP API.
// Runs inside the site container next to Caddy, which proxies POST /api/nontoxic here (Caddyfile, Dockerfile).
// No dependencies, only Node built-ins. Environment variables: see README.md in this folder.

import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';

const PORT = Number(process.env.NONTOXIC_API_PORT || 8081);
const API_KEY = process.env.RESEND_API_KEY || '';
const MAIL_FROM = process.env.MAIL_FROM || '';
const MAIL_TO = process.env.MAIL_TO || 'appointments@philgodlewski.live';
const API_BASE = (process.env.RESEND_API_BASE || 'https://api.resend.com').replace(/\/$/, '');
const RETRY_MS = Number(process.env.MAIL_RETRY_MS || 1000);

const MAX_BODY = 16 * 1024;
const PER_IP = { max: 5, windowMs: 10 * 60 * 1000 };
const GLOBAL = { max: 60, windowMs: 60 * 60 * 1000 };

const hits = new Map(); // ip -> [timestamps]
let globalHits = [];

function allow(ip, now) {
  for (const [key, list] of hits) {
    if (!list.some((t) => now - t < PER_IP.windowMs)) hits.delete(key);
  }
  const recent = (hits.get(ip) || []).filter((t) => now - t < PER_IP.windowMs);
  globalHits = globalHits.filter((t) => now - t < GLOBAL.windowMs);
  if (recent.length >= PER_IP.max || globalHits.length >= GLOBAL.max) return false;
  recent.push(now);
  globalHits.push(now);
  hits.set(ip, recent);
  return true;
}

const clientIp = (req) =>
  req.headers['cf-connecting-ip'] ||
  String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() ||
  req.socket.remoteAddress ||
  'unknown';

function sameSite(req) {
  try {
    return new URL(req.headers.origin || req.headers.referer).host === req.headers.host;
  } catch {
    return false;
  }
}

async function readBody(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw new Error('body too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

// Same rules as in src/scripts/nontoxic-form.js
function validate(form) {
  // single-line values only: control characters could forge extra lines in the email
  const clean = (key) => String(form.get(key) ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
  const name = clean('name');
  const phone = clean('phone');
  const email = clean('email');
  const digits = phone.replace(/\D/g, '').length;
  if (!name || name.length > 200) return { field: 'name' };
  if (phone.length > 40 || digits < 10 || digits > 15) return { field: 'phone' };
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { field: 'email' };
  return { name, phone, email };
}

async function deliver({ name, phone, email }) {
  const payload = JSON.stringify({
    from: MAIL_FROM,
    to: [MAIL_TO],
    reply_to: email,
    subject: `New customer request: ${name}`,
    text: [
      'A visitor filled in the customer form on philgodlewski.link/nontoxic.',
      '',
      `First and Last Name: ${name}`,
      `Telephone Number: ${phone}`,
      `Email Address: ${email}`,
      '',
      'They are waiting for a link, instructions, and a 15% off coupon.',
      'Reply to this email to write to them directly.',
    ].join('\n'),
  });
  const key = randomUUID(); // one key for all attempts, so a retry cannot send a second email
  for (let attempt = 1; ; attempt++) {
    let failure;
    try {
      const res = await fetch(`${API_BASE}/emails`, {
        method: 'POST',
        headers: { authorization: `Bearer ${API_KEY}`, 'content-type': 'application/json', 'idempotency-key': key },
        body: payload,
        signal: AbortSignal.timeout(8000),
      });
      if (res.ok) return;
      failure = new Error(`resend ${res.status}`);
      if (res.status < 500 && res.status !== 429) throw Object.assign(failure, { final: true });
    } catch (err) {
      failure = err;
    }
    if (failure.final || attempt === 3) throw failure;
    await new Promise((resolve) => setTimeout(resolve, RETRY_MS * attempt));
  }
}

async function handleForm(req, res) {
  const reply = (status, ok, field) => {
    if (String(req.headers.accept || '').includes('application/json')) {
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      res.end(JSON.stringify(field ? { ok, field } : { ok }));
    } else {
      // browser without JavaScript
      res.writeHead(303, { location: ok ? '/nontoxic/thank-you' : '/nontoxic/error', 'cache-control': 'no-store' });
      res.end();
    }
  };

  if (!sameSite(req)) return reply(403, false);

  let form;
  try {
    form = new URLSearchParams(await readBody(req));
  } catch {
    return reply(413, false);
  }

  // hidden field filled in = bot; it gets a success answer and nothing is sent
  if (form.get('hp_field')) {
    console.log('customer form: dropped as spam');
    return reply(200, true);
  }

  const data = validate(form);
  if (data.field) return reply(400, false, data.field);

  if (!allow(clientIp(req), Date.now())) {
    console.log('customer form: rate limited');
    return reply(429, false);
  }

  if (!API_KEY || !MAIL_FROM) {
    console.error('customer form: RESEND_API_KEY / MAIL_FROM not set, request NOT delivered');
    return reply(503, false);
  }

  try {
    await deliver(data);
    console.log('customer form: sent');
    return reply(200, true);
  } catch (err) {
    console.error(`customer form: delivery failed: ${err.message}`);
    return reply(502, false);
  }
}

const server = createServer((req, res) => {
  if (new URL(req.url || '/', 'http://localhost').pathname !== '/api/nontoxic') {
    res.writeHead(404);
    res.end();
  } else if (req.method !== 'POST') {
    res.writeHead(405, { allow: 'POST' });
    res.end();
  } else {
    handleForm(req, res).catch((err) => {
      console.error(`customer form: ${err.message}`);
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  }
});

// loopback only: the outside world reaches it through Caddy
server.listen(PORT, '127.0.0.1', () => console.log(`customer form: listening on :${PORT}`));

for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => server.close(() => process.exit(0)));
}
