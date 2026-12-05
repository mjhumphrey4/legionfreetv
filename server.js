'use strict';
// dns.lookup runs on libuv's threadpool (4 threads by default); the stream tester needs far more parallel lookups.
if (!process.env.UV_THREADPOOL_SIZE) process.env.UV_THREADPOOL_SIZE = '64';
/*
 * LegionFreeTv server — zero runtime dependencies.
 *  - Builds a compact channel/stream dataset from the iptv-org API and refreshes it periodically.
 *  - Tests every stream from this machine's connection and records ok / restricted / dead (plus the country tested from).
 *  - Learns per-country playability from viewer reports (/api/reach, /api/report) and serves the live program guide (epg.js).
 *  - Serves the built frontend (dist/) with in-memory brotli/gzip.
 *  - Offers a signed HLS pass-through proxy so streams that lack CORS headers or are plain
 *    http (mixed content) still play. It is NOT an open proxy: only known stream URLs and
 *    URLs found inside their playlists (HMAC-signed) can be fetched, and private IPs are blocked.
 */
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const dns = require('dns');
const net = require('net');
const crypto = require('crypto');
const { pipeline } = require('stream');
const epg = require('./epg');

const PORT = +process.env.PORT || 3000;
const WEB_ROOT = process.env.WEB_ROOT || ''; // production: Nginx serves this dir; Node only proxies + refreshes data
const HOST = process.env.HOST || (WEB_ROOT ? '127.0.0.1' : '0.0.0.0');
const PROXY_ENABLED = process.env.PROXY !== 'off';
const MAX_PROXY_CONNS = +process.env.MAX_PROXY_CONNS || 500;
const REFRESH_MS = (+process.env.REFRESH_HOURS || 3) * 3600e3;
const API = process.env.IPTV_API || 'https://iptv-org.github.io/api';
const SECRET = process.env.SECRET || crypto.randomBytes(32).toString('hex');
const PUBLIC_DIR = process.env.STATIC_DIR || path.join(__dirname, 'dist'); // output of `npm run build`
const DATA_DIR = process.env.DATA_DIR || __dirname;
const CACHE_FILE = path.join(DATA_DIR, '.data-cache.json');
const HEALTH_FILE = path.join(DATA_DIR, '.health-cache.json');
const REACH_FILE = path.join(DATA_DIR, '.reach-cache.json');
const PROBE = process.env.PROBE !== 'off'; // test every stream from THIS machine's connection and rank accordingly
const PROBE_CONC = +process.env.PROBE_CONCURRENCY || 96;
const CONFIRM_CONC = +process.env.CONFIRM_CONCURRENCY || 32;
let PC = (process.env.PROBE_COUNTRY || '').toUpperCase(); // country this server tests from (auto-detected when empty)

// ---------------------------------------------------------------- dataset
let STREAMS = Object.create(null); // sid -> {url, ua, ref}; sid is a stable hash so ids survive list refreshes
let dataPayload = null; // {json, br, gz, etag}

const num = (q) => parseInt(q, 10) || 0;
const getJSON = async (name) => {
  const r = await fetch(`${API}/${name}.json`, { signal: AbortSignal.timeout(90e3) });
  if (!r.ok) throw new Error(`${name}: HTTP ${r.status}`);
  return r.json();
};

function build(channels, streams, logos, categories, countries) {
  const catIds = new Set(categories.map((c) => c.id));
  const chMap = new Map();
  for (const c of channels) {
    if (c.is_nsfw || c.closed || c.categories.includes('xxx')) continue;
    chMap.set(c.id, c);
  }
  const logoMap = new Map();
  for (const l of logos) {
    if (!l.channel || !l.url) continue;
    const cur = logoMap.get(l.channel);
    const score = (x) => (x.feed ? 0 : 2) + (/svg|png/i.test(x.format || '') ? 1 : 0);
    if (!cur || score(l) > score(cur)) logoMap.set(l.channel, l);
  }

  const S = Object.create(null);
  const out = new Map();
  for (const s of streams) {
    if (!/^https?:\/\//i.test(s.url) || !/m3u8/i.test(s.url) || /youtube\.com|youtu\.be/i.test(s.url)) continue;
    let ch = null;
    if (s.channel) {
      ch = chMap.get(s.channel);
      if (!ch) continue;
    }
    const sid = crypto.createHash('sha1').update(`${s.url}\n${s.user_agent || ''}\n${s.referrer || ''}`).digest('base64url').slice(0, 10);
    S[sid] = { url: s.url, ua: s.user_agent || '', ref: s.referrer || '' };
    const needsProxy = !!(s.user_agent || s.referrer);
    const geo = (s.labels || []).includes('Geo-blocked');
    const entry = { sid, q: num(s.quality), url: needsProxy ? '' : s.url, https: /^https:/i.test(s.url), geo };
    const key = ch ? ch.id : 'u' + sid;
    let o = out.get(key);
    if (!o) {
      const logo = ch && logoMap.get(ch.id);
      o = {
        i: key,
        n: ch ? ch.name : s.title || 'Unknown',
        c: ch ? ch.country || '' : '',
        g: ch ? ch.categories.filter((x) => catIds.has(x)) : [],
        l: logo ? logo.url : '',
        x: ch ? [ch.network, ...(ch.alt_names || [])].filter(Boolean).join(' | ') : '',
        q: 0,
        e: [],
      };
      out.set(key, o);
    }
    o.e.push(entry);
  }

  const list = [];
  for (const o of out.values()) {
    o.e.sort((a, b) => a.geo - b.geo || b.https - a.https || b.q - a.q);
    o.q = Math.max(...o.e.map((e) => e.q));
    o.s = o.e.map((e) => [e.sid, e.q, e.url, e.geo ? 1 : 0]);
    delete o.e;
    if (!o.x) delete o.x;
    list.push(o);
  }
  return {
    streams: S,
    base: {
      v: Date.now(),
      proxy: PROXY_ENABLED,
      cats: categories.map((c) => ({ id: c.id, name: c.name })).filter((c) => c.id !== 'xxx'),
      countries: countries.map((c) => ({ code: c.code, name: c.name, flag: c.flag })),
      ch: list,
    },
  };
}

// Writes data.json (+ .gz/.br for Nginx gzip_static/brotli_static) atomically into WEB_ROOT/api.
async function writeWebData(json, br, gz) {
  try {
    const dir = path.join(WEB_ROOT, 'api');
    await fs.promises.mkdir(dir, { recursive: true });
    for (const [name, buf] of [['data.json.gz', gz], ['data.json.br', br], ['data.json', json]]) {
      const tmp = path.join(dir, `.${name}.tmp`);
      await fs.promises.writeFile(tmp, buf, { mode: 0o644 });
      await fs.promises.rename(tmp, path.join(dir, name));
    }
  } catch (e) {
    console.error('[data] cannot write to WEB_ROOT/api:', e.message);
  }
}

async function publish(streams, data) {
  const json = Buffer.from(JSON.stringify(data));
  const [br, gz] = await Promise.all([
    new Promise((res, rej) =>
      zlib.brotliCompress(json, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 8 } }, (e, b) => (e ? rej(e) : res(b)))
    ),
    new Promise((res, rej) => zlib.gzip(json, { level: 9 }, (e, b) => (e ? rej(e) : res(b)))),
  ]);
  STREAMS = streams;
  if (WEB_ROOT) await writeWebData(json, br, gz);
  dataPayload = { json, br, gz, etag: '"' + crypto.createHash('sha1').update(json).digest('base64url') + '"' };
  console.log(`[data] ${data.ch.length} channels, ${Object.keys(streams).length} streams, ${(br.length / 1024) | 0} KB br`);
}

let BASE = null; // unfiltered channel list; health data is applied on top of it
let H = Object.create(null); // sid -> [state, timestamp]; state: 1 ok, 2 restricted (401/403/451), -1 dead
try {
  const saved = JSON.parse(fs.readFileSync(HEALTH_FILE, 'utf8'));
  Object.assign(H, saved.h || {});
  if (!PC && saved.pc) PC = saved.pc;
} catch {}

// Nothing is dropped: streams are only ranked. verified (1) > untested (0) > restricted (2) > dead (-1).
// The browser re-ranks per viewer country (see src/data/reach.ts) because restricted/dead is relative to where we probe from.
const RANK = { 1: 0, 0: 1, 2: 2, '-1': 3 };
function apply(base) {
  const ch = [];
  for (const c of base.ch) {
    const s = c.s.map(([sid, q, url, geo]) => [sid, q, url, H[sid] ? H[sid][0] : 0, geo || 0]);
    s.sort((a, b) => RANK[a[3]] - RANK[b[3]]); // stable: keeps the geo/https/quality order within a class
    ch.push({ ...c, s, q: Math.max(...s.map((x) => x[1])) });
  }
  return { ...base, pc: PC, ch };
}

async function refreshData() {
  const [channels, streams, logos, categories, countries] = await Promise.all(
    ['channels', 'streams', 'logos', 'categories', 'countries'].map(getJSON)
  );
  const { streams: S, base } = build(channels, streams, logos, categories, countries);
  BASE = base;
  await publish(S, apply(base));
  fs.writeFile(CACHE_FILE, JSON.stringify({ streams: S, base }), () => {});
  runProbe();
}

async function initData() {
  try {
    const c = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8'));
    BASE = c.base;
    BASE.proxy = PROXY_ENABLED;
    await publish(c.streams, apply(BASE));
    runProbe();
    if (Date.now() - BASE.v > REFRESH_MS) refreshLoop(0);
    else setTimeout(() => refreshLoop(0), REFRESH_MS - (Date.now() - BASE.v)).unref();
    return;
  } catch {}
  refreshLoop(0);
}

// ---------------------------------------------------------------- stream health probe
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function readHead(url, meta, range, max) {
  const { res: r, url: finalUrl } = await upstream(url, { ua: meta.ua, ref: meta.ref, range });
  if (r.statusCode >= 400) {
    r.resume();
    throw Object.assign(new Error('status ' + r.statusCode), { status: r.statusCode });
  }
  const chunks = [];
  let n = 0;
  for await (const c of r) {
    chunks.push(c);
    n += c.length;
    if (n >= max) break; // breaking out destroys the response
  }
  return { buf: Buffer.concat(chunks), url: finalUrl };
}

function firstUri(text, tag) {
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].startsWith(tag)) continue;
    for (let j = i + 1; j < lines.length; j++) {
      const l = lines[j].trim();
      if (l && !l.startsWith('#')) return l;
    }
  }
  return null;
}

// Fetches playlist -> first variant playlist -> first bytes of the first segment.
async function probe(sid, limit = 12e3) {
  const meta = STREAMS[sid];
  let timer;
  const run = async () => {
    let { buf, url } = await readHead(meta.url, meta, null, 262144);
    let text = buf.toString('utf8');
    if (!text.trimStart().startsWith('#EXTM3U')) return -1;
    if (text.includes('#EXT-X-STREAM-INF')) {
      const v = firstUri(text, '#EXT-X-STREAM-INF');
      if (!v) return -1;
      ({ buf, url } = await readHead(new URL(v, url).href, meta, null, 262144));
      text = buf.toString('utf8');
      if (!text.trimStart().startsWith('#EXTM3U')) return -1;
    }
    const seg = firstUri(text, '#EXTINF');
    if (!seg) return -1;
    const { buf: b } = await readHead(new URL(seg, url).href, meta, 'bytes=0-1023', 188);
    return b.length ? 1 : -1;
  };
  try {
    return await Promise.race([run(), new Promise((r) => (timer = setTimeout(() => r(-1), limit)))]);
  } catch (e) {
    return [401, 403, 451].includes(e.status) ? 2 : -1;
  } finally {
    clearTimeout(timer);
  }
}

let probing = false;
let flushing = false;
const probeStat = { total: 0, done: 0 };
async function flush() {
  if (flushing || !BASE) return;
  flushing = true;
  try {
    await publish(STREAMS, apply(BASE));
    const live = {};
    for (const k in STREAMS) if (H[k]) live[k] = H[k];
    fs.writeFile(HEALTH_FILE, JSON.stringify({ pc: PC, h: live }), () => {});
  } finally {
    flushing = false;
  }
}

// Results are relative to where we test from, so remember that country (and discard results measured elsewhere).
async function detectProbeCountry() {
  if (process.env.PROBE_COUNTRY) return;
  try {
    const r = await fetch('https://api.country.is/', { signal: AbortSignal.timeout(6000) });
    const c = r.ok ? String((await r.json()).country || '').toUpperCase() : '';
    if (!/^[A-Z]{2}$/.test(c)) return;
    const next = c === 'GB' ? 'UK' : c;
    if (PC && PC !== next) {
      console.log(`[probe] country changed ${PC} -> ${next}; discarding old results`);
      H = Object.create(null);
    }
    PC = next;
  } catch {}
}

async function runProbe() {
  if (!PROBE || probing) return;
  probing = true;
  await detectProbeCountry();
  const ttl = REFRESH_MS * 0.8;
  // H entries: [state, timestamp, confirmed]. A dead verdict only counts once the slow second pass confirmed it.
  const todo = Object.keys(STREAMS)
    .filter((k) => !H[k] || Date.now() - H[k][1] > ttl || (H[k][0] === -1 && !H[k][2]))
    .sort((a, b) => (H[a] ? H[a][1] : 0) - (H[b] ? H[b][1] : 0));
  probeStat.total = todo.length;
  probeStat.done = 0;
  console.log(`[probe] checking ${todo.length} streams from ${PC || 'unknown country'}`);

  const runPool = async (list, conc, limit, onResult) => {
    let i = 0;
    const worker = async () => {
      while (i < list.length) {
        const sid = list[i++];
        onResult(sid, await probe(sid, limit));
        if (++probeStat.done % 2000 === 0) await flush();
      }
    };
    await Promise.all(Array.from({ length: Math.min(conc, list.length) }, worker));
  };

  try {
    // Pass 1: fast and wide. Failures are only candidates, because heavy parallelism on one connection causes false timeouts.
    const suspects = [];
    await runPool(todo, PROBE_CONC, 12e3, (sid, r) => {
      if (r === -1) suspects.push(sid);
      else H[sid] = [r, Date.now()];
    });
    // Pass 2: re-test candidates with little parallelism and a longer timeout before calling them dead.
    console.log(`[probe] pass 1 done; confirming ${suspects.length} failures`);
    probeStat.total += suspects.length;
    await runPool(suspects, CONFIRM_CONC, 20e3, (sid, r) => {
      H[sid] = r === -1 ? [-1, Date.now(), 1] : [r, Date.now()];
    });
    await flush();
    const c = { 1: 0, 2: 0, '-1': 0 };
    for (const k in STREAMS) if (H[k]) c[H[k][0]]++;
    console.log(`[probe] done: ${c[1]} ok, ${c[2]} restricted, ${c['-1']} dead`);
  } catch (e) {
    console.error('[probe] failed:', e.message);
  } finally {
    probing = false;
  }
}

function refreshLoop(attempt) {
  refreshData().then(
    () => setTimeout(() => refreshLoop(0), REFRESH_MS).unref(),
    (e) => {
      const wait = Math.min(300e3, 5e3 * 2 ** attempt);
      console.error('[data] refresh failed:', e.message, `- retry in ${wait / 1000}s`);
      setTimeout(() => refreshLoop(attempt + 1), wait).unref();
    }
  );
}

// ---------------------------------------------------------------- static files
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
};
const files = new Map();
function addFile(urlPath, abs, cache) {
  const buf = fs.readFileSync(abs);
  const ext = path.extname(abs);
  const f = {
    type: MIME[ext] || 'application/octet-stream',
    buf,
    cache,
    etag: '"' + crypto.createHash('sha1').update(buf).digest('base64url') + '"',
  };
  if (/\.(html|js|css|svg|json|webmanifest)$/.test(ext) && buf.length > 512) {
    f.br = zlib.brotliCompressSync(buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 } });
    f.gz = zlib.gzipSync(buf, { level: 9 });
  }
  files.set(urlPath, f);
}
function loadStatic() {
  if (!fs.existsSync(path.join(PUBLIC_DIR, 'index.html'))) {
    console.warn(`[static] ${PUBLIC_DIR}/index.html missing — run \`npm run build\` first`);
    return;
  }
  const walk = (dir, base) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, e.name);
      if (e.isDirectory()) walk(abs, base + e.name + '/');
      else {
        const rel = base + e.name;
        const cache = rel.startsWith('assets/') ? 'public, max-age=31536000, immutable' : /\.(jpg|png|webp|svg)$/.test(rel) ? 'public, max-age=86400' : 'no-cache';
        addFile('/' + rel, abs, cache);
      }
    }
  };
  walk(PUBLIC_DIR, '');
  files.set('/', files.get('/index.html'));
}

function sendBuf(req, res, f, extra = {}) {
  const headers = { 'Content-Type': f.type, ETag: f.etag, 'Cache-Control': f.cache, Vary: 'Accept-Encoding', ...extra };
  if (req.headers['if-none-match'] === f.etag) {
    res.writeHead(304, headers);
    return res.end();
  }
  const ae = req.headers['accept-encoding'] || '';
  let body = f.buf;
  if (f.br && /\bbr\b/.test(ae)) (body = f.br), (headers['Content-Encoding'] = 'br');
  else if (f.gz && /\bgzip\b/.test(ae)) (body = f.gz), (headers['Content-Encoding'] = 'gzip');
  headers['Content-Length'] = body.length;
  res.writeHead(200, headers);
  res.end(req.method === 'HEAD' ? undefined : body);
}

// ---------------------------------------------------------------- HLS proxy
const blocked = new net.BlockList();
[
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3],
].forEach(([a, p]) => blocked.addSubnet(a, p, 'ipv4'));
[['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]].forEach(([a, p]) => blocked.addSubnet(a, p, 'ipv6'));

function isBlockedIp(ip, family) {
  if (family === 6) {
    const m = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
    if (m) return blocked.check(m[1], 'ipv4');
    return blocked.check(ip, 'ipv6');
  }
  return blocked.check(ip, 'ipv4');
}

// DNS lookup that refuses private/internal addresses (also protects against DNS rebinding).
function safeLookup(hostname, opts, cb) {
  if (typeof opts === 'function') (cb = opts), (opts = {});
  dns.lookup(hostname, { ...opts, all: true }, (err, addrs) => {
    if (err) return cb(err);
    const ok = addrs.filter((a) => !isBlockedIp(a.address, a.family));
    if (!ok.length) return cb(new Error('blocked address'));
    if (opts.all) return cb(null, ok);
    cb(null, ok[0].address, ok[0].family);
  });
}

// Many public IPTV hosts have expired/self-signed certs; content is public, so tolerate that.
const httpAgent = new http.Agent({ keepAlive: true, maxSockets: 256, lookup: safeLookup });
const httpsAgent = new https.Agent({ keepAlive: true, maxSockets: 256, lookup: safeLookup, rejectUnauthorized: false });

let activeProxy = 0;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

function upstream(urlStr, hdr, redirects = 5) {
  return new Promise((resolve, reject) => {
    let u;
    try {
      u = new URL(urlStr);
    } catch {
      return reject(new Error('bad url'));
    }
    if (!/^https?:$/.test(u.protocol)) return reject(new Error('bad protocol'));
    const host = u.hostname.replace(/^\[|\]$/g, '');
    const fam = net.isIP(host);
    if (fam && isBlockedIp(host, fam)) return reject(new Error('blocked address'));
    const lib = u.protocol === 'https:' ? https : http;
    const headers = { 'User-Agent': hdr.ua || UA, Accept: '*/*' };
    if (hdr.ref) headers.Referer = hdr.ref;
    if (hdr.range) headers.Range = hdr.range;
    const req = lib.request(
      u,
      { method: 'GET', headers, agent: u.protocol === 'https:' ? httpsAgent : httpAgent, timeout: 15e3 },
      (r) => {
        if (r.statusCode >= 300 && r.statusCode < 400 && r.headers.location) {
          r.resume();
          if (redirects <= 0) return reject(new Error('too many redirects'));
          return upstream(new URL(r.headers.location, u).href, hdr, redirects - 1).then(resolve, reject);
        }
        resolve({ res: r, url: u.href, req });
      }
    );
    req.on('timeout', () => req.destroy(new Error('upstream timeout')));
    req.on('error', reject);
    req.end();
    hdr.onReq && hdr.onReq(req);
  });
}

const b64 = (s) => Buffer.from(s).toString('base64url');
const sign = (sid, url) => crypto.createHmac('sha256', SECRET).update(sid + '\n' + url).digest('base64url').slice(0, 22);
const tok = (sid, abs) => `/seg/${sid}/${sign(sid, abs)}/${b64(abs)}`;

function rewritePlaylist(text, base, sid) {
  const wrap = (u) => {
    let abs;
    try {
      abs = new URL(u, base).href;
    } catch {
      return u;
    }
    return /^https?:/i.test(abs) ? tok(sid, abs) : u;
  };
  return text
    .split(/\r?\n/)
    .map((line) => {
      if (!line.trim()) return line;
      if (line.startsWith('#')) return line.replace(/URI="([^"]+)"/g, (_, u) => `URI="${wrap(u)}"`);
      return wrap(line.trim());
    })
    .join('\n');
}

async function proxyTo(req, res, sid, url) {
  if (!PROXY_ENABLED) return fail(res, 404, 'proxy disabled');
  if (activeProxy >= MAX_PROXY_CONNS) return fail(res, 503, 'busy');
  const meta = STREAMS[sid];
  activeProxy++;
  let upReq;
  let done = false;
  const finish = () => !done && ((done = true), activeProxy--);
  res.on('close', () => {
    upReq && upReq.destroy();
    finish();
  });
  try {
    const { res: r, url: finalUrl, req: ur } = await upstream(url, {
      ua: meta.ua,
      ref: meta.ref,
      range: req.headers.range,
      onReq: (q) => (upReq = q),
    });
    upReq = ur;
    if (res.destroyed) return r.destroy();
    const ct = String(r.headers['content-type'] || '');
    const looksPlaylist = /mpegurl/i.test(ct) || /\.m3u8?(\?|$)/i.test(finalUrl);
    if (r.statusCode >= 400) {
      r.resume();
      return fail(res, r.statusCode === 404 ? 404 : 502, 'upstream ' + r.statusCode);
    }
    if (looksPlaylist) {
      const chunks = [];
      let size = 0;
      for await (const c of r) {
        size += c.length;
        if (size > 5e6) throw new Error('playlist too large');
        chunks.push(c);
      }
      const buf = Buffer.concat(chunks);
      const text = buf.toString('utf8');
      if (!text.trimStart().startsWith('#EXTM3U')) {
        res.writeHead(200, { 'Content-Type': ct || 'application/octet-stream', 'Cache-Control': 'no-store' });
        return res.end(buf);
      }
      const out = Buffer.from(rewritePlaylist(text, finalUrl, sid));
      res.writeHead(200, {
        'Content-Type': 'application/vnd.apple.mpegurl',
        'Content-Length': out.length,
        'Cache-Control': 'no-store',
      });
      return res.end(out);
    }
    const h = { 'Content-Type': ct || 'application/octet-stream', 'Cache-Control': 'public, max-age=30' };
    for (const k of ['content-length', 'content-range', 'accept-ranges']) if (r.headers[k]) h[k] = r.headers[k];
    res.writeHead(r.statusCode === 206 ? 206 : 200, h);
    pipeline(r, res, () => {});
  } catch (e) {
    if (!res.headersSent) fail(res, 502, e.message);
    else res.destroy();
  }
}

function fail(res, code, msg) {
  if (res.headersSent) return res.end();
  res.writeHead(code, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' });
  res.end(msg);
}

// ---------------------------------------------------------------- visitor country
const GEOIP = process.env.GEOIP !== 'off'; // GEOIP=off: only use CDN headers (the browser falls back to timezone/language)
const geoCache = new Map();
const clientIp = (req) => {
  let ip = (WEB_ROOT && (req.headers['x-real-ip'] || String(req.headers['x-forwarded-for'] || '').split(',')[0].trim())) || req.socket.remoteAddress || '';
  return ip.replace(/^::ffff:/, '');
};
async function countryOf(req) {
  const h = String(req.headers['cf-ipcountry'] || req.headers['x-vercel-ip-country'] || req.headers['x-country-code'] || '').toUpperCase();
  const fix = (c) => (c === 'GB' ? 'UK' : c); // iptv-org uses UK
  if (/^[A-Z]{2}$/.test(h) && h !== 'XX' && h !== 'T1') return fix(h);
  const ip = clientIp(req);
  const fam = net.isIP(ip);
  if (!GEOIP || !fam) return '';
  if (isBlockedIp(ip, fam)) return PC; // same machine / LAN as the server: shares its public IP and therefore its country
  const key = fam === 4 ? ip.split('.').slice(0, 3).join('.') : ip.split(':').slice(0, 4).join(':');
  const hit = geoCache.get(key);
  if (hit && hit.exp > Date.now()) return hit.c;
  try {
    const r = await fetch(`https://api.country.is/${ip}`, { signal: AbortSignal.timeout(2500) });
    const c = r.ok ? fix(String((await r.json()).country || '').toUpperCase()) : '';
    if (geoCache.size > 20000) geoCache.clear();
    geoCache.set(key, { c, exp: Date.now() + (c ? 86400e3 : 300e3) });
    return c;
  } catch {
    return '';
  }
}

// ---------------------------------------------------------------- per-country reachability (crowd-sourced)
// Browsers report whether a stream really played for them. Results are kept per visitor country so later visitors
// from that country get accurate ordering. A stream needs 2 distinct reporters before it is marked unplayable.
const R = Object.create(null); // cc -> { sid: [okReporters[], badReporters[]] }
try {
  Object.assign(R, JSON.parse(fs.readFileSync(REACH_FILE, 'utf8')));
} catch {}
let reachDirty = false;
setInterval(() => {
  if (!reachDirty) return;
  reachDirty = false;
  fs.writeFile(REACH_FILE, JSON.stringify(R), () => {});
}, 60e3).unref();

const reporterId = (ip) => crypto.createHash('sha1').update('reach:' + ip).digest('base64url').slice(0, 8);
const reportBudget = new Map(); // ip -> {n, exp}

function addReports(cc, ip, items) {
  const b = reportBudget.get(ip);
  if (!b || b.exp < Date.now()) reportBudget.set(ip, { n: items.length, exp: Date.now() + 3600e3 });
  else if ((b.n += items.length) > 300) return;
  if (reportBudget.size > 50000) reportBudget.clear();
  const who = reporterId(ip);
  const m = R[cc] || (R[cc] = Object.create(null));
  for (const [sid, v] of items) {
    if (!STREAMS[sid]) continue;
    const e = m[sid] || (m[sid] = [[], []]);
    const mine = e[v === 1 ? 0 : 1];
    const other = e[v === 1 ? 1 : 0];
    const at = other.indexOf(who);
    if (at >= 0) other.splice(at, 1); // latest report from a reporter wins
    if (!mine.includes(who)) mine.push(who);
    if (mine.length > 5) mine.shift();
  }
  reachDirty = true;
}

function learnedFor(cc) {
  const out = {};
  const m = R[cc];
  if (!m) return out;
  for (const sid in m) {
    const [ok, bad] = m[sid];
    if (ok.length && ok.length >= bad.length) out[sid] = 1;
    else if (bad.length >= 2 && bad.length > ok.length) out[sid] = -1;
  }
  return out;
}

function readBody(req, max = 65536) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let n = 0;
    req.on('data', (c) => {
      n += c.length;
      if (n > max) {
        reject(new Error('body too large'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

const sendJSON = (res, obj, cache = 'no-store') => {
  res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': cache });
  res.end(JSON.stringify(obj));
};

async function handlePost(req, res, pathname) {
  try {
    if (pathname === '/api/epg/batch') {
      const body = JSON.parse(await readBody(req));
      const list = Array.isArray(body.channels) ? body.channels.slice(0, 60) : [];
      const channels = list
        .filter((x) => x && typeof x.i === 'string' && typeof x.n === 'string' && x.i.length < 120 && x.n.length < 200)
        .map((x) => ({ i: x.i, n: x.n, c: typeof x.c === 'string' ? x.c.toUpperCase() : '' }));
      return sendJSON(res, epg.lookupBatch(channels));
    }
    if (pathname === '/api/report') {
      const body = JSON.parse(await readBody(req, 8192));
      const items = (Array.isArray(body.r) ? body.r : [])
        .slice(0, 40)
        .filter((x) => Array.isArray(x) && typeof x[0] === 'string' && (x[1] === 1 || x[1] === -1));
      const cc = await countryOf(req);
      if (cc && items.length) addReports(cc, clientIp(req), items);
      res.writeHead(204, { 'Cache-Control': 'no-store' });
      return res.end();
    }
    return fail(res, 404, 'not found');
  } catch (e) {
    return fail(res, 400, 'bad request');
  }
}

// ---------------------------------------------------------------- router
const SEC = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src * data: blob:; " +
    "media-src 'self' blob: https: http:; connect-src 'self' https: http:; worker-src 'self' blob:; " +
    "object-src 'none'; base-uri 'none'; frame-ancestors 'self'",
};

const server = http.createServer((req, res) => {
  for (const k in SEC) res.setHeader(k, SEC[k]);
  const { pathname } = new URL(req.url, 'http://x');
  if (req.method === 'POST') return handlePost(req, res, pathname);
  if (req.method !== 'GET' && req.method !== 'HEAD') return fail(res, 405, 'method not allowed');
  let m;

  if (pathname === '/api/data.json') {
    if (!dataPayload) return fail(res, 503, 'loading channel list, retry shortly');
    return sendBuf(
      req,
      res,
      { type: 'application/json; charset=utf-8', cache: 'public, max-age=300, stale-while-revalidate=3600', ...dataPayload, buf: dataPayload.json }
    );
  }
  if (pathname === '/api/geo') {
    return countryOf(req).then((country) => {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'private, max-age=3600' });
      res.end(JSON.stringify({ country }));
    });
  }
  if (pathname === '/api/reach') {
    return countryOf(req).then((country) => sendJSON(res, { country, probe: PC, learned: country ? learnedFor(country) : {} }, 'private, max-age=120'));
  }
  if (pathname === '/api/health') {
    const c = { ok: 0, restricted: 0, dead: 0, untested: 0 };
    for (const k in STREAMS) {
      const s = H[k] ? H[k][0] : 0;
      c[s === 1 ? 'ok' : s === 2 ? 'restricted' : s === -1 ? 'dead' : 'untested']++;
    }
    return sendJSON(res, { ok: !!dataPayload, streams: Object.keys(STREAMS).length, probeCountry: PC, probing, probe: probeStat, ...c, proxyActive: activeProxy });
  }
  if ((m = /^\/hls\/([\w-]{10})\.m3u8$/.exec(pathname))) {
    const sid = m[1];
    if (!STREAMS[sid]) return fail(res, 404, 'unknown stream');
    return proxyTo(req, res, sid, STREAMS[sid].url);
  }
  if ((m = /^\/seg\/([\w-]{10})\/([\w-]+)\/([\w-]+)$/.exec(pathname))) {
    const sid = m[1];
    let url;
    try {
      url = Buffer.from(m[3], 'base64url').toString();
    } catch {}
    if (!STREAMS[sid] || !url) return fail(res, 404, 'unknown stream');
    const a = Buffer.from(sign(sid, url));
    const b = Buffer.from(m[2]);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return fail(res, 403, 'bad signature');
    return proxyTo(req, res, sid, url);
  }

  let f = files.get(pathname);
  if (!f && !path.extname(pathname)) f = files.get('/index.html'); // SPA fallback
  if (!f) return fail(res, 404, 'not found');
  sendBuf(req, res, f);
});

server.keepAliveTimeout = 65e3;
server.headersTimeout = 20e3;

if (!WEB_ROOT) loadStatic();
initData();
server.listen(PORT, HOST, () => console.log(`LegionFreeTv listening on http://${HOST}:${PORT} (proxy ${PROXY_ENABLED ? 'on' : 'off'})`));
process.on('unhandledRejection', (e) => console.error('[unhandledRejection]', e));
process.on('uncaughtException', (e) => console.error('[uncaughtException]', e));
