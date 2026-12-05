'use strict';
/*
 * Live program guide (EPG). Streams public XMLTV feeds per country, keeps only the programmes around "now"
 * in memory, and answers "now / next" lookups. Feeds load in the background so requests never block on
 * a large download; callers get `pending: true` and retry until the feed is ready.
 */
const zlib = require('zlib');
const { Readable } = require('stream');

const UA = 'LegionFreeTv/2.0 (+epg)';
const TTL_MS = 30 * 60e3;
const FAIL_COOLDOWN_MS = 20 * 60e3;
const WINDOW_BEHIND = 30 * 60e3;
const WINDOW_AHEAD = 8 * 3600e3;
const MAX_FEED_BYTES = 200e6;
const MAX_PARALLEL = 2;
const MAX_FEEDS = 60;

// Per-country XMLTV sources, tried in order. {cc} is the upper/lower-cased ISO code.
const SOURCES = [
  { url: (cc) => `https://epg.kanya.io/${cc.toLowerCase()}/guide.xml.gz`, timeout: 60e3 },
  { url: (cc) => `https://epg.pw/xmltv/epg_${cc}.xml`, timeout: 240e3 },
];

const feeds = new Map(); // cc -> {state: 'loading'|'ready'|'failed', at, data, label}
const queue = [];
let running = 0;

function normalizeKey(name) {
  return String(name)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\b(hd|fhd|uhd|4k|sd|tv|channel|live)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const ENT = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'", '&#39;': "'" };
const decode = (t) => t.replace(/&(?:amp|lt|gt|quot|apos|#39);/g, (m) => ENT[m]).replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n));

function parseTime(raw) {
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(?:\s*([+-])(\d{2})(\d{2}))?/.exec(raw.trim());
  if (!m) return 0;
  let ms = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
  if (m[7]) ms -= (m[7] === '-' ? -1 : 1) * (+m[8] * 60 + +m[9]) * 60e3;
  return ms;
}

const push = (map, key, item) => {
  const list = map.get(key);
  if (list) list.push(item);
  else map.set(key, [item]);
};

// Streams XMLTV text and collects programmes that overlap the [now-30m, now+8h] window.
async function parseStream(stream, label) {
  const now = Date.now();
  const lo = now - WINDOW_BEHIND;
  const hi = now + WINDOW_AHEAD;
  const names = new Map(); // xmltv channel id -> normalized display names
  const byId = new Map();
  const byName = new Map();
  const re = /<(channel|programme)\b([^>]*?)(?:\/>|>([\s\S]*?)<\/\1>)/g;
  const dec = new TextDecoder();
  let buf = '';
  let bytes = 0;

  const handle = (kind, attrs, body) => {
    if (kind === 'channel') {
      const id = /\bid="([^"]*)"/.exec(attrs)?.[1];
      if (!id || !body) return;
      const list = [];
      for (const m of body.matchAll(/<display-name[^>]*>([\s\S]*?)<\/display-name>/g)) {
        const k = normalizeKey(decode(m[1]));
        if (k) list.push(k);
      }
      if (list.length) names.set(decode(id), list);
      return;
    }
    const sRaw = /\bstart="([^"]+)"/.exec(attrs)?.[1];
    const eRaw = /\bstop="([^"]+)"/.exec(attrs)?.[1];
    const cid = /\bchannel="([^"]+)"/.exec(attrs)?.[1];
    if (!sRaw || !eRaw || !cid || !body) return;
    const start = parseTime(sRaw);
    const stop = parseTime(eRaw);
    if (!start || !stop || stop <= lo || start >= hi) return;
    const t = /<title[^>]*>([\s\S]*?)<\/title>/.exec(body)?.[1];
    const title = t && decode(t).trim();
    if (!title) return;
    const d = /<desc[^>]*>([\s\S]*?)<\/desc>/.exec(body)?.[1];
    const item = { title, start, stop };
    if (d) item.desc = decode(d).trim().slice(0, 220);
    const id = decode(cid);
    push(byId, id.split('@')[0].toLowerCase(), item);
    for (const k of names.get(id) || []) push(byName, k, item);
  };

  for await (const chunk of stream) {
    bytes += chunk.length;
    if (bytes > MAX_FEED_BYTES) throw new Error('feed too large');
    buf += dec.decode(chunk, { stream: true });
    let last = 0;
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(buf))) {
      handle(m[1], m[2], m[3]);
      last = re.lastIndex;
    }
    buf = buf.slice(last);
    if (buf.length > 4e6) buf = buf.slice(-1e6); // not XMLTV-shaped; avoid unbounded growth
  }
  for (const map of [byId, byName]) for (const l of map.values()) l.sort((a, b) => a.start - b.start);
  return { byId, byName, label, programmes: [...byId.values()].reduce((n, l) => n + l.length, 0) };
}

async function fetchFeed(cc) {
  let lastErr = new Error('no source');
  for (const src of SOURCES) {
    const url = src.url(cc);
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(src.timeout) });
      if (!res.ok) {
        lastErr = new Error(`${new URL(url).host} HTTP ${res.status}`);
        continue;
      }
      let stream = Readable.fromWeb(res.body);
      if (/\.gz$/i.test(url) || /gzip/i.test(res.headers.get('content-type') || '')) stream = stream.pipe(zlib.createGunzip());
      const data = await parseStream(stream, `${cc} program guide`);
      if (data.programmes) return data;
      lastErr = new Error(`${new URL(url).host}: no current programmes`);
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr;
}

function pump() {
  while (running < MAX_PARALLEL && queue.length) {
    const cc = queue.shift();
    running++;
    const prev = feeds.get(cc);
    fetchFeed(cc)
      .then((data) => feeds.set(cc, { state: 'ready', at: Date.now(), data }))
      .catch((e) => {
        console.warn(`[epg] ${cc}: ${e.message}`);
        feeds.set(cc, { state: 'failed', at: Date.now(), data: prev?.data });
      })
      .finally(() => {
        running--;
        pump();
      });
  }
}

function ensure(cc) {
  const f = feeds.get(cc);
  const age = f ? Date.now() - f.at : Infinity;
  if (f?.state === 'loading') return;
  if (f?.state === 'ready' && age < TTL_MS) return;
  if (f?.state === 'failed' && age < FAIL_COOLDOWN_MS) return;
  if (!f && feeds.size >= MAX_FEEDS) return;
  feeds.set(cc, { state: 'loading', at: Date.now(), data: f?.data });
  queue.push(cc);
  pump();
}

function pickNowNext(items, nowMs, source) {
  if (!items || !items.length) return null;
  let now = null;
  let next = null;
  for (const it of items) {
    if (it.start <= nowMs && it.stop > nowMs) now = it;
    else if (it.start > nowMs) {
      next = it;
      break;
    }
  }
  return now || next ? { now, next, source } : null;
}

// channels: [{i, n, c}] where i is the iptv-org channel id, n the name, c the country code.
function lookupBatch(channels) {
  const nowMs = Date.now();
  const wanted = new Set();
  for (const ch of channels) if (/^[A-Z]{2}$/.test(ch.c)) wanted.add(ch.c);
  for (const cc of wanted) ensure(cc === 'UK' ? 'GB' : cc);

  const programs = {};
  let pending = false;
  for (const cc of wanted) if (feeds.get(cc === 'UK' ? 'GB' : cc)?.state === 'loading') pending = true;

  const ready = [...feeds.values()].filter((f) => f.data);
  for (const ch of channels) {
    const own = feeds.get(ch.c === 'UK' ? 'GB' : ch.c);
    const order = own?.data ? [own, ...ready.filter((f) => f !== own)] : ready;
    const id = ch.i.toLowerCase();
    const key = normalizeKey(ch.n);
    let hit = null;
    for (const f of order) {
      hit = pickNowNext(f.data.byId.get(id), nowMs, f.data.label);
      if (hit) break;
    }
    // Name matches are only trusted inside the channel's own country feed to avoid cross-country mix-ups.
    if (!hit && key && own?.data) hit = pickNowNext(own.data.byName.get(key), nowMs, own.data.label);
    if (hit) programs[ch.i] = hit;
  }
  return { programs, pending };
}

module.exports = { lookupBatch, normalizeKey };
