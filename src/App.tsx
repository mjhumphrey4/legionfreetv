import { LayoutGrid, List, Search, Tv, X } from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CategorySidebar } from './components/CategorySidebar';
import { ChannelCard } from './components/ChannelCard';
import { ChannelRail } from './components/ChannelRail';
import { ChannelTable } from './components/ChannelTable';
import { CollectionSpotlights } from './components/CollectionSpotlights';
import { CountriesDirectory } from './components/CountriesDirectory';
import { HeroShowcase } from './components/HeroShowcase';
import { TopBar } from './components/TopBar';
import {
  normalizeText,
  prepareCatalog,
  prioritizeByCountry,
  recommendChannels,
  STORAGE,
} from './data/catalog';
import {
  computeTiers,
  EMPTY_REACH,
  isPlayable,
  loadLocalReach,
  saveLocalReach,
  sortByTier,
  TierContext,
  type ReachContext,
  type Tier,
} from './data/reach';
import type {
  Channel,
  ChannelEpg,
  PreparedCatalog,
  PrimarySection,
  QualityFilter,
  RawCatalogResponse,
  SortMode,
  ViewDensity,
} from './types/tv';

const BATCH_SIZE = 60;
const TheaterPlayer = lazy(() =>
  import('./components/TheaterPlayer').then((m) => ({ default: m.TheaterPlayer }))
);
const HOME_CATEGORY_ROWS = [
  'news',
  'sports',
  'movies',
  'music',
  'entertainment',
  'documentary',
  'kids',
  'comedy',
  'education',
];

const toIptvCountry = (code: string) => (code === 'GB' ? 'UK' : code);

// Used only when the server cannot tell where the visitor is (no CDN header, no GeoIP).
async function detectFallbackCountry(countryMap: Map<string, unknown>): Promise<string> {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (tz) {
      const map = (await (await fetch('/tz.json')).json()) as Record<string, string>;
      const code = toIptvCountry(String(map[tz] || '').toUpperCase());
      if (code && countryMap.has(code)) return code;
    }
  } catch {
    // fall through to language detection
  }
  for (const lang of navigator.languages || [navigator.language]) {
    const region = toIptvCountry(((lang || '').split('-')[1] || '').toUpperCase());
    if (region && countryMap.has(region)) return region;
  }
  return '';
}

export default function App() {
  const [catalog, setCatalog] = useState<PreparedCatalog | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [section, setSection] = useState<PrimarySection>('discover');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [countryFilter, setCountryFilter] = useState<string>('');
  const [myCountry, setMyCountry] = useState<string>(() => {
    const saved = STORAGE.get<string | null>('my', null);
    return saved && saved !== 'ZZ' ? saved : '';
  });
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [sortMode, setSortMode] = useState<SortMode>('best');
  const [qualityFilter, setQualityFilter] = useState<QualityFilter>('all');
  const [density, setDensity] = useState<ViewDensity>('grid');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [favorites, setFavorites] = useState<Set<string>>(
    () => new Set(STORAGE.get<string[]>('fav', []))
  );
  const [recentIds, setRecentIds] = useState<string[]>(() =>
    STORAGE.get<string[]>('recent', [])
  );
  const [badHosts, setBadHosts] = useState<Set<string>>(
    () => new Set(STORAGE.get<string[]>('bad', []))
  );

  const [epgMap, setEpgMap] = useState<Record<string, ChannelEpg>>({});
  const requestedEpgRef = useRef<Set<string>>(new Set());
  const epgRetriesRef = useRef(0);
  const [epgTick, setEpgTick] = useState(0);

  // Where the visitor really is (server GeoIP / CDN header, then timezone), independent of the "my country" preference.
  const [viewerCountry, setViewerCountry] = useState('');
  const [learned, setLearned] = useState<Record<string, number>>({});
  // Snapshot: results from this session are saved for next time instead of re-sorting lists while browsing.
  const [localReach] = useState(loadLocalReach);

  const [currentChannel, setCurrentChannel] = useState<Channel | null>(null);
  const [playbackContext, setPlaybackContext] = useState<Channel[]>([]);
  const [visibleCount, setVisibleCount] = useState<number>(BATCH_SIZE);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);

  const fetchEpgForChannels = useCallback(async (channels: Channel[]) => {
    const pending = channels.filter((c) => !requestedEpgRef.current.has(c.i)).slice(0, 50);
    if (pending.length === 0) return;

    for (const c of pending) requestedEpgRef.current.add(c.i);

    try {
      const res = await fetch('/api/epg/batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          channels: pending.map((c) => ({ i: c.i, n: c.n, c: c.c })),
        }),
      });
      if (!res.ok) return;
      const data = (await res.json()) as { programs?: Record<string, ChannelEpg>; pending?: boolean };
      const programs = data.programs || {};
      if (Object.keys(programs).length > 0) {
        setEpgMap((prev) => ({ ...prev, ...programs }));
      }
      // Guides download in the background on the server: ask again for the channels it could not answer yet.
      if (data.pending && epgRetriesRef.current < 12) {
        epgRetriesRef.current++;
        for (const c of pending) if (!programs[c.i]) requestedEpgRef.current.delete(c.i);
        window.setTimeout(() => setEpgTick((t) => t + 1), 12000);
      }
    } catch {
      // EPG enrichment is progressive and non-blocking
    }
  }, []);

  const fetchCatalog = useCallback(async () => {
    setLoadError(null);
    try {
      const savedMy = STORAGE.get<string | null>('my', null);
      const reachPromise = fetch('/api/reach', { signal: AbortSignal.timeout(4000) })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null) as Promise<{ country?: string; learned?: Record<string, number> } | null>;

      const [res, reach] = await Promise.all([fetch('/api/data.json'), reachPromise]);
      if (!res.ok) throw new Error(`Catalog request failed (${res.status})`);
      const raw = (await res.json()) as RawCatalogResponse;
      const prepared = prepareCatalog(raw);

      let viewer = toIptvCountry(String(reach?.country || '').toUpperCase());
      if (!viewer) viewer = await detectFallbackCountry(prepared.countryMap);
      setLearned(reach?.learned || {});
      setViewerCountry(viewer);
      setCatalog(prepared);

      if (savedMy == null && viewer && prepared.countryMap.has(viewer)) setMyCountry(viewer);

      if (window.location.hash.length > 1) {
        const params = new URLSearchParams(window.location.hash.slice(1));
        const chId = params.get('ch');
        const sec = params.get('sec') as PrimarySection | null;
        const cat = params.get('cat');
        const cc = params.get('cc');
        const q = params.get('q');

        if (sec && ['discover', 'channels', 'countries', 'favorites', 'recent'].includes(sec)) {
          setSection(sec);
        }
        if (cat) {
          setSelectedCategory(cat);
          if (!sec) setSection('channels');
        }
        if (cc) setCountryFilter(cc);
        if (q) {
          setSearchQuery(q);
          if (!sec) setSection('channels');
        }
        if (chId && prepared.byId.has(chId)) {
          setCurrentChannel(prepared.byId.get(chId) || null);
        }
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load channel directory.');
    }
  }, []);

  useEffect(() => {
    fetchCatalog();
  }, [fetchCatalog]);

  useEffect(() => {
    if (!catalog) return;
    const timer = window.setTimeout(() => {
      const p = new URLSearchParams();
      if (section !== 'discover') p.set('sec', section);
      if (selectedCategory !== 'all') p.set('cat', selectedCategory);
      if (countryFilter) p.set('cc', countryFilter);
      if (searchQuery) p.set('q', searchQuery);
      if (currentChannel) p.set('ch', currentChannel.i);
      const nextHash = p.toString() ? `#${p.toString()}` : window.location.pathname;
      window.history.replaceState(null, '', nextHash);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [catalog, section, selectedCategory, countryFilter, searchQuery, currentChannel]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inField =
        target && (target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA');
      if (e.key === '/' && !inField) {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key === 'Escape' && document.activeElement === searchInputRef.current) {
        searchInputRef.current?.blur();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const reachCtx = useMemo<ReachContext>(
    () => ({
      viewer: viewerCountry,
      probe: catalog?.probeCountry || '',
      learned,
      local: localReach,
    }),
    [viewerCountry, catalog, learned, localReach]
  );

  // Every list below is ordered playable-first: region-locked and offline channels always come last.
  const tiers = useMemo(
    () => (catalog ? computeTiers(catalog.channels, reachCtx) : new Map<string, Tier>()),
    [catalog, reachCtx]
  );

  const playableCount = useMemo(() => {
    let n = 0;
    for (const t of tiers.values()) if (isPlayable(t)) n++;
    return n;
  }, [tiers]);

  const bestGlobalUser = useMemo(
    () => (catalog ? sortByTier(catalog.bestGlobal, tiers) : []),
    [catalog, tiers]
  );

  const byNameUser = useMemo(
    () => (catalog ? sortByTier(catalog.byName, tiers) : []),
    [catalog, tiers]
  );

  const bestForUser = useMemo(
    () => sortByTier(prioritizeByCountry(bestGlobalUser, myCountry), tiers),
    [bestGlobalUser, myCountry, tiers]
  );

  const sidebarCategories = useMemo(() => {
    if (!catalog) return [];
    const list = catalog.categories
      .filter((c) => (catalog.categoryCounts[c.id] || 0) > 0)
      .map((c) => ({
        id: c.id,
        name: c.name,
        count: catalog.categoryCounts[c.id] || 0,
      }))
      .sort((a, b) => b.count - a.count);

    if (catalog.otherCount > 0) {
      list.push({ id: 'other', name: 'Other', count: catalog.otherCount });
    }
    return list;
  }, [catalog]);

  const filteredChannels = useMemo(() => {
    if (!catalog) return [];
    const base = sortMode === 'name' ? byNameUser : bestForUser;
    let items: Channel[];

    if (section === 'favorites') {
      items = base.filter((c) => favorites.has(c.i));
    } else if (section === 'recent') {
      items = sortByTier(
        recentIds.map((id) => catalog.byId.get(id)).filter((c): c is Channel => Boolean(c)),
        tiers
      );
    } else if (selectedCategory === 'other') {
      items = base.filter((c) => c.g.length === 0);
    } else if (selectedCategory !== 'all') {
      items = base.filter((c) => c.g.includes(selectedCategory));
    } else {
      items = base;
    }

    if (countryFilter) {
      items = items.filter((c) => c.c === countryFilter);
    }

    if (qualityFilter === 'fhd') {
      items = items.filter((c) => c.q >= 1080);
    } else if (qualityFilter === 'hd') {
      items = items.filter((c) => c.q >= 720);
    }

    const qNorm = normalizeText(searchQuery);
    if (qNorm) {
      const tokens = qNorm.split(' ').filter(Boolean);
      const scored: Array<[number, Channel]> = [];
      for (const ch of items) {
        if (!tokens.every((t) => ch.searchIndex.includes(t))) continue;
        const score =
          ch.normalizedName === qNorm
            ? 0
            : ch.normalizedName.startsWith(qNorm)
              ? 1
              : ch.normalizedName.includes(' ' + qNorm)
                ? 2
                : ch.normalizedName.includes(qNorm)
                  ? 3
                  : 4;
        scored.push([score, ch]);
      }
      scored.sort((a, b) => (tiers.get(a[1].i) ?? 2) - (tiers.get(b[1].i) ?? 2) || a[0] - b[0]);
      items = scored.map((item) => item[1]);
    }

    return items;
  }, [
    catalog,
    sortMode,
    bestForUser,
    byNameUser,
    tiers,
    section,
    favorites,
    recentIds,
    selectedCategory,
    countryFilter,
    qualityFilter,
    searchQuery,
  ]);

  useEffect(() => {
    setVisibleCount(BATCH_SIZE);
  }, [section, selectedCategory, countryFilter, searchQuery, sortMode, qualityFilter]);

  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || visibleCount >= filteredChannels.length) return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setVisibleCount((prev) => Math.min(filteredChannels.length, prev + BATCH_SIZE));
        }
      },
      { rootMargin: '500px' }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [visibleCount, filteredChannels.length]);

  const recommendations = useMemo(() => {
    if (!currentChannel || !catalog) return [];
    return recommendChannels(currentChannel, catalog, bestForUser, myCountry, tiers, 16);
  }, [currentChannel, catalog, bestForUser, myCountry, tiers]);

  const showBrowseList =
    section === 'channels' ||
    section === 'favorites' ||
    section === 'recent' ||
    searchQuery.trim().length > 0;

  const visibleSlice = useMemo(
    () => filteredChannels.slice(0, visibleCount),
    [filteredChannels, visibleCount]
  );

  // Fetch EPG progressively for currently active channel, recommendations, and visible channels
  useEffect(() => {
    if (!catalog) return;
    const batch: Channel[] = [];
    if (currentChannel) batch.push(currentChannel);
    if (recommendations.length > 0) batch.push(...recommendations);
    if (showBrowseList) {
      batch.push(...visibleSlice.slice(0, 40));
    } else if (section === 'discover') {
      const localOrGlobal = myCountry
        ? bestForUser.filter((c) => c.c === myCountry).slice(0, 20)
        : bestGlobalUser.slice(0, 20);
      batch.push(...localOrGlobal);
      batch.push(...bestForUser.filter((c) => c.g.includes('movies')).slice(0, 14));
      batch.push(...bestForUser.filter((c) => c.g.includes('news')).slice(0, 12));
    }
    const playable = batch.filter((c) => isPlayable(tiers.get(c.i) ?? 2));
    if (playable.length > 0) {
      fetchEpgForChannels(playable);
    }
  }, [
    catalog,
    currentChannel,
    recommendations,
    showBrowseList,
    visibleSlice,
    section,
    myCountry,
    bestForUser,
    bestGlobalUser,
    tiers,
    epgTick,
    fetchEpgForChannels,
  ]);

  const handlePlayChannel = useCallback((channel: Channel, contextList?: Channel[]) => {
    setCurrentChannel(channel);
    if (contextList && contextList.length > 0) {
      setPlaybackContext(contextList);
    }
    setRecentIds((prev) => {
      const next = [channel.i, ...prev.filter((id) => id !== channel.i)].slice(0, 40);
      STORAGE.set('recent', next);
      return next;
    });
  }, []);

  // The player tells us which sources really played (or all failed) on this connection; remember it and share it
  // with the server so other visitors from this country get accurate ordering.
  const handleReport = useCallback((results: Array<[string, 1 | -1]>) => {
    if (results.length === 0) return;
    saveLocalReach(results);
    fetch('/api/report', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ r: results }),
      keepalive: true,
    }).catch(() => {});
  }, []);

  const handleToggleFavorite = useCallback((channelId: string) => {
    setFavorites((prev) => {
      const next = new Set(prev);
      if (next.has(channelId)) next.delete(channelId);
      else next.add(channelId);
      STORAGE.set('fav', Array.from(next));
      return next;
    });
  }, []);

  const handleMarkBadHost = useCallback((host: string) => {
    setBadHosts((prev) => {
      if (prev.has(host)) return prev;
      const next = new Set(prev);
      next.add(host);
      STORAGE.set('bad', Array.from(next).slice(-500));
      return next;
    });
  }, []);

  const handleChangeMyCountry = useCallback((code: string) => {
    setMyCountry(code);
    STORAGE.set('my', code || 'ZZ');
  }, []);

  const handleSurpriseMe = useCallback(() => {
    if (!catalog) return;
    const playable = bestForUser.filter((c) => isPlayable(tiers.get(c.i) ?? 2));
    const pool = playable.filter((c) => c.logoHttps && (!myCountry || c.c === myCountry)).slice(0, 120);
    const activePool = pool.length >= 6 ? pool : playable.slice(0, 200);
    if (activePool.length === 0) return;
    const pick = activePool[Math.floor(Math.random() * activePool.length)];
    handlePlayChannel(pick, activePool);
  }, [catalog, bestForUser, myCountry, tiers, handlePlayChannel]);

  const handleStepChannel = useCallback(
    (direction: -1 | 1) => {
      if (!currentChannel || !catalog) return;
      const list =
        playbackContext.length > 1
          ? playbackContext
          : filteredChannels.length > 1
            ? filteredChannels
            : bestForUser;
      if (list.length === 0) return;
      const idx = list.findIndex((c) => c.i === currentChannel.i);
      // Skip channels that are region-locked or offline for this viewer.
      for (let step = 1; step <= list.length; step++) {
        const cand = list[(((idx < 0 ? -1 : idx) + direction * step) % list.length + list.length) % list.length];
        if (cand.i !== currentChannel.i && isPlayable(tiers.get(cand.i) ?? 2)) {
          handlePlayChannel(cand, list);
          return;
        }
      }
    },
    [currentChannel, catalog, playbackContext, filteredChannels, bestForUser, tiers, handlePlayChannel]
  );

  const handleNavigateSection = (nextSection: PrimarySection) => {
    setSection(nextSection);
    if (nextSection === 'discover') {
      setSelectedCategory('all');
      setCountryFilter('');
      setSearchQuery('');
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSelectSidebarCategory = (catId: string) => {
    setSelectedCategory(catId);
    if (section === 'discover' || section === 'countries') {
      setSection('channels');
    }
  };

  const featuredChannel = useMemo(() => {
    if (!bestForUser.length) return undefined;
    if (myCountry) {
      return bestForUser.find((c) => c.c === myCountry && c.logoHttps) || bestForUser[0];
    }
    return bestForUser[0];
  }, [bestForUser, myCountry]);

  const myCountryObj = catalog && myCountry ? catalog.countryMap.get(myCountry) : undefined;

  const activeCategoryLabel = useMemo(() => {
    if (section === 'favorites') return 'Saved Favorites';
    if (section === 'recent') return 'Watch History';
    if (selectedCategory === 'all') return 'All Channels';
    if (selectedCategory === 'other') return 'Other Channels';
    return catalog?.categoryMap.get(selectedCategory) || 'Channels';
  }, [section, selectedCategory, catalog]);

  return (
    <TierContext.Provider value={tiers}>
    <div className="min-h-screen text-[#F3F7FF]">
      <TopBar
        activeSection={section}
        onNavigate={handleNavigateSection}
        onSurpriseMe={handleSurpriseMe}
        mobileMenuOpen={mobileMenuOpen}
        onToggleMobileMenu={() => setMobileMenuOpen((o) => !o)}
        favoritesCount={favorites.size}
        recentCount={recentIds.length}
        hasActiveChannel={Boolean(currentChannel)}
      />

      <div className="mx-auto flex max-w-[1600px]">
        {catalog && (
          <CategorySidebar
            categories={sidebarCategories}
            totalChannels={catalog.channels.length}
            selectedCategory={selectedCategory}
            onSelectCategory={handleSelectSidebarCategory}
            countries={catalog.countries}
            countryCounts={catalog.countryCounts}
            myCountry={myCountry}
            onChangeMyCountry={handleChangeMyCountry}
            mobileOpen={mobileMenuOpen}
            onCloseMobile={() => setMobileMenuOpen(false)}
            activeSection={section}
            onNavigateSection={handleNavigateSection}
          />
        )}

        <main className="min-w-0 flex-1 px-4 py-5 sm:px-6 lg:px-8 lg:py-6">
          {/* Loading State */}
          {!catalog && !loadError && (
            <div className="space-y-6" aria-label="Loading broadcast catalog">
              <div className="h-12 w-full rounded-xl bg-[#101824] animate-pulse" />
              <div className="h-[300px] w-full rounded-2xl bg-[#101824] animate-pulse" />
              <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                <div className="aspect-[16/9] rounded-xl bg-[#101824] animate-pulse" />
                <div className="aspect-[16/9] rounded-xl bg-[#101824] animate-pulse" />
                <div className="aspect-[16/9] rounded-xl bg-[#101824] animate-pulse" />
              </div>
            </div>
          )}

          {/* Error State */}
          {loadError && (
            <div className="mx-auto my-12 max-w-lg rounded-2xl border border-white/[0.1] bg-[#101824] p-8 text-center">
              <Tv className="mx-auto h-10 w-10 text-[#63F4CC]" aria-hidden="true" />
              <h1 className="mt-4 font-display text-[20px] font-bold text-[#F3F7FF]">
                Channel catalog unavailable
              </h1>
              <p className="mt-2 text-[14px] text-[#94A3B8]">{loadError}</p>
              <button
                type="button"
                onClick={fetchCatalog}
                className="green-grad green-grad-hover mt-5 rounded-lg px-5 py-2.5 text-[13px] font-semibold text-[#042419]"
              >
                Reconnect Catalog
              </button>
            </div>
          )}

          {/* Main Workspace */}
          {catalog && (
            <div className="space-y-7">
              {/* Workspace Search & Filter Bar */}
              <div className="flex flex-col gap-3 rounded-xl border border-white/[0.08] bg-[#0E1520] p-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="relative flex-1">
                  <Search
                    className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B]"
                    aria-hidden="true"
                  />
                  <input
                    ref={searchInputRef}
                    type="search"
                    value={searchQuery}
                    onChange={(e) => {
                      const val = e.target.value;
                      setSearchQuery(val);
                      if (val.trim() && section === 'countries') {
                        setSection('channels');
                      }
                    }}
                    placeholder="Search channels, networks, countries, or genres..."
                    aria-label="Search channels"
                    className="w-full rounded-lg border border-white/[0.08] bg-[#080C12] py-2 pl-10 pr-16 text-[14px] text-[#F3F7FF] placeholder:text-[#64748B] outline-none transition-colors focus:border-[#63F4CC]"
                  />
                  {searchQuery ? (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      aria-label="Clear search"
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-[#94A3B8] hover:text-white"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  ) : (
                    <kbd className="pointer-events-none absolute right-3 top-1/2 hidden -translate-y-1/2 rounded border border-white/10 bg-[#101824] px-1.5 py-0.5 font-mono text-[11px] text-[#64748B] sm:inline-block">
                      /
                    </kbd>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <select
                    aria-label="Filter by country"
                    value={countryFilter}
                    onChange={(e) => {
                      setCountryFilter(e.target.value);
                      if (section === 'discover' || section === 'countries') {
                        setSection('channels');
                      }
                    }}
                    className="max-w-[180px] rounded-lg border border-white/[0.08] bg-[#080C12] px-3 py-2 text-[13px] text-[#E2E8F0] outline-none focus:border-[#63F4CC]"
                  >
                    <option value="">All Countries</option>
                    {catalog.countries.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.flag ? `${c.flag} ` : ''}
                        {c.name} ({catalog.countryCounts[c.code] || 0})
                      </option>
                    ))}
                  </select>

                  <div
                    role="group"
                    aria-label="Quality filter"
                    className="flex items-center rounded-lg border border-white/[0.08] bg-[#080C12] p-0.5"
                  >
                    {(
                      [
                        { id: 'all', label: 'All' },
                        { id: 'hd', label: 'HD+' },
                        { id: 'fhd', label: 'FHD/4K' },
                      ] as const
                    ).map((q) => (
                      <button
                        key={q.id}
                        type="button"
                        onClick={() => {
                          setQualityFilter(q.id);
                          if (section === 'discover' || section === 'countries') {
                            setSection('channels');
                          }
                        }}
                        className={`rounded-md px-2.5 py-1.5 text-[12px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                          qualityFilter === q.id
                            ? 'bg-gradient-to-r from-[#63F4CC]/20 to-[#10B981]/10 text-[#63F4CC]'
                            : 'text-[#94A3B8] hover:text-white'
                        }`}
                      >
                        {q.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Active Theater Video Player */}
              {currentChannel && (
                <Suspense fallback={<div className="aspect-video w-full animate-pulse rounded-2xl bg-[#101824]" />}>
                <TheaterPlayer
                  channel={currentChannel}
                  country={catalog.countryMap.get(currentChannel.c)}
                  categoryMap={catalog.categoryMap}
                  epg={epgMap[currentChannel.i]}
                  epgMap={epgMap}
                  recommendations={recommendations}
                  countryMap={catalog.countryMap}
                  isFavorite={favorites.has(currentChannel.i)}
                  onToggleFavorite={handleToggleFavorite}
                  onSelectChannel={(ch) => handlePlayChannel(ch, recommendations)}
                  onStepChannel={handleStepChannel}
                  onClose={() => setCurrentChannel(null)}
                  proxyEnabled={catalog.proxyEnabled}
                  badHosts={badHosts}
                  onMarkBadHost={handleMarkBadHost}
                  reach={reachCtx}
                  onReport={handleReport}
                />
                </Suspense>
              )}

              {/* Countries Directory View */}
              {section === 'countries' && !searchQuery.trim() && (
                <CountriesDirectory
                  countries={catalog.countries}
                  countryCounts={catalog.countryCounts}
                  myCountry={myCountry}
                  onSelectCountry={(code) => {
                    setCountryFilter(code);
                    setSelectedCategory('all');
                    setSection('channels');
                  }}
                />
              )}

              {/* Discover View */}
              {!showBrowseList && section === 'discover' && (
                <div className="space-y-8">
                  {!currentChannel && (
                    <HeroShowcase
                      featuredChannel={featuredChannel}
                      featuredCountry={
                        featuredChannel ? catalog.countryMap.get(featuredChannel.c) : undefined
                      }
                      myCountry={myCountryObj}
                      totalChannels={playableCount}
                      totalCountries={catalog.countries.length}
                      totalCategories={catalog.categories.length}
                      onPlayChannel={(ch) => handlePlayChannel(ch, bestForUser)}
                      onBrowseAll={() => {
                        setSelectedCategory('all');
                        setSection('channels');
                      }}
                    />
                  )}

                  <CollectionSpotlights
                    counts={catalog.categoryCounts}
                    onSelectCategory={(catId) => {
                      setSelectedCategory(catId);
                      setSection('channels');
                    }}
                  />

                  <ChannelRail
                    title={
                      myCountryObj
                        ? `Popular in ${myCountryObj.name}`
                        : 'Popular Worldwide'
                    }
                    subtitle={
                      myCountryObj
                        ? 'Prioritized local networks based on your region'
                        : 'High-availability streams sorted by broadcast quality'
                    }
                    channels={
                      myCountry
                        ? bestForUser.filter((c) => c.c === myCountry).slice(0, 20)
                        : bestGlobalUser.slice(0, 20)
                    }
                    countryMap={catalog.countryMap}
                    categoryMap={catalog.categoryMap}
                    epgMap={epgMap}
                    favorites={favorites}
                    currentChannelId={currentChannel?.i}
                    onPlay={(ch) => handlePlayChannel(ch, bestForUser)}
                    onToggleFavorite={handleToggleFavorite}
                    onSeeAll={() => {
                      if (myCountry) setCountryFilter(myCountry);
                      setSelectedCategory('all');
                      setSection('channels');
                    }}
                  />

                  {favorites.size > 0 && (
                    <ChannelRail
                      title="Your Favorites"
                      channels={Array.from(favorites)
                        .map((id) => catalog.byId.get(id))
                        .filter((c): c is Channel => Boolean(c))
                        .slice(0, 20)}
                      countryMap={catalog.countryMap}
                      categoryMap={catalog.categoryMap}
                      epgMap={epgMap}
                      favorites={favorites}
                      currentChannelId={currentChannel?.i}
                      onPlay={(ch) => handlePlayChannel(ch)}
                      onToggleFavorite={handleToggleFavorite}
                      onSeeAll={() => setSection('favorites')}
                    />
                  )}

                  {recentIds.length > 0 && (
                    <ChannelRail
                      title="Continue Watching"
                      channels={recentIds
                        .map((id) => catalog.byId.get(id))
                        .filter((c): c is Channel => Boolean(c))
                        .slice(0, 20)}
                      countryMap={catalog.countryMap}
                      categoryMap={catalog.categoryMap}
                      epgMap={epgMap}
                      favorites={favorites}
                      currentChannelId={currentChannel?.i}
                      onPlay={(ch) => handlePlayChannel(ch)}
                      onToggleFavorite={handleToggleFavorite}
                      onSeeAll={() => setSection('recent')}
                    />
                  )}

                  {HOME_CATEGORY_ROWS.map((catId) => {
                    const catName = catalog.categoryMap.get(catId);
                    if (!catName) return null;
                    const list = bestForUser.filter((c) => c.g.includes(catId)).slice(0, 18);
                    if (list.length < 4) return null;
                    return (
                      <ChannelRail
                        key={catId}
                        title={catName}
                        channels={list}
                        countryMap={catalog.countryMap}
                        categoryMap={catalog.categoryMap}
                        epgMap={epgMap}
                        favorites={favorites}
                        currentChannelId={currentChannel?.i}
                        onPlay={(ch) => handlePlayChannel(ch, list)}
                        onToggleFavorite={handleToggleFavorite}
                        onSeeAll={() => {
                          setSelectedCategory(catId);
                          setSection('channels');
                        }}
                      />
                    );
                  })}
                </div>
              )}

              {/* Filtered Grid / Compact Table View */}
              {showBrowseList && (
                <section aria-label="Channel browser" className="space-y-4">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <h1 className="font-display text-[24px] font-bold tracking-tight text-[#F3F7FF]">
                        {searchQuery.trim()
                          ? `Results for "${searchQuery.trim()}"`
                          : activeCategoryLabel}
                        {countryFilter && catalog.countryMap.get(countryFilter)
                          ? ` · ${catalog.countryMap.get(countryFilter)?.name}`
                          : ''}
                      </h1>
                      <p className="mt-0.5 font-mono text-[12px] text-[#94A3B8] tabular-nums">
                        {filteredChannels.length.toLocaleString()}{' '}
                        {filteredChannels.length === 1 ? 'channel' : 'channels'}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5">
                      {(selectedCategory !== 'all' ||
                        countryFilter ||
                        qualityFilter !== 'all' ||
                        searchQuery) && (
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedCategory('all');
                            setCountryFilter('');
                            setQualityFilter('all');
                            setSearchQuery('');
                          }}
                          className="rounded-lg border border-white/[0.08] bg-[#101824] px-3 py-1.5 text-[12px] font-medium text-[#CBD5E1] transition-colors hover:border-[#63F4CC]/40 hover:text-white"
                        >
                          Reset Filters
                        </button>
                      )}

                      <select
                        aria-label="Sort channels"
                        value={sortMode}
                        onChange={(e) => setSortMode(e.target.value as SortMode)}
                        className="rounded-lg border border-white/[0.08] bg-[#101824] px-3 py-1.5 text-[13px] text-[#E2E8F0] outline-none focus:border-[#63F4CC]"
                      >
                        <option value="best">Best Quality First</option>
                        <option value="name">Alphabetical (A to Z)</option>
                      </select>

                      <div
                        role="group"
                        aria-label="Layout density"
                        className="flex items-center rounded-lg border border-white/[0.08] bg-[#101824] p-0.5"
                      >
                        <button
                          type="button"
                          onClick={() => setDensity('grid')}
                          aria-label="Grid view"
                          className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[12px] font-medium transition-colors ${
                            density === 'grid'
                              ? 'bg-gradient-to-r from-[#63F4CC]/20 to-[#10B981]/10 text-[#63F4CC]'
                              : 'text-[#94A3B8] hover:text-white'
                          }`}
                        >
                          <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Grid</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setDensity('compact')}
                          aria-label="Compact list view"
                          className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[12px] font-medium transition-colors ${
                            density === 'compact'
                              ? 'bg-gradient-to-r from-[#63F4CC]/20 to-[#10B981]/10 text-[#63F4CC]'
                              : 'text-[#94A3B8] hover:text-white'
                          }`}
                        >
                          <List className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>List</span>
                        </button>
                      </div>
                    </div>
                  </div>

                  {filteredChannels.length === 0 ? (
                    <div className="rounded-xl border border-white/[0.08] bg-[#0F1622] px-6 py-16 text-center">
                      <p className="text-[15px] font-medium text-[#CBD5E1]">
                        {section === 'favorites'
                          ? 'No favorite channels saved yet.'
                          : section === 'recent'
                            ? 'No watch history yet.'
                            : 'No channels match your current filters.'}
                      </p>
                      <p className="mt-1 text-[13px] text-[#64748B]">
                        {section === 'favorites'
                          ? 'Select the star button on any channel card to bookmark it here.'
                          : 'Try clearing your search query or switching regions.'}
                      </p>
                    </div>
                  ) : density === 'grid' ? (
                    <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5">
                      {visibleSlice.map((ch) => (
                        <ChannelCard
                          key={ch.i}
                          channel={ch}
                          country={catalog.countryMap.get(ch.c)}
                          categoryMap={catalog.categoryMap}
                          epg={epgMap[ch.i]}
                          isFavorite={favorites.has(ch.i)}
                          isPlaying={currentChannel?.i === ch.i}
                          onPlay={(selected) => handlePlayChannel(selected, filteredChannels)}
                          onToggleFavorite={handleToggleFavorite}
                        />
                      ))}
                    </div>
                  ) : (
                    <ChannelTable
                      channels={visibleSlice}
                      countryMap={catalog.countryMap}
                      categoryMap={catalog.categoryMap}
                      epgMap={epgMap}
                      favorites={favorites}
                      currentChannelId={currentChannel?.i}
                      onPlay={(selected) => handlePlayChannel(selected, filteredChannels)}
                      onToggleFavorite={handleToggleFavorite}
                    />
                  )}

                  {visibleCount < filteredChannels.length && (
                    <div ref={sentinelRef} className="flex justify-center py-6">
                      <button
                        type="button"
                        onClick={() =>
                          setVisibleCount((prev) =>
                            Math.min(filteredChannels.length, prev + BATCH_SIZE)
                          )
                        }
                        className="rounded-lg border border-white/[0.1] bg-[#101824] px-5 py-2 text-[13px] font-medium text-[#CBD5E1] transition-colors hover:border-[#63F4CC]/40 hover:text-white"
                      >
                        Load More ({(filteredChannels.length - visibleCount).toLocaleString()} remaining)
                      </button>
                    </div>
                  )}
                </section>
              )}

              {/* Quiet Editorial Footer */}
              <footer className="border-t border-white/[0.07] pt-6 text-center text-[12px] text-[#64748B]">
                Channel directory indexed from{' '}
                <a
                  href="https://github.com/iptv-org/iptv"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[#63F4CC]/85 underline decoration-[#63F4CC]/30 underline-offset-4 hover:text-[#63F4CC]"
                >
                  iptv-org
                </a>
                . Live guide data aggregated where public XMLTV or FAST schedules are available.
              </footer>
            </div>
          )}
        </main>
      </div>
    </div>
    </TierContext.Provider>
  );
}
