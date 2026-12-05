import { Menu, Shuffle, X } from 'lucide-react';
import type { PrimarySection } from '../types/tv';

interface TopBarProps {
  activeSection: PrimarySection;
  onNavigate: (section: PrimarySection) => void;
  onSurpriseMe: () => void;
  mobileMenuOpen: boolean;
  onToggleMobileMenu: () => void;
  favoritesCount: number;
  recentCount: number;
  hasActiveChannel: boolean;
}

const NAV_ITEMS: Array<{ id: PrimarySection; label: string }> = [
  { id: 'discover', label: 'Discover' },
  { id: 'channels', label: 'All Channels' },
  { id: 'countries', label: 'Countries' },
  { id: 'favorites', label: 'Favorites' },
  { id: 'recent', label: 'History' },
];

export function TopBar({
  activeSection,
  onNavigate,
  onSurpriseMe,
  mobileMenuOpen,
  onToggleMobileMenu,
  favoritesCount,
  recentCount,
  hasActiveChannel,
}: TopBarProps) {
  return (
    <header className="sticky top-0 z-40 h-14 border-b border-white/[0.08] bg-[#080C12]/90 backdrop-blur-md">
      <div className="mx-auto flex h-full max-w-[1600px] items-center justify-between gap-8 px-4 sm:px-6">
        {/* Zone 1: Single-line Brand Wordmark */}
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={onToggleMobileMenu}
            aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-white/[0.08] bg-[#101824] text-[#E2E8F0] transition-colors hover:border-[#63F4CC]/40 hover:text-white lg:hidden focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#63F4CC]"
          >
            {mobileMenuOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
          </button>

          <a
            href="#discover"
            onClick={(e) => {
              e.preventDefault();
              onNavigate('discover');
            }}
            className="font-display text-[19px] font-bold tracking-tight text-[#F3F7FF] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#63F4CC]"
          >
            Legion<span className="green-grad-text">FreeTv</span>
          </a>
        </div>

        {/* Zone 2: Clean single-line text navigation links */}
        <nav className="hidden md:flex items-center gap-7" aria-label="Primary">
          {NAV_ITEMS.map((item) => {
            const isActive = activeSection === item.id;
            const count =
              item.id === 'favorites' && favoritesCount > 0
                ? favoritesCount
                : item.id === 'recent' && recentCount > 0
                  ? recentCount
                  : null;

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onNavigate(item.id)}
                className={`relative py-4 text-[14px] font-medium transition-colors duration-150 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#63F4CC] ${
                  isActive ? 'text-[#F3F7FF]' : 'text-[#94A3B8] hover:text-[#F3F7FF]'
                }`}
              >
                <span>{item.label}</span>
                {count !== null && (
                  <span className="ml-1.5 font-mono text-[11px] text-[#64748B] tabular-nums">
                    {count}
                  </span>
                )}
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="green-grad absolute inset-x-0 bottom-0 h-[2px]"
                  />
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Single Primary Action */}
        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={onSurpriseMe}
            className="green-grad green-grad-hover inline-flex items-center gap-2 rounded-lg px-4 py-2 text-[13px] font-semibold text-[#042419] shadow-[0_4px_18px_rgba(52,211,153,0.22)] transition-all duration-150 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#63F4CC]"
          >
            <Shuffle className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{hasActiveChannel ? 'Next Random' : 'Surprise Me'}</span>
          </button>
        </div>
      </div>
    </header>
  );
}
