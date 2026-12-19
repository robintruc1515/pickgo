'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ChevronRight, Zap } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { getCached, setCached } from '@/lib/client-cache';
import {
  formatRelativeTimeVi,
  NEWS_CATEGORY_META,
  NEWS_REGION_META,
  normalizeEventMeta,
  type NewsCategory,
  type NewsRegionScope,
} from '@/lib/news-bot/types';
import { cn } from '@/lib/utils';

interface QuickNewsCardItem {
  id: string;
  title: string;
  source_name: string;
  source_url: string;
  region_scope: NewsRegionScope;
  category: NewsCategory;
  event_meta: unknown;
  is_breaking: boolean;
  hot_score: number;
  published_at: string;
}

export function QuickNewsStrip() {
  const [items, setItems] = useState<QuickNewsCardItem[]>([]);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    const cached = getCached<QuickNewsCardItem[]>('quick-news:strip', 120_000);
    if (cached) {
      setItems(cached);
      setLoaded(true);
      return;
    }
    let active = true;
    const supabase = createClient();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const db = supabase as any;

    void db
      .from('news_items')
      .select(
        'id, title, source_name, source_url, region_scope, category, event_meta, is_breaking, hot_score, published_at',
      )
      .eq('status', 'published')
      .order('is_breaking', { ascending: false })
      .order('published_at', { ascending: false })
      .limit(18)
      .then(({ data }: { data: QuickNewsCardItem[] | null }) => {
        if (!active) return;
        const rows = data ?? [];
        // Prioritize breaking items first, then Da Nang local news & high hot_score, then recency
        const ranked = [...rows].sort((a, b) => {
          if (a.is_breaking !== b.is_breaking) return a.is_breaking ? -1 : 1;
          const aDaNang = a.region_scope === 'danang' ? 1 : 0;
          const bDaNang = b.region_scope === 'danang' ? 1 : 0;
          if (aDaNang !== bDaNang) return bDaNang - aDaNang;
          return new Date(b.published_at).getTime() - new Date(a.published_at).getTime();
        });
        const top = ranked.slice(0, 6);
        setCached('quick-news:strip', top);
        setItems(top);
        setLoaded(true);
      })
      .catch(() => {
        if (active) setLoaded(true);
      });

    return () => {
      active = false;
    };
  }, []);

  if (!loaded) return null;

  if (items.length === 0) {
    return (
      <section
        aria-label="Tin Nhanh Pickleball"
        data-testid="quick-news-strip"
        className="w-full bg-white px-3.5 py-2.5 border-b-[6px] border-slate-100 md:rounded-2xl md:border md:border-slate-200/80 md:mb-3"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="inline-flex h-7 w-7 items-center justify-center rounded-xl bg-[#ECFDF5] text-[#0F3D2E] shrink-0">
              <Zap className="h-4 w-4 fill-[#C9A227] text-[#0F3D2E]" />
            </span>
            <div className="min-w-0">
              <p className="text-[13.5px] font-extrabold text-[#0F3D2E] truncate">
                ⚡ Tin Nhanh Pickleball
              </p>
              <p className="text-[11.5px] text-slate-500 truncate">
                Đà Nẵng • Việt Nam • Quốc tế (đọc nhanh 15 giây)
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <Link
              href="/rankings"
              data-testid="quick-strip-rankings-link"
              className="inline-flex min-h-[44px] items-center gap-1 rounded-xl border border-[#C9A227]/40 bg-amber-50/80 px-2.5 text-xs font-extrabold text-[#0F3D2E] hover:bg-amber-100 transition"
            >
              <span>🏆 BXH</span>
            </Link>
            <Link
              href="/news"
              className="inline-flex min-h-[44px] shrink-0 items-center gap-0.5 rounded-xl px-3 text-xs font-bold text-[#0F3D2E] hover:bg-[#ECFDF5] transition"
            >
              <span>Xem tất cả</span>
              <ChevronRight className="h-4 w-4" />
            </Link>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section
      aria-label="Tin Nhanh Pickleball"
      data-testid="quick-news-strip"
      className="w-full bg-white py-2.5 px-3 border-b-[6px] border-slate-100 md:rounded-2xl md:border md:border-slate-200/80 md:px-4 md:mb-3"
    >
      <div className="flex items-center justify-between gap-2 mb-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="text-[14px] font-extrabold tracking-tight text-[#0F3D2E] truncate">
            ⚡ Tin Nhanh Pickleball
          </span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <Link
            href="/rankings"
            data-testid="quick-strip-rankings-link"
            className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-[#C9A227]/40 bg-amber-50/80 px-2.5 text-xs font-extrabold text-[#0F3D2E] hover:bg-amber-100 transition"
          >
            <span>🏆 BXH</span>
          </Link>
          <Link
            href="/news"
            className="inline-flex min-h-[38px] shrink-0 items-center gap-0.5 rounded-xl px-2.5 text-xs font-bold text-[#0F3D2E] hover:bg-[#ECFDF5] transition"
          >
            <span>Xem tất cả</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </Link>
        </div>
      </div>

      <div className="flex items-stretch gap-2.5 overflow-x-auto no-scrollbar pb-0.5">
        {items.map((item) => {
          const regionMeta = NEWS_REGION_META[item.region_scope] ?? NEWS_REGION_META.vietnam;
          const catMeta = NEWS_CATEGORY_META[item.category] ?? NEWS_CATEGORY_META.hot;
          const eventMeta = normalizeEventMeta(item.event_meta);
          const footerRight =
            eventMeta.event_date || eventMeta.venue_name || eventMeta.location || null;

          return (
            <Link
              key={item.id}
              href={`/news?region=${item.region_scope}#news-${item.id}`}
              data-testid="quick-news-card"
              className="w-[272px] shrink-0 rounded-2xl bg-white border border-slate-200 p-3 shadow-xs hover:border-[#0F3D2E]/40 active:scale-[0.99] transition flex flex-col justify-between"
            >
              <div>
                {/* Row 1: Region Pill + Breaking/Category Pill + Relative Time */}
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span
                    className={cn(
                      'inline-flex items-center rounded-full border px-2 py-0.5 text-[10.5px] font-bold',
                      regionMeta.badgeClass,
                    )}
                  >
                    {regionMeta.shortLabel}
                  </span>

                  {item.is_breaking ? (
                    <span className="inline-flex items-center rounded-full bg-[#C81E3A] px-2 py-0.5 text-[10.5px] font-bold text-white">
                      🔥 Nóng
                    </span>
                  ) : (
                    <span
                      className={cn(
                        'inline-flex items-center rounded-full border px-2 py-0.5 text-[10.5px] font-bold',
                        catMeta.badgeClass,
                      )}
                    >
                      {catMeta.shortLabel}
                    </span>
                  )}

                  <span className="ml-auto text-[10.5px] font-medium text-slate-400 whitespace-nowrap">
                    {formatRelativeTimeVi(item.published_at)}
                  </span>
                </div>

                {/* Row 2: Crisp 2-line Headline */}
                <h3 className="mt-2 text-[14px] font-bold text-[#0F3D2E] line-clamp-2 leading-snug">
                  {item.title}
                </h3>
              </div>

              {/* Row 3: Source + Event Date/Location */}
              <div className="mt-2.5 pt-2 border-t border-slate-100 flex items-center justify-between gap-2 text-[11px] text-slate-500">
                <span className="font-semibold text-slate-600 truncate">
                  {item.source_name}
                </span>
                {footerRight && (
                  <span className="shrink-0 font-medium text-[#165B43] truncate max-w-[120px]">
                    {footerRight}
                  </span>
                )}
              </div>
            </Link>
          );
        })}
      </div>
    </section>
  );
}
