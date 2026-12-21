'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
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
  MapPin,
  Search,
  Sparkles,
  Trophy,
  X,
} from 'lucide-react';
import {
  EXTERNAL_RANKING_CATEGORY_LABELS_VI,
  EXTERNAL_RANKING_REGION_LABELS_VI,
  VN_REGIONS,
  formatExternalRankingScore,
  formatTopRankingsForZalo,
  getVietnamProvinceByCode,
  normalizeRankingPlayerName,
  shouldDisplayClubSubtitle,
  type ExternalRankingCategoryKey,
  type ExternalRankingRegionScope,
  type VnRegionCode,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { buildRankingsCacheKey, getCached, setCached } from '@/lib/client-cache';
import { ChristmasFairyLights } from '@/components/festive/christmas-decorations';
import { ProPlayerAvatar } from '@/components/rankings/ProPlayerAvatar';
import { cn } from '@/lib/utils';

const VnProvincePickerModal = dynamic(
  () =>
    import('@/components/rankings/VnProvincePickerModal').then((m) => m.VnProvincePickerModal),
  { ssr: false },
);
import type {
  CrossRankingItem,
  ExternalRankingEntryRow,
  ExternalRankingSnapshotMeta,
  ExternalRankingSourceRow,
  PublicExternalRankingPayload,
  VnRankingGeoSummary,
} from '@/lib/external-rankings/types';

interface RankingsHubClientProps {
  initialSources: ExternalRankingSourceRow[];
  initialPayload: PublicExternalRankingPayload;
  initialGeoSummary?: VnRankingGeoSummary | null;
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
  initialGeoSummary = null,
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
  const [totalSnapshotEntries, setTotalSnapshotEntries] = useState<number>(
    initialPayload.total_entries_count ?? initialPayload.total_entries ?? 0,
  );
  const [internationalCount, setInternationalCount] = useState<number>(
    initialPayload.international_count ?? 0,
  );
  const [internationalOnly, setInternationalOnly] = useState(false);
  const [rankRange, setRankRange] = useState<
    'all' | 'top10' | '11_25' | '26_50' | '51_100' | '101_250' | '251_500'
  >('all');
  const [vnRegionFilter, setVnRegionFilter] = useState<VnRegionCode | null>(null);
  const [vnProvinceCode, setVnProvinceCode] = useState<string | null>(null);
  const [vnGeoSummary, setVnGeoSummary] = useState<VnRankingGeoSummary | null>(
    initialGeoSummary ?? null,
  );
  const [provincePickerOpen, setProvincePickerOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [copiedZaloCount, setCopiedZaloCount] = useState<10 | 20 | null>(null);
  const [methodologyOpen, setMethodologyOpen] = useState(false);

  // Player Cross-Ranking Sheet state
  const [selectedEntry, setSelectedEntry] = useState<ExternalRankingEntryRow | null>(null);
  const [crossItems, setCrossItems] = useState<CrossRankingItem[]>([]);
  const [crossMeta, setCrossMeta] = useState<{
    canonical_name?: string | null;
    international_name?: string | null;
    avatar_url?: string | null;
    country_code?: string | null;
    vn_province_name?: string | null;
  } | null>(null);
  const [crossLoading, setCrossLoading] = useState(false);

  const isFirstMount = useRef(true);
  const requestSeq = useRef(0);
  const seededInitialCache = useRef(false);

  // Seed client RAM cache once from SSR payload so switching away and back is 0ms
  useEffect(() => {
    if (seededInitialCache.current) return;
    seededInitialCache.current = true;
    const initSrcKey = initialPayload.source?.source_key ?? resolvedInitialSource?.source_key;
    const initCatKey = initialPayload.snapshot?.category_key ?? activeCategoryKey;
    if (initSrcKey && initCatKey && initialPayload.snapshot) {
      setCached(
        buildRankingsCacheKey({
          sourceKey: initSrcKey,
          categoryKey: initCatKey,
          search: '',
          rangeKey: 'all',
          regionFilter: null,
          provinceFilter: null,
          offset: 0,
        }),
        initialPayload,
      );
      if (initialGeoSummary) {
        setCached(`rankings-geo:${initSrcKey}:${initCatKey}`, initialGeoSummary);
      }
    }
  }, [activeCategoryKey, initialGeoSummary, initialPayload, resolvedInitialSource?.source_key]);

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
      rangeKey: 'all' | 'top10' | '11_25' | '26_50' | '51_100' | '101_250' | '251_500' = 'all',
      offset = 0,
      append = false,
      regionFilter: VnRegionCode | null = null,
      provinceFilter: string | null = null,
      intlOnly = false,
    ) => {
      const seq = ++requestSeq.current;
      const normalizedSearch = searchQuery ? normalizeRankingPlayerName(searchQuery) : '';
      const cacheKey = buildRankingsCacheKey({
        sourceKey,
        categoryKey,
        search: normalizedSearch,
        rangeKey,
        regionFilter,
        provinceFilter,
        internationalOnly: intlOnly,
        offset,
      });

      if (!append) {
        const hit = getCached<PublicExternalRankingPayload>(cacheKey, 120_000);
        if (hit) {
          if (hit.source) setSourceMeta(hit.source);
          setSnapshot(hit.snapshot ?? null);
          setTotalEntries(Number(hit.filtered_total_count ?? hit.total_entries ?? 0));
          setTotalSnapshotEntries(Number(hit.total_entries_count ?? hit.total_entries ?? 0));
          setInternationalCount(Number(hit.international_count ?? 0));
          setEntries(Array.isArray(hit.entries) ? hit.entries : []);
          setErrorMsg(null);
          setLoading(false);
          setLoadingMore(false);
          return;
        }
        setLoading(true);
      } else {
        setLoadingMore(true);
      }
      setErrorMsg(null);

      try {
        const useRange = !normalizedSearch && !regionFilter && !provinceFilter && !intlOnly && rangeKey !== 'all';
        const rankMin = useRange
          ? rangeKey === 'top10'
            ? 1
            : rangeKey === '11_25'
              ? 11
              : rangeKey === '26_50'
                ? 26
                : rangeKey === '51_100'
                  ? 51
                  : rangeKey === '101_250'
                    ? 101
                    : 251
          : null;
        const rankMax = useRange
          ? rangeKey === 'top10'
            ? 10
            : rangeKey === '11_25'
              ? 25
              : rangeKey === '26_50'
                ? 50
                : rangeKey === '51_100'
                  ? 100
                  : rangeKey === '101_250'
                    ? 250
                    : 500
          : null;

        const { data, error } = await db.rpc('get_public_external_ranking', {
          p_source_key: sourceKey,
          p_category_key: categoryKey,
          p_search: normalizedSearch || null,
          p_limit: PAGE_LIMIT,
          p_offset: offset,
          p_rank_min: rankMin,
          p_rank_max: rankMax,
          p_vn_region: regionFilter,
          p_vn_province_code: provinceFilter,
          p_international_only: intlOnly,
        });

        if (seq !== requestSeq.current) return;

        if (error) {
          setErrorMsg('Không tải được dữ liệu bảng xếp hạng. Vui lòng thử lại.');
          return;
        }

        const payload = (data ?? {}) as PublicExternalRankingPayload;
        setCached(cacheKey, payload);
        if (payload.source) setSourceMeta(payload.source);
        setSnapshot(payload.snapshot ?? null);
        setTotalEntries(Number(payload.filtered_total_count ?? payload.total_entries ?? 0));
        setTotalSnapshotEntries(
          Number(payload.total_entries_count ?? payload.total_entries ?? 0),
        );
        setInternationalCount(Number(payload.international_count ?? 0));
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

  // Fetch VN 3-region / 34-province distribution summary when viewing Vietnam (cached 120s)
  useEffect(() => {
    if (activeRegion !== 'vietnam') {
      setVnGeoSummary(null);
      return;
    }
    const geoCacheKey = `rankings-geo:${activeSourceKey}:${activeCategoryKey}`;
    const cachedGeo = getCached<VnRankingGeoSummary>(geoCacheKey, 120_000);
    if (cachedGeo) {
      setVnGeoSummary(cachedGeo);
      return;
    }
    let cancelled = false;
    void (async () => {
      const { data, error } = await db.rpc('get_vn_ranking_geo_summary', {
        p_source_key: activeSourceKey,
        p_category_key: activeCategoryKey,
      });
      if (!cancelled && !error && data) {
        const summary = data as VnRankingGeoSummary;
        setCached(geoCacheKey, summary);
        setVnGeoSummary(summary);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeCategoryKey, activeRegion, activeSourceKey, db]);

  useEffect(() => {
    if (isFirstMount.current) {
      isFirstMount.current = false;
      const matchesInitial =
        activeSourceKey === initialPayload.source?.source_key &&
        activeCategoryKey === initialPayload.snapshot?.category_key &&
        debouncedSearch === '' &&
        rankRange === 'all' &&
        !vnRegionFilter &&
        !vnProvinceCode &&
        !internationalOnly;
      if (matchesInitial) return;
    }
    void fetchRankings(
      activeSourceKey,
      activeCategoryKey,
      debouncedSearch,
      rankRange,
      0,
      false,
      activeRegion === 'vietnam' ? vnRegionFilter : null,
      activeRegion === 'vietnam' ? vnProvinceCode : null,
      activeRegion === 'vietnam' ? internationalOnly : false,
    );
  }, [
    activeCategoryKey,
    activeRegion,
    activeSourceKey,
    debouncedSearch,
    fetchRankings,
    initialPayload.snapshot?.category_key,
    initialPayload.source?.source_key,
    internationalOnly,
    rankRange,
    vnProvinceCode,
    vnRegionFilter,
  ]);

  const handleSelectRegion = (region: ExternalRankingRegionScope) => {
    setActiveRegion(region);
    setRankRange('all');
    setInternationalOnly(false);
    if (region !== 'vietnam') {
      setVnRegionFilter(null);
      setVnProvinceCode(null);
    }
    const firstInRegion = sources.find((s) => s.region_scope === region);
    if (firstInRegion) {
      setActiveSourceKey(firstInRegion.source_key);
      const cats = firstInRegion.supported_categories ?? [];
      if (cats.length > 0) {
        setActiveCategoryKey(cats[0]);
      }
    }
  };

  const handleSelectSource = (source: ExternalRankingSourceRow) => {
    setActiveSourceKey(source.source_key);
    setRankRange('all');
    setInternationalOnly(false);
    const cats = source.supported_categories ?? [];
    if (cats.length > 0 && !cats.includes(activeCategoryKey)) {
      setActiveCategoryKey(cats[0]);
    }
  };

  const openCrossRankingSheet = async (entry: ExternalRankingEntryRow) => {
    setSelectedEntry(entry);
    setCrossMeta({
      canonical_name: entry.canonical_name ?? entry.player_name,
      international_name: entry.international_name ?? null,
      avatar_url: entry.avatar_url,
      country_code: entry.country_code,
      vn_province_name: entry.country_code === 'VN' ? entry.vn_province_name : null,
    });
    setCrossLoading(true);
    setCrossItems([]);
    try {
      const { data, error } = await db.rpc('get_external_player_cross_rankings', {
        p_player_name_normalized: entry.player_name_normalized,
        p_pro_player_id: entry.pro_player_id ?? null,
      });
      if (!error && data) {
        setCrossMeta({
          canonical_name: (data as { canonical_name?: string | null }).canonical_name ?? entry.canonical_name ?? entry.player_name,
          international_name: (data as { international_name?: string | null }).international_name ?? entry.international_name ?? null,
          avatar_url: (data as { avatar_url?: string | null }).avatar_url ?? entry.avatar_url,
          country_code: (data as { country_code?: string | null }).country_code ?? entry.country_code,
          vn_province_name: (data as { vn_province_name?: string | null }).vn_province_name ?? (entry.country_code === 'VN' ? entry.vn_province_name : null),
        });
        if (Array.isArray(data.rankings)) {
          setCrossItems(data.rankings as CrossRankingItem[]);
        }
      }
    } finally {
      setCrossLoading(false);
    }
  };

  const selectedProvinceMeta = vnProvinceCode ? getVietnamProvinceByCode(vnProvinceCode) : null;
  const activeGeoLabel =
    activeRegion === 'vietnam'
      ? selectedProvinceMeta
        ? selectedProvinceMeta.name
        : vnRegionFilter
          ? VN_REGIONS.find((r) => r.code === vnRegionFilter)?.name ?? null
          : null
      : null;
  const hasActiveGeoFilter = Boolean(activeGeoLabel);

  const handleCopyZalo = async (topN: 10 | 20 = 10) => {
    if (!currentSource || entries.length === 0) return;
    let sourceRows = entries;
    if (topN > entries.length || rankRange !== 'all' || debouncedSearch !== '') {
      const { data } = await db.rpc('get_public_external_ranking', {
        p_source_key: activeSourceKey,
        p_category_key: activeCategoryKey,
        p_search: null,
        p_limit: topN,
        p_offset: 0,
        p_rank_min: hasActiveGeoFilter ? null : 1,
        p_rank_max: hasActiveGeoFilter ? null : topN,
        p_vn_region: activeRegion === 'vietnam' ? vnRegionFilter : null,
        p_vn_province_code: activeRegion === 'vietnam' ? vnProvinceCode : null,
      });
      if (data && Array.isArray(data.entries) && data.entries.length > 0) {
        sourceRows = data.entries as ExternalRankingEntryRow[];
      }
    }
    const text = formatTopRankingsForZalo(
      {
        sourceName: currentSource.display_name,
        categoryKey: activeCategoryKey,
        asOfDate: snapshot?.as_of_date ?? currentSource.latest_as_of_date ?? 'Hôm nay',
        metricType: currentSource.metric_type,
        url: snapshot?.source_url || currentSource.source_url,
        locationLabel: activeGeoLabel,
      },
      sourceRows.map((e) => ({
        rank: e.rank,
        local_rank: hasActiveGeoFilter ? e.local_rank ?? null : null,
        player_name: e.player_name,
        club_or_region: e.vn_province_name || e.club_or_region,
        country_code: e.country_code,
        score_value: Number(e.score_value),
        rank_delta: e.rank_delta,
        is_new_entry: e.is_new_entry,
      })),
      topN,
    );
    try {
      await navigator.clipboard.writeText(text);
      setCopiedZaloCount(topN);
      window.setTimeout(() => setCopiedZaloCount(null), 2500);
    } catch {
      setCopiedZaloCount(null);
    }
  };

  const isSearching = debouncedSearch.length > 0;
  const targetTopN = currentSource?.target_top_n ?? initialPayload.target_top_n ?? 500;
  const isFirstBand =
    rankRange === 'all' || rankRange === 'top10';
  const showPodium =
    !isSearching &&
    isFirstBand &&
    entries.length >= 3 &&
    (hasActiveGeoFilter ? (entries[0]?.local_rank ?? 1) === 1 : entries[0]?.rank === 1);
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
                onClick={() => {
                  setRankRange('all');
                  setActiveCategoryKey(catKey);
                }}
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
            {!isSearching && totalSnapshotEntries > 0
              ? `Top ${Math.min(targetTopN, totalSnapshotEntries)} • ${totalSnapshotEntries.toLocaleString('vi-VN')} VĐV`
              : `${totalEntries.toLocaleString('vi-VN')} VĐV`}
          </span>
        </div>

        {/* Vietnam 3-Region & 34-Province Filter Bar */}
        {activeRegion === 'vietnam' && (
          <div
            data-testid="rankings-vn-geo-bar"
            className="rounded-2xl bg-[#F4F8F6] border border-[#0F3D2E]/10 p-2.5 space-y-2"
          >
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
              {[
                { key: null as VnRegionCode | null, label: 'Toàn quốc' },
                { key: 'north' as VnRegionCode, label: 'Miền Bắc' },
                { key: 'central' as VnRegionCode, label: 'Miền Trung' },
                { key: 'south' as VnRegionCode, label: 'Miền Nam' },
              ].map((reg) => {
                const active = vnRegionFilter === reg.key && !vnProvinceCode;
                const count =
                  reg.key === null
                    ? vnGeoSummary?.total_entries
                    : vnGeoSummary?.regions?.[reg.key];
                return (
                  <button
                    key={reg.key ?? 'all'}
                    type="button"
                    data-testid={`rankings-vn-region-${reg.key ?? 'all'}`}
                    onClick={() => {
                      setVnRegionFilter(reg.key);
                      setVnProvinceCode(null);
                      setRankRange('all');
                    }}
                    className={cn(
                      'min-h-[38px] shrink-0 rounded-full px-3 text-xs font-extrabold border transition flex items-center gap-1',
                      active
                        ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                        : 'bg-white text-slate-700 border-slate-200 hover:border-[#0F3D2E]/35',
                    )}
                  >
                    <span>{reg.label}</span>
                    {typeof count === 'number' && count > 0 && (
                      <span
                        className={cn(
                          'text-[10px] font-bold tabular-nums',
                          active ? 'text-[#FDE68A]' : 'text-slate-400',
                        )}
                      >
                        {count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-testid="rankings-vn-province-picker-btn"
                onClick={() => setProvincePickerOpen(true)}
                className={cn(
                  'inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-3 text-xs font-extrabold border transition',
                  selectedProvinceMeta
                    ? 'bg-[#C9A227]/20 border-[#C9A227] text-[#0F3D2E]'
                    : 'bg-white border-slate-200 text-[#0F3D2E] hover:bg-[#ECFDF5]',
                )}
              >
                <MapPin className="h-3.5 w-3.5 text-[#165B43]" />
                <span>
                  {selectedProvinceMeta
                    ? `${selectedProvinceMeta.name} (${totalEntries} VĐV)`
                    : 'Chọn Tỉnh/Thành (34)'}
                </span>
              </button>

              {selectedProvinceMeta && (
                <button
                  type="button"
                  onClick={() => setVnProvinceCode(null)}
                  className="inline-flex min-h-[36px] items-center gap-1 rounded-xl bg-slate-200/80 px-2.5 text-[11px] font-bold text-slate-700 hover:bg-slate-300"
                >
                  <X className="h-3.5 w-3.5" />
                  <span>Xóa tỉnh</span>
                </button>
              )}

              {(internationalCount > 0 || internationalOnly) && (
                <button
                  type="button"
                  data-testid="rankings-vn-international-only-btn"
                  onClick={() => {
                    setInternationalOnly((prev) => !prev);
                    setRankRange('all');
                  }}
                  className={cn(
                    'inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-3 text-xs font-extrabold border transition',
                    internationalOnly
                      ? 'bg-[#C9A227] border-[#C9A227] text-[#0F3D2E] shadow-xs'
                      : 'bg-amber-50/90 border-[#C9A227]/50 text-[#0F3D2E] hover:bg-amber-100',
                  )}
                >
                  <span>🌟 Có hạng Quốc tế</span>
                  <span className="rounded-full bg-white/80 px-1.5 py-0.5 text-[10px] font-extrabold tabular-nums text-[#0F3D2E]">
                    {internationalCount}
                  </span>
                </button>
              )}
            </div>
          </div>
        )}

        {/* Quick Rank-Range Jump Pills (Top 500 bands when > 50, compact when 16..50) */}
        {!isSearching && !hasActiveGeoFilter && totalSnapshotEntries > 15 && (
          <div
            data-testid="rankings-range-pills"
            className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pt-1 border-t border-slate-100"
          >
            {(totalSnapshotEntries > 50
              ? [
                  { key: 'all', label: `Top 50` },
                  { key: '51_100', label: '51 – 100' },
                  ...(totalSnapshotEntries >= 101 ? [{ key: '101_250', label: '101 – 250' }] : []),
                  ...(totalSnapshotEntries >= 251 ? [{ key: '251_500', label: '251 – 500' }] : []),
                ]
              : [
                  { key: 'all', label: `Tất cả (${totalSnapshotEntries})` },
                  { key: 'top10', label: 'Top 10' },
                  { key: '11_25', label: '11 – 25' },
                  ...(totalSnapshotEntries >= 26 ? [{ key: '26_50', label: '26 – 50' }] : []),
                ]
            ).map((pill) => {
              const active = rankRange === pill.key;
              return (
                <button
                  key={pill.key}
                  type="button"
                  data-testid={`rankings-range-pill-${pill.key}`}
                  onClick={() =>
                    setRankRange(
                      pill.key as
                        | 'all'
                        | 'top10'
                        | '11_25'
                        | '26_50'
                        | '51_100'
                        | '101_250'
                        | '251_500',
                    )
                  }
                  className={cn(
                    'min-h-[36px] shrink-0 rounded-full px-3 text-xs font-extrabold border transition',
                    active
                      ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                      : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100',
                  )}
                >
                  {pill.label}
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* Error State */}
      {errorMsg && (
        <div className="mx-3 sm:mx-0 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold text-[#C81E3A] flex items-center justify-between gap-2">
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() =>
              fetchRankings(activeSourceKey, activeCategoryKey, debouncedSearch, rankRange, 0, false)
            }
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
              const displayRank = hasActiveGeoFilter ? (player.local_rank ?? player.rank) : player.rank;
              const isFirst = displayRank === 1;
              const isSecond = displayRank === 2;
              return (
                <button
                  key={player.id}
                  type="button"
                  data-testid={`rankings-podium-rank-${displayRank}`}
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
                      {isFirst ? '👑 #1' : `#${displayRank}`}
                    </span>
                    <RankDeltaBadge
                      rankDelta={player.rank_delta}
                      isNew={player.is_new_entry}
                      darkBg={isFirst}
                    />
                  </div>

                  <div className="my-2 flex flex-col items-center text-center">
                    <ProPlayerAvatar
                      name={player.player_name}
                      avatarUrl={player.avatar_url}
                      countryCode={player.country_code}
                      size={isFirst ? 'podium1' : isSecond ? 'podium2' : 'podium3'}
                    />
                    <p
                      className={cn(
                        'mt-2 text-[12px] sm:text-sm font-extrabold leading-tight line-clamp-2',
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
                      {player.country_code === 'VN'
                        ? player.vn_province_name || player.club_or_region || 'VN'
                        : player.club_or_region || player.country_code}
                    </p>
                    {activeRegion === 'vietnam' && player.international_highlights && (
                      <span
                        data-testid={`podium-intl-badge-${displayRank}`}
                        className={cn(
                          'mt-1 inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[9.5px] font-extrabold tabular-nums',
                          isFirst
                            ? 'bg-[#C9A227] text-[#0F3D2E]'
                            : 'bg-[#ECFDF5] border border-[#165B43]/25 text-[#0F3D2E]',
                        )}
                      >
                        {player.international_highlights.best_world_rank
                          ? `🌐 #${player.international_highlights.best_world_rank} Thế giới`
                          : `🌏 #${player.international_highlights.best_asia_rank} Châu Á`}
                      </span>
                    )}
                  </div>

                  <div className="pt-1.5 border-t border-current/10 flex flex-col items-center justify-center gap-0.5">
                    <span
                      className={cn(
                        'text-sm sm:text-base font-extrabold tabular-nums tracking-tight',
                        isFirst ? 'text-[#FDE68A]' : 'text-[#0F3D2E]',
                      )}
                    >
                      {formatExternalRankingScore(Number(player.score_value), metricType)}
                    </span>
                    {hasActiveGeoFilter && (
                      <span
                        className={cn(
                          'text-[10px] font-bold tabular-nums',
                          isFirst ? 'text-emerald-100/85' : 'text-slate-500',
                        )}
                      >
                        Hạng #{player.rank} VN
                      </span>
                    )}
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
          <div className="grid grid-cols-[50px_minmax(0,1fr)_80px_20px] sm:grid-cols-[56px_minmax(0,1fr)_88px_28px] items-center gap-2 border-b border-slate-100 bg-slate-50/80 px-3 sm:px-3.5 py-2 text-[11px] font-extrabold uppercase tracking-wider text-slate-400">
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
                className="w-full min-h-[60px] grid grid-cols-[50px_minmax(0,1fr)_80px_20px] sm:grid-cols-[56px_minmax(0,1fr)_88px_28px] items-center gap-2 px-3 sm:px-3.5 py-2.5 text-left hover:bg-[#ECFDF5]/50 active:bg-[#ECFDF5] transition"
              >
                {/* Col 1: Rank + National Rank / Delta */}
                <div className="flex flex-col items-start justify-center gap-0.5">
                  <span className="text-sm font-extrabold text-slate-900 tabular-nums leading-none">
                    #{hasActiveGeoFilter ? (row.local_rank ?? row.rank) : row.rank}
                  </span>
                  {hasActiveGeoFilter ? (
                    <span className="text-[10px] font-bold text-slate-400 tabular-nums">
                      (#{row.rank} VN)
                    </span>
                  ) : (
                    <RankDeltaBadge rankDelta={row.rank_delta} isNew={row.is_new_entry} />
                  )}
                </div>

                {/* Col 2: Avatar + Player Name + Club/Province */}
                <div className="flex items-center gap-2.5 min-w-0">
                  <ProPlayerAvatar
                    name={row.player_name}
                    avatarUrl={row.avatar_url}
                    countryCode={row.country_code}
                    size="md"
                  />
                  <div className="min-w-0">
                    <p className="text-[13.5px] sm:text-sm font-bold text-slate-900 truncate leading-snug">
                      {row.player_name}
                    </p>
                    <p className="text-[11.5px] text-slate-500 truncate flex items-center gap-1.5 flex-wrap">
                      {/* VN tab: province badge + international badge */}
                      {activeRegion === 'vietnam' && row.country_code === 'VN' && row.vn_province_name && !vnProvinceCode && (
                        <span className="inline-flex shrink-0 rounded bg-[#ECFDF5] px-1.5 py-0.5 text-[10px] font-bold text-[#165B43]">
                          {row.vn_province_name}
                        </span>
                      )}
                      {activeRegion === 'vietnam' && row.international_highlights && (
                        <span
                          data-testid={`row-intl-badge-${row.rank}`}
                          className="inline-flex shrink-0 items-center rounded-full bg-amber-50 border border-[#C9A227]/45 px-1.5 py-0.5 text-[10px] font-extrabold text-[#0F3D2E] tabular-nums"
                        >
                          {row.international_highlights.best_world_rank
                            ? `🌐 #${row.international_highlights.best_world_rank} Thế giới`
                            : `🌏 #${row.international_highlights.best_asia_rank} Châu Á`}
                        </span>
                      )}
                      {(() => {
                        // World / Asia tab: show linked Vietnamese canonical name subtly for VN athletes
                        if (activeRegion !== 'vietnam' && row.country_code === 'VN') {
                          const linkedVnName =
                            row.canonical_name &&
                            normalizeRankingPlayerName(row.canonical_name) !==
                              normalizeRankingPlayerName(row.player_name)
                              ? row.canonical_name
                              : null;
                          return (
                            <span className="truncate text-slate-600 font-medium">
                              {linkedVnName ? `${linkedVnName} • ` : ''}🇻🇳 Việt Nam
                            </span>
                          );
                        }
                        const hasProvinceBadge = Boolean(
                          activeRegion === 'vietnam' &&
                            row.country_code === 'VN' &&
                            row.vn_province_name &&
                            !vnProvinceCode,
                        );
                        const showClub = shouldDisplayClubSubtitle(
                          row.club_or_region,
                          row.country_code === 'VN' ? row.vn_province_name : null,
                          row.country_code === 'VN' ? row.vn_province_code : null,
                        );
                        if (hasProvinceBadge && !showClub) return null;
                        if (vnProvinceCode && !showClub) {
                          return (
                            <span className="truncate text-slate-400">
                              {row.vn_province_name}
                            </span>
                          );
                        }
                        const label = showClub
                          ? row.club_or_region
                          : activeRegion === 'vietnam'
                            ? row.vn_province_name || 'Việt Nam'
                            : row.country_code;
                        return (
                          <span className="truncate">
                            {label}
                            {row.country_code && showClub && activeRegion !== 'vietnam'
                              ? ` • ${row.country_code}`
                              : ''}
                          </span>
                        );
                      })()}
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
                  fetchRankings(
                    activeSourceKey,
                    activeCategoryKey,
                    debouncedSearch,
                    rankRange,
                    entries.length,
                    true,
                    activeRegion === 'vietnam' ? vnRegionFilter : null,
                    activeRegion === 'vietnam' ? vnProvinceCode : null,
                    activeRegion === 'vietnam' ? internationalOnly : false,
                  )
                }
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-slate-50 px-5 text-xs font-extrabold text-[#0F3D2E] hover:bg-[#ECFDF5] disabled:opacity-60 transition"
              >
                {loadingMore && <Loader2 className="h-4 w-4 animate-spin" />}
                <span>
                  Tải thêm 50 VĐV (đang hiện {entries.length}/{totalEntries})
                </span>
              </button>
            </div>
          )}
        </section>
      )}

      {/* Footer Action Bar */}
      <section className="px-3 sm:px-0">
        <div className="rounded-2xl bg-white border border-slate-200/80 p-3 flex flex-wrap items-center justify-between gap-2 shadow-xs">
          <div className="flex flex-wrap items-center gap-2 flex-1 sm:flex-initial">
            <button
              type="button"
              data-testid="rankings-copy-zalo-btn"
              disabled={entries.length === 0}
              onClick={() => void handleCopyZalo(10)}
              className="inline-flex min-h-[44px] flex-1 sm:flex-initial items-center justify-center gap-2 rounded-xl bg-[#0F3D2E] px-4 text-xs font-extrabold text-white hover:bg-[#165B43] disabled:opacity-50 transition"
            >
              {copiedZaloCount === 10 ? (
                <>
                  <Check className="h-4 w-4 text-[#C9A227]" />
                  <span>Đã chép Top 10!</span>
                </>
              ) : (
                <>
                  <Copy className="h-4 w-4 text-[#C9A227]" />
                  <span>
                    {activeGeoLabel
                      ? `Copy Top 10 ${activeGeoLabel} gửi Zalo`
                      : 'Copy Top 10'}
                  </span>
                </>
              )}
            </button>

            {totalSnapshotEntries >= 15 && (
              <button
                type="button"
                data-testid="rankings-copy-zalo-20-btn"
                disabled={entries.length === 0}
                onClick={() => void handleCopyZalo(20)}
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[#0F3D2E]/30 bg-[#ECFDF5] px-3.5 text-xs font-extrabold text-[#0F3D2E] hover:bg-[#D1FAE5] disabled:opacity-50 transition"
              >
                {copiedZaloCount === 20 ? (
                  <>
                    <Check className="h-4 w-4 text-[#165B43]" />
                    <span>Đã chép Top 20!</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5 text-[#165B43]" />
                    <span>Copy Top 20</span>
                  </>
                )}
              </button>
            )}
          </div>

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
            <div className="bg-gradient-to-r from-[#0F3D2E] to-[#165B43] px-5 py-4 text-white flex items-center justify-between gap-3">
              <div className="flex items-center gap-3.5 min-w-0">
                <ProPlayerAvatar
                  name={crossMeta?.canonical_name || selectedEntry.player_name}
                  avatarUrl={crossMeta?.avatar_url || crossItems[0]?.avatar_url || selectedEntry.avatar_url}
                  countryCode={crossMeta?.country_code || selectedEntry.country_code}
                  size="sheet"
                />
                <div className="min-w-0">
                  <span className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2.5 py-0.5 text-[10.5px] font-bold text-[#FDE68A]">
                    <Award className="h-3 w-3" />
                    Hồ sơ hợp nhất đa bảng xếp hạng
                  </span>
                  <h2 className="mt-1.5 text-lg font-extrabold truncate">
                    {crossMeta?.canonical_name || selectedEntry.player_name}
                  </h2>
                  <p className="text-xs text-emerald-100/85 truncate">
                    {crossMeta?.international_name &&
                    normalizeRankingPlayerName(crossMeta.international_name) !==
                      normalizeRankingPlayerName(crossMeta.canonical_name || selectedEntry.player_name)
                      ? `${crossMeta.international_name} • `
                      : ''}
                    {(crossMeta?.country_code || selectedEntry.country_code) === 'VN'
                      ? crossMeta?.vn_province_name || selectedEntry.club_or_region || 'Việt Nam'
                      : selectedEntry.club_or_region || selectedEntry.country_code}{' '}
                    • {crossMeta?.country_code || selectedEntry.country_code}
                  </p>
                </div>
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

            <div className="p-4 sm:p-5 overflow-y-auto space-y-3.5">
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
                (() => {
                  const intlGroup = crossItems.filter(
                    (it) => it.region_scope === 'world' || it.region_scope === 'asia',
                  );
                  const vnGroup = crossItems.filter((it) => it.region_scope === 'vietnam');
                  const renderGroup = (title: string, items: CrossRankingItem[]) => (
                    <div key={title} className="space-y-2">
                      <h3 className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500 px-0.5">
                        {title}
                      </h3>
                      <div className="space-y-2">
                        {items.map((item, idx) => (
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
                    </div>
                  );
                  return (
                    <div className="space-y-4">
                      {intlGroup.length > 0 && renderGroup('🌐 Thành tích Quốc tế & Châu Á', intlGroup)}
                      {vnGroup.length > 0 && renderGroup('🇻🇳 Thành tích Việt Nam', vnGroup)}
                    </div>
                  );
                })()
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

      {provincePickerOpen && (
        <VnProvincePickerModal
          open={provincePickerOpen}
          onClose={() => setProvincePickerOpen(false)}
          selectedProvinceCode={vnProvinceCode}
          activeRegionFilter={vnRegionFilter}
          provinceSummaries={vnGeoSummary?.provinces ?? []}
          onSelectProvince={(code, reg) => {
            setVnProvinceCode(code);
            if (code && reg) setVnRegionFilter(reg);
            setRankRange('all');
          }}
        />
      )}
    </div>
  );
}
