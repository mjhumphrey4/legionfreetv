import {
  Baby,
  BookOpen,
  Briefcase,
  Car,
  Clapperboard,
  CloudSun,
  Compass,
  Cpu,
  Film,
  Flame,
  Gamepad2,
  Globe,
  GraduationCap,
  HeartHandshake,
  Landmark,
  Layers,
  MapPin,
  Music,
  Newspaper,
  Radio,
  ShoppingBag,
  Sparkles,
  Trees,
  Trophy,
  Tv,
  Utensils,
} from 'lucide-react';
import type { ComponentType } from 'react';
import type { Country } from '../types/tv';

interface CategoryItem {
  id: string;
  name: string;
  count: number;
}

interface CategorySidebarProps {
  categories: CategoryItem[];
  totalChannels: number;
  selectedCategory: string;
  onSelectCategory: (catId: string) => void;
  countries: Country[];
  countryCounts: Record<string, number>;
  myCountry: string;
  onChangeMyCountry: (code: string) => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  activeSection: string;
  onNavigateSection: (sec: 'discover' | 'channels' | 'countries' | 'favorites' | 'recent') => void;
}

const CATEGORY_ICON_MAP: Record<string, ComponentType<{ className?: string }>> = {
  all: Tv,
  news: Newspaper,
  sports: Trophy,
  movies: Film,
  music: Music,
  documentary: Clapperboard,
  entertainment: Sparkles,
  kids: Baby,
  animation: Sparkles,
  education: GraduationCap,
  science: Cpu,
  comedy: Flame,
  cooking: Utensils,
  culture: BookOpen,
  business: Briefcase,
  auto: Car,
  classic: Film,
  family: HeartHandshake,
  general: Radio,
  interactive: Gamepad2,
  legislative: Landmark,
  lifestyle: Compass,
  outdoor: Trees,
  public: Globe,
  relax: Compass,
  religious: BookOpen,
  series: Layers,
  shop: ShoppingBag,
  travel: Compass,
  weather: CloudSun,
  woman: Sparkles,
  other: Layers,
};

function SidebarContent({
  categories,
  totalChannels,
  selectedCategory,
  onSelectCategory,
  countries,
  countryCounts,
  myCountry,
  onChangeMyCountry,
  onCloseMobile,
  activeSection,
  onNavigateSection,
}: Omit<CategorySidebarProps, 'mobileOpen'>) {
  const mobileViews = [
    { id: 'discover', label: 'Discover' },
    { id: 'channels', label: 'All Channels' },
    { id: 'countries', label: 'Countries' },
    { id: 'favorites', label: 'Favorites' },
    { id: 'recent', label: 'History' },
  ] as const;

  return (
    <div className="flex h-full flex-col">
      {/* Mobile primary views */}
      <div className="border-b border-white/[0.07] p-3 md:hidden">
        <div className="mb-1.5 px-2 text-[12px] font-medium text-[#64748B]">Views</div>
        <div className="grid grid-cols-2 gap-1">
          {mobileViews.map((v) => (
            <button
              key={v.id}
              type="button"
              onClick={() => {
                onNavigateSection(v.id);
                onCloseMobile();
              }}
              className={`rounded-lg px-2.5 py-2 text-left text-[13px] font-medium transition-colors ${
                activeSection === v.id
                  ? 'bg-gradient-to-r from-[#63F4CC]/15 to-[#10B981]/5 text-[#63F4CC]'
                  : 'text-[#94A3B8] hover:bg-white/[0.04] hover:text-white'
              }`}
            >
              {v.label}
            </button>
          ))}
        </div>
      </div>

      {/* Local Region Priority Selector */}
      <div className="border-b border-white/[0.07] p-4">
        <label
          htmlFor="sidebar-my-country"
          className="mb-2 flex items-center gap-1.5 text-[12px] font-medium text-[#94A3B8]"
        >
          <MapPin className="h-3.5 w-3.5 text-[#63F4CC]" aria-hidden="true" />
          <span>Local Priority Region</span>
        </label>
        <select
          id="sidebar-my-country"
          value={myCountry}
          onChange={(e) => onChangeMyCountry(e.target.value)}
          className="w-full rounded-lg border border-white/[0.1] bg-[#101824] px-3 py-2 text-[13px] font-medium text-[#F3F7FF] outline-none transition-colors hover:border-[#63F4CC]/35 focus:border-[#63F4CC]"
        >
          <option value="">Worldwide (Default)</option>
          {countries.map((c) => (
            <option key={c.code} value={c.code}>
              {c.flag ? `${c.flag} ` : ''}
              {c.name} ({countryCounts[c.code] || 0})
            </option>
          ))}
        </select>
      </div>

      {/* Category Index */}
      <div className="rail-scroll flex-1 overflow-y-auto px-3 py-3">
        <div className="mb-2 px-2 text-[12px] font-medium text-[#64748B]">
          Categories
        </div>
        <div className="space-y-0.5">
          <button
            type="button"
            onClick={() => {
              onSelectCategory('all');
              onCloseMobile();
            }}
            className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-[13px] font-medium transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-[#63F4CC] ${
              selectedCategory === 'all'
                ? 'bg-gradient-to-r from-[#63F4CC]/15 via-[#10B981]/10 to-transparent text-[#F3F7FF]'
                : 'text-[#94A3B8] hover:bg-white/[0.04] hover:text-[#E2E8F0]'
            }`}
          >
            <span className="flex items-center gap-2.5 truncate">
              <Tv
                className={`h-4 w-4 shrink-0 ${
                  selectedCategory === 'all' ? 'text-[#63F4CC]' : 'text-[#64748B]'
                }`}
                aria-hidden="true"
              />
              <span className="truncate">All Channels</span>
            </span>
            <span className="ml-2 font-mono text-[11px] text-[#64748B] tabular-nums">
              {totalChannels.toLocaleString()}
            </span>
          </button>

          {categories.map((cat) => {
            const Icon = CATEGORY_ICON_MAP[cat.id] || Layers;
            const active = selectedCategory === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => {
                  onSelectCategory(cat.id);
                  onCloseMobile();
                }}
                className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-[13px] font-medium transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-[#63F4CC] ${
                  active
                    ? 'bg-gradient-to-r from-[#63F4CC]/15 via-[#10B981]/10 to-transparent text-[#F3F7FF]'
                    : 'text-[#94A3B8] hover:bg-white/[0.04] hover:text-[#E2E8F0]'
                }`}
              >
                <span className="flex items-center gap-2.5 truncate">
                  <Icon
                    className={`h-4 w-4 shrink-0 ${active ? 'text-[#63F4CC]' : 'text-[#64748B]'}`}
                    aria-hidden="true"
                  />
                  <span className="truncate">{cat.name}</span>
                </span>
                <span className="ml-2 font-mono text-[11px] text-[#64748B] tabular-nums">
                  {cat.count.toLocaleString()}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export function CategorySidebar(props: CategorySidebarProps) {
  return (
    <>
      <aside
        aria-label="Channel categories"
        className="hidden lg:block w-[248px] shrink-0 border-r border-white/[0.07] bg-[#0A0E16]"
      >
        <div className="sticky top-14 h-[calc(100vh-3.5rem)]">
          <SidebarContent {...props} />
        </div>
      </aside>

      {props.mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/70 backdrop-blur-xs"
            onClick={props.onCloseMobile}
            aria-hidden="true"
          />
          <aside
            aria-label="Channel categories"
            className="relative z-10 flex h-full w-[280px] max-w-[85vw] flex-col border-r border-white/[0.1] bg-[#0A0E16]"
          >
            <SidebarContent {...props} />
          </aside>
        </div>
      )}
    </>
  );
}
