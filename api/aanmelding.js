// Vercel Node-functie (ESM) voor het aanmeldformulier. Geen dependencies.
// Logt nooit persoonsgegevens: alleen gebeurtenis, statuscode en korte foutcode.
// Named exports (validate, createHandler, ...) zijn er voor de tests; Vercel gebruikt de default export.

const MAX_BODY_BYTES = 10 * 1024;
const RATE_LIMIT = { max: 5, windowMs: 10 * 60 * 1000, maxKeys: 5000 };
const SEND_TIMEOUT_MS = 8000;
const BREVO_URL = 'https://api.brevo.com/v3/smtp/email';

// ---------- helpers ----------

// Control characters (ook \n, \r, \t) weg uit enkelregelige velden.
const stripSingleLine = (s) =>
  s.replace(/[\u0000-\u001F\u007F-\u009F\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim();
// Meerregelig (bericht): alleen \n behouden; \r\n wordt \n.
const stripMultiLine = (s) =>
  s
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0009\u000B-\u001F\u007F-\u009F\u2028\u2029]/g, '')
    .trim();

export function bsnIsValid(bsn) {
  if (!/^\d{9}$/.test(bsn) || /^0+$/.test(bsn)) return false;
  const d = bsn.split('').map(Number);
  let sum = 0;
  for (let i = 0; i < 8; i++) sum += d[i] * (9 - i);
  sum -= d[8];
  return sum % 11 === 0;
}

function amsterdamToday(now) {
  // en-CA geeft YYYY-MM-DD
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Amsterdam' }).format(now);
}

function addMonths(isoDate, months) {
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + months, d)).toISOString().slice(0, 10);
}

function isRealDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const t = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === s;
}

const EMAIL_RE =
  /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,24}$/;

// ---------- validatie ----------

/** @returns {{ok:true, data:object} | {ok:false, fields:string[]}} */
export function validate(input, now = new Date()) {
  const fields = [];
  const raw = input && typeof input === 'object' && !Array.isArray(input) ? input : null;
  if (!raw) return { ok: false, fields: ['body'] };

  const data = {};
  const str = (name, { required, min = 0, max, multi = false }) => {
    const v = raw[name];
    if (v === undefined || v === null || v === '') {
      if (required) fields.push(name);
      return '';
    }
    if (typeof v !== 'string') {
      fields.push(name);
      return '';
    }
    const clean = multi ? stripMultiLine(v) : stripSingleLine(v);
    if (clean === '' ? required : clean.length < min || clean.length > max) {
      fields.push(name);
      return '';
    }
    return clean;
  };

  data.naam = str('naam', { required: true, min: 2, max: 100 });
  data.email = str('email', { required: true, min: 6, max: 254 });
  if (data.email && !EMAIL_RE.test(data.email)) fields.push('email');

  data.telefoon = str('telefoon', { required: true, min: 6, max: 20 });
  if (data.telefoon) {
    const digits = data.telefoon.replace(/\D/g, '').length;
    if (!/^\+?[0-9 ()-]+$/.test(data.telefoon) || digits < 8 || digits > 15) fields.push('telefoon');
  }

  data.due_date = str('due_date', { required: true, min: 10, max: 10 });
  if (data.due_date) {
    const today = amsterdamToday(now);
    if (!isRealDate(data.due_date) || data.due_date < today || data.due_date > addMonths(today, 12)) {
      fields.push('due_date');
    }
  }

  data.zorgverzekeraar = str('zorgverzekeraar', { max: 100 });
  data.plaats = str('plaats', { max: 100 });

  data.bsn = str('bsn', { max: 9 });
  if (data.bsn && !bsnIsValid(data.bsn)) fields.push('bsn');

  data.polisnummer = str('polisnummer', { max: 30 });
  if (data.polisnummer && !/^[A-Za-z0-9-]{1,30}$/.test(data.polisnummer)) fields.push('polisnummer');

  data.bericht = str('bericht', { max: 1000, multi: true });

  if (raw.consent !== true) fields.push('consent');

  const uniq = [...new Set(fields)];
  return uniq.length ? { ok: false, fields: uniq } : { ok: true, data };
}

// ---------- mail ----------

export function buildMail(d) {
  const lines = [
    'Nieuwe aanmelding via de website',
    '',
    `Naam: ${d.naam}`,
    `E-mail: ${d.email}`,
    `Telefoon: ${d.telefoon}`,
    `Uitgerekende datum: ${d.due_date}`,
    `Zorgverzekeraar: ${d.zorgverzekeraar || '-'}`,
    `Plaats: ${d.plaats || '-'}`,
    `BSN: ${d.bsn || '-'}`,
    `Polisnummer: ${d.polisnummer || '-'}`,
    '',
    'Bericht:',
    d.bericht || '-',
    '',
    'Toestemming gegeven: ja',
  ];
  return { subject: 'Nieuwe aanmelding via website', text: lines.join('\n') };
}

// Adapter: Brevo transactionele API (EU). Vervangbaar door een andere provider met dezelfde signatuur:
// ({fetchImpl, apiKey, from, to}) => async ({subject, text, replyTo}) => void (gooit bij fout).
export function createBrevoSender({ fetchImpl, apiKey, from, to }) {
  return async function send({ subject, text, replyTo }) {
    const safeName = replyTo.name.replace(/[<>",;]/g, '').slice(0, 100) || replyTo.email;
    const res = await fetchImpl(BREVO_URL, {
      method: 'POST',
      headers: { 'api-key': apiKey, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        sender: { email: from, name: "Mihri's Kraamzorg website" },
        to: [{ email: to }],
        replyTo: { email: replyTo.email, name: safeName },
        subject,
        textContent: text,
      }),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
    if (!res.ok) {
      const err = new Error('provider_status');
      err.code = `provider_${res.status}`;
      throw err;
    }
  };
}

// ---------- rate limit (in-memory, best-effort) ----------
// Beperking: op serverless heeft elke instance (en elke cold start) een eigen
// teller. Dit remt simpel misbruik, maar is geen harde garantie.
export function createRateLimiter({
  max = RATE_LIMIT.max,
  windowMs = RATE_LIMIT.windowMs,
  maxKeys = RATE_LIMIT.maxKeys,
} = {}) {
  const hits = new Map();
  // Geeft 0 als toegestaan, anders het aantal seconden tot de teller reset.
  return function limited(key, now = Date.now()) {
    if (hits.size > maxKeys) {
      for (const [k, v] of hits) if (v.reset <= now) hits.delete(k);
      if (hits.size > maxKeys) hits.clear();
    }
    let e = hits.get(key);
    if (!e || e.reset <= now) {
      e = { count: 0, reset: now + windowMs };
      hits.set(key, e);
    }
    e.count += 1;
    return e.count > max ? Math.max(1, Math.ceil((e.reset - now) / 1000)) : 0;
  };
}

// ---------- handler ----------

const defaultLog = (event, status, code) =>
  console.log(JSON.stringify({ event, status, ...(code ? { code } : {}) }));

async function readBody(req) {
  if (req.body !== undefined && req.body !== null) {
    if (Buffer.isBuffer(req.body)) return req.body;
    if (typeof req.body === 'string') return Buffer.from(req.body);
    return Buffer.from(JSON.stringify(req.body));
  }
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > MAX_BODY_BYTES) {
      const e = new Error('too_large');
      e.code = 'too_large';
      throw e;
    }
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}

// Vercel zet x-vercel-forwarded-for / x-real-ip zelf; niet door de client te vervalsen.
function clientKey(req) {
  const h = req.headers || {};
  const v = h['x-vercel-forwarded-for'] || h['x-real-ip'] || req.socket?.remoteAddress || 'onbekend';
  return String(v).split(',')[0].trim();
}

function sameOrigin(req) {
  const h = req.headers || {};
  if (h['sec-fetch-site'] && !['same-origin', 'none'].includes(h['sec-fetch-site'])) return false;
  if (h.origin) {
    try {
      return new URL(h.origin).host === h.host;
    } catch {
      return false;
    }
  }
  return true;
}

export function createHandler(deps = {}) {
  const limiter = deps.rateLimiter || createRateLimiter();
  const log = deps.log || defaultLog;
  const getEnv = deps.env || (() => process.env);
  const getFetch = deps.fetch || ((...a) => globalThis.fetch(...a));
  const getNow = deps.now || (() => new Date());
  const makeSender = deps.makeSender || createBrevoSender;

  return async function handler(req, res) {
    const reply = (status, body, event, code, extra = {}) => {
      res.statusCode = status;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      for (const [k, v] of Object.entries(extra)) res.setHeader(k, v);
      res.end(JSON.stringify(body));
      log(event, status, code);
    };
    const tooLarge = () => reply(413, { error: 'te_groot' }, 'aanmelding_geweigerd', 'too_large');

    if (req.method !== 'POST') {
      return reply(405, { error: 'methode_niet_toegestaan' }, 'aanmelding_geweigerd', 'method', { Allow: 'POST' });
    }
    if (!sameOrigin(req)) return reply(403, { error: 'niet_toegestaan' }, 'aanmelding_geweigerd', 'origin');

    const ct = String(req.headers?.['content-type'] || '').split(';')[0].trim().toLowerCase();
    if (ct !== 'application/json') return reply(415, { error: 'content_type' }, 'aanmelding_geweigerd', 'content_type');

    const declared = Number(req.headers?.['content-length']);
    if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return tooLarge();

    const wait = limiter(clientKey(req), getNow().getTime());
    if (wait) {
      return reply(429, { error: 'te_veel_aanvragen' }, 'aanmelding_geweigerd', 'rate_limit', {
        'Retry-After': String(wait),
      });
    }

    let parsed;
    try {
      const buf = await readBody(req);
      if (buf.length > MAX_BODY_BYTES) return tooLarge();
      parsed = JSON.parse(buf.toString('utf8'));
    } catch (e) {
      if (e?.code === 'too_large') return tooLarge();
      return reply(400, { error: 'validatie', fields: ['body'] }, 'aanmelding_geweigerd', 'json');
    }

    // Honeypot: doe alsof het gelukt is, verstuur niets.
    if (parsed && typeof parsed === 'object' && typeof parsed.website === 'string' && parsed.website !== '') {
      return reply(200, { ok: true }, 'aanmelding_honeypot', null);
    }
    if (parsed && typeof parsed === 'object' && parsed.website != null && typeof parsed.website !== 'string') {
      return reply(400, { error: 'validatie', fields: ['website'] }, 'aanmelding_geweigerd', 'validatie');
    }

    const v = validate(parsed, getNow());
    if (!v.ok) return reply(400, { error: 'validatie', fields: v.fields }, 'aanmelding_geweigerd', 'validatie');

    const { BREVO_API_KEY, MAIL_TO, MAIL_FROM } = getEnv();
    if (!BREVO_API_KEY || !MAIL_TO || !MAIL_FROM) {
      return reply(500, { error: 'configuratie' }, 'aanmelding_fout', 'env_ontbreekt');
    }

    try {
      const send = makeSender({ fetchImpl: getFetch(), apiKey: BREVO_API_KEY, from: MAIL_FROM, to: MAIL_TO });
      await send({ ...buildMail(v.data), replyTo: { email: v.data.email, name: v.data.naam } });
    } catch (e) {
      const code =
        typeof e?.code === 'string' && /^provider_\d{3}$/.test(e.code)
          ? e.code
          : e?.name === 'TimeoutError'
            ? 'timeout'
            : 'verzenden';
      return reply(502, { error: 'verzenden_mislukt' }, 'aanmelding_fout', code);
    }
    return reply(200, { ok: true }, 'aanmelding_verzonden', null);
  };
}

export default createHandler();
