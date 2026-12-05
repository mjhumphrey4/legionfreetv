import { Ban, Play, Star, WifiOff } from 'lucide-react';
import { useState } from 'react';
import { formatQualityLabel, getInitials } from '../data/catalog';
import { isPlayable, TIER, tierLabel, useTier, type Tier } from '../data/reach';
import type { Channel, ChannelEpg, Country } from '../types/tv';

export function AvailabilityBadge({ tier, className = '' }: { tier: Tier; className?: string }) {
  if (isPlayable(tier)) return null;
  const Icon = tier === TIER.GEO ? Ban : WifiOff;
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-md border border-white/10 bg-[#080C12]/85 px-1.5 py-0.5 text-[10px] font-semibold text-[#FBBF77] ${className}`}
    >
      <Icon className="h-3 w-3" aria-hidden="true" />
      {tierLabel(tier)}
    </span>
  );
}

interface ChannelLogoStageProps {
  channel: Channel;
  compact?: boolean;
}

export function ChannelLogoStage({ channel, compact = false }: ChannelLogoStageProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const showImage = Boolean(channel.logoHttps) && !imgFailed;
  const initials = getInitials(channel.n);

  if (!showImage) {
    return (
      <div
        className="relative flex h-full w-full items-center justify-center overflow-hidden bg-[#111924]"
        style={{
          backgroundImage: `radial-gradient(circle at 28% 20%, rgba(16, 185, 129, 0.22), transparent 65%), radial-gradient(circle at 80% 85%, hsla(${channel.hue}, 40%, 24%, 0.45), transparent 60%)`,
        }}
      >
        <span
          className={`font-display font-bold tracking-tight text-[#D9E8E3] select-none ${
            compact ? 'text-[13px]' : 'text-[28px]'
          }`}
        >
          {initials}
        </span>
      </div>
    );
  }

  return (
    <div className="relative flex h-full w-full items-center justify-center bg-[#D8DEE8] p-3">
      <img
        src={channel.logoHttps}
        alt={`${channel.n} logo`}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => setImgFailed(true)}
        className="max-h-full max-w-full object-contain drop-shadow-[0_1px_2px_rgba(15,23,42,0.12)]"
      />
    </div>
  );
}

export function getProgramProgress(start: number, stop: number, nowMs = Date.now()): number {
  if (stop <= start) return 0;
  const pct = ((nowMs - start) / (stop - start)) * 100;
  return Math.max(2, Math.min(100, Math.round(pct)));
}

interface ChannelCardProps {
  channel: Channel;
  country?: Country;
  categoryMap: Map<string, string>;
  epg?: ChannelEpg;
  isFavorite: boolean;
  isPlaying: boolean;
  onPlay: (channel: Channel) => void;
  onToggleFavorite: (channelId: string) => void;
  widthClass?: string;
}

export function ChannelCard({
  channel,
  country,
  categoryMap,
  epg,
  isFavorite,
  isPlaying,
  onPlay,
  onToggleFavorite,
  widthClass = 'w-full',
}: ChannelCardProps) {
  const quality = formatQualityLabel(channel.q);
  const tier = useTier(channel.i);
  const unavailable = !isPlayable(tier);
  const firstCategory = channel.g.length > 0 ? categoryMap.get(channel.g[0]) : '';
  const metaParts: string[] = [];
  if (country) {
    metaParts.push(`${country.flag ? `${country.flag} ` : ''}${country.name}`);
  } else {
    metaParts.push('Global');
  }
  if (firstCategory) metaParts.push(firstCategory);
  if (quality) metaParts.push(quality);

  const nowProg = epg?.now;
  const progress = nowProg ? getProgramProgress(nowProg.start, nowProg.stop) : 0;

  return (
    <article
      className={`group relative flex flex-col overflow-hidden rounded-xl border bg-gradient-to-b from-[#111926] to-[#0D131E] transition-all duration-150 ${widthClass} ${
        unavailable ? 'opacity-60 saturate-50' : ''
      } ${
        isPlaying
          ? 'border-[#63F4CC] ring-1 ring-[#63F4CC]/40 shadow-[0_8px_24px_rgba(99,244,204,0.14)]'
          : 'border-white/[0.08] hover:border-[#63F4CC]/35 hover:-translate-y-0.5'
      }`}
    >
      {/* Clickable preview surface */}
      <div
        role="button"
        tabIndex={0}
        onClick={() => onPlay(channel)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onPlay(channel);
          }
        }}
        aria-label={`Watch ${channel.n}`}
        className="relative aspect-[16/10] w-full cursor-pointer overflow-hidden focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-[#63F4CC]"
      >
        <ChannelLogoStage channel={channel} />

        {unavailable && <AvailabilityBadge tier={tier} className="absolute left-2 top-2 z-10" />}
        {/* Subtle hover/active scrim + green-gradient play affordance */}
        <div
          className={`absolute inset-0 flex items-center justify-center bg-[#080C12]/60 transition-opacity duration-150 ${
            isPlaying ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100'
          }`}
        >
          <span className="green-grad flex h-11 w-11 items-center justify-center rounded-full text-[#042419] shadow-[0_6px_20px_rgba(99,244,204,0.38)] transition-transform duration-150 group-hover:scale-105">
            <Play className="h-4 w-4 fill-current ml-0.5" aria-hidden="true" />
          </span>
        </div>

        {/* Thin live broadcast progress bar when EPG is active */}
        {nowProg && (
          <div className="absolute inset-x-0 bottom-0 h-[3px] bg-black/45">
            <div
              className="green-grad h-full transition-all duration-500"
              style={{ width: `${progress}%` }}
            />
          </div>
        )}
      </div>

      {/* Quiet Favorite Action */}
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onToggleFavorite(channel.i);
        }}
        aria-label={isFavorite ? `Remove ${channel.n} from favorites` : `Add ${channel.n} to favorites`}
        className={`absolute top-2 right-2 z-10 flex h-8 w-8 items-center justify-center rounded-lg border transition-all duration-150 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-[#63F4CC] ${
          isFavorite
            ? 'border-[#63F4CC]/45 bg-[#080C12]/85 text-[#63F4CC] opacity-100'
            : 'border-white/10 bg-[#080C12]/75 text-[#CBD5E1] opacity-0 group-hover:opacity-100 hover:bg-[#080C12] hover:text-white'
        }`}
      >
        <Star className={`h-3.5 w-3.5 ${isFavorite ? 'fill-current' : ''}`} aria-hidden="true" />
      </button>

      {/* Unboxed Editorial Footer */}
      <button
        type="button"
        onClick={() => onPlay(channel)}
        className="flex min-w-0 flex-col gap-0.5 px-3.5 py-3 text-left focus-visible:outline-none"
      >
        <div className="flex items-center justify-between gap-2">
          <h3 className="truncate text-[14px] font-semibold text-[#F3F7FF]">
            {channel.n}
          </h3>
          {isPlaying && (
            <span className="shrink-0 font-mono text-[10px] font-semibold text-[#63F4CC] tabular-nums">
              ON AIR
            </span>
          )}
        </div>
        {nowProg ? (
          <p className="truncate text-[12px] font-medium text-[#63F4CC]" title={nowProg.title}>
            Now: {nowProg.title}
          </p>
        ) : (
          <p className="truncate text-[12px] text-[#94A3B8] tabular-nums">
            {metaParts.join(' · ')}
          </p>
        )}
        {nowProg && (
          <p className="truncate text-[11px] text-[#64748B] tabular-nums">
            {metaParts.join(' · ')}
          </p>
        )}
      </button>
    </article>
  );
}
