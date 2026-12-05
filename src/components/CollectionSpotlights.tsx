import { ArrowUpRight, Clapperboard, Newspaper, Trophy } from 'lucide-react';
import { useState } from 'react';

interface CollectionSpotlightsProps {
  counts: Record<string, number>;
  onSelectCategory: (catId: string) => void;
}

const SPOTLIGHTS = [
  {
    id: 'news',
    title: 'World News Desks',
    subtitle: '24-hour international correspondents and live briefings',
    image: '/src/assets/images/spotlight_world_news_1796506961799.jpg',
    Icon: Newspaper,
  },
  {
    id: 'sports',
    title: 'Live Stadium Sports',
    subtitle: 'Regional leagues, motorsport, and global athletics',
    image: '/src/assets/images/spotlight_live_sports_1796506962403.jpg',
    Icon: Trophy,
  },
  {
    id: 'movies',
    title: 'Cinema & Documentary',
    subtitle: 'Classic film channels, independent shorts, and features',
    image: '/src/assets/images/spotlight_cinema_docs_1796506963360.jpg',
    Icon: Clapperboard,
  },
];

export function CollectionSpotlights({ counts, onSelectCategory }: CollectionSpotlightsProps) {
  const [failed, setFailed] = useState<Record<string, boolean>>({});

  return (
    <section aria-label="Curated collections" className="grid grid-cols-1 gap-4 md:grid-cols-3">
      {SPOTLIGHTS.map((item) => {
        const count = counts[item.id] || 0;
        const Icon = item.Icon;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => onSelectCategory(item.id)}
            className="group relative flex aspect-[16/9] w-full flex-col justify-end overflow-hidden rounded-xl border border-white/[0.08] bg-[#101824] p-5 text-left transition-all duration-150 hover:border-[#63F4CC]/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#63F4CC]"
          >
            {!failed[item.id] ? (
              <img
                src={item.image}
                alt={item.title}
                referrerPolicy="no-referrer"
                onError={() => setFailed((prev) => ({ ...prev, [item.id]: true }))}
                className="absolute inset-0 h-full w-full object-cover brightness-[0.82] saturate-[0.72] transition-transform duration-300 group-hover:scale-[1.03]"
              />
            ) : (
              <div className="absolute inset-0 flex items-center justify-center bg-gradient-to-br from-[#0F2420] to-[#0B1018]">
                <Icon className="h-10 w-10 text-[#63F4CC]/25" aria-hidden="true" />
              </div>
            )}

            <div
              aria-hidden="true"
              className="absolute inset-0 bg-gradient-to-t from-[#080C12]/95 via-[#091517]/55 to-[#064E3B]/15"
            />

            <div className="relative z-10 flex items-end justify-between gap-3">
              <div className="min-w-0">
                <div className="font-mono text-[11px] font-medium text-[#63F4CC] tabular-nums">
                  {count.toLocaleString()} channels
                </div>
                <h3 className="mt-1 font-display text-[17px] font-semibold text-[#F3F7FF]">
                  {item.title}
                </h3>
                <p className="mt-0.5 line-clamp-1 text-[12px] text-[#CBD5E1]">
                  {item.subtitle}
                </p>
              </div>
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/15 bg-black/45 text-[#F3F7FF] transition-all group-hover:border-transparent group-hover:bg-gradient-to-br group-hover:from-[#63F4CC] group-hover:to-[#10B981] group-hover:text-[#042419]">
                <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
              </span>
            </div>
          </button>
        );
      })}
    </section>
  );
}
