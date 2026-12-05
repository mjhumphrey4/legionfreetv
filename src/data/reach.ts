import { createContext, useContext } from 'react';
import type { Channel, StreamTuple } from '../types/tv';
import { STORAGE } from './catalog';

/*
 * Playability ranking, relative to the visitor.
 *
 * The server tests every stream from ITS connection (country `probe`). That result only means something
 * for a visitor in the same country, so for everyone else we combine it with:
 *  - what real viewers in the visitor's country reported (`learned`, from /api/reach),
 *  - what this browser itself managed to play before (`local`),
 *  - the upstream "Geo-blocked" flag and the channel's home country.
 */
export const TIER = { OK: 0, LIKELY: 1, UNKNOWN: 2, GEO: 3, DEAD: 4 } as const;
export type Tier = (typeof TIER)[keyof typeof TIER];

export interface ReachContext {
  viewer: string;
  probe: string;
  learned: Record<string, number>;
  local: Record<string, [number, number]>;
}

export const EMPTY_REACH: ReachContext = { viewer: '', probe: '', learned: {}, local: {} };

const OK_TTL = 14 * 86400e3;
const BAD_TTL = 3 * 86400e3;

export function loadLocalReach(): ReachContext['local'] {
  const raw = STORAGE.get<ReachContext['local']>('reach', {});
  const now = Date.now();
  const out: ReachContext['local'] = {};
  for (const sid in raw) {
    const [v, ts] = raw[sid];
    if (now - ts < (v === 1 ? OK_TTL : BAD_TTL)) out[sid] = [v, ts];
  }
  return out;
}

export function saveLocalReach(results: Array<[string, 1 | -1]>): void {
  const cur = loadLocalReach();
  const now = Date.now();
  for (const [sid, v] of results) cur[sid] = [v, now];
  const keys = Object.keys(cur);
  if (keys.length > 3000) for (const k of keys.slice(0, keys.length - 3000)) delete cur[k];
  STORAGE.set('reach', cur);
}

export function streamTier(s: StreamTuple, chCountry: string, ctx: ReachContext): Tier {
  const [sid, , , h, geo] = s;
  const { viewer, probe } = ctx;
  const sameVantage = Boolean(viewer && probe && viewer === probe);
  const home = Boolean(chCountry && chCountry === viewer);

  const verdict = ctx.local[sid]?.[0] ?? ctx.learned[sid];
  if (verdict === 1) return TIER.OK;
  if (verdict === -1) return h === -1 ? TIER.DEAD : TIER.GEO;

  if (h === 1) {
    if (sameVantage) return TIER.OK;
    if (!geo) return TIER.LIKELY;
    if (home) return TIER.LIKELY;
    return viewer ? TIER.GEO : TIER.UNKNOWN;
  }
  if (h === 2) {
    if (sameVantage) return TIER.GEO;
    if (!viewer || !chCountry) return TIER.UNKNOWN;
    return home ? TIER.LIKELY : TIER.GEO;
  }
  if (h === -1) {
    // Dead from the server's country can still be alive for viewers in the channel's home country.
    return !sameVantage && geo && home ? TIER.UNKNOWN : TIER.DEAD;
  }
  if (geo) return home || !viewer ? TIER.UNKNOWN : TIER.GEO;
  return TIER.UNKNOWN;
}

export function channelTier(ch: Channel, ctx: ReachContext): Tier {
  let best: Tier = TIER.DEAD;
  for (const s of ch.s) {
    const t = streamTier(s, ch.c, ctx);
    if (t < best) best = t;
    if (best === TIER.OK) break;
  }
  return best;
}

export function computeTiers(channels: Channel[], ctx: ReachContext): Map<string, Tier> {
  const map = new Map<string, Tier>();
  for (const ch of channels) map.set(ch.i, channelTier(ch, ctx));
  return map;
}

/** Streams of a channel, best-for-this-viewer first (stable, so the server's order breaks ties). */
export function orderStreams(ch: Channel, ctx: ReachContext): StreamTuple[] {
  return ch.s
    .map((s, idx) => ({ s, idx, t: streamTier(s, ch.c, ctx) }))
    .sort((a, b) => a.t - b.t || a.idx - b.idx)
    .map((x) => x.s);
}

/** Stable sort that always pushes region-locked and offline channels to the end. */
export function sortByTier<T extends { i: string }>(list: T[], tiers: Map<string, Tier>): T[] {
  const t = (c: T) => tiers.get(c.i) ?? TIER.UNKNOWN;
  return list.slice().sort((a, b) => t(a) - t(b));
}

export const isPlayable = (t: Tier) => t < TIER.GEO;

export function tierLabel(t: Tier): string {
  if (t === TIER.GEO) return 'Not in your region';
  if (t === TIER.DEAD) return 'Offline';
  return '';
}

export const TierContext = createContext<Map<string, Tier>>(new Map());
export const useTier = (id: string): Tier => useContext(TierContext).get(id) ?? TIER.UNKNOWN;
