import type { Channel, Country, PreparedCatalog, RawCatalogResponse, StreamAttempt, StreamTuple } from '../types/tv';

export function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export function formatQualityLabel(q: number): string {
  if (q >= 2160) return '4K';
  if (q >= 1080) return 'FHD';
  if (q >= 720) return 'HD';
  if (q > 0) return 'SD';
  return '';
}

export function getInitials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    const a = (words[0].match(/\p{L}|\p{N}/u) || [''])[0];
    const b = (words[1].match(/\p{L}|\p{N}/u) || [''])[0];
    const combined = (a + b).toUpperCase();
    if (combined) return combined;
  }
  const single = (name.match(/\p{L}|\p{N}/u) || ['TV'])[0];
  return single.toUpperCase();
}

export function hostOfUrl(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
}

export function prepareCatalog(raw: RawCatalogResponse): PreparedCatalog {
  const countryMap = new Map<string, Country>(raw.countries.map((c) => [c.code, c]));
  const categoryMap = new Map<string, string>(raw.cats.map((c) => [c.id, c.name]));
  const byId = new Map<string, Channel>();

  const countryCounts: Record<string, number> = {};
  const categoryCounts: Record<string, number> = {};
  let otherCount = 0;

  const channels: Channel[] = raw.ch.map((ch) => {
    const cn = countryMap.get(ch.c);
    const normalizedName = normalizeText(ch.n);
    const searchIndex = normalizeText(
      [ch.n, ch.x || '', cn ? cn.name : '', ch.g.map((g) => categoryMap.get(g) || '').join(' ')].join(' ')
    );
    const logoHttps = ch.l ? ch.l.replace(/^http:/i, 'https:') : '';

    let hash = 0;
    for (let i = 0; i < ch.n.length; i++) {
      hash = (hash * 31 + ch.n.charCodeAt(i)) | 0;
    }
    const hue = 205 + (Math.abs(hash) % 35);

    if (ch.c) {
      countryCounts[ch.c] = (countryCounts[ch.c] || 0) + 1;
    }
    if (!ch.g.length) {
      otherCount++;
    } else {
      for (const g of ch.g) {
        categoryCounts[g] = (categoryCounts[g] || 0) + 1;
      }
    }

    const prepared: Channel = {
      ...ch,
      normalizedName,
      searchIndex,
      logoHttps,
      rank: 0,
      hue,
    };
    byId.set(ch.i, prepared);
    return prepared;
  });

  const isHealthy = (ch: Channel) => (ch.s[0]?.[3] === 1 ? 1 : 0);

  const bestGlobal = channels.slice().sort((a, b) => {
    const logoDiff = (b.logoHttps ? 1 : 0) - (a.logoHttps ? 1 : 0);
    if (logoDiff !== 0) return logoDiff;
    const healthDiff = isHealthy(b) - isHealthy(a);
    if (healthDiff !== 0) return healthDiff;
    const qDiff = b.q - a.q;
    if (qDiff !== 0) return qDiff;
    return a.normalizedName.localeCompare(b.normalizedName);
  });

  bestGlobal.forEach((ch, idx) => {
    ch.rank = idx;
  });

  const byName = channels.slice().sort((a, b) => a.normalizedName.localeCompare(b.normalizedName));

  return {
    version: raw.v,
    proxyEnabled: Boolean(raw.proxy),
    probeCountry: raw.pc || '',
    categories: raw.cats,
    categoryMap,
    countries: raw.countries.filter((c) => countryCounts[c.code] > 0).sort((a, b) => a.name.localeCompare(b.name)),
    countryMap,
    countryCounts,
    categoryCounts,
    otherCount,
    channels,
    byId,
    bestGlobal,
    byName,
  };
}

export function prioritizeByCountry(bestGlobal: Channel[], myCountry: string): Channel[] {
  if (!myCountry) return bestGlobal;
  const local: Channel[] = [];
  const rest: Channel[] = [];
  for (const ch of bestGlobal) {
    if (ch.c === myCountry) local.push(ch);
    else rest.push(ch);
  }
  return local.concat(rest);
}

export function recommendChannels(
  current: Channel,
  catalog: PreparedCatalog,
  bestForUser: Channel[],
  myCountry: string,
  tiers: Map<string, number>,
  limit = 16
): Channel[] {
  const genres = new Set(current.g);
  const scored: Array<[number, Channel]> = [];

  for (const ch of catalog.channels) {
    if (ch.i === current.i) continue;
    if ((tiers.get(ch.i) ?? 2) >= 3) continue; // never suggest region-locked or offline channels
    let score = 0;
    for (const g of ch.g) {
      if (genres.has(g)) score += 3;
    }
    if (current.c && ch.c === current.c) score += 4;
    if (score === 0) continue;

    if (myCountry && ch.c === myCountry) score += 2;
    if (ch.logoHttps) score += 1;
    if (ch.q >= 1080) score += 2;
    else if (ch.q >= 720) score += 1;
    if (tiers.get(ch.i) === 0) score += 2;
    scored.push([score, ch]);
  }

  scored.sort((a, b) => b[0] - a[0] || a[1].rank - b[1].rank);
  const result = scored.slice(0, limit).map((item) => item[1]);

  if (result.length < limit) {
    const used = new Set(result.map((c) => c.i));
    used.add(current.i);
    for (const ch of bestForUser) {
      if (result.length >= limit) break;
      if (!used.has(ch.i)) {
        result.push(ch);
        used.add(ch.i);
      }
    }
  }

  return result;
}

export function buildStreamPlan(
  streams: StreamTuple[],
  badHosts: Set<string>,
  preferredSid?: string,
  proxyEnabled = true
): StreamAttempt[] {
  const attempts: StreamAttempt[] = [];
  const isHttpsPage = typeof window !== 'undefined' && window.location.protocol === 'https:';

  streams.forEach(([sid, quality, url], sourceIndex) => {
    const host = hostOfUrl(url);
    const isMixed = isHttpsPage && /^http:/i.test(url);
    const isBadHost = Boolean(host && badHosts.has(host));

    if (url && !isMixed && !isBadHost) {
      attempts.push({ sourceIndex, sid, mode: 'direct', url, host, quality });
    }
    if (proxyEnabled && sid) {
      attempts.push({
        sourceIndex,
        sid,
        mode: 'proxy',
        url: `/hls/${sid}.m3u8`,
        host,
        quality,
      });
    }
  });

  if (preferredSid) {
    const preferred = attempts.filter((a) => a.sid === preferredSid);
    const others = attempts.filter((a) => a.sid !== preferredSid);
    return preferred.concat(others);
  }

  return attempts;
}

export const STORAGE = {
  get<T>(key: string, fallback: T): T {
    try {
      const raw = localStorage.getItem(key);
      if (raw == null) return fallback;
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  },
  set(key: string, value: unknown): void {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // Ignore storage quota errors
    }
  },
};
