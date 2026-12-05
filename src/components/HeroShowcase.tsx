import { ArrowRight, Play, Radio } from 'lucide-react';
import { useState } from 'react';
import type { Channel, Country } from '../types/tv';

interface HeroShowcaseProps {
  featuredChannel?: Channel;
  featuredCountry?: Country;
  myCountry?: Country;
  totalChannels: number;
  totalCountries: number;
  totalCategories: number;
  onPlayChannel: (channel: Channel) => void;
  onBrowseAll: () => void;
}

export function HeroShowcase({
  featuredChannel,
  featuredCountry,
  myCountry,
  totalChannels,
  totalCountries,
  totalCategories,
  onPlayChannel,
  onBrowseAll,
}: HeroShowcaseProps) {
  const [heroImgFailed, setHeroImgFailed] = useState(false);

  return (
    <section
      aria-label="Featured live broadcast"
      className="green-surface-grad grid grid-cols-1 items-stretch overflow-hidden rounded-2xl border border-[#63F4CC]/15 lg:grid-cols-12"
    >
      {/* Left Narrative & Primary Action */}
      <div className="flex flex-col justify-between p-6 sm:p-8 lg:col-span-7 lg:p-10">
        <div>
          <p className="mb-3 text-[13px] font-medium text-[#63F4CC]">
            {myCountry
              ? `${myCountry.flag ? `${myCountry.flag} ` : ''}Local Broadcasts · ${myCountry.name}`
              : 'Global Broadcast Directory · Free to Air'}
          </p>
          <h1 className="font-display max-w-xl text-[clamp(2rem,3.4vw,3rem)] font-bold leading-[1.08] tracking-tight text-[#F3F7FF] text-balance">
            {myCountry
              ? `Live television from ${myCountry.name}, first in line.`
              : 'Live television from every corner of the world.'}
          </h1>
          <p className="mt-3.5 max-w-lg text-[15px] leading-relaxed text-[#94A3B8]">
            {myCountry
              ? `Your local networks are prioritized at the top, with ${totalChannels.toLocaleString()} public streams across ${totalCountries} countries ready to watch instantly.`
              : 'Stream thousands of public news, sports, cinema, and cultural networks directly in your browser with automatic source failover and live program guides.'}
          </p>
        </div>

        <div className="mt-7 flex flex-col gap-6">
          <div className="flex flex-wrap items-center gap-3">
            {featuredChannel && (
              <button
                type="button"
                onClick={() => onPlayChannel(featuredChannel)}
                className="green-grad green-grad-hover inline-flex items-center gap-2.5 rounded-lg px-5 py-2.5 text-[14px] font-semibold text-[#042419] shadow-[0_6px_22px_rgba(99,244,204,0.22)] transition-all duration-150 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#63F4CC]"
              >
                <Play className="h-4 w-4 fill-current" aria-hidden="true" />
                <span>Watch {featuredChannel.n}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onBrowseAll}
              className="inline-flex items-center gap-2 rounded-lg border border-white/[0.12] bg-white/[0.04] px-4 py-2.5 text-[14px] font-medium text-[#E2E8F0] transition-colors duration-150 hover:border-[#63F4CC]/35 hover:bg-white/[0.08] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#63F4CC]"
            >
              <span>Browse All Channels</span>
              <ArrowRight className="h-4 w-4 text-[#94A3B8]" aria-hidden="true" />
            </button>
          </div>

          {/* Unboxed Tabular Stats */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-white/[0.08] pt-4 text-[13px] text-[#94A3B8] tabular-nums">
            <span>
              <strong className="font-mono font-semibold text-[#63F4CC]">
                {totalChannels.toLocaleString()}
              </strong>{' '}
              live channels
            </span>
            <span aria-hidden="true" className="text-[#475569]">
              ·
            </span>
            <span>
              <strong className="font-mono font-semibold text-[#63F4CC]">
                {totalCountries}
              </strong>{' '}
              countries
            </span>
            <span aria-hidden="true" className="text-[#475569]">
              ·
            </span>
            <span>
              <strong className="font-mono font-semibold text-[#63F4CC]">
                {totalCategories}
              </strong>{' '}
              categories
            </span>
          </div>
        </div>
      </div>

      {/* Right Full-Bleed Broadcast Editorial Image with Dark Emerald Grading */}
      <div className="relative min-h-[240px] border-t border-white/[0.07] bg-[#0B1018] lg:col-span-5 lg:min-h-full lg:border-t-0 lg:border-l">
        {!heroImgFailed ? (
          <img
            src="/src/assets/images/hero_broadcast_studio_1796506962673.jpg"
            alt="Global television broadcast studio overlooking city skyline"
            referrerPolicy="no-referrer"
            onError={() => setHeroImgFailed(true)}
            className="h-full w-full object-cover object-center brightness-[0.8] saturate-[0.65] contrast-[1.08] lg:absolute lg:inset-0"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-[#0F2420] to-[#080C12] lg:absolute lg:inset-0">
            <Radio className="h-14 w-14 text-[#63F4CC]/40" aria-hidden="true" />
          </div>
        )}

        {/* Measured Emerald-Obsidian Scrim */}
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-t from-[#080C12]/95 via-[#081514]/45 to-[#064E3B]/20"
        />

        {featuredChannel && (
          <button
            type="button"
            onClick={() => onPlayChannel(featuredChannel)}
            className="group absolute inset-x-0 bottom-0 flex items-end justify-between gap-4 p-6 text-left focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-[#63F4CC]"
          >
            <div className="min-w-0">
              <div className="text-[12px] font-medium text-[#63F4CC]">
                Recommended Stream
              </div>
              <div className="mt-0.5 truncate font-display text-[18px] font-semibold text-[#F3F7FF]">
                {featuredChannel.n}
              </div>
              <div className="truncate text-[12px] text-[#CBD5E1]">
                {featuredCountry
                  ? `${featuredCountry.flag ? `${featuredCountry.flag} ` : ''}${featuredCountry.name}`
                  : 'International Feed'}
              </div>
            </div>
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/15 text-white backdrop-blur-xs transition-all group-hover:bg-[#63F4CC] group-hover:text-[#042419]">
              <Play className="h-4 w-4 fill-current ml-0.5" aria-hidden="true" />
            </span>
          </button>
        )}
      </div>
    </section>
  );
}
