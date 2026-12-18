'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  ArrowUpRight,
  Award,
  Check,
  ChevronRight,
  Copy,
  Crown,
  Globe2,
  Info,
  Loader2,
  Search,
  Sparkles,
  Trophy,
  X,
} from 'lucide-react';
import {
  EXTERNAL_RANKING_CATEGORY_LABELS_VI,
  EXTERNAL_RANKING_REGION_LABELS_VI,
  formatExternalRankingScore,
  formatTopRankingsForZalo,
  normalizeRankingPlayerName,
  type ExternalRankingCategoryKey,
  type ExternalRankingRegionScope,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { ChristmasFairyLights } from '@/components/festive/christmas-decorations';
import { cn } from '@/lib/utils';
import type {
  CrossRankingItem,
  ExternalRankingEntryRow,
  ExternalRankingSnapshotMeta,
  ExternalRankingSourceRow,
  PublicExternalRankingPayload,
} from '@/lib/external-rankings/types';

interface RankingsHubClientProps {
  initialSources: ExternalRankingSourceRow[];
  initialPayload: PublicExternalRankingPayload;
  initialRegion?: ExternalRankingRegionScope;
  initialSourceKey?: string;
  initialCategoryKey?: ExternalRankingCategoryKey;
  isGuest?: boolean;
}

const REGION_TABS: Array<{ key: ExternalRankingRegionScope; label: string; shortLabel: string }> = [
  { key: 'vietnam', label: '🇻🇳 Việt Nam', shortLabel: '🇻🇳 Việt Nam' },
  { key: 'asia', label: '🌏 Châu Á', shortLabel: '🌏 Châu Á' },
  { key: 'world', label: '🌐 Thế giới', shortLabel: '🌐 Thế giới' },
];

const PAGE_LIMIT = 50;

function formatDateVi(isoOrDate: string | null | undefined): string {
  if (!isoOrDate) return '—';
  // Support YYYY-MM-DD directly
  if (/^\d{4}-\d{2}-\d{2}$/.test(isoOrDate)) {
    const [yyyy, mm, dd] = isoOrDate.split('-');
    return `${dd}/${mm}/${yyyy}`;
  }
  const d = new Date(isoOrDate);
  if (Number.isNaN(d.getTime())) return '—';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'PG';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] ?? ''}${parts[parts.length - 1][0] ?? ''}`.toUpperCase();
}

function RankDeltaBadge({
  rankDelta,
  isNew,
  darkBg = false,
}: {
  rankDelta: number | null;
  isNew: boolean;
  darkBg?: boolean;
}) {
  if (isNew) {
    return (
      <span className="inline-flex items-center rounded-full bg-[#C9A227] px-1.5 py-0.5 text-[10px] font-extrabold text-[#0F3D2E] uppercase tracking-tight">
        MỚI
      </span>
    );
  }
  if (typeof rankDelta === 'number' && rankDelta > 0) {
    return (
      <span
        className={cn(
          'inline-flex items-center rounded-full px-1.5 py-0.5 text-[10px] font-extrabold tabular-nums',
          darkBg ? 'bg-emerald-400/20 text-emerald-200' : 'bg-emerald-50 text-emerald-700',
        )}
      >
        ▲{rankDelta}
      </span>
    );
  }
  if (typeof rankDelta === 'number' && rankDelta < 0) {
    return (
      <span
        className={cn(
          'inline-flex items-center rounded-full px-1.5 py-0.5 text-[10px] font-extrabold tabular-nums',
          darkBg ? 'bg-rose-400/20 text-rose-200' : 'bg-rose-50 text-[#C81E3A]',
        )}
      >
        ▼{Math.abs(rankDelta)}
      </span>
    );
  }
  return (
    <span
      className={cn(
        'inline-flex items-center text-[10px] font-bold tabular-nums',
        darkBg ? 'text-white/55' : 'text-slate-400',
      )}
    >
      —
    </span>
  );
}

export function RankingsHubClient({
  initialSources,
  initialPayload,
  initialRegion = 'vietnam',
  initialSourceKey,
  initialCategoryKey,
  isGuest = false,
}: RankingsHubClientProps) {
  const supabase = useMemo(() => createClient(), []);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = supabase as any;

  const [sources] = useState<ExternalRankingSourceRow[]>(initialSources);

  const resolvedInitialSource = useMemo(() => {
    if (initialSourceKey) {
      const found = sources.find((s) => s.source_key === initialSourceKey);
      if (found) return found;
    }
    if (initialPayload.source) {
      const found = sources.find((s) => s.source_key === initialPayload.source?.source_key);
      if (found) return found;
    }
    return (
      sources.find((s) => s.region_scope === initialRegion) ??
      sources[0] ??
      initialPayload.source
    );
  }, [initialPayload.source, initialRegion, initialSourceKey, sources]);

  const [activeRegion, setActiveRegion] = useState<ExternalRankingRegionScope>(
    resolvedInitialSource?.region_scope ?? initialRegion,
  );
  const [activeSourceKey, setActiveSourceKey] = useState<string>(
    resolvedInitialSource?.source_key ?? 'dupr_vietnam',
  );
  const [activeCategoryKey, setActiveCategoryKey] = useState<ExternalRankingCategoryKey>(
    initialCategoryKey ??
      initialPayload.snapshot?.category_key ??
      resolvedInitialSource?.supported_categories?.[0] ??
      'singles_men',
  );

  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');

  const [snapshot, setSnapshot] = useState<ExternalRankingSnapshotMeta | null>(
    initialPayload.snapshot,
  );
  const [sourceMeta, setSourceMeta] = useState<ExternalRankingSourceRow | null>(
    initialPayload.source ?? resolvedInitialSource ?? null,
  );
  const [entries, setEntries] = useState<ExternalRankingEntryRow[]>(initialPayload.entries ?? []);
  const [totalEntries, setTotalEntries] = useState<number>(initialPayload.total_entries ?? 0);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [copiedZalo, setCopiedZalo] = useState(false);
  const [methodologyOpen, setMethodologyOpen] = useState(false);

  // Player Cross-Ranking Sheet state
  const [selectedEntry, setSelectedEntry] = useState<ExternalRankingEntryRow | null>(null);
  const [crossItems, setCrossItems] = useState<CrossRankingItem[]>([]);
  const [crossLoading, setCrossLoading] = useState(false);

  const isFirstMount = useRef(true);
  const requestSeq = useRef(0);

  const regionSources = useMemo(
    () => sources.filter((s) => s.region_scope === activeRegion),
    [activeRegion, sources],
  );

  const currentSource = useMemo(
    () =>
      sources.find((s) => s.source_key === activeSourceKey) ??
      sourceMeta ??
      regionSources[0] ??
      null,
    [activeSourceKey, regionSources, sourceMeta, sources],
  );

  const availableCategories = useMemo<ExternalRankingCategoryKey[]>(() => {
    const cats = currentSource?.supported_categories;
    return cats && cats.length > 0 ? cats : ['singles_men'];
  }, [currentSource]);

  // Debounce search query
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
    }, 240);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const fetchRankings = useCallback(
    async (
      sourceKey: string,
      categoryKey: ExternalRankingCategoryKey,
      searchQuery: string,
      offset = 0,
      append = false,
    ) => {
      const seq = ++requestSeq.current;
      if (append) {
        setLoadingMore(true);
      } else {
        setLoading(true);
      }
      setErrorMsg(null);

      try {
        const normalizedSearch = searchQuery ? normalizeRankingPlayerName(searchQuery) : '';
        const { data, error } = await db.rpc('get_public_external_ranking', {
          p_source_key: sourceKey,
          p_category_key: categoryKey,
          p_search: normalizedSearch || null,
          p_limit: PAGE_LIMIT,
          p_offset: offset,
        });

        if (seq !== requestSeq.current) return;

        if (error) {
          setErrorMsg('Không tải được dữ liệu bảng xếp hạng. Vui lòng thử lại.');
          return;
        }

        const payload = (data ?? {}) as PublicExternalRankingPayload;
        if (payload.source) setSourceMeta(payload.source);
        setSnapshot(payload.snapshot ?? null);
        setTotalEntries(Number(payload.total_entries ?? 0));
        const nextEntries = Array.isArray(payload.entries) ? payload.entries : [];
        setEntries((prev) => (append ? [...prev, ...nextEntries] : nextEntries));
      } catch {
        if (seq === requestSeq.current) {
          setErrorMsg('Kết nối mạng gián đoạn. Vui lòng thử lại.');
        }
      } finally {
        if (seq === requestSeq.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [db],
  );

  useEffect(() => {
    if (isFirstMount.current) {
      isFirstMount.current = false;
      const matchesInitial =
        activeSourceKey === initialPayload.source?.source_key &&
        activeCategoryKey === initialPayload.snapshot?.category_key &&
        debouncedSearch === '';
      if (matchesInitial) return;
    }
    void fetchRankings(activeSourceKey, activeCategoryKey, debouncedSearch, 0, false);
  }, [
    activeSourceKey,
    activeCategoryKey,
    debouncedSearch,
    fetchRankings,
    initialPayload.snapshot?.category_key,
    initialPayload.source?.source_key,
  ]);

  const handleSelectRegion = (region: ExternalRankingRegionScope) => {
    setActiveRegion(region);
    const firstInRegion = sources.find((s) => s.region_scope === region);
    if (firstInRegion) {
      setActiveSourceKey(firstInRegion.source_key);
      const cats = firstInRegion.supported_categories ?? [];
      if (cats.length > 0 && !cats.includes(activeCategoryKey)) {
        setActiveCategoryKey(cats[0]);
      } else if (cats.length > 0) {
        setActiveCategoryKey(cats[0]);
      }
    }
  };

  const handleSelectSource = (source: ExternalRankingSourceRow) => {
    setActiveSourceKey(source.source_key);
    const cats = source.supported_categories ?? [];
    if (cats.length > 0 && !cats.includes(activeCategoryKey)) {
      setActiveCategoryKey(cats[0]);
    }
  };

  const openCrossRankingSheet = async (entry: ExternalRankingEntryRow) => {
    setSelectedEntry(entry);
    setCrossLoading(true);
    setCrossItems([]);
    try {
      const { data, error } = await db.rpc('get_external_player_cross_rankings', {
        p_player_name_normalized: entry.player_name_normalized,
      });
      if (!error && data && Array.isArray(data.rankings)) {
        setCrossItems(data.rankings as CrossRankingItem[]);
      }
    } finally {
      setCrossLoading(false);
    }
  };

  const handleCopyZalo = async () => {
    if (!currentSource || entries.length === 0) return;
    const text = formatTopRankingsForZalo(
      {
        sourceName: currentSource.display_name,
        categoryKey: activeCategoryKey,
        asOfDate: snapshot?.as_of_date ?? currentSource.latest_as_of_date ?? 'Hôm nay',
        metricType: currentSource.metric_type,
        url: snapshot?.source_url || currentSource.source_url,
      },
      entries.map((e) => ({
        rank: e.rank,
        player_name: e.player_name,
        club_or_region: e.club_or_region,
        country_code: e.country_code,
        score_value: Number(e.score_value),
        rank_delta: e.rank_delta,
        is_new_entry: e.is_new_entry,
      })),
      10,
    );
    try {
      await navigator.clipboard.writeText(text);
      setCopiedZalo(true);
      window.setTimeout(() => setCopiedZalo(false), 2500);
    } catch {
      setCopiedZalo(false);
    }
  };

  const isSearching = debouncedSearch.length > 0;
  const showPodium = !isSearching && entries.length >= 3 && entries[0]?.rank === 1;
  const podiumTop3 = showPodium ? entries.slice(0, 3) : [];
  const tableRows = showPodium ? entries.slice(3) : entries;
  const metricType = currentSource?.metric_type ?? 'points';
  const officialUrl = snapshot?.source_url || currentSource?.source_url || '#';

  return (
    <div
      data-testid="rankings-hub-root"
      className="mx-auto w-full max-w-4xl px-0 sm:px-4 lg:px-6 space-y-3 pb-10"
    >
      {/* Hero Header Card — Nordic Sporty Christmas */}
      <section className="relative overflow-hidden bg-gradient-to-br from-[#0F3D2E] via-[#134E3A] to-[#165B43] px-4 py-4 sm:rounded-3xl sm:px-6 sm:py-5 text-white shadow-md">
        <ChristmasFairyLights compact />
        <div className="relative z-10 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              {isGuest && (
                <Link
                  href="/news"
                  className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-white/10 text-white hover:bg-white/20 transition shrink-0"
                  aria-label="Quay lại"
                >
                  <ArrowLeft className="h-5 w-5" />
                </Link>
              )}
              <span className="inline-flex items-center gap-1 rounded-full border border-[#C9A227]/45 bg-[#C9A227]/15 px-2.5 py-0.5 text-[10.5px] font-extrabold tracking-wide text-[#FDE68A] uppercase">
                <Trophy className="h-3 w-3" />
                Tham chiếu chính thức • PickGo
              </span>
            </div>
            <h1 className="mt-2 text-xl sm:text-2xl font-extrabold tracking-tight leading-snug">
              Bảng Xếp Hạng Pickleball
            </h1>
            <p className="mt-1 text-xs sm:text-[13px] text-emerald-100/85 leading-relaxed max-w-2xl">
              Tra cứu DUPR Việt Nam, PVNA, PPA Tour Asia &amp; World (WPR). Dữ liệu tham chiếu công
              khai — tách biệt với BXH nội bộ CLB.
            </p>
          </div>

          <button
            type="button"
            data-testid="rankings-methodology-btn"
            onClick={() => setMethodologyOpen(true)}
            className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-2xl border border-white/25 bg-white/10 px-3 text-xs font-bold text-white backdrop-blur-xs hover:bg-white/20 transition"
          >
            <Info className="h-4 w-4 text-[#FDE68A]" />
            <span>Cách tính</span>
          </button>
        </div>

        {/* 3 Region Tabs */}
        <div
          role="tablist"
          aria-label="Khu vực bảng xếp hạng"
          className="relative z-10 mt-4 grid grid-cols-3 gap-1.5 rounded-2xl bg-[#0A2A1F]/70 p-1 border border-white/10"
        >
          {REGION_TABS.map((tab) => {
            const active = activeRegion === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={`rankings-region-tab-${tab.key}`}
                onClick={() => handleSelectRegion(tab.key)}
                className={cn(
                  'min-h-[44px] rounded-xl px-2 text-xs sm:text-[13px] font-extrabold transition flex items-center justify-center text-center',
                  active
                    ? 'bg-[#C9A227] text-[#0F3D2E] shadow-xs'
                    : 'text-emerald-100/85 hover:bg-white/10',
                )}
              >
                <span className="truncate">{tab.shortLabel}</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Source Pills + Category Pills + Search Bar */}
      <section className="bg-white px-3.5 py-3.5 border-y border-slate-200/80 sm:rounded-3xl sm:border sm:px-5 shadow-xs space-y-3">
        {/* Source Switcher */}
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mr-1">
            Hệ thống:
          </span>
          {regionSources.map((src) => {
            const active = src.source_key === activeSourceKey;
            return (
              <button
                key={src.source_key}
                type="button"
                data-testid={`rankings-source-pill-${src.source_key}`}
                onClick={() => handleSelectSource(src)}
                className={cn(
                  'min-h-[40px] rounded-full px-3.5 text-xs sm:text-[13px] font-extrabold transition border flex items-center gap-1.5',
                  active
                    ? 'bg-[#0F3D2E] text-white border-[#0F3D2E] shadow-xs'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-[#0F3D2E]/40',
                )}
              >
                <span>{src.display_name}</span>
                <span
                  className={cn(
                    'rounded-full px-1.5 py-0.5 text-[10px] font-bold',
                    active ? 'bg-white/20 text-[#FDE68A]' : 'bg-slate-200/70 text-slate-600',
                  )}
                >
                  {src.metric_label}
                </span>
              </button>
            );
          })}
        </div>

        {/* Category Scrollable Pills */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
          {availableCategories.map((catKey) => {
            const active = activeCategoryKey === catKey;
            return (
              <button
                key={catKey}
                type="button"
                data-testid={`rankings-category-pill-${catKey}`}
                onClick={() => setActiveCategoryKey(catKey)}
                className={cn(
                  'min-h-[40px] shrink-0 rounded-xl px-3.5 text-xs font-bold transition border',
                  active
                    ? 'bg-[#ECFDF5] text-[#0F3D2E] border-[#0F3D2E]/45 ring-1 ring-[#0F3D2E]/20'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50',
                )}
              >
                {EXTERNAL_RANKING_CATEGORY_LABELS_VI[catKey] ?? catKey}
              </button>
            );
          })}
        </div>

        {/* Accent-free Search Bar (text-base = 16px to prevent iOS zoom) */}
        <div className="relative">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
          <input
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            data-testid="rankings-search-input"
            placeholder="Tìm VĐV (vd: linh giang, phuc huynh, ben johns) hoặc CLB..."
            className="w-full min-h-[44px] rounded-2xl border border-slate-200 bg-slate-50/70 pl-10 pr-10 text-base sm:text-sm font-medium text-slate-900 placeholder:text-slate-400 focus:border-[#0F3D2E] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0F3D2E]/15"
          />
          {searchInput.length > 0 && (
            <button
              type="button"
              aria-label="Xóa tìm kiếm"
              onClick={() => setSearchInput('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 inline-flex h-9 w-9 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-200/70 hover:text-slate-700"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        {/* Metadata bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-slate-500 pt-0.5">
          <div className="flex items-center gap-2 min-w-0">
            <span className="inline-flex items-center gap-1 font-semibold text-[#165B43]">
              <Sparkles className="h-3.5 w-3.5 text-[#C9A227]" />
              Kỳ ngày: {formatDateVi(snapshot?.as_of_date ?? currentSource?.latest_as_of_date)}
            </span>
            {snapshot?.note && (
              <span className="hidden sm:inline text-slate-400 truncate max-w-[260px]">
                • {snapshot.note}
              </span>
            )}
          </div>
          <span className="font-bold text-slate-600 tabular-nums">
            {totalEntries.toLocaleString('vi-VN')} VĐV
          </span>
        </div>
      </section>

      {/* Error State */}
      {errorMsg && (
        <div className="mx-3 sm:mx-0 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold text-[#C81E3A] flex items-center justify-between gap-2">
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => fetchRankings(activeSourceKey, activeCategoryKey, debouncedSearch, 0, false)}
            className="min-h-[36px] rounded-xl bg-white px-3 font-bold text-[#C81E3A] border border-rose-200 hover:bg-rose-100"
          >
            Thử lại
          </button>
        </div>
      )}

      {/* Loading Skeleton */}
      {loading && (
        <div className="mx-3 sm:mx-0 rounded-3xl bg-white border border-slate-200/80 p-6 flex items-center justify-center gap-2.5 text-sm font-semibold text-[#0F3D2E]">
          <Loader2 className="h-5 w-5 animate-spin text-[#C9A227]" />
          <span>Đang tải bảng xếp hạng...</span>
        </div>
      )}

      {/* Empty State */}
      {!loading && entries.length === 0 && (
        <div className="mx-3 sm:mx-0 rounded-3xl bg-white border border-slate-200/80 p-8 text-center space-y-2">
          <Trophy className="mx-auto h-9 w-9 text-slate-300" />
          <p className="text-sm font-bold text-slate-800">
            {isSearching
              ? `Không tìm thấy VĐV khớp "${searchInput}"`
              : 'Chưa có dữ liệu bảng xếp hạng cho nội dung này'}
          </p>
          <p className="text-xs text-slate-500">
            {isSearching
              ? 'Thử nhập tên ngắn hơn hoặc không dấu (vd: "linh giang", "ben johns").'
              : 'Hệ thống sẽ tự động cập nhật vào kỳ đồng bộ tiếp theo hoặc khi Admin nhập bảng mới.'}
          </p>
          {isSearching && (
            <button
              type="button"
              onClick={() => setSearchInput('')}
              className="mt-2 inline-flex min-h-[44px] items-center rounded-xl bg-[#0F3D2E] px-4 text-xs font-bold text-white"
            >
              Xóa bộ lọc tìm kiếm
            </button>
          )}
        </div>
      )}

      {/* Top 3 Podium (2 - 1 - 3) */}
      {!loading && showPodium && podiumTop3.length === 3 && (
        <section aria-label="Top 3 dẫn đầu" className="px-2.5 sm:px-0">
          <div className="grid grid-cols-3 gap-2 sm:gap-3 items-end">
            {[podiumTop3[1], podiumTop3[0], podiumTop3[2]].map((player) => {
              const isFirst = player.rank === 1;
              const isSecond = player.rank === 2;
              return (
                <button
                  key={player.id}
                  type="button"
                  data-testid={`rankings-podium-rank-${player.rank}`}
                  onClick={() => void openCrossRankingSheet(player)}
                  className={cn(
                    'group relative text-left rounded-2xl sm:rounded-3xl p-2.5 sm:p-4 transition active:scale-[0.98] flex flex-col justify-between border shadow-xs',
                    isFirst
                      ? 'min-h-[178px] sm:min-h-[196px] bg-gradient-to-b from-[#0F3D2E] to-[#165B43] text-white border-[#C9A227]/70 shadow-md'
                      : isSecond
                        ? 'min-h-[154px] sm:min-h-[168px] bg-white text-slate-900 border-slate-200 hover:border-[#0F3D2E]/40'
                        : 'min-h-[146px] sm:min-h-[160px] bg-white text-slate-900 border-amber-200/80 hover:border-[#C9A227]',
                  )}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span
                      className={cn(
                        'inline-flex h-6 min-w-6 items-center justify-center rounded-full px-1.5 text-[11px] font-extrabold tabular-nums',
                        isFirst
                          ? 'bg-[#C9A227] text-[#0F3D2E]'
                          : isSecond
                            ? 'bg-slate-200 text-slate-800'
                            : 'bg-amber-100 text-amber-800',
                      )}
                    >
                      {isFirst ? '👑 #1' : `#${player.rank}`}
                    </span>
                    <RankDeltaBadge
                      rankDelta={player.rank_delta}
                      isNew={player.is_new_entry}
                      darkBg={isFirst}
                    />
                  </div>

                  <div className="my-2 flex flex-col items-center text-center">
                    <div
                      className={cn(
                        'flex h-10 w-10 sm:h-12 sm:w-12 items-center justify-center rounded-full text-xs sm:text-sm font-extrabold border-2 shrink-0 overflow-hidden',
                        isFirst
                          ? 'bg-[#C9A227]/20 border-[#C9A227] text-[#FDE68A]'
                          : isSecond
                            ? 'bg-slate-100 border-slate-300 text-[#0F3D2E]'
                            : 'bg-amber-50 border-amber-300 text-amber-900',
                      )}
                    >
                      {player.avatar_url ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={player.avatar_url}
                          alt={player.player_name}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        getInitials(player.player_name)
                      )}
                    </div>
                    <p
                      className={cn(
                        'mt-1.5 text-[12px] sm:text-sm font-extrabold leading-tight line-clamp-2',
                        isFirst ? 'text-white' : 'text-slate-900',
                      )}
                    >
                      {player.player_name}
                    </p>
                    <p
                      className={cn(
                        'mt-0.5 text-[10.5px] truncate max-w-full',
                        isFirst ? 'text-emerald-100/80' : 'text-slate-500',
                      )}
                    >
                      {player.club_or_region || player.country_code}
                    </p>
                  </div>

                  <div className="pt-1.5 border-t border-current/10 flex items-center justify-center">
                    <span
                      className={cn(
                        'text-sm sm:text-base font-extrabold tabular-nums tracking-tight',
                        isFirst ? 'text-[#FDE68A]' : 'text-[#0F3D2E]',
                      )}
                    >
                      {formatExternalRankingScore(Number(player.score_value), metricType)}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Rank 4+ Table (or full list during search) */}
      {!loading && tableRows.length > 0 && (
        <section className="bg-white border-y border-slate-200/80 sm:rounded-3xl sm:border shadow-xs overflow-hidden">
          <div className="grid grid-cols-[56px_minmax(0,1fr)_88px_28px] items-center gap-2 border-b border-slate-100 bg-slate-50/80 px-3.5 py-2 text-[11px] font-extrabold uppercase tracking-wider text-slate-400">
            <span>Hạng</span>
            <span>VĐV / Khu vực</span>
            <span className="text-right">{currentSource?.metric_label ?? 'Điểm'}</span>
            <span className="sr-only">Chi tiết</span>
          </div>

          <div className="divide-y divide-slate-100">
            {tableRows.map((row) => (
              <button
                key={row.id}
                type="button"
                data-testid={`rankings-row-${row.rank}`}
                onClick={() => void openCrossRankingSheet(row)}
                className="w-full min-h-[58px] grid grid-cols-[56px_minmax(0,1fr)_88px_28px] items-center gap-2 px-3.5 py-2.5 text-left hover:bg-[#ECFDF5]/50 active:bg-[#ECFDF5] transition"
              >
                {/* Col 1: Rank + Delta */}
                <div className="flex flex-col items-start justify-center gap-0.5">
                  <span className="text-sm font-extrabold text-slate-900 tabular-nums leading-none">
                    #{row.rank}
                  </span>
                  <RankDeltaBadge rankDelta={row.rank_delta} isNew={row.is_new_entry} />
                </div>

                {/* Col 2: Player Name + Club/Region */}
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="hidden xs:flex sm:flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#ECFDF5] text-xs font-extrabold text-[#0F3D2E] border border-[#0F3D2E]/15 overflow-hidden">
                    {row.avatar_url ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={row.avatar_url}
                        alt={row.player_name}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      getInitials(row.player_name)
                    )}
                  </div>
                  <div className="min-w-0">
                    <p className="text-[13.5px] sm:text-sm font-bold text-slate-900 truncate leading-snug">
                      {row.player_name}
                    </p>
                    <p className="text-[11.5px] text-slate-500 truncate">
                      {row.club_or_region || row.country_code}
                      {row.country_code && row.club_or_region
                        ? ` • ${row.country_code}`
                        : ''}
                    </p>
                  </div>
                </div>

                {/* Col 3: Score / DUPR */}
                <div className="text-right">
                  <span className="inline-flex items-center rounded-xl bg-[#ECFDF5] px-2.5 py-1 text-xs sm:text-[13px] font-extrabold text-[#0F3D2E] tabular-nums">
                    {formatExternalRankingScore(Number(row.score_value), metricType)}
                  </span>
                  {typeof row.score_delta === 'number' && row.score_delta !== 0 && (
                    <p
                      className={cn(
                        'mt-0.5 text-[10px] font-bold tabular-nums',
                        row.score_delta > 0 ? 'text-emerald-600' : 'text-[#C81E3A]',
                      )}
                    >
                      {row.score_delta > 0 ? '+' : ''}
                      {formatExternalRankingScore(row.score_delta, metricType)}
                    </p>
                  )}
                </div>

                {/* Col 4: Chevron */}
                <ChevronRight className="h-4 w-4 text-slate-300 justify-self-end" />
              </button>
            ))}
          </div>

          {/* Load More */}
          {entries.length < totalEntries && (
            <div className="border-t border-slate-100 p-3 text-center">
              <button
                type="button"
                disabled={loadingMore}
                onClick={() =>
                  fetchRankings(activeSourceKey, activeCategoryKey, debouncedSearch, entries.length, true)
                }
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-slate-50 px-5 text-xs font-extrabold text-[#0F3D2E] hover:bg-[#ECFDF5] disabled:opacity-60 transition"
              >
                {loadingMore && <Loader2 className="h-4 w-4 animate-spin" />}
                <span>
                  Xem thêm ({Math.min(PAGE_LIMIT, totalEntries - entries.length)} /{' '}
                  {totalEntries - entries.length} VĐV còn lại)
                </span>
              </button>
            </div>
          )}
        </section>
      )}

      {/* Footer Action Bar */}
      <section className="px-3 sm:px-0">
        <div className="rounded-2xl bg-white border border-slate-200/80 p-3 flex flex-wrap items-center justify-between gap-2 shadow-xs">
          <button
            type="button"
            data-testid="rankings-copy-zalo-btn"
            disabled={entries.length === 0}
            onClick={() => void handleCopyZalo()}
            className="inline-flex min-h-[44px] flex-1 sm:flex-initial items-center justify-center gap-2 rounded-xl bg-[#0F3D2E] px-4 text-xs font-extrabold text-white hover:bg-[#165B43] disabled:opacity-50 transition"
          >
            {copiedZalo ? (
              <>
                <Check className="h-4 w-4 text-[#C9A227]" />
                <span>Đã sao chép Top 10!</span>
              </>
            ) : (
              <>
                <Copy className="h-4 w-4 text-[#C9A227]" />
                <span>Copy Top 10 gửi Zalo</span>
              </>
            )}
          </button>

          <a
            href={officialUrl}
            target="_blank"
            rel="noopener noreferrer"
            data-testid="rankings-source-link"
            className="inline-flex min-h-[44px] flex-1 sm:flex-initial items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-4 text-xs font-extrabold text-slate-700 hover:bg-slate-100 transition"
          >
            <Globe2 className="h-4 w-4 text-[#165B43]" />
            <span>Xem bảng gốc</span>
            <ArrowUpRight className="h-3.5 w-3.5" />
          </a>
        </div>
      </section>

      {/* Player Cross-Ranking Bottom Sheet */}
      {selectedEntry && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Hồ sơ BXH của ${selectedEntry.player_name}`}
          data-testid="rankings-cross-sheet"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/55 backdrop-blur-xs p-0 sm:p-4"
          onClick={() => setSelectedEntry(null)}
        >
          <div
            className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-3xl bg-white shadow-2xl overflow-hidden max-h-[88dvh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-gradient-to-r from-[#0F3D2E] to-[#165B43] px-5 py-4 text-white flex items-start justify-between gap-3">
              <div className="min-w-0">
                <span className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2.5 py-0.5 text-[10.5px] font-bold text-[#FDE68A]">
                  <Award className="h-3 w-3" />
                  Đối chiếu đa bảng xếp hạng
                </span>
                <h2 className="mt-1.5 text-lg font-extrabold truncate">
                  {selectedEntry.player_name}
                </h2>
                <p className="text-xs text-emerald-100/85 truncate">
                  {selectedEntry.club_or_region || selectedEntry.country_code} •{' '}
                  {selectedEntry.country_code}
                </p>
              </div>
              <button
                type="button"
                aria-label="Đóng bảng đối chiếu"
                onClick={() => setSelectedEntry(null)}
                className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-white/10 text-white hover:bg-white/20 shrink-0"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="p-4 sm:p-5 overflow-y-auto space-y-3">
              {crossLoading ? (
                <div className="py-8 flex items-center justify-center gap-2 text-xs font-semibold text-slate-500">
                  <Loader2 className="h-4 w-4 animate-spin text-[#0F3D2E]" />
                  <span>Đang tra cứu trên tất cả hệ thống BXH...</span>
                </div>
              ) : crossItems.length === 0 ? (
                <p className="py-4 text-center text-xs text-slate-500">
                  Chưa có thêm bản ghi khác cho VĐV này.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {crossItems.map((item, idx) => (
                    <div
                      key={`${item.source_key}-${item.category_key}-${idx}`}
                      className="rounded-2xl border border-slate-200 bg-slate-50/60 p-3.5 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-xs font-extrabold text-[#0F3D2E]">
                            {item.source_name}
                          </span>
                          <span className="rounded-full bg-white border border-slate-200 px-2 py-0.5 text-[10.5px] font-bold text-slate-600">
                            {EXTERNAL_RANKING_CATEGORY_LABELS_VI[item.category_key] ??
                              item.category_key}
                          </span>
                        </div>
                        <p className="mt-1 text-[11px] text-slate-500">
                          {EXTERNAL_RANKING_REGION_LABELS_VI[item.region_scope]} • Kỳ{' '}
                          {formatDateVi(item.as_of_date)}
                        </p>
                      </div>

                      <div className="text-right shrink-0">
                        <div className="flex items-center justify-end gap-1.5">
                          <span className="text-xs font-extrabold text-slate-700 tabular-nums">
                            #{item.rank}
                          </span>
                          <RankDeltaBadge rankDelta={item.rank_delta} isNew={item.is_new_entry} />
                        </div>
                        <p className="mt-0.5 text-sm font-extrabold text-[#0F3D2E] tabular-nums">
                          {formatExternalRankingScore(Number(item.score_value), item.metric_type)}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div className="rounded-2xl border border-amber-200/80 bg-amber-50/70 px-3.5 py-2.5 text-[11.5px] text-amber-900 leading-relaxed">
                <strong>Lưu ý:</strong> Đây là điểm trình độ / thứ hạng tham chiếu từ hệ thống
                bên ngoài. PickGo không tự ý thay đổi điểm ELO hay BXH nội bộ của CLB dựa trên dữ
                liệu này.
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Methodology Bottom Sheet */}
      {methodologyOpen && currentSource && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Cách tính bảng xếp hạng"
          data-testid="rankings-methodology-sheet"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/55 backdrop-blur-xs p-0 sm:p-4"
          onClick={() => setMethodologyOpen(false)}
        >
          <div
            className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-3xl bg-white shadow-2xl overflow-hidden max-h-[85dvh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-[#0F3D2E] px-5 py-4 text-white flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                <Crown className="h-5 w-5 text-[#C9A227] shrink-0" />
                <h2 className="text-base font-extrabold truncate">
                  Cách tính — {currentSource.display_name}
                </h2>
              </div>
              <button
                type="button"
                aria-label="Đóng"
                onClick={() => setMethodologyOpen(false)}
                className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-white/10 text-white hover:bg-white/20 shrink-0"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="p-5 space-y-3.5 text-sm text-slate-700 overflow-y-auto">
              <p className="leading-relaxed">{currentSource.methodology_vi}</p>
              <div className="rounded-2xl bg-slate-50 border border-slate-200 p-3.5 space-y-1.5 text-xs">
                <p>
                  <strong className="text-[#0F3D2E]">Thước đo chính:</strong>{' '}
                  {currentSource.metric_label}
                </p>
                <p>
                  <strong className="text-[#0F3D2E]">Lịch đồng bộ tự động:</strong> Thứ 2 &amp; Thứ
                  5 hàng tuần (06:00 giờ Việt Nam) + kiểm tra ngưỡng an toàn trước khi công bố.
                </p>
                <p>
                  <strong className="text-[#0F3D2E]">Nguyên tắc tách bạch:</strong> Hoàn toàn độc
                  lập với BXH &amp; điểm trình độ nội bộ của từng CLB trên PickGo.
                </p>
              </div>
              <a
                href={officialUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-2xl bg-[#0F3D2E] px-4 text-xs font-extrabold text-white hover:bg-[#165B43]"
              >
                <span>Mở trang chính thức {currentSource.display_name}</span>
                <ArrowUpRight className="h-4 w-4" />
              </a>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
