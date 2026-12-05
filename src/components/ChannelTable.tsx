import { Play, Star } from 'lucide-react';
import { formatQualityLabel } from '../data/catalog';
import { isPlayable, TierContext } from '../data/reach';
import type { Channel, ChannelEpg, Country } from '../types/tv';
import { AvailabilityBadge, ChannelLogoStage, getProgramProgress } from './ChannelCard';
import { useContext } from 'react';

interface ChannelTableProps {
  channels: Channel[];
  countryMap: Map<string, Country>;
  categoryMap: Map<string, string>;
  epgMap: Record<string, ChannelEpg>;
  favorites: Set<string>;
  currentChannelId?: string;
  onPlay: (channel: Channel) => void;
  onToggleFavorite: (channelId: string) => void;
}

export function ChannelTable({
  channels,
  countryMap,
  categoryMap,
  epgMap,
  favorites,
  currentChannelId,
  onPlay,
  onToggleFavorite,
}: ChannelTableProps) {
  const tiers = useContext(TierContext);
  return (
    <div className="overflow-hidden rounded-xl border border-white/[0.08] bg-[#0F1622]">
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left">
          <thead>
            <tr className="border-b border-white/[0.08] bg-[#0B1018] text-[12px] font-medium text-[#64748B]">
              <th className="py-3 pl-4 pr-3">Channel</th>
              <th className="hidden lg:table-cell px-3 py-3">On Now</th>
              <th className="hidden sm:table-cell px-3 py-3">Country</th>
              <th className="hidden md:table-cell px-3 py-3">Category</th>
              <th className="px-3 py-3 text-right">Resolution</th>
              <th className="py-3 pl-3 pr-4 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.05]">
            {channels.map((ch) => {
              const cn = countryMap.get(ch.c);
              const cats = ch.g
                .slice(0, 2)
                .map((id) => categoryMap.get(id))
                .filter(Boolean)
                .join(' / ');
              const quality = formatQualityLabel(ch.q) || 'Auto';
              const isFav = favorites.has(ch.i);
              const isPlaying = currentChannelId === ch.i;
              const nowProg = epgMap[ch.i]?.now;
              const pct = nowProg ? getProgramProgress(nowProg.start, nowProg.stop) : 0;
              const tier = tiers.get(ch.i) ?? 2;
              const unavailable = !isPlayable(tier);

              return (
                <tr
                  key={ch.i}
                  onClick={() => onPlay(ch)}
                  className={`cursor-pointer transition-colors duration-100 ${
                    unavailable ? 'opacity-55' : ''
                  } ${
                    isPlaying
                      ? 'bg-gradient-to-r from-[#63F4CC]/12 via-[#10B981]/5 to-transparent'
                      : 'hover:bg-white/[0.03]'
                  }`}
                >
                  <td className="py-2.5 pl-4 pr-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="h-8 w-12 shrink-0 overflow-hidden rounded-md border border-white/[0.08]">
                        <ChannelLogoStage channel={ch} compact />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-[13px] font-semibold text-[#F3F7FF]">
                            {ch.n}
                          </span>
                          {isPlaying && (
                            <span className="font-mono text-[10px] font-semibold text-[#63F4CC]">
                              LIVE
                            </span>
                          )}
                          {unavailable && <AvailabilityBadge tier={tier} />}
                        </div>
                        <div className="lg:hidden truncate text-[11px] text-[#63F4CC]">
                          {nowProg ? nowProg.title : ''}
                        </div>
                      </div>
                    </div>
                  </td>

                  <td className="hidden lg:table-cell px-3 py-2.5 max-w-[260px]">
                    {nowProg ? (
                      <div className="space-y-1">
                        <div className="truncate text-[12px] font-medium text-[#63F4CC]">
                          {nowProg.title}
                        </div>
                        <div className="h-1 w-28 overflow-hidden rounded-full bg-white/10">
                          <div className="green-grad h-full" style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                    ) : (
                      <span className="text-[12px] text-[#475569]">—</span>
                    )}
                  </td>

                  <td className="hidden sm:table-cell px-3 py-2.5 text-[13px] text-[#CBD5E1] whitespace-nowrap">
                    {cn ? `${cn.flag ? `${cn.flag} ` : ''}${cn.name}` : 'Global'}
                  </td>

                  <td className="hidden md:table-cell px-3 py-2.5 text-[13px] text-[#94A3B8] truncate max-w-[180px]">
                    {cats || 'General'}
                  </td>

                  <td className="px-3 py-2.5 text-right font-mono text-[12px] text-[#94A3B8] tabular-nums whitespace-nowrap">
                    {quality}
                  </td>

                  <td
                    className="py-2.5 pl-3 pr-4 text-right whitespace-nowrap"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onToggleFavorite(ch.i)}
                        aria-label={isFav ? `Remove ${ch.n} from favorites` : `Save ${ch.n} to favorites`}
                        className={`inline-flex h-8 w-8 items-center justify-center rounded-md border transition-colors ${
                          isFav
                            ? 'border-[#63F4CC]/45 bg-[#63F4CC]/10 text-[#63F4CC]'
                            : 'border-white/[0.08] bg-transparent text-[#94A3B8] hover:border-white/20 hover:text-white'
                        }`}
                      >
                        <Star className={`h-3.5 w-3.5 ${isFav ? 'fill-current' : ''}`} />
                      </button>
                      <button
                        type="button"
                        onClick={() => onPlay(ch)}
                        aria-label={`Play ${ch.n}`}
                        className="inline-flex h-8 items-center gap-1.5 rounded-md bg-white/[0.07] px-2.5 text-[12px] font-medium text-[#F3F7FF] transition-all hover:bg-gradient-to-r hover:from-[#63F4CC] hover:to-[#10B981] hover:text-[#042419]"
                      >
                        <Play className="h-3 w-3 fill-current" />
                        <span>Watch</span>
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
