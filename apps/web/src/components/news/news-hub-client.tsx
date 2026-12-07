'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Calendar,
  Check,
  Copy,
  ExternalLink,
  Flame,
  MapPin,
  Newspaper,
  ShieldCheck,
  Sparkles,
  Wallet,
} from 'lucide-react';
import { getPublicAppUrl } from '@/lib/app-url';
import {
  ChristmasFairyLights,
  ChristmasHollyCorner,
  FestiveWarmGlow,
} from '@/components/festive/christmas-decorations';
import {
  formatNewsZaloCopyText,
  formatRelativeTimeVi,
  NEWS_CATEGORY_META,
  NEWS_REGION_META,
  normalizeEventMeta,
  normalizeSummaryBullets,
  type NewsCategory,
  type NewsItemRow,
  type NewsRegionScope,
} from '@/lib/news-bot/types';
import { cn } from '@/lib/utils';

type RegionFilter = 'all' | NewsRegionScope;
type CategoryFilter = 'all' | NewsCategory;

const REGION_TABS: ReadonlyArray<{ key: RegionFilter; label: string }> = [
  { key: 'all', label: 'Tất cả' },
  { key: 'danang', label: '📍 Đà Nẵng' },
  { key: 'vietnam', label: '🇻🇳 Việt Nam' },
  { key: 'international', label: '🌍 Quốc tế' },
];

const CATEGORY_TABS: ReadonlyArray<{ key: CategoryFilter; label: string }> = [
  { key: 'all', label: 'Tất cả loại' },
  { key: 'hot', label: '🔥 Tin nóng' },
  { key: 'tournament', label: '🏆 Giải đấu' },
  { key: 'registration', label: '📅 Mở đăng ký' },
  { key: 'tips', label: '💡 Kỹ thuật' },
];

function PickleballNewsFallbackArt({
  region,
  isBreaking,
}: {
  region: NewsRegionScope;
  isBreaking: boolean;
}) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        'relative h-32 w-full overflow-hidden flex items-center justify-between px-5',
        isBreaking
          ? 'bg-gradient-to-br from-[#7F1D1D] via-[#991B1B] to-[#0F3D2E]'
          : 'bg-gradient-to-br from-[#0F3D2E] via-[#134E3A] to-[#165B43]',
      )}
    >
      {/* Court vector lines */}
      <svg
        viewBox="0 0 320 120"
        fill="none"
        className="pointer-events-none absolute inset-0 h-full w-full opacity-20"
      >
        <rect x="16" y="14" width="288" height="92" rx="8" stroke="#C9A227" strokeWidth="1.8" />
        <line x1="160" y1="14" x2="160" y2="106" stroke="#C9A227" strokeWidth="1.8" />
        <line x1="112" y1="14" x2="112" y2="106" stroke="#C9A227" strokeWidth="1.2" />
        <line x1="208" y1="14" x2="208" y2="106" stroke="#C9A227" strokeWidth="1.2" />
        <line x1="16" y1="60" x2="112" y2="60" stroke="#C9A227" strokeWidth="1" />
        <line x1="208" y1="60" x2="304" y2="60" stroke="#C9A227" strokeWidth="1" />
      </svg>

      <div className="relative z-10 space-y-1">
        <span className="inline-flex items-center gap-1 rounded-full bg-white/15 border border-[#C9A227]/45 px-2.5 py-0.5 text-[10.5px] font-extrabold uppercase tracking-wider text-[#FDE68A]">
          PICKGO BRIEFING • 15S
        </span>
        <p className="text-sm font-bold text-white/95">
          {region === 'danang'
            ? 'Bản tin Sân cầu Đà Nẵng'
            : region === 'vietnam'
              ? 'Toàn cảnh Pickleball Việt Nam'
              : 'Chuyển động Pickleball Quốc tế'}
        </p>
      </div>

      {/* Crisp Pickleball & Paddle Emblem SVG */}
      <svg
        viewBox="0 0 64 64"
        fill="none"
        className="relative z-10 h-14 w-14 shrink-0 drop-shadow"
      >
        <rect
          x="14"
          y="8"
          width="28"
          height="34"
          rx="11"
          fill="#C9A227"
          fillOpacity="0.22"
          stroke="#FDE68A"
          strokeWidth="2"
        />
        <rect x="25" y="42" width="6" height="13" rx="2.5" fill="#FDE68A" />
        <circle cx="46" cy="40" r="10" fill="#FEF08A" stroke="#0F3D2E" strokeWidth="1.5" />
        <circle cx="43" cy="37" r="1.3" fill="#0F3D2E" />
        <circle cx="49" cy="38" r="1.3" fill="#0F3D2E" />
        <circle cx="46" cy="43" r="1.3" fill="#0F3D2E" />
      </svg>
    </div>
  );
}

export function NewsHubClient({
  initialItems,
  initialRegion = 'all',
  isPlatformAdmin = false,
}: {
  initialItems: NewsItemRow[];
  initialRegion?: RegionFilter;
  isPlatformAdmin?: boolean;
}) {
  const [regionFilter, setRegionFilter] = useState<RegionFilter>(initialRegion);
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('all');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [brokenThumbs, setBrokenThumbs] = useState<Record<string, boolean>>({});

  const regionCounts = useMemo(() => {
    const counts = { all: initialItems.length, danang: 0, vietnam: 0, international: 0 };
    for (const item of initialItems) {
      if (item.region_scope in counts) {
        counts[item.region_scope]++;
      }
    }
    return counts;
  }, [initialItems]);

  const filteredItems = useMemo(() => {
    return initialItems.filter((item) => {
      if (regionFilter !== 'all' && item.region_scope !== regionFilter) return false;
      if (categoryFilter !== 'all' && item.category !== categoryFilter) return false;
      return true;
    });
  }, [initialItems, regionFilter, categoryFilter]);

  const handleCopyZalo = async (item: NewsItemRow) => {
    const text = formatNewsZaloCopyText(item, getPublicAppUrl());
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(item.id);
      window.setTimeout(() => {
        setCopiedId((prev) => (prev === item.id ? null : prev));
      }, 2400);
    } catch {
      // Fallback textarea copy for older mobile webviews
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      setCopiedId(item.id);
      window.setTimeout(() => {
        setCopiedId((prev) => (prev === item.id ? null : prev));
      }, 2400);
    }
  };

  return (
    <div className="w-full md:max-w-3xl md:mx-auto pb-8">
      {/* 1. Edge-to-Edge Nordic Pine Hero Header */}
      <section className="relative w-full overflow-hidden rounded-none md:rounded-3xl bg-gradient-to-br from-[#0F3D2E] to-[#165B43] px-4 pt-6 pb-5 md:p-6 text-white md:shadow-md">
        <ChristmasFairyLights />
        <FestiveWarmGlow />
        <ChristmasHollyCorner position="top-right" />

        <div className="relative z-10 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1.5 min-w-0">
            <div className="inline-flex items-center gap-1.5 rounded-full border border-[#C9A227]/40 bg-[#C9A227]/15 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-[#FDE68A]">
              <Sparkles className="h-3.5 w-3.5 text-[#C9A227]" />
              <span>PICKGO NEWS • ĐỌC NHANH 15 GIÂY</span>
            </div>
            <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight text-white">
              Bản Tin Pickleball
            </h1>
            <p className="text-xs sm:text-sm text-emerald-100/90 leading-relaxed">
              Tổng hợp giải đấu, mở đăng ký &amp; chuyển động Pickleball Đà Nẵng • Việt Nam • Quốc tế
            </p>
          </div>

          {isPlatformAdmin && (
            <Link
              href="/admin?tab=news"
              className="inline-flex min-h-[48px] shrink-0 items-center justify-center gap-1.5 rounded-xl bg-[#C9A227] px-4 text-xs font-extrabold text-[#0F172A] hover:bg-[#D9B53E] transition shadow-xs"
            >
              <ShieldCheck className="h-4 w-4" />
              <span>Quản lý Bot</span>
            </Link>
          )}
        </div>
      </section>

      {/* 2. Sticky 4-Region Filter Strip (48px tap targets) */}
      <div
        data-testid="news-region-sticky-bar"
        className="sticky top-[calc(52px+env(safe-area-inset-top))] z-20 w-full bg-white/95 backdrop-blur-md border-b border-slate-200/80 px-3 py-2 md:rounded-b-2xl shadow-2xs"
      >
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          {REGION_TABS.map((tab) => {
            const active = regionFilter === tab.key;
            const count = regionCounts[tab.key];
            return (
              <button
                key={tab.key}
                type="button"
                data-testid={`news-region-tab-${tab.key}`}
                onClick={() => setRegionFilter(tab.key)}
                className={cn(
                  'inline-flex min-h-[48px] shrink-0 items-center justify-center gap-1.5 rounded-2xl px-3.5 text-[13px] font-bold transition active:scale-[0.98]',
                  active
                    ? 'bg-[#0F3D2E] text-white shadow-xs'
                    : 'bg-slate-100/90 text-slate-700 hover:bg-slate-200/70',
                )}
              >
                <span>{tab.label}</span>
                <span
                  className={cn(
                    'rounded-full px-1.5 py-0.5 text-[10.5px] font-extrabold tabular-nums',
                    active ? 'bg-white/20 text-white' : 'bg-white text-slate-600',
                  )}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        {/* Secondary Category Filter Row */}
        <div className="mt-2 pt-2 border-t border-slate-100 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          {CATEGORY_TABS.map((cat) => {
            const active = categoryFilter === cat.key;
            return (
              <button
                key={cat.key}
                type="button"
                data-testid={`news-category-tab-${cat.key}`}
                onClick={() => setCategoryFilter(cat.key)}
                className={cn(
                  'inline-flex min-h-[40px] shrink-0 items-center justify-center rounded-full px-3.5 text-xs font-semibold transition',
                  active
                    ? 'bg-[#165B43] text-white'
                    : 'bg-white border border-slate-200 text-slate-600 hover:border-[#0F3D2E]/35',
                )}
              >
                {cat.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* 3. Outdoor-Sunlight-Readable News Feed */}
      <div className="mt-0 md:mt-3.5 divide-y-[8px] divide-slate-100 md:divide-y-0 md:space-y-4">
        {filteredItems.length === 0 ? (
          <div className="w-full bg-white px-4 py-12 text-center md:rounded-2xl md:border md:border-slate-200/80 space-y-3">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#ECFDF5] text-[#0F3D2E]">
              <Newspaper className="h-6 w-6" />
            </div>
            <div className="space-y-1">
              <p className="text-base font-bold text-[#0F172A]">
                Chưa có bản tin nào trong mục lọc này
              </p>
              <p className="text-xs text-slate-500 max-w-sm mx-auto">
                PickGo News Bot tự động cập nhật tin giải đấu &amp; sự kiện Pickleball mới mỗi ngày. Hãy thử chuyển sang khu vực khác!
              </p>
            </div>
            {regionFilter !== 'all' || categoryFilter !== 'all' ? (
              <button
                type="button"
                onClick={() => {
                  setRegionFilter('all');
                  setCategoryFilter('all');
                }}
                className="inline-flex min-h-[48px] items-center justify-center rounded-xl bg-[#0F3D2E] px-5 text-sm font-bold text-white hover:bg-[#165B43] transition"
              >
                Xem tất cả bản tin
              </button>
            ) : null}
          </div>
        ) : (
          filteredItems.map((item) => {
            const regionMeta = NEWS_REGION_META[item.region_scope] ?? NEWS_REGION_META.vietnam;
            const catMeta = NEWS_CATEGORY_META[item.category] ?? NEWS_CATEGORY_META.hot;
            const bullets = normalizeSummaryBullets(item.summary_bullets);
            const eventMeta = normalizeEventMeta(item.event_meta);
            const hasEventMeta = Boolean(
              eventMeta.event_date ||
                eventMeta.venue_name ||
                eventMeta.location ||
                eventMeta.fee ||
                eventMeta.skill_requirement,
            );
            const showRealThumb = Boolean(item.thumbnail_url && !brokenThumbs[item.id]);
            const isCopied = copiedId === item.id;

            return (
              <article
                key={item.id}
                id={`news-${item.id}`}
                data-testid="news-article-card"
                className="w-full bg-white overflow-hidden md:rounded-2xl md:border md:border-slate-200/85 md:shadow-[0_2px_10px_rgba(15,23,42,0.04)]"
              >
                {/* Compact Thumbnail or Nordic Pickleball SVG Fallback */}
                {showRealThumb ? (
                  <div className="relative h-44 sm:h-52 w-full bg-slate-100 overflow-hidden">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={item.thumbnail_url!}
                      alt={item.title}
                      loading="lazy"
                      onError={() =>
                        setBrokenThumbs((prev) => ({ ...prev, [item.id]: true }))
                      }
                      className="h-full w-full object-cover"
                    />
                  </div>
                ) : (
                  <PickleballNewsFallbackArt
                    region={item.region_scope}
                    isBreaking={item.is_breaking}
                  />
                )}

                <div className="p-4 sm:p-5 space-y-3.5">
                  {/* Top Meta Pills */}
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span
                      className={cn(
                        'inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-bold',
                        regionMeta.badgeClass,
                      )}
                    >
                      {regionMeta.label}
                    </span>

                    {item.is_breaking && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-[#C81E3A] px-2.5 py-0.5 text-xs font-extrabold text-white shadow-2xs">
                        <Flame className="h-3 w-3 fill-white" />
                        <span>TIN NÓNG</span>
                      </span>
                    )}

                    <span
                      className={cn(
                        'inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-bold',
                        catMeta.badgeClass,
                      )}
                    >
                      {catMeta.label}
                    </span>

                    <span className="ml-auto text-xs font-medium text-slate-500">
                      {formatRelativeTimeVi(item.published_at)}
                    </span>
                  </div>

                  {/* High-Contrast Headline (#0F172A on pure #FFFFFF) */}
                  <h2 className="text-[17px] sm:text-[19px] font-extrabold text-[#0F172A] leading-snug">
                    {item.title}
                  </h2>

                  {/* 3 Core Vietnamese Briefing Bullets */}
                  {bullets.length > 0 && (
                    <ul className="space-y-2 text-[14px] leading-relaxed text-[#0F172A]">
                      {bullets.map((bullet, bIdx) => (
                        <li key={bIdx} className="flex items-start gap-2.5">
                          <span
                            aria-hidden="true"
                            className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#165B43]"
                          />
                          <span>{bullet}</span>
                        </li>
                      ))}
                    </ul>
                  )}

                  {/* Optional Tournament / Event Info Box */}
                  {hasEventMeta && (
                    <div className="rounded-2xl border border-[#0F3D2E]/15 bg-[#ECFDF5]/65 p-3 space-y-1.5 text-[13px] text-[#0F172A]">
                      {eventMeta.event_date && (
                        <div className="flex items-center gap-2">
                          <Calendar className="h-4 w-4 shrink-0 text-[#0F3D2E]" />
                          <span>
                            <strong className="font-bold">Thời gian:</strong> {eventMeta.event_date}
                          </span>
                        </div>
                      )}
                      {(eventMeta.venue_name || eventMeta.location) && (
                        <div className="flex items-center gap-2">
                          <MapPin className="h-4 w-4 shrink-0 text-[#C9A227]" />
                          <span>
                            <strong className="font-bold">Địa điểm:</strong>{' '}
                            {[eventMeta.venue_name, eventMeta.location]
                              .filter(Boolean)
                              .join(' — ')}
                          </span>
                        </div>
                      )}
                      {eventMeta.fee && (
                        <div className="flex items-center gap-2">
                          <Wallet className="h-4 w-4 shrink-0 text-[#165B43]" />
                          <span>
                            <strong className="font-bold">Lệ phí:</strong> {eventMeta.fee}
                          </span>
                        </div>
                      )}
                      {eventMeta.skill_requirement && (
                        <div className="flex items-center gap-2">
                          <Sparkles className="h-4 w-4 shrink-0 text-[#C9A227]" />
                          <span>
                            <strong className="font-bold">Trình độ:</strong>{' '}
                            {eventMeta.skill_requirement}
                          </span>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Source Attribution */}
                  <p className="text-xs font-medium text-slate-500">
                    Nguồn tổng hợp:{' '}
                    <span className="font-bold text-slate-700">{item.source_name}</span>
                  </p>

                  {/* 2 Bottom Action Buttons (>= 48px height) */}
                  <div className="pt-1 grid grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      data-testid="copy-news-zalo-btn"
                      onClick={() => void handleCopyZalo(item)}
                      className={cn(
                        'inline-flex min-h-[48px] items-center justify-center gap-1.5 rounded-xl border px-3 text-[13.5px] font-bold transition active:scale-[0.98]',
                        isCopied
                          ? 'border-[#0F3D2E] bg-[#ECFDF5] text-[#0F3D2E]'
                          : 'border-slate-200 bg-slate-50 text-[#0F172A] hover:bg-slate-100',
                      )}
                    >
                      {isCopied ? (
                        <>
                          <Check className="h-4 w-4 text-[#0F3D2E] shrink-0" />
                          <span>Đã copy Zalo</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-4 w-4 text-[#0F3D2E] shrink-0" />
                          <span>📋 Copy gửi Zalo</span>
                        </>
                      )}
                    </button>

                    <a
                      href={eventMeta.registration_url || item.source_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      data-testid="read-original-news-link"
                      className="inline-flex min-h-[48px] items-center justify-center gap-1.5 rounded-xl bg-[#0F3D2E] px-3 text-[13.5px] font-bold text-white hover:bg-[#165B43] transition active:scale-[0.98]"
                    >
                      <span>Đọc bài gốc</span>
                      <ExternalLink className="h-4 w-4 text-[#C9A227] shrink-0" />
                    </a>
                  </div>
                </div>
              </article>
            );
          })
        )}
      </div>
    </div>
  );
}
