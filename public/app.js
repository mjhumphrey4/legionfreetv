(() => {
'use strict';
const $ = (id) => document.getElementById(id);
const LS = {
  get(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const norm = (s) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

const ICONS = {
  home: '🏠', all: '📺', fav: '⭐', recent: '🕘', other: '✨', animation: '🎨', auto: '🚗', business: '💼', classic: '🎞️', comedy: '😂',
  cooking: '🍳', culture: '🎭', documentary: '🎬', education: '🎓', entertainment: '🎉', family: '👨‍👩‍👧', general: '📡',
  kids: '🧸', legislative: '🏛️', lifestyle: '🌿', movies: '🍿', music: '🎵', news: '📰', outdoor: '🏕️', public: '🏢',
  relax: '🧘', religious: '🙏', science: '🔬', series: '📼', shop: '🛍️', sports: '⚽', travel: '✈️', weather: '⛅', interactive: '🕹️',
};
const HOME_ROWS = ['news', 'sports', 'movies', 'music', 'entertainment', 'kids', 'documentary', 'series', 'comedy', 'culture', 'education', 'lifestyle'];

const S = {
  cat: 'home', cc: '', q: '', sort: 'best', my: '',
  list: [], shown: 0, cur: null, ctx: [],
  favs: new Set(LS.get('fav', [])),
  recent: LS.get('recent', []),
  badHosts: new Set(LS.get('bad', [])),
};
let D, CH = [], BY = new Map(), CN = new Map(), CATS = new Map(), BEST = [], BESTMY = [], NAME = [];
const BATCH = 72;

// ------------------------------------------------------------------ data
// Visitor country is requested in parallel with the channel list so it is usually ready by first paint.
const savedMy = LS.get('my', null);
const geoP = savedMy != null ? Promise.resolve('') : (async () => {
  try {
    const r = await fetch('/api/geo', { signal: AbortSignal.timeout(3000) });
    return r.ok ? String((await r.json()).country || '') : '';
  } catch { return ''; }
})();

async function load() {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch('/api/data.json');
      if (r.ok) return r.json();
    } catch {}
    const m = document.querySelector('.boot');
    if (m && !m.dataset.w) { m.dataset.w = 1; m.insertAdjacentHTML('afterbegin', '<p class="empty">Loading channel list… (server is warming up)</p>'); }
    await new Promise((r) => setTimeout(r, Math.min(5000, 1000 + i * 500)));
  }
}

function prepare() {
  CN = new Map(D.countries.map((c) => [c.code, c]));
  CATS = new Map(D.cats.map((c) => [c.id, c.name]));
  CH = D.ch;
  for (const c of CH) {
    BY.set(c.i, c);
    const cn = CN.get(c.c);
    c._n = norm(c.n);
    c._s = norm([c.n, c.x || '', cn ? cn.name : '', c.g.map((g) => CATS.get(g)).join(' ')].join(' '));
    c._l = c.l && c.l.replace(/^http:/i, 'https:');
    let h = 0;
    for (let i = 0; i < c.n.length; i++) h = (h * 31 + c.n.charCodeAt(i)) | 0;
    c._h = 195 + (Math.abs(h) % 50); // blue-teal hue for the initials tile
  }
  const ok = (c) => (c.s[0][3] === 1 ? 1 : 0);
  BEST = CH.slice().sort((a, b) => !a.l - !b.l || ok(b) - ok(a) || b.q - a.q || a._n.localeCompare(b._n));
  BEST.forEach((c, i) => (c._r = i));
  NAME = CH.slice().sort((a, b) => a._n.localeCompare(b._n));
  bestMy();
}

// "Best first" with the visitor's own country promoted to the top
function bestMy() {
  BESTMY = S.my ? BEST.filter((c) => c.c === S.my).concat(BEST.filter((c) => c.c !== S.my)) : BEST;
}

async function detectCountry() {
  const saved = LS.get('my', null);
  if (saved != null) return saved === 'ZZ' ? '' : saved;
  let c = await geoP;
  if (c && CN.has(c)) return c;
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const m = await (await fetch('/tz.json')).json();
    c = m[tz];
  } catch {}
  if (c && CN.has(c)) return c;
  for (const l of navigator.languages || [navigator.language]) {
    let r = ((l || '').split('-')[1] || '').toUpperCase();
    if (r === 'GB') r = 'UK';
    if (CN.has(r)) return r;
  }
  return '';
}

// ------------------------------------------------------------------ filtering
function compute() {
  const base = S.sort === 'name' ? NAME : BESTMY;
  let a;
  if (S.cat === 'fav') a = base.filter((c) => S.favs.has(c.i));
  else if (S.cat === 'recent') a = S.recent.map((i) => BY.get(i)).filter(Boolean);
  else if (S.cat === 'other') a = base.filter((c) => !c.g.length);
  else if (S.cat === 'all' || S.cat === 'home') a = base;
  else a = base.filter((c) => c.g.includes(S.cat));
  if (S.cc) a = a.filter((c) => c.c === S.cc);
  const qn = norm(S.q);
  if (qn) {
    const toks = qn.split(' ');
    const scored = [];
    for (const c of a) {
      if (!toks.every((t) => c._s.includes(t))) continue;
      const s = c._n === qn ? 0 : c._n.startsWith(qn) ? 1 : c._n.includes(' ' + qn) ? 2 : c._n.includes(qn) ? 3 : 4;
      scored.push([s, c]);
    }
    scored.sort((x, y) => x[0] - y[0]); // stable: keeps base order within a score
    a = scored.map((x) => x[1]);
  }
  S.list = a;
}

function catName(id) {
  return { home: 'Home', all: 'All channels', fav: 'Favorites', recent: 'Recently watched', other: 'Other' }[id] || CATS.get(id) || id;
}
const myName = () => (S.my && CN.get(S.my) ? CN.get(S.my).name : '');
const myFlag = () => (S.my && CN.get(S.my) ? CN.get(S.my).flag || '' : '');

// ------------------------------------------------------------------ UI: chips, country pickers
function renderChips() {
  const counts = {};
  let other = 0;
  for (const c of CH) {
    if (!c.g.length) other++;
    for (const g of c.g) counts[g] = (counts[g] || 0) + 1;
  }
  const active = S.cat === 'home' && S.q ? '' : S.cat;
  const btn = (id, n) =>
    `<button data-cat="${id}" class="${active === id ? 'on' : ''}"><span>${ICONS[id] || '📁'}</span>${esc(catName(id))}${n != null ? `<span class="n">${n}</span>` : ''}</button>`;
  let h = btn('home') + btn('all', CH.length.toLocaleString()) + btn('fav', S.favs.size) + btn('recent', S.recent.length);
  for (const c of D.cats) if (counts[c.id]) h += btn(c.id, counts[c.id]);
  if (other) h += btn('other', other);
  $('chips').innerHTML = h;
  const on = $('chips').querySelector('.on');
  if (on) $('chips').scrollTo({ left: on.offsetLeft - 60, behavior: 'smooth' });
}

function renderCountries() {
  const n = {};
  for (const c of CH) n[c.c] = (n[c.c] || 0) + 1;
  const list = D.countries.filter((c) => n[c.code]).sort((a, b) => a.name.localeCompare(b.name));
  const opt = (c) => `<option value="${c.code}">${c.flag || ''} ${esc(c.name)} (${n[c.code]})</option>`;
  $('my').innerHTML = '<option value="">🌍 Worldwide</option>' + list.map(opt).join('');
  $('my').value = S.my;
  $('country').innerHTML = '<option value="">🌍 All countries</option>' + list.map(opt).join('');
  $('country').value = S.cc;
  D._cn = n;
}

// ------------------------------------------------------------------ UI: cards, rows
const qBadge = (q) => (q >= 2160 ? '4K' : q >= 1080 ? 'FHD' : q >= 720 ? 'HD' : q ? 'SD' : '');
function card(c) {
  const cn = CN.get(c.c);
  const cats = c.g.slice(0, 2).map((g) => CATS.get(g)).join(', ');
  const fav = S.favs.has(c.i);
  const ini = esc((c.n.match(/\p{L}|\p{N}/u) || ['?'])[0].toUpperCase());
  const b = qBadge(c.q);
  return `<div class="card${S.cur && S.cur.i === c.i ? ' on' : ''}" data-id="${esc(c.i)}" tabindex="0" role="button" aria-label="Watch ${esc(c.n)}">
<div class="thumb" style="--h:${c._h}">${c._l ? `<img loading="lazy" decoding="async" referrerpolicy="no-referrer" alt="" src="${esc(c._l)}" data-ini="${ini}">` : `<span class="ini">${ini}</span>`}
<span class="play"><i>▶</i></span>${b ? `<span class="badge">${b}</span>` : ''}<button class="star${fav ? ' on' : ''}" aria-label="Toggle favorite">${fav ? '★' : '☆'}</button><span class="eq"><i></i><i></i><i></i></span></div>
<div class="meta"><b>${esc(c.n)}</b><span>${cn ? (cn.flag || '') + ' ' + esc(cn.name) : 'Worldwide'}${cats ? ' · ' + esc(cats) : ''}</span></div></div>`;
}

function row(title, list, see, cls = '') {
  return `<section class="row ${cls}"><div class="row-h"><h2>${title}</h2>${see ? `<button class="see" data-see="${esc(see)}">See all ›</button>` : ''}<span class="grow"></span>
<div class="arrows"><button data-dir="-1" aria-label="Scroll left">‹</button><button data-dir="1" aria-label="Scroll right">›</button></div></div>
<div class="rail">${list.map(card).join('')}</div></section>`;
}

function renderHero() {
  const nm = myName();
  const top = S.my ? BESTMY.find((c) => c.c === S.my && c.l) || BESTMY[0] : BESTMY[0];
  const countries = D.countries.filter((c) => D._cn[c.code]).length;
  $('hero').innerHTML = `<h1>${nm ? `${myFlag()} Live TV from ${esc(nm)}, first.` : 'Free live TV from every country.'}</h1>
<p>${nm ? `We found your country and put ${esc(nm)} channels up front. Everything else in the world is one tap away.` : 'Thousands of channels, no sign-up, no cost. Pick a country at the top to see local channels first.'}</p>
<div class="cta"><button class="btn primary" data-play="${esc(top.i)}">▶ Watch ${esc(top.n)}</button><button class="btn" data-act="random">🎲 Surprise me</button><button class="btn" data-go="all">Browse all channels</button></div>
<div class="stats">${CH.length.toLocaleString()} channels · ${countries} countries · ${D.cats.length} categories</div>`;
  $('hero').hidden = !!S.cur;
}

function renderHome() {
  renderHero();
  const nm = myName();
  let h = '';
  const local = S.my ? BESTMY.filter((c) => c.c === S.my).slice(0, 24) : BEST.slice(0, 24);
  if (local.length) h += row(S.my ? `📍 Popular in ${esc(nm)}` : '🔥 Popular worldwide', local, S.my ? 'my' : 'all');
  const favs = [...S.favs].map((i) => BY.get(i)).filter(Boolean).slice(0, 24);
  if (favs.length) h += row('⭐ Your favorites', favs, 'fav');
  const rec = S.recent.map((i) => BY.get(i)).filter(Boolean).slice(0, 20);
  if (rec.length) h += row('🕘 Continue watching', rec, 'recent');
  const top = Object.entries(D._cn).filter(([k]) => k !== S.my && CN.has(k)).sort((a, b) => b[1] - a[1]).slice(0, 30);
  h += `<section class="row"><div class="row-h"><h2>🌍 Browse by country</h2></div><div class="rail">${top
    .map(([k, n]) => `<button class="ccard" data-cc="${k}"><span class="f">${CN.get(k).flag || ''}</span><span>${esc(CN.get(k).name)}</span><small>${n}</small></button>`)
    .join('')}</div></section>`;
  for (const id of HOME_ROWS) {
    if (!CATS.has(id)) continue;
    const l = BESTMY.filter((c) => c.g.includes(id)).slice(0, 20);
    if (l.length >= 4) h += row(`${ICONS[id] || ''} ${esc(CATS.get(id))}`, l, 'cat:' + id);
  }
  $('rows').innerHTML = h;
}

function more() {
  if (S.shown >= S.list.length) return;
  const end = Math.min(S.list.length, S.shown + BATCH);
  let h = '';
  for (let i = S.shown; i < end; i++) h += card(S.list[i]);
  $('grid').insertAdjacentHTML('beforeend', h);
  S.shown = end;
}

function renderList() {
  compute();
  $('grid').innerHTML = '';
  S.shown = 0;
  more();
  const cn = S.cc && CN.get(S.cc);
  $('title').textContent = S.q ? `Results for “${S.q}”` : (S.cat === 'home' ? 'All channels' : catName(S.cat)) + (cn ? ` · ${cn.name}` : '');
  $('count').textContent = `${S.list.length.toLocaleString()} channel${S.list.length === 1 ? '' : 's'}`;
  $('country').value = S.cc;
  $('sort').value = S.sort;
  const e = $('empty');
  e.hidden = S.list.length > 0;
  e.textContent = S.cat === 'fav' ? 'No favorites yet — tap ☆ on any channel.' : S.cat === 'recent' ? 'Nothing watched yet.' : 'No channels match. Try a different search or filter.';
}

function render() {
  const home = S.cat === 'home' && !S.q;
  $('home').hidden = !home;
  $('listView').hidden = home;
  home ? renderHome() : renderList();
  renderChips();
  syncUrl();
}

function go(cat, cc = '', q = '') {
  S.cat = cat; S.cc = cc; S.q = q;
  $('q').value = q;
  render();
  if (S.cur) $(S.cat === 'home' && !S.q ? 'home' : 'listView').scrollIntoView({ block: 'start' });
  else window.scrollTo({ top: 0 });
}

function setMy(c, persist) {
  S.my = c;
  if (persist) LS.set('my', c || 'ZZ');
  $('my').value = c;
  bestMy();
  render();
  if (S.cur) renderRecs();
}

let urlT;
function syncUrl() {
  clearTimeout(urlT);
  urlT = setTimeout(() => {
    const p = new URLSearchParams();
    if (S.cat !== 'home') p.set('cat', S.cat);
    if (S.cc) p.set('cc', S.cc);
    if (S.q) p.set('q', S.q);
    if (S.cur) p.set('ch', S.cur.i);
    history.replaceState(null, '', p.toString() ? '#' + p : location.pathname);
  }, 250);
}

// ------------------------------------------------------------------ recommendations
function recommend(ch, n = 14) {
  const g = new Set(ch.g);
  const out = [];
  for (const c of CH) {
    if (c.i === ch.i) continue;
    let s = 0;
    for (const x of c.g) if (g.has(x)) s += 3;
    if (ch.c && c.c === ch.c) s += 4;
    if (!s) continue;
    if (S.my && c.c === S.my) s += 2;
    if (c.l) s += 1;
    if (c.q >= 1080) s += 2; else if (c.q >= 720) s += 1;
    if (c.s[0][3] === 1) s += 1;
    out.push([s, c]);
  }
  out.sort((a, b) => b[0] - a[0] || a[1]._r - b[1]._r);
  const res = out.slice(0, n).map((x) => x[1]);
  if (res.length < n) {
    const have = new Set(res.map((c) => c.i));
    for (const c of BESTMY) {
      if (res.length >= n) break;
      if (c.i !== ch.i && !have.has(c.i)) res.push(c);
    }
  }
  return res;
}
function renderRecs() {
  if (!S.cur) { $('recs').innerHTML = ''; return; }
  $('recs').innerHTML = row('You might also like watching', recommend(S.cur), '', 'recs');
}

// ------------------------------------------------------------------ favorites / recent
function toggleFav(id) {
  const had = S.favs.size;
  S.favs.has(id) ? S.favs.delete(id) : S.favs.add(id);
  LS.set('fav', [...S.favs]);
  if (S.cat === 'fav' || (S.cat === 'home' && !S.q && (!had || !S.favs.size))) return render();
  const on = S.favs.has(id);
  for (const el of document.querySelectorAll(`.card[data-id="${CSS.escape(id)}"] .star`)) {
    el.classList.toggle('on', on);
    el.textContent = on ? '★' : '☆';
  }
  renderChips();
  updateNowFav();
}
function updateNowFav() {
  if (!S.cur) return;
  const on = S.favs.has(S.cur.i);
  $('favBtn').textContent = on ? '★ Favorited' : '☆ Favorite';
  $('favBtn').classList.toggle('on', on);
}

// ------------------------------------------------------------------ player
const video = $('video');
const stage = $('stage');
let hls = null, plan = [], planIdx = 0, session = 0, startTimer = 0, waitSince = 0, netRetry = 0, mediaRetry = 0, tries = 0;
const MAX_TRIES = 5; // consecutive failed routes before giving up (some channels list dozens of sources)
const ROUTES = LS.get('route', {}); // channel id -> last source index that played
const hostOf = (u) => { try { return new URL(u).host; } catch { return ''; } };

function buildPlan(ch) {
  const out = [];
  ch.s.forEach(([sid, q, url], i) => {
    const bad = url && S.badHosts.has(hostOf(url));
    const mixed = location.protocol === 'https:' && /^http:/i.test(url);
    if (url && !mixed && !bad) out.push({ i, sid, mode: 'direct', url, host: hostOf(url) });
    if (D.proxy) out.push({ i, sid, mode: 'proxy', url: `/hls/${sid}.m3u8`, host: hostOf(url) });
  });
  return out;
}

function setStatus(kind, text, actions) {
  const o = $('overlay');
  o.hidden = kind === 'ok';
  o.classList.toggle('err', kind === 'err');
  $('msg').innerHTML = esc(text || '') + (actions || '');
}

function teardown() {
  clearTimeout(startTimer);
  waitSince = 0;
  if (hls) { hls.destroy(); hls = null; }
  video.removeAttribute('src');
  video.load();
}

function play(ch, srcIdx = ROUTES[ch.i] < ch.s.length ? ROUTES[ch.i] | 0 : 0) {
  S.cur = ch;
  $('player').hidden = false;
  $('hero').hidden = true;
  document.body.classList.add('playing');
  $('nowName').textContent = ch.n;
  const cn = CN.get(ch.c);
  $('nowMeta').textContent = [cn && `${cn.flag || ''} ${cn.name}`, ...ch.g.map((g) => CATS.get(g))].filter(Boolean).join(' · ');
  $('nowLogo').src = ch._l || '';
  document.title = `${ch.n} — LegionFreeTv`;
  S.recent = [ch.i, ...S.recent.filter((x) => x !== ch.i)].slice(0, 30);
  LS.set('recent', S.recent);
  updateNowFav();
  markOn();
  plan = buildPlan(ch);
  $('srcSel').innerHTML = ch.s.map((s, i) => `<option value="${i}">Source ${i + 1}${s[1] ? ' · ' + s[1] + 'p' : ''}</option>`).join('');
  $('srcSel').hidden = ch.s.length < 2;
  $('qualSel').hidden = true;
  planIdx = Math.max(0, plan.findIndex((a) => a.i === srcIdx));
  tries = 0;
  renderRecs();
  const r = stage.getBoundingClientRect();
  if (r.top < 60 || r.top > 220) stage.scrollIntoView({ behavior: 'smooth', block: 'start' });
  setMediaSession(ch);
  attempt();
  renderChips();
  syncUrl();
}

function markOn() {
  document.querySelectorAll('.card.on').forEach((e) => e.classList.remove('on'));
  if (!S.cur) return;
  document.querySelectorAll(`.card[data-id="${CSS.escape(S.cur.i)}"]`).forEach((e) => e.classList.add('on'));
}

function attempt() {
  const my = ++session;
  teardown();
  const a = plan[planIdx];
  if (!a) return fatal();
  $('srcSel').value = a.i;
  setStatus('load', tries ? `Trying another source… (${tries + 1}/${Math.min(MAX_TRIES, plan.length)})` : 'Tuning in…');
  const armTimer = (ms) => { clearTimeout(startTimer); startTimer = setTimeout(() => my === session && fail('timeout'), ms); };
  armTimer(a.mode === 'direct' ? 6000 : 9000);

  if (window.Hls && Hls.isSupported()) {
    hls = new Hls({
      enableWorker: true,
      lowLatencyMode: false,
      backBufferLength: 30,
      maxBufferLength: 30,
      maxMaxBufferLength: 60,
      maxBufferSize: 60 * 1000 * 1000,
      liveSyncDurationCount: 3,
      liveMaxLatencyDurationCount: 10,
      capLevelToPlayerSize: false, // let ABR use the best level the connection sustains (up to 1080p+)
      abrEwmaDefaultEstimate: 6e6,
      abrBandWidthFactor: 0.9,
      abrBandWidthUpFactor: 0.75,
      startFragPrefetch: true,
      manifestLoadingTimeOut: a.mode === 'direct' ? 5000 : 8000,
      manifestLoadingMaxRetry: 1,
      manifestLoadingRetryDelay: 400,
      levelLoadingTimeOut: 8000,
      levelLoadingMaxRetry: 2,
      levelLoadingRetryDelay: 400,
      fragLoadingTimeOut: 12000,
      fragLoadingMaxRetry: 3,
      fragLoadingRetryDelay: 400,
      nudgeMaxRetry: 6,
    });
    const h = hls;
    netRetry = mediaRetry = 0;
    h.on(Hls.Events.MANIFEST_PARSED, (_, d) => {
      if (my !== session) return;
      buildQuality(d.levels);
      armTimer(12000); // manifest is good: allow time for the first segments
      startPlayback();
    });
    h.on(Hls.Events.FRAG_BUFFERED, () => { netRetry = mediaRetry = 0; });
    h.on(Hls.Events.ERROR, (_, d) => my === session && onHlsError(d));
    h.loadSource(a.url);
    h.attachMedia(video);
  } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
    video.src = a.url; // native HLS (iOS Safari)
    startPlayback();
  } else {
    setStatus('err', 'This browser cannot play live streams.');
  }
}

function startPlayback() {
  const p = video.play();
  if (p) p.catch(() => { video.muted = true; syncAudioUi(); video.play().catch(() => {}); });
}

function onHlsError(d) {
  if (!d.fatal) return;
  if (d.type === Hls.ErrorTypes.NETWORK_ERROR) {
    const manifest = /manifest/i.test(d.details);
    if (!manifest && netRetry++ < 3) return hls.startLoad();
    return fail(d.details);
  }
  if (d.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRetry++ < 2) return hls.recoverMediaError();
  fail(d.details);
}

function fail(reason) {
  const cur = plan[planIdx];
  planIdx++;
  const nxt = plan[planIdx];
  if (cur && nxt && cur.mode === 'direct' && nxt.mode === 'proxy' && nxt.i === cur.i) nxt.directFailed = cur.host;
  console.debug('[player] attempt failed:', reason);
  nxt && ++tries < MAX_TRIES ? attempt() : fatal();
}

function fatal() {
  ++session;
  teardown();
  const restricted = S.cur && S.cur.s.some((x) => x[3] === 2);
  setStatus('err', restricted ? 'This channel appears to be restricted to certain regions, or is offline.' : 'This channel is not available right now. It may be offline.',
    '<br><button data-act="retry">Try again</button> <button data-act="next">Next channel</button>');
}

video.addEventListener('playing', () => {
  clearTimeout(startTimer);
  waitSince = 0;
  setStatus('ok');
  const a = plan[planIdx];
  if (a && S.cur && ROUTES[S.cur.i] !== a.i) {
    ROUTES[S.cur.i] = a.i;
    const k = Object.keys(ROUTES);
    if (k.length > 400) delete ROUTES[k[0]];
    LS.set('route', ROUTES);
  }
  if (a && a.directFailed) {
    S.badHosts.add(a.directFailed); // remember: this host needs the proxy, skip the doomed direct try next time
    LS.set('bad', [...S.badHosts].slice(-500));
    a.directFailed = null;
  }
  $('playBtn').textContent = '⏸';
});
video.addEventListener('pause', () => ($('playBtn').textContent = '▶'));
video.addEventListener('waiting', () => { waitSince = waitSince || Date.now(); setTimeout(() => waitSince && !video.paused && setStatus('load', 'Buffering…'), 700); });
video.addEventListener('canplay', () => { waitSince = 0; if ($('msg').textContent === 'Buffering…') setStatus('ok'); });
video.addEventListener('timeupdate', () => {
  waitSince = 0;
  const ov = $('overlay');
  if (!ov.hidden && !ov.classList.contains('err')) setStatus('ok'); // time is advancing: never leave a spinner over live video
  const behind = hls && hls.liveSyncPosition ? hls.liveSyncPosition - video.currentTime > 12 : false;
  document.querySelector('.live').classList.toggle('behind', behind);
});
video.addEventListener('error', () => { if (video.src && !hls) fail('native'); });

// stall watchdog: a stream that stays frozen for 20s is abandoned for the next route
setInterval(() => {
  if (waitSince && !video.paused && Date.now() - waitSince > 20000) { waitSince = 0; fail('stalled'); }
}, 2000);

function buildQuality(levels) {
  const sel = $('qualSel');
  if (!levels || levels.length < 2) return (sel.hidden = true);
  const opts = levels.map((l, i) => [i, l.height || Math.round(l.bitrate / 1000)]).sort((a, b) => b[1] - a[1]);
  sel.innerHTML = '<option value="-1">Auto</option>' + opts.map(([i, h]) => `<option value="${i}">${levels[i].height ? h + 'p' : h + ' kbps'}</option>`).join('');
  sel.hidden = false;
}

// controls
function syncAudioUi() {
  $('muteBtn').textContent = video.muted || !video.volume ? '🔇' : '🔊';
  $('vol').value = video.muted ? 0 : video.volume;
}
video.volume = LS.get('vol', 1);
video.muted = false;
syncAudioUi();
video.addEventListener('volumechange', () => { LS.set('vol', video.volume); syncAudioUi(); });
$('vol').oninput = (e) => { video.muted = false; video.volume = +e.target.value; };
$('muteBtn').onclick = () => { video.muted = !video.muted; syncAudioUi(); };
const toggle = () => (video.paused ? video.play().catch(() => {}) : video.pause());
$('playBtn').onclick = toggle;
video.onclick = toggle;
video.ondblclick = () => toggleFs();
$('qualSel').onchange = (e) => hls && (hls.currentLevel = +e.target.value);
$('srcSel').onchange = (e) => { planIdx = Math.max(0, plan.findIndex((a) => a.i === +e.target.value)); tries = 0; attempt(); };
$('pipBtn').hidden = !document.pictureInPictureEnabled;
$('pipBtn').onclick = () => (document.pictureInPictureElement ? document.exitPictureInPicture() : video.requestPictureInPicture().catch(() => {}));
function toggleFs() {
  if (document.fullscreenElement || document.webkitFullscreenElement) return (document.exitFullscreen || document.webkitExitFullscreen).call(document);
  if (stage.requestFullscreen) stage.requestFullscreen().catch(() => {});
  else if (video.webkitEnterFullscreen) video.webkitEnterFullscreen();
}
$('fsBtn').onclick = toggleFs;
document.querySelector('.live').onclick = () => hls && hls.liveSyncPosition && (video.currentTime = hls.liveSyncPosition);
let idleT;
const wake = () => {
  stage.classList.add('show');
  stage.classList.remove('idle');
  clearTimeout(idleT);
  idleT = setTimeout(() => { stage.classList.remove('show'); if (!video.paused) stage.classList.add('idle'); }, 2800);
};
stage.addEventListener('pointermove', wake);
stage.addEventListener('pointerdown', wake);
$('overlay').addEventListener('click', (e) => {
  const act = e.target.dataset && e.target.dataset.act;
  if (act === 'retry' && S.cur) play(S.cur);
  if (act === 'next') step(1);
});

// prev/next walk the list the channel was launched from (a rail, the grid, or the recommendations)
function step(d) {
  let l = S.ctx.length > 1 ? S.ctx : S.list;
  if (!l.length) l = BESTMY;
  let i = l.findIndex((c) => S.cur && c.i === S.cur.i);
  i = i < 0 ? (d > 0 ? 0 : l.length - 1) : (i + d + l.length) % l.length;
  if (l === S.list && i >= S.shown) more();
  play(l[i]);
}
$('prevBtn').onclick = () => step(-1);
$('nextBtn').onclick = () => step(1);
$('favBtn').onclick = () => S.cur && toggleFav(S.cur.i);
$('closeBtn').onclick = () => {
  ++session;
  teardown();
  S.cur = null;
  S.ctx = [];
  $('player').hidden = true;
  $('recs').innerHTML = '';
  $('hero').hidden = false;
  document.body.classList.remove('playing');
  document.title = 'LegionFreeTv — Free live TV from around the world';
  markOn();
  renderChips();
  syncUrl();
};

function setMediaSession(ch) {
  if (!('mediaSession' in navigator)) return;
  navigator.mediaSession.metadata = new MediaMetadata({ title: ch.n, artist: 'LegionFreeTv', artwork: ch._l ? [{ src: ch._l }] : [] });
  navigator.mediaSession.setActionHandler('play', () => video.play());
  navigator.mediaSession.setActionHandler('pause', () => video.pause());
  navigator.mediaSession.setActionHandler('nexttrack', () => step(1));
  navigator.mediaSession.setActionHandler('previoustrack', () => step(-1));
}

// ------------------------------------------------------------------ events
function launch(cardEl) {
  const ch = BY.get(cardEl.dataset.id);
  if (!ch) return;
  const rail = cardEl.closest('.rail');
  S.ctx = rail ? [...rail.querySelectorAll('.card')].map((e) => BY.get(e.dataset.id)).filter(Boolean) : S.list;
  play(ch);
}

document.querySelector('main').addEventListener('click', (e) => {
  const t = e.target;
  const card = t.closest('.card');
  if (card) return t.closest('.star') ? toggleFav(card.dataset.id) : launch(card);
  const dir = t.closest('[data-dir]');
  if (dir) {
    const rail = dir.closest('.row').querySelector('.rail');
    return rail.scrollBy({ left: +dir.dataset.dir * rail.clientWidth * 0.85, behavior: 'smooth' });
  }
  const see = t.closest('[data-see]');
  if (see) {
    const v = see.dataset.see;
    return v === 'my' ? go('all', S.my) : v.startsWith('cat:') ? go(v.slice(4)) : go(v);
  }
  const cc = t.closest('[data-cc]');
  if (cc) return go('all', cc.dataset.cc);
  const pl = t.closest('[data-play]');
  if (pl) { S.ctx = BESTMY.slice(0, 24); return play(BY.get(pl.dataset.play)); }
  const g = t.closest('[data-go]');
  if (g) return go(g.dataset.go);
  if (t.closest('[data-act="random"]')) {
    const pool = (S.my ? BESTMY.filter((c) => c.c === S.my) : []).concat(BEST.slice(0, 400));
    S.ctx = pool;
    return play(pool[Math.floor(Math.random() * pool.length)]);
  }
});
document.querySelector('main').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.classList.contains('card')) launch(e.target);
});
// broken or tiny logos fall back to a neutral initials tile so every card keeps the same shape
function logoFallback(img) {
  if (img.tagName !== 'IMG' || !img.closest('.thumb')) return;
  const s = document.createElement('span');
  s.className = 'ini';
  s.textContent = img.dataset.ini || '?';
  img.replaceWith(s);
}
document.addEventListener('error', (e) => logoFallback(e.target), true);
document.addEventListener('load', (e) => {
  const i = e.target;
  if (i.tagName === 'IMG' && i.closest('.thumb') && i.naturalWidth && i.naturalWidth < 24 && i.naturalHeight < 24) logoFallback(i);
}, true);
$('nowLogo').onerror = (e) => (e.target.src = '');

$('chips').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (b) go(b.dataset.cat);
});
document.querySelector('.brand').addEventListener('click', (e) => { e.preventDefault(); go('home'); });
$('country').onchange = (e) => { S.cc = e.target.value; render(); };
$('sort').onchange = (e) => { S.sort = e.target.value; render(); };
$('my').onchange = (e) => { userPicked = true; setMy(e.target.value, true); };
let qT;
$('q').addEventListener('input', (e) => {
  clearTimeout(qT);
  qT = setTimeout(() => { S.q = e.target.value.trim(); render(); }, 90);
});
new IntersectionObserver((en) => en[0].isIntersecting && more(), { rootMargin: '800px' }).observe($('sentinel'));

document.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const t = e.target.tagName;
  if (t === 'INPUT' && e.target.type === 'search') {
    if (e.key === 'Escape') { e.target.value = ''; S.q = ''; e.target.blur(); render(); }
    return;
  }
  if (t === 'INPUT' || t === 'SELECT') return;
  const playing = S.cur && !$('player').hidden;
  switch (e.key) {
    case '/': e.preventDefault(); $('q').focus(); break;
    case ' ': case 'k': if (playing && t !== 'BUTTON') { e.preventDefault(); toggle(); } break;
    case 'm': playing && ((video.muted = !video.muted), syncAudioUi()); break;
    case 'f': playing && toggleFs(); break;
    case ']': case 'n': playing && step(1); break;
    case '[': case 'p': playing && step(-1); break;
    case 'ArrowUp': if (playing) { e.preventDefault(); video.muted = false; video.volume = Math.min(1, video.volume + 0.1); } break;
    case 'ArrowDown': if (playing) { e.preventDefault(); video.volume = Math.max(0, video.volume - 0.1); } break;
  }
});

// ------------------------------------------------------------------ boot
let userPicked = false;
(async () => {
  D = await load();
  prepare();
  const p = new URLSearchParams(location.hash.slice(1));
  const pc = p.get('cat');
  if (pc && (pc in ICONS || CATS.has(pc))) S.cat = pc;
  if (p.get('cc') && CN.has(p.get('cc'))) S.cc = p.get('cc');
  if (p.get('q')) { S.q = p.get('q'); $('q').value = S.q; }

  // wait briefly for the country; if the lookup is slow, show worldwide and switch when it lands
  const det = detectCountry();
  const first = await Promise.race([det, new Promise((r) => setTimeout(() => r(null), 1500))]);
  S.my = first || '';
  bestMy();
  $('boot').remove();
  renderCountries();
  render();
  if (first === null) det.then((c) => { if (!userPicked && c) setMy(c, false); });

  const ch = p.get('ch') && BY.get(p.get('ch'));
  if (ch) { S.ctx = []; play(ch); }
})();
})();
