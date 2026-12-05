export type StreamTuple = [
  sid: string,
  quality: number,
  url: string,
  /** Result of the server-side test: 1 ok, 0 untested, 2 restricted (401/403/451), -1 dead. */
  status: number,
  /** 1 when the source is flagged as geo-blocked upstream. */
  geo: number,
];

export interface RawChannel {
  i: string;
  n: string;
  c: string;
  g: string[];
  l: string;
  q: number;
  x?: string;
  s: StreamTuple[];
}

export interface Category {
  id: string;
  name: string;
}

export interface Country {
  code: string;
  name: string;
  flag?: string;
}

export interface RawCatalogResponse {
  v: number;
  proxy?: boolean;
  /** Country the server tested streams from. */
  pc?: string;
  cats: Category[];
  countries: Country[];
  ch: RawChannel[];
}

export interface Channel extends RawChannel {
  normalizedName: string;
  searchIndex: string;
  logoHttps: string;
  rank: number;
  hue: number;
}

export interface PreparedCatalog {
  version: number;
  proxyEnabled: boolean;
  probeCountry: string;
  categories: Category[];
  categoryMap: Map<string, string>;
  countries: Country[];
  countryMap: Map<string, Country>;
  countryCounts: Record<string, number>;
  categoryCounts: Record<string, number>;
  otherCount: number;
  channels: Channel[];
  byId: Map<string, Channel>;
  bestGlobal: Channel[];
  byName: Channel[];
}

export type PrimarySection = 'discover' | 'channels' | 'countries' | 'favorites' | 'recent';
export type SortMode = 'best' | 'name';
export type QualityFilter = 'all' | 'hd' | 'fhd';
export type ViewDensity = 'grid' | 'compact';

export interface StreamAttempt {
  sourceIndex: number;
  sid: string;
  mode: 'direct' | 'proxy';
  url: string;
  host: string;
  quality: number;
  directFailedHost?: string | null;
}

export interface EpgProgramItem {
  title: string;
  start: number;
  stop: number;
  desc?: string;
}

export interface ChannelEpg {
  now: EpgProgramItem | null;
  next: EpgProgramItem | null;
  source: string;
}
