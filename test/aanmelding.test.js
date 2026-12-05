import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { validate, bsnIsValid, createHandler, createRateLimiter } from '../api/aanmelding.js';

const NOW = new Date('2026-12-05T10:00:00Z');
const VALID_BSN = '111222333';
const base = (o = {}) => ({
  naam: 'Test Persoon',
  email: 'test@example.nl',
  telefoon: '06 12345678',
  due_date: '2027-03-01',
  zorgverzekeraar: 'Testverzekeraar',
  plaats: 'Teststad',
  bsn: '',
  polisnummer: '',
  bericht: '',
  consent: true,
  website: '',
  ...o,
});
const bad = (o) => validate(base(o), NOW);
const failsOn = (o, f) => {
  const r = bad(o);
  assert.equal(r.ok, false);
  assert.ok(r.fields.includes(f), `${f} in ${r.fields}`);
};

// ---- validatie ----
test('geldige aanvraag zonder optionele velden', () => assert.equal(bad({}).ok, true));
test('geldige aanvraag met bsn, polis, bericht', () =>
  assert.equal(bad({ bsn: VALID_BSN, polisnummer: 'AB-123456', bericht: 'Hallo\nwereld' }).ok, true));
test('verplichte velden', () => {
  for (const f of ['naam', 'email', 'telefoon', 'due_date']) failsOn({ [f]: '' }, f);
  for (const f of ['naam', 'email', 'telefoon', 'due_date']) failsOn({ [f]: undefined }, f);
});
test('types: niet-strings worden geweigerd', () => {
  failsOn({ naam: 5 }, 'naam');
  failsOn({ email: ['a@b.nl'] }, 'email');
  failsOn({ bsn: 111222333 }, 'bsn');
  assert.equal(validate('x', NOW).ok, false);
  assert.equal(validate([], NOW).ok, false);
  assert.equal(validate(null, NOW).ok, false);
});
test('naam grenzen', () => {
  failsOn({ naam: 'A' }, 'naam');
  assert.equal(bad({ naam: 'Ab' }).ok, true);
  assert.equal(bad({ naam: 'a'.repeat(100) }).ok, true);
  failsOn({ naam: 'a'.repeat(101) }, 'naam');
});
test('e-mailformaat', () => {
  for (const e of ['x', 'a@b', 'a@@b.nl', 'a b@c.nl', 'a@b.nl\nBcc: x@y.nl', '@b.nl', 'a@b.n']) failsOn({ email: e }, 'email');
  assert.equal(bad({ email: 'voor.naam+tag@sub.example.nl' }).ok, true);
  failsOn({ email: `${'a'.repeat(250)}@b.nl` }, 'email');
});
test('telefoon', () => {
  for (const t of ['abc12345', '12345', '06-1234<script>', '1'.repeat(21), '+31 6 1234 5678 99999']) failsOn({ telefoon: t }, 'telefoon');
  for (const t of ['0612345678', '+31 6 12345678', '(010) 123-4567']) assert.equal(bad({ telefoon: t }).ok, true);
});
test('datum: verleden, vandaag, ver weg, ongeldig', () => {
  failsOn({ due_date: '2026-12-04' }, 'due_date');
  assert.equal(bad({ due_date: '2026-12-05' }).ok, true);
  assert.equal(bad({ due_date: '2027-12-05' }).ok, true);
  failsOn({ due_date: '2027-12-06' }, 'due_date');
  failsOn({ due_date: '2027-02-30' }, 'due_date');
  failsOn({ due_date: '05-12-2027' }, 'due_date');
  failsOn({ due_date: 'morgen' }, 'due_date');
});
test('elfproef bsn', () => {
  for (const b of [VALID_BSN, '123456782', '999999990']) assert.equal(bsnIsValid(b), true, b);
  for (const b of ['111222334', '123456789', '000000000', '12345678', '1234567890', '12345678a']) assert.equal(bsnIsValid(b), false, b);
  failsOn({ bsn: '111222334' }, 'bsn');
  failsOn({ bsn: '12345678' }, 'bsn');
  failsOn({ bsn: '1112 22333' }, 'bsn');
  assert.equal(bad({ bsn: '' }).ok, true);
});
test('polisnummer', () => {
  assert.equal(bad({ polisnummer: 'a'.repeat(30) }).ok, true);
  failsOn({ polisnummer: 'a'.repeat(31) }, 'polisnummer');
  failsOn({ polisnummer: 'AB 123' }, 'polisnummer');
  failsOn({ polisnummer: 'AB_12;' }, 'polisnummer');
});
test('bericht en overige lengtes', () => {
  assert.equal(bad({ bericht: 'x'.repeat(1000) }).ok, true);
  failsOn({ bericht: 'x'.repeat(1001) }, 'bericht');
  failsOn({ plaats: 'x'.repeat(101) }, 'plaats');
  failsOn({ zorgverzekeraar: 'x'.repeat(101) }, 'zorgverzekeraar');
});
test('consent moet true zijn', () => {
  for (const c of [false, 'true', 1, undefined, null]) failsOn({ consent: c }, 'consent');
});
test('control characters worden gestript (header-injectie)', () => {
  const r = bad({ naam: 'Jan\r\nBcc: evil@x.nl\u0000', bericht: 'a\r\nb\u0007c' });
  assert.equal(r.ok, true);
  assert.ok(!/[\r\n\u0000]/.test(r.data.naam));
  assert.equal(r.data.bericht, 'a\nbc');
});

// ---- handler-hulpen ----
function mkReq({ method = 'POST', body, headers = {}, raw } = {}) {
  const payload = raw ?? (body === undefined ? '' : typeof body === 'string' ? body : JSON.stringify(body));
  const req = Readable.from([Buffer.from(payload)]);
  req.method = method;
  req.headers = { 'content-type': 'application/json', host: 'site.nl', 'x-real-ip': '1.1.1.1', ...headers };
  return req;
}
function mkRes() {
  const res = { headers: {}, statusCode: 0, body: '' };
  res.setHeader = (k, v) => (res.headers[k] = v);
  res.end = (b) => (res.body = b);
  res.json = () => JSON.parse(res.body);
  return res;
}
const ENV = { BREVO_API_KEY: 'sleutel-geheim-123', MAIL_TO: 'inbox@example.nl', MAIL_FROM: 'noreply@example.nl' };
function setup(over = {}) {
  const logs = [];
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url, init });
    return { ok: true, status: 201 };
  };
  const handler = createHandler({ fetch: () => over.fetch || fetch, env: () => over.env || ENV, now: () => NOW, log: (...a) => logs.push(a), ...over.deps });
  return { handler, logs, calls };
}
const run = async (h, opts) => {
  const res = mkRes();
  await h(mkReq(opts), res);
  return res;
};

// ---- methode / content-type / grootte ----
test('alleen POST (405 + Allow)', async () => {
  const { handler } = setup();
  for (const m of ['GET', 'PUT', 'DELETE', 'OPTIONS']) {
    const r = await run(handler, { method: m });
    assert.equal(r.statusCode, 405);
    assert.equal(r.headers.Allow, 'POST');
  }
});
test('alleen application/json', async () => {
  const { handler } = setup();
  assert.equal((await run(handler, { body: base(), headers: { 'content-type': 'text/plain' } })).statusCode, 415);
  assert.equal((await run(handler, { body: base(), headers: { 'content-type': 'application/x-www-form-urlencoded' } })).statusCode, 415);
  assert.equal((await run(handler, { body: base(), headers: { 'content-type': 'application/json; charset=utf-8' } })).statusCode, 200);
});
test('body te groot: via content-length en via stream', async () => {
  const { handler } = setup();
  assert.equal((await run(handler, { body: base(), headers: { 'content-length': '20000' } })).statusCode, 413);
  assert.equal((await run(handler, { raw: JSON.stringify(base({ bericht: 'x'.repeat(11000) })) })).statusCode, 413);
});
test('ongeldige JSON -> 400', async () => {
  const { handler } = setup();
  const r = await run(handler, { raw: '{niet json' });
  assert.equal(r.statusCode, 400);
  assert.equal(r.json().error, 'validatie');
});
test('geen CORS-headers; andere origin geweigerd', async () => {
  const { handler } = setup();
  const ok = await run(handler, { body: base(), headers: { origin: 'https://site.nl' } });
  assert.equal(ok.statusCode, 200);
  assert.equal(ok.headers['Access-Control-Allow-Origin'], undefined);
  assert.equal((await run(handler, { body: base(), headers: { origin: 'https://evil.example' } })).statusCode, 403);
  assert.equal((await run(handler, { body: base(), headers: { 'sec-fetch-site': 'cross-site' } })).statusCode, 403);
});
test('validatiefout geeft 400 met fields', async () => {
  const { handler, calls } = setup();
  const r = await run(handler, { body: base({ email: 'x', consent: false }) });
  assert.equal(r.statusCode, 400);
  assert.deepEqual(r.json(), { error: 'validatie', fields: ['email', 'consent'] });
  assert.equal(calls.length, 0);
});

// ---- honeypot ----
test('honeypot gevuld: 200 maar niets verstuurd', async () => {
  const { handler, calls } = setup();
  const r = await run(handler, { body: base({ website: 'http://spam.example' }) });
  assert.equal(r.statusCode, 200);
  assert.deepEqual(r.json(), { ok: true });
  assert.equal(calls.length, 0);
});

// ---- rate limit ----
test('rate limit: 6e aanvraag per IP geeft 429; ander IP niet', async () => {
  const { handler } = setup();
  for (let i = 0; i < 5; i++) assert.equal((await run(handler, { body: base() })).statusCode, 200);
  const r = await run(handler, { body: base() });
  assert.equal(r.statusCode, 429);
  assert.ok(Number(r.headers['Retry-After']) > 0);
  assert.equal((await run(handler, { body: base(), headers: { 'x-real-ip': '2.2.2.2' } })).statusCode, 200);
});
test('rate limiter: venster loopt af, map blijft begrensd', () => {
  const l = createRateLimiter({ max: 2, windowMs: 1000, maxKeys: 3 });
  assert.equal(l('a', 0), 0);
  assert.equal(l('a', 1), 0);
  assert.ok(l('a', 2) > 0);
  assert.equal(l('a', 1500), 0);
  for (let i = 0; i < 20; i++) l(`k${i}`, 1500);
});

// ---- verzenden ----
test('verzenden: juiste Brevo-aanroep, BSN niet in logs', async () => {
  const { handler, logs, calls } = setup();
  const r = await run(handler, { body: base({ bsn: VALID_BSN, polisnummer: 'AB-99', bericht: 'Hoi', naam: 'Jan <b>"x"</b>' }) });
  assert.equal(r.statusCode, 200);
  assert.equal(calls.length, 1);
  const { url, init } = calls[0];
  assert.equal(url, 'https://api.brevo.com/v3/smtp/email');
  assert.equal(init.method, 'POST');
  assert.equal(init.headers['api-key'], ENV.BREVO_API_KEY);
  const b = JSON.parse(init.body);
  assert.equal(b.sender.email, ENV.MAIL_FROM);
  assert.deepEqual(b.to, [{ email: ENV.MAIL_TO }]);
  assert.equal(b.replyTo.email, 'test@example.nl');
  assert.ok(!/[<>"]/.test(b.replyTo.name));
  assert.equal(b.subject, 'Nieuwe aanmelding via website');
  assert.ok(b.textContent.includes(`BSN: ${VALID_BSN}`));
  assert.ok(b.textContent.includes('Polisnummer: AB-99'));
  assert.ok(!('htmlContent' in b));
  const logText = JSON.stringify(logs);
  for (const secret of [VALID_BSN, 'test@example.nl', '06 12345678', 'Test Persoon', 'Hoi', ENV.BREVO_API_KEY]) {
    assert.ok(!logText.includes(secret), `lek: ${secret}`);
  }
  assert.deepEqual(logs, [['aanmelding_verzonden', 200, null]]);
});
test('console-uitvoer bevat geen persoonsgegevens (default logger)', async () => {
  const out = [];
  const orig = console.log;
  console.log = (...a) => out.push(a.join(' '));
  try {
    const handler = createHandler({ fetch: () => async () => ({ ok: false, status: 500 }), env: () => ENV, now: () => NOW });
    const r = await run(handler, { body: base({ bsn: VALID_BSN }) });
    assert.equal(r.statusCode, 502);
  } finally {
    console.log = orig;
  }
  assert.ok(out.length === 1 && !out[0].includes(VALID_BSN) && !out[0].includes('example.nl'));
});
test('provider-fout: 502 generiek, zonder details', async () => {
  const { handler, logs } = setup({ fetch: async () => ({ ok: false, status: 401, text: async () => 'geheim detail' }) });
  const r = await run(handler, { body: base({ bsn: VALID_BSN }) });
  assert.equal(r.statusCode, 502);
  assert.deepEqual(r.json(), { error: 'verzenden_mislukt' });
  assert.deepEqual(logs, [['aanmelding_fout', 502, 'provider_401']]);
});
test('netwerkfout of timeout: 502', async () => {
  const boom = async () => {
    throw new Error(`ECONNRESET ${VALID_BSN}`);
  };
  const { handler, logs } = setup({ fetch: boom });
  const r = await run(handler, { body: base({ bsn: VALID_BSN }) });
  assert.equal(r.statusCode, 502);
  assert.ok(!r.body.includes('ECONNRESET'));
  assert.ok(!JSON.stringify(logs).includes(VALID_BSN));
});
test('ontbrekende env: 500 generiek, één logregel zonder waarden', async () => {
  for (const k of Object.keys(ENV)) {
    const { handler, logs, calls } = setup({ env: { ...ENV, [k]: '' } });
    const r = await run(handler, { body: base() });
    assert.equal(r.statusCode, 500);
    assert.deepEqual(r.json(), { error: 'configuratie' });
    assert.equal(logs.length, 1);
    assert.deepEqual(logs[0], ['aanmelding_fout', 500, 'env_ontbreekt']);
    assert.equal(calls.length, 0);
  }
});
test('Vercel-stijl voorgeparste req.body (object) werkt', async () => {
  const { handler, calls } = setup();
  const req = mkReq({ body: base() });
  req.body = base();
  const res = mkRes();
  await handler(req, res);
  assert.equal(res.statusCode, 200);
  assert.equal(calls.length, 1);
});
