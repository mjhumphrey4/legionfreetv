import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useRef } from 'react';
import type { Channel, ChannelEpg, Country } from '../types/tv';
import { ChannelCard } from './ChannelCard';

interface ChannelRailProps {
  title: string;
  subtitle?: string;
  channels: Channel[];
  countryMap: Map<string, Country>;
  categoryMap: Map<string, string>;
  epgMap: Record<string, ChannelEpg>;
  favorites: Set<string>;
  currentChannelId?: string;
  onPlay: (channel: Channel) => void;
  onToggleFavorite: (channelId: string) => void;
  onSeeAll?: () => void;
}

export function ChannelRail({
  title,
  subtitle,
  channels,
  countryMap,
  categoryMap,
  epgMap,
  favorites,
  currentChannelId,
  onPlay,
  onToggleFavorite,
  onSeeAll,
}: ChannelRailProps) {
  const railRef = useRef<HTMLDivElement>(null);

  if (channels.length === 0) return null;

  const scrollBy = (direction: -1 | 1) => {
    const el = railRef.current;
    if (!el) return;
    const distance = Math.max(320, el.clientWidth * 0.78);
    el.scrollBy({ left: direction * distance, behavior: 'smooth' });
  };

  return (
    <section className="space-y-3">
      <div className="flex items-end justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-baseline gap-3">
            <h2 className="font-display text-[19px] font-semibold tracking-tight text-[#F3F7FF] truncate">
              {title}
            </h2>
            {onSeeAll && (
              <button
                type="button"
                onClick={onSeeAll}
                className="text-[13px] font-medium text-[#63F4CC] transition-colors hover:text-[#8FF8DC] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#63F4CC]"
              >
                See all
              </button>
            )}
          </div>
          {subtitle && (
            <p className="mt-0.5 text-[13px] text-[#64748B] truncate">{subtitle}</p>
          )}
        </div>

        <div className="hidden sm:flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => scrollBy(-1)}
            aria-label={`Scroll ${title} left`}
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/[0.08] bg-[#101824] text-[#94A3B8] transition-colors hover:border-[#63F4CC]/40 hover:text-[#63F4CC] focus-visible:outline-2 focus-visible:outline-[#63F4CC]"
          >
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => scrollBy(1)}
            aria-label={`Scroll ${title} right`}
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/[0.08] bg-[#101824] text-[#94A3B8] transition-colors hover:border-[#63F4CC]/40 hover:text-[#63F4CC] focus-visible:outline-2 focus-visible:outline-[#63F4CC]"
          >
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      <div
        ref={railRef}
        className="rail-scroll -mx-1 flex gap-3.5 overflow-x-auto px-1 pb-3 snap-x snap-proximity"
      >
        {channels.map((ch) => (
          <div key={ch.i} className="w-[184px] sm:w-[208px] shrink-0 snap-start">
            <ChannelCard
              channel={ch}
              country={countryMap.get(ch.c)}
              categoryMap={categoryMap}
              epg={epgMap[ch.i]}
              isFavorite={favorites.has(ch.i)}
              isPlaying={currentChannelId === ch.i}
              onPlay={onPlay}
              onToggleFavorite={onToggleFavorite}
            />
          </div>
        ))}
      </div>
    </section>
  );
}
