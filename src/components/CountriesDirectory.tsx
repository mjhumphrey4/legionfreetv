import { ArrowRight, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { normalizeText } from '../data/catalog';
import type { Country } from '../types/tv';

interface CountriesDirectoryProps {
  countries: Country[];
  countryCounts: Record<string, number>;
  myCountry: string;
  onSelectCountry: (code: string) => void;
}

export function CountriesDirectory({
  countries,
  countryCounts,
  myCountry,
  onSelectCountry,
}: CountriesDirectoryProps) {
  const [filterQuery, setFilterQuery] = useState('');
  const [sortBy, setSortBy] = useState<'count' | 'alpha'>('count');

  const filtered = useMemo(() => {
    const q = normalizeText(filterQuery);
    const list = q
      ? countries.filter((c) => normalizeText(c.name).includes(q) || c.code.toLowerCase().includes(q))
      : countries.slice();

    if (sortBy === 'count') {
      list.sort((a, b) => (countryCounts[b.code] || 0) - (countryCounts[a.code] || 0));
    } else {
      list.sort((a, b) => a.name.localeCompare(b.name));
    }
    return list;
  }, [countries, countryCounts, filterQuery, sortBy]);

  return (
    <section aria-label="Countries directory" className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-display text-[24px] font-bold tracking-tight text-[#F3F7FF]">
            Browse by Country
          </h1>
          <p className="mt-0.5 text-[13px] text-[#94A3B8] tabular-nums">
            {countries.length} countries and territories with active public streams
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748B]"
              aria-hidden="true"
            />
            <input
              type="search"
              value={filterQuery}
              onChange={(e) => setFilterQuery(e.target.value)}
              placeholder="Filter countries..."
              aria-label="Filter countries"
              className="w-52 rounded-lg border border-white/[0.1] bg-[#101824] py-2 pl-8 pr-3 text-[13px] text-[#F3F7FF] placeholder:text-[#64748B] outline-none transition-colors focus:border-[#63F4CC]"
            />
          </div>

          <div className="flex items-center rounded-lg border border-white/[0.08] bg-[#101824] p-0.5">
            <button
              type="button"
              onClick={() => setSortBy('count')}
              className={`rounded-md px-3 py-1.5 text-[12px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                sortBy === 'count'
                  ? 'bg-gradient-to-r from-[#63F4CC]/20 to-[#10B981]/10 text-[#63F4CC]'
                  : 'text-[#94A3B8] hover:text-white'
              }`}
            >
              Most Channels
            </button>
            <button
              type="button"
              onClick={() => setSortBy('alpha')}
              className={`rounded-md px-3 py-1.5 text-[12px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                sortBy === 'alpha'
                  ? 'bg-gradient-to-r from-[#63F4CC]/20 to-[#10B981]/10 text-[#63F4CC]'
                  : 'text-[#94A3B8] hover:text-white'
              }`}
            >
              A to Z
            </button>
          </div>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-xl border border-white/[0.08] bg-[#0F1622] py-14 text-center text-[14px] text-[#94A3B8]">
          No countries match "{filterQuery}".
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4">
          {filtered.map((country) => {
            const count = countryCounts[country.code] || 0;
            const isLocal = country.code === myCountry;
            return (
              <button
                key={country.code}
                type="button"
                onClick={() => onSelectCountry(country.code)}
                className={`group flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-left transition-all duration-150 focus-visible:outline-2 focus-visible:outline-[#63F4CC] ${
                  isLocal
                    ? 'border-[#63F4CC]/45 bg-gradient-to-r from-[#63F4CC]/12 to-[#10B981]/5'
                    : 'border-white/[0.08] bg-[#101824] hover:border-[#63F4CC]/35 hover:bg-[#131D2B]'
                }`}
              >
                <div className="flex min-w-0 items-center gap-3">
                  <span className="text-[20px] leading-none shrink-0" aria-hidden="true">
                    {country.flag || '🌐'}
                  </span>
                  <div className="min-w-0">
                    <div className="truncate text-[14px] font-medium text-[#F3F7FF]">
                      {country.name}
                    </div>
                    <div className="font-mono text-[11px] text-[#64748B] tabular-nums">
                      {count.toLocaleString()} {count === 1 ? 'channel' : 'channels'}
                      {isLocal ? ' · Local' : ''}
                    </div>
                  </div>
                </div>
                <ArrowRight
                  className="h-4 w-4 shrink-0 text-[#475569] transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-[#63F4CC]"
                  aria-hidden="true"
                />
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}
