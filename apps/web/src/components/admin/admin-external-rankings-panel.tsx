'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Copy,
  Crown,
  Download,
  ExternalLink,
  FolderOpen,
  Loader2,
  MapPin,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Square,
  Upload,
  X,
} from 'lucide-react';
import {
  EXTERNAL_RANKING_CATEGORY_LABELS_VI,
  EXTERNAL_RANKING_REGION_LABELS_VI,
  VN_PROVINCES_34,
  formatExternalRankingScore,
  type ExternalRankingCategoryKey,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { AdminProPlayerAvatarsPanel } from '@/components/admin/admin-pro-player-avatars-panel';
import { AdminRankingHealthPanel } from '@/components/admin/admin-ranking-health-panel';
import { cn } from '@/lib/utils';
import type {
  ExternalRankingCoverageRow,
  ExternalRankingSourceRow,
  IdentitySyncResponse,
  SyncSourceResult,
} from '@/lib/external-rankings/types';

interface QuickImportPreviewResponse {
  ok: boolean;
  error?: string;
  valid?: boolean;
  errors?: string[];
  warnings?: string[];
  parsed_count?: number;
  incoming_count?: number;
  previous_count?: number;
  target_top_n?: number;
  import_strategy?: 'replace' | 'merge_with_current';
  merged_incoming_ranks?: number[];
  as_of_date?: string;
  used_ai?: boolean;
  published?: boolean;
  entries_count?: number;
  entries_preview?: Array<{
    rank: number;
    player_name: string;
    country_code: string;
    club_or_region: string | null;
    score_value: number;
  }>;
}

const DUPR_CONSOLE_SNIPPET = `(() => {
  const rows = [];
  const seen = new Set();
  const cards = document.querySelectorAll('table tbody tr, [data-testid*="player"], [class*="PlayerRow"], [class*="player-row"], a[href*="/player/"]');
  cards.forEach((el) => {
    const text = (el.innerText || '').split('\\n').map((s) => s.trim()).filter(Boolean);
    if (text.length < 2) return;
    const scoreStr = text.find((t) => /^[2-8][.,]\\d{2,3}$/.test(t));
    if (!scoreStr) return;
    const score = Number(scoreStr.replace(',', '.'));
    if (!Number.isFinite(score) || score < 2 || score > 8.5) return;
    const name = text.find((t) => t !== scoreStr && !/^#?\\d+$/.test(t) && t.length >= 3 && t.length <= 60 && !/DUPR|Doubles|Singles|Rating|VN|Vietnam/i.test(t));
    if (!name || seen.has(name.toLowerCase())) return;
    seen.add(name.toLowerCase());
    const loc = text.find((t) => t !== name && t !== scoreStr && !/^#?\\d+$/.test(t) && t.length >= 2 && t.length <= 50 && !/DUPR|Doubles|Singles|Rating|NR/i.test(t)) || '';
    rows.push({ rank: rows.length + 1, player_name: name, country_code: 'VN', club_or_region: loc, score_value: score });
  });
  const json = JSON.stringify(rows, null, 2);
  if (typeof copy === 'function') copy(json);
  console.log('Đã trích xuất ' + rows.length + ' VĐV từ DUPR (đã copy vào clipboard)!', rows.slice(0, 5));
})();`;

function getTodayIso(): string {
  const now = new Date();
  const vnTime = new Date(now.getTime() + 7 * 60 * 60 * 1000);
  return vnTime.toISOString().slice(0, 10);
}

function formatDateTimeVi(iso: string | null | undefined): string {
  if (!iso) return 'Chưa đồng bộ';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${dd}/${mm} ${hh}:${mi}`;
}

export function AdminExternalRankingsPanel() {
  const supabase = useMemo(() => createClient(), []);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = supabase as any;

  const [subTab, setSubTab] = useState<'sources' | 'avatars' | 'health'>('sources');
  const [sources, setSources] = useState<ExternalRankingSourceRow[]>([]);
  const [coverageItems, setCoverageItems] = useState<ExternalRankingCoverageRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncingAll, setSyncingAll] = useState(false);
  const [syncingSourceKey, setSyncingSourceKey] = useState<string | null>(null);
  const [togglingKey, setTogglingKey] = useState<string | null>(null);
  const [syncBanner, setSyncBanner] = useState<{
    ok: boolean;
    message: string;
    results?: SyncSourceResult[];
  } | null>(null);

  // Quick Import Modal state
  const [importOpen, setImportOpen] = useState(false);
  const [importSourceKey, setImportSourceKey] = useState('dupr_vietnam');
  const [importCategoryKey, setImportCategoryKey] =
    useState<ExternalRankingCategoryKey>('singles_men');
  const [importStrategy, setImportStrategy] = useState<'replace' | 'merge_with_current'>('replace');
  const [allowShrinkOverride, setAllowShrinkOverride] = useState(false);
  const [importAsOfDate, setImportAsOfDate] = useState(getTodayIso());
  const [importSourceUrl, setImportSourceUrl] = useState('');
  const [importNote, setImportNote] = useState('');
  const [importInputMode, setImportInputMode] = useState<'raw' | 'url' | 'dupr_extract'>('raw');
  const [importRawText, setImportRawText] = useState('');
  const [importFetchUrl, setImportFetchUrl] = useState('');
  const [duprPasteText, setDuprPasteText] = useState('');
  const [duprSnippetCopied, setDuprSnippetCopied] = useState(false);
  const [importDefaultProvince, setImportDefaultProvince] = useState('');
  const [previewLoading, setPreviewLoading] = useState(false);
  const [publishLoading, setPublishLoading] = useState(false);
  const [previewData, setPreviewData] = useState<QuickImportPreviewResponse | null>(null);

  // Chunked Top 500 Sync & Auto Geo-Tagging state
  const [chunkProgress, setChunkProgress] = useState<{
    sourceKey: string;
    label: string;
    rankFrom: number;
    rankTo: number;
    lastEntriesCount: number;
  } | null>(null);
  const stopChunkRef = useRef(false);
  const [syncAllProgress, setSyncAllProgress] = useState<string | null>(null);
  const stopAllSyncRef = useRef(false);
  const [geoTagging, setGeoTagging] = useState(false);
  const [geoProgressText, setGeoProgressText] = useState<string | null>(null);
  const stopGeoRef = useRef(false);
  const [identitySyncing, setIdentitySyncing] = useState(false);
  const [identityResult, setIdentityResult] = useState<IdentitySyncResponse | null>(null);
  const [mergingPairKey, setMergingPairKey] = useState<string | null>(null);
  const [dismissedAmbiguousIds, setDismissedAmbiguousIds] = useState<string[]>([]);
  const csvFileInputRef = useRef<HTMLInputElement | null>(null);

  const loadSources = useCallback(async () => {
    setLoading(true);
    try {
      const [sourcesRes, coverageRes] = await Promise.all([
        db.rpc('admin_list_external_ranking_sources'),
        db.rpc('admin_get_external_ranking_coverage'),
      ]);
      if (!sourcesRes.error && sourcesRes.data && Array.isArray(sourcesRes.data.sources)) {
        const list = sourcesRes.data.sources as ExternalRankingSourceRow[];
        setSources(list);
        if (list.length > 0 && !list.some((s) => s.source_key === importSourceKey)) {
          setImportSourceKey(list[0].source_key);
        }
      }
      if (!coverageRes.error && coverageRes.data && Array.isArray(coverageRes.data.items)) {
        setCoverageItems(coverageRes.data.items as ExternalRankingCoverageRow[]);
      }
    } finally {
      setLoading(false);
    }
  }, [db, importSourceKey]);

  useEffect(() => {
    void loadSources();
  }, [loadSources]);

  const selectedImportSource = useMemo(
    () => sources.find((s) => s.source_key === importSourceKey) ?? sources[0] ?? null,
    [importSourceKey, sources],
  );

  const openImportModal = (
    sourceKey?: string,
    opts?: {
      categoryKey?: ExternalRankingCategoryKey;
      strategy?: 'replace' | 'merge_with_current';
    },
  ) => {
    const src =
      (sourceKey ? sources.find((s) => s.source_key === sourceKey) : null) ??
      sources[0] ??
      null;
    if (src) {
      setImportSourceKey(src.source_key);
      setImportCategoryKey(opts?.categoryKey ?? src.supported_categories?.[0] ?? 'singles_men');
      setImportSourceUrl(src.source_url);
      setImportFetchUrl(src.source_url);
    }
    setImportStrategy(opts?.strategy ?? 'replace');
    setAllowShrinkOverride(false);
    setImportDefaultProvince('');
    setImportAsOfDate(getTodayIso());
    setImportNote('');
    setPreviewData(null);
    setImportOpen(true);
  };

  const syncMultiCategorySource = async (
    src: ExternalRankingSourceRow,
    rankTo: number,
    onStep?: (cat: ExternalRankingCategoryKey, idx: number, total: number) => void,
    shouldStop?: () => boolean,
  ): Promise<SyncSourceResult> => {
    const categories = src.supported_categories ?? [];
    const aggregatedCatResults: Array<{
      category_key: string;
      entries_count: number;
      ok: boolean;
      error?: string;
    }> = [];
    let syncedCount = 0;
    let maxEntries = 0;
    let firstError: string | undefined;
    let parserUsed: SyncSourceResult['parser_used'] = 'json_api';
    let lastHttpStatus = 200;

    for (let i = 0; i < categories.length; i++) {
      if (shouldStop?.()) break;
      const cat = categories[i]!;
      onStep?.(cat, i + 1, categories.length);
      try {
        const res = await fetch(
          `/api/cron/sync-external-rankings?source_key=${encodeURIComponent(src.source_key)}&category_key=${encodeURIComponent(cat)}&rank_from=1&rank_to=${rankTo}&merge_with_current=1`,
          { method: 'POST' },
        );
        const json = (await res.json()) as {
          ok?: boolean;
          error?: string;
          results?: SyncSourceResult[];
        };
        const r = json.results?.[0];
        if (r?.parser_used) parserUsed = r.parser_used;
        if (typeof r?.http_status === 'number') lastHttpStatus = r.http_status;

        if (!res.ok || !r?.ok) {
          const errText = r?.error || json.error || `Lỗi khi đồng bộ bảng ${cat}`;
          if (!firstError) firstError = errText;
          aggregatedCatResults.push({
            category_key: cat,
            entries_count: r?.entries_count ?? 0,
            ok: false,
            error: errText,
          });
        } else {
          syncedCount += 1;
          const cnt = Number(r.entries_count ?? 0);
          if (cnt > maxEntries) maxEntries = cnt;
          aggregatedCatResults.push({
            category_key: cat,
            entries_count: cnt,
            ok: true,
          });
        }
      } catch {
        const errText = `Mất kết nối khi đồng bộ bảng ${cat}`;
        if (!firstError) firstError = errText;
        aggregatedCatResults.push({
          category_key: cat,
          entries_count: 0,
          ok: false,
          error: errText,
        });
      }
    }

    if (syncedCount === 0) {
      return {
        source_key: src.source_key,
        display_name: src.display_name,
        ok: false,
        status_mode: 'error',
        status_badge: lastHttpStatus >= 300 ? `HTTP ${lastHttpStatus}` : 'Lỗi nguồn',
        parser_used: parserUsed,
        http_status: lastHttpStatus,
        categories_synced: 0,
        total_categories: categories.length,
        category_results: aggregatedCatResults,
        error: firstError || 'Không đồng bộ được bảng nào.',
      };
    }

    return {
      source_key: src.source_key,
      display_name: src.display_name,
      ok: true,
      status_mode: 'synced',
      status_badge: `✓ ${maxEntries} VĐV`,
      entries_count: maxEntries,
      categories_synced: syncedCount,
      total_categories: categories.length,
      parser_used: parserUsed,
      http_status: lastHttpStatus,
      category_results: aggregatedCatResults,
    };
  };

  const handleSyncAll = async () => {
    setSyncingAll(true);
    setSyncBanner(null);
    stopAllSyncRef.current = false;
    const activeSources = sources.filter((s) => s.is_active);
    const results: SyncSourceResult[] = [];

    try {
      for (let sIdx = 0; sIdx < activeSources.length; sIdx++) {
        if (stopAllSyncRef.current) break;
        const src = activeSources[sIdx]!;
        const prefix = `(${sIdx + 1}/${activeSources.length})`;

        if (src.sync_mode === 'manual_only') {
          setSyncAllProgress(`⏳ ${prefix} Bỏ qua ${src.display_name} (khóa đăng nhập)...`);
          results.push({
            source_key: src.source_key,
            display_name: src.display_name,
            ok: true,
            manual_required: true,
            status_mode: 'manual_assisted',
            status_badge:
              src.source_key === 'dupr_vietnam' ? 'DUPR khóa đăng nhập' : 'Cần nhập nhanh',
            parser_used: 'manual_only',
            http_status: 200,
            error:
              src.source_key === 'dupr_vietnam'
                ? 'DUPR khóa bộ lọc Việt Nam sau đăng nhập — giữ nguyên bản đã công bố. Bấm Nhập nhanh để dán bảng.'
                : 'Nguồn yêu cầu đăng nhập — giữ nguyên bản đã công bố. Bấm Nhập nhanh để dán bảng.',
          });
          setSyncBanner({
            ok: true,
            message: `Đang đồng bộ ${sIdx + 1}/${activeSources.length} nguồn...`,
            results: [...results],
          });
          continue;
        }

        const isMultiCategoryApi =
          src.source_key === 'pvna_vietnam' ||
          src.source_key === 'ppa_asia' ||
          src.source_key === 'ppa_world';

        let sourceResult: SyncSourceResult;
        if (isMultiCategoryApi) {
          sourceResult = await syncMultiCategorySource(
            src,
            300,
            (cat, cIdx, cTotal) => {
              const catLabel = EXTERNAL_RANKING_CATEGORY_LABELS_VI[cat] ?? cat;
              setSyncAllProgress(
                `⏳ ${prefix} ${src.display_name} — ${catLabel} (${cIdx}/${cTotal})...`,
              );
            },
            () => stopAllSyncRef.current,
          );
        } else {
          setSyncAllProgress(`⏳ ${prefix} Đang đồng bộ ${src.display_name}...`);
          try {
            const res = await fetch(
              `/api/cron/sync-external-rankings?source_key=${encodeURIComponent(src.source_key)}&rank_from=1&rank_to=500&merge_with_current=1`,
              { method: 'POST' },
            );
            const json = (await res.json()) as {
              ok?: boolean;
              error?: string;
              results?: SyncSourceResult[];
            };
            sourceResult = json.results?.[0] ?? {
              source_key: src.source_key,
              display_name: src.display_name,
              ok: false,
              status_mode: 'error',
              status_badge: 'Lỗi nguồn',
              error: json.error || 'Đồng bộ nguồn thất bại.',
            };
          } catch {
            sourceResult = {
              source_key: src.source_key,
              display_name: src.display_name,
              ok: false,
              status_mode: 'error',
              status_badge: 'Lỗi mạng',
              error: 'Lỗi kết nối mạng khi đồng bộ nguồn này.',
            };
          }
        }

        results.push(sourceResult);
        setSyncBanner({
          ok: results.every((r) => r.ok || r.manual_required),
          message: `Đang đồng bộ (${sIdx + 1}/${activeSources.length} nguồn)...`,
          results: [...results],
        });
      }

      const manualCount = results.filter((r) => r.manual_required).length;
      const successCount = results.filter((r) => r.ok && !r.manual_required).length;
      const failedCount = results.filter((r) => !r.ok).length;
      const manualPart = manualCount > 0 ? `, ${manualCount} cần nhập tay` : '';
      setSyncBanner({
        ok: failedCount === 0,
        message: `${stopAllSyncRef.current ? 'Đã dừng — ' : ''}Đã quét ${results.length} nguồn: ${successCount} thành công${manualPart}, ${failedCount} lỗi.`,
        results,
      });
      await loadSources();
    } catch {
      setSyncBanner({
        ok: false,
        message: 'Lỗi kết nối mạng khi đồng bộ BXH.',
      });
    } finally {
      setSyncingAll(false);
      setSyncAllProgress(null);
      stopAllSyncRef.current = false;
    }
  };

  const handleSyncSingle = async (sourceKey: string) => {
    setSyncingSourceKey(sourceKey);
    setSyncBanner(null);
    try {
      const res = await fetch(
        `/api/cron/sync-external-rankings?source_key=${encodeURIComponent(sourceKey)}`,
        { method: 'POST' },
      );
      const json = (await res.json()) as {
        ok?: boolean;
        error?: string;
        success_count?: number;
        results?: SyncSourceResult[];
      };
      if (!res.ok) {
        setSyncBanner({
          ok: false,
          message: json.error || 'Không thể đồng bộ nguồn này.',
        });
      } else {
        const first = json.results?.[0];
        setSyncBanner({
          ok: Boolean(first?.ok),
          message: first?.manual_required
            ? `"${first.display_name}": Cần nhập nhanh (nguồn khóa đăng nhập).`
            : first?.ok
              ? `Đồng bộ "${first.display_name}" thành công (${first.categories_synced ?? 1}/${first.total_categories ?? 1} bảng, ${first.entries_count ?? 0} VĐV).`
              : `Nguồn "${first?.display_name ?? sourceKey}": ${first?.error ?? 'Giữ nguyên bản đã công bố trước đó.'}`,
          results: json.results,
        });
        await loadSources();
      }
    } finally {
      setSyncingSourceKey(null);
    }
  };

  const handleToggleSource = async (src: ExternalRankingSourceRow) => {
    setTogglingKey(src.source_key);
    try {
      const { error } = await db.rpc('admin_toggle_external_ranking_source', {
        p_source_key: src.source_key,
        p_is_active: !src.is_active,
      });
      if (!error) {
        setSources((prev) =>
          prev.map((item) =>
            item.source_key === src.source_key
              ? { ...item, is_active: !src.is_active }
              : item,
          ),
        );
      }
    } finally {
      setTogglingKey(null);
    }
  };

  const runQuickImport = async (mode: 'preview' | 'publish') => {
    if (mode === 'preview') {
      setPreviewLoading(true);
      setPreviewData(null);
    } else {
      setPublishLoading(true);
    }

    try {
      const res = await fetch('/api/admin/rankings/quick-import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          source_key: importSourceKey,
          category_key: importCategoryKey,
          as_of_date: importAsOfDate,
          source_url: importSourceUrl || selectedImportSource?.source_url || undefined,
          raw_text: importInputMode === 'raw' ? importRawText : undefined,
          fetch_url: importInputMode === 'url' ? importFetchUrl : undefined,
          mode,
          import_strategy: importStrategy,
          allow_shrink_override: allowShrinkOverride,
          default_vn_province_code: importDefaultProvince || null,
          note: importNote || undefined,
        }),
      });
      const json = (await res.json()) as QuickImportPreviewResponse;
      setPreviewData(json);
      if (mode === 'publish' && res.ok && json.published) {
        setSyncBanner({
          ok: true,
          message: `Đã công bố ${json.entries_count ?? 0} VĐV cho ${selectedImportSource?.display_name ?? importSourceKey} (${EXTERNAL_RANKING_CATEGORY_LABELS_VI[importCategoryKey]}).`,
        });
        setImportOpen(false);
        await loadSources();
      }
    } catch {
      setPreviewData({
        ok: false,
        valid: false,
        errors: ['Lỗi kết nối mạng khi xử lý dữ liệu nhập.'],
      });
    } finally {
      setPreviewLoading(false);
      setPublishLoading(false);
    }
  };

  const handleChunkedSyncTop500 = async (source: ExternalRankingSourceRow) => {
    setSyncingSourceKey(source.source_key);
    setSyncBanner(null);
    stopChunkRef.current = false;
    const targetTop = Math.max(100, Math.min(source.target_top_n ?? 500, 500));

    try {
      const isMultiCategoryApi =
        source.source_key === 'pvna_vietnam' ||
        source.source_key === 'ppa_asia' ||
        source.source_key === 'ppa_world';

      if (isMultiCategoryApi) {
        const aggregated = await syncMultiCategorySource(
          source,
          targetTop,
          (cat, cIdx, cTotal) => {
            setChunkProgress({
              sourceKey: source.source_key,
              label: `${source.display_name} • ${EXTERNAL_RANKING_CATEGORY_LABELS_VI[cat] ?? cat}`,
              rankFrom: cIdx,
              rankTo: cTotal,
              lastEntriesCount: 0,
            });
          },
          () => stopChunkRef.current,
        );
        setSyncBanner({
          ok: aggregated.ok,
          message: aggregated.ok
            ? `${source.display_name}: đã đồng bộ ${aggregated.categories_synced ?? 0}/${aggregated.total_categories ?? 0} bảng (Top ${aggregated.entries_count ?? 0} VĐV).`
            : `${source.display_name}: ${aggregated.error || 'Không thể đồng bộ.'}`,
          results: [aggregated],
        });
        await loadSources();
        return;
      }

      const step = 250;
      let lastCount = 0;
      for (let from = 1; from <= targetTop; from += step) {
        if (stopChunkRef.current) break;
        const to = Math.min(from + step - 1, targetTop);
        setChunkProgress({
          sourceKey: source.source_key,
          label: source.display_name,
          rankFrom: from,
          rankTo: to,
          lastEntriesCount: lastCount,
        });

        const res = await fetch(
          `/api/cron/sync-external-rankings?source_key=${encodeURIComponent(source.source_key)}&rank_from=${from}&rank_to=${to}&merge_with_current=1`,
          { method: 'POST' },
        );
        const json = (await res.json()) as {
          ok?: boolean;
          error?: string;
          results?: SyncSourceResult[];
        };
        if (!res.ok) {
          setSyncBanner({ ok: false, message: json.error || 'Đồng bộ chặng thất bại.' });
          break;
        }
        const first = json.results?.[0];
        const countNow = Number(first?.entries_count ?? 0);
        if (from > 1 && countNow <= lastCount) {
          setSyncBanner({
            ok: true,
            message: `${source.display_name}: đã quét hết dữ liệu nguồn (${countNow}/${targetTop} VĐV).`,
            results: json.results,
          });
          break;
        }
        lastCount = countNow;
        setSyncBanner({
          ok: (first?.ok ?? false) || Boolean(first?.manual_required),
          message: `${source.display_name}: đã đồng bộ chặng ${from}–${to} (${countNow}/${targetTop} VĐV).`,
          results: json.results,
        });
        if (first?.manual_required || !first?.ok) break;
      }
      await loadSources();
    } catch {
      setSyncBanner({ ok: false, message: 'Lỗi mạng khi đồng bộ chặng Top 500.' });
    } finally {
      setSyncingSourceKey(null);
      setChunkProgress(null);
      stopChunkRef.current = false;
    }
  };

  const handleSyncVnIdentity = async () => {
    setIdentitySyncing(true);
    setIdentityResult(null);
    setDismissedAmbiguousIds([]);
    try {
      const res = await fetch('/api/admin/rankings/identity/sync', { method: 'POST' });
      const json = (await res.json()) as IdentitySyncResponse;
      if (!res.ok || !json.ok) {
        setSyncBanner({
          ok: false,
          message: json.error || 'Đồng bộ định danh VĐV VN ↔ Quốc tế thất bại.',
        });
        return;
      }
      setIdentityResult(json);
      setSyncBanner({
        ok: true,
        message: `Đã tự gộp ${json.merged_pairs.length} cặp VĐV VN ↔ Quốc tế • Làm sạch ${json.fixed_non_vn_geo_count} nhãn tỉnh nước ngoài • Bổ sung alias cho ${json.aliases_enriched_count} VĐV VN.`,
      });
      await loadSources();
    } catch {
      setSyncBanner({ ok: false, message: 'Lỗi mạng khi đồng bộ định danh VĐV.' });
    } finally {
      setIdentitySyncing(false);
    }
  };

  const handleManualMergeIdentity = async (primaryId: string, duplicateId: string) => {
    const key = `${primaryId}:${duplicateId}`;
    setMergingPairKey(key);
    try {
      const res = await fetch('/api/admin/rankings/identity/merge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ primary_id: primaryId, duplicate_id: duplicateId }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        error?: string;
        merged?: { canonical_name?: string; international_name?: string | null };
      };
      if (!res.ok || !json.ok) {
        setSyncBanner({ ok: false, message: json.error || 'Gộp hồ sơ thất bại.' });
        return;
      }
      setDismissedAmbiguousIds((prev) => [...prev, duplicateId]);
      setSyncBanner({
        ok: true,
        message: `Đã gộp "${json.merged?.canonical_name ?? ''}" ↔ "${json.merged?.international_name ?? ''}" thành công.`,
      });
      await loadSources();
    } finally {
      setMergingPairKey(null);
    }
  };

  const handleAutoTagVnGeo = async () => {
    setGeoTagging(true);
    setGeoProgressText('Đang khởi động nhận diện Tỉnh/Miền VN...');
    stopGeoRef.current = false;
    let totalTagged = 0;
    let totalProcessed = 0;

    try {
      while (!stopGeoRef.current) {
        const res = await fetch('/api/admin/rankings/geo/auto-tag', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ batch_size: 20, use_ai: true }),
        });
        const json = (await res.json()) as {
          ok?: boolean;
          error?: string;
          processed?: number;
          tagged?: number;
          remaining_untagged?: number;
          has_more?: boolean;
        };
        if (!res.ok || !json.ok) {
          setSyncBanner({ ok: false, message: json.error || 'Tự động gắn tỉnh/miền thất bại.' });
          break;
        }
        totalProcessed += json.processed ?? 0;
        totalTagged += json.tagged ?? 0;
        setGeoProgressText(
          `Đã quét ${totalProcessed} VĐV • Gắn thành công ${totalTagged} • Còn lại ${json.remaining_untagged ?? 0}`,
        );
        if (!json.has_more || (json.processed ?? 0) === 0) break;
      }
      setSyncBanner({
        ok: true,
        message: `${stopGeoRef.current ? 'Đã dừng — ' : ''}Hoàn tất gắn Tỉnh/Miền VN: đã nhận diện ${totalTagged}/${totalProcessed} VĐV.`,
      });
      await loadSources();
    } catch {
      setSyncBanner({ ok: false, message: 'Lỗi kết nối khi tự động gắn Tỉnh/Miền VN.' });
    } finally {
      setGeoTagging(false);
      setGeoProgressText(null);
      stopGeoRef.current = false;
    }
  };

  const handleDuprPasteAndPublish = async () => {
    const raw = duprPasteText.trim();
    if (!raw) return;
    setPreviewLoading(true);
    setPublishLoading(true);
    setPreviewData(null);

    try {
      let normalizedText = raw;
      if (raw.startsWith('[') || raw.startsWith('{')) {
        const parsed = JSON.parse(raw) as unknown;
        const arr = Array.isArray(parsed)
          ? parsed
          : parsed && typeof parsed === 'object' && Array.isArray((parsed as { entries?: unknown[] }).entries)
            ? (parsed as { entries: unknown[] }).entries
            : [];
        if (arr.length >= 3) {
          const lines = arr.map((item, idx) => {
            const obj = (item ?? {}) as Record<string, unknown>;
            const rank = Number(obj.rank ?? idx + 1);
            const name = String(obj.player_name ?? obj.name ?? '').replace(/,/g, ' ').trim();
            const country = String(obj.country_code ?? 'VN').trim().toUpperCase();
            const loc = String(obj.club_or_region ?? obj.location ?? '').replace(/,/g, ' ').trim();
            const score = Number(obj.score_value ?? obj.rating ?? obj.score ?? 0);
            return `${rank}, ${name}, ${country}, ${loc}, ${score}`;
          });
          normalizedText = lines.join('\n');
        }
      }

      // Send directly to ingest API when JSON array is clean, or fall back to quick-import preview+publish
      if (raw.startsWith('[')) {
        const arr = JSON.parse(raw) as Array<Record<string, unknown>>;
        const ingestRes = await fetch('/api/cron/sync-external-rankings/ingest', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            source_key: importSourceKey,
            category_key: importCategoryKey,
            as_of_date: importAsOfDate,
            source_url: importSourceUrl || selectedImportSource?.source_url || 'https://dashboard.dupr.com/',
            import_strategy: importStrategy,
            allow_shrink_override: allowShrinkOverride,
            note: importNote || `DUPR 1-Click Extractor (${arr.length} VĐV)`,
            entries: arr,
          }),
        });
        const ingestJson = (await ingestRes.json()) as {
          ok?: boolean;
          entries_count?: number;
          error?: string;
          errors?: string[];
          warnings?: string[];
        };
        if (ingestRes.ok && ingestJson.ok) {
          setSyncBanner({
            ok: true,
            message: `Đã công bố ${ingestJson.entries_count ?? arr.length} VĐV từ DUPR 1 chạm (${EXTERNAL_RANKING_CATEGORY_LABELS_VI[importCategoryKey]}).`,
          });
          setDuprPasteText('');
          setImportOpen(false);
          await loadSources();
          return;
        }
        setPreviewData({
          ok: false,
          valid: false,
          errors: ingestJson.errors || [ingestJson.error || 'Dữ liệu JSON DUPR chưa hợp lệ.'],
          warnings: ingestJson.warnings,
        });
        return;
      }

      setImportRawText(normalizedText);
      const res = await fetch('/api/admin/rankings/quick-import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          source_key: importSourceKey,
          category_key: importCategoryKey,
          as_of_date: importAsOfDate,
          source_url: importSourceUrl || selectedImportSource?.source_url || 'https://dashboard.dupr.com/',
          raw_text: normalizedText,
          mode: 'publish',
          import_strategy: importStrategy,
          allow_shrink_override: allowShrinkOverride,
          default_vn_province_code: importDefaultProvince || null,
          note: importNote || 'DUPR 1-Click Extractor (CSV)',
        }),
      });
      const json = (await res.json()) as QuickImportPreviewResponse;
      setPreviewData(json);
      if (res.ok && json.published) {
        setSyncBanner({
          ok: true,
          message: `Đã công bố ${json.entries_count ?? 0} VĐV từ DUPR 1 chạm (${EXTERNAL_RANKING_CATEGORY_LABELS_VI[importCategoryKey]}).`,
        });
        setDuprPasteText('');
        setImportOpen(false);
        await loadSources();
      }
    } catch {
      setPreviewData({
        ok: false,
        valid: false,
        errors: ['Định dạng JSON/CSV chưa hợp lệ. Vui lòng kiểm tra lại dữ liệu vừa copy từ DUPR.'],
      });
    } finally {
      setPreviewLoading(false);
      setPublishLoading(false);
    }
  };

  const handleCsvFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      setImportInputMode('raw');
      setImportRawText(text);
      setPreviewData(null);
    } finally {
      if (csvFileInputRef.current) csvFileInputRef.current.value = '';
    }
  };

  return (
    <div data-testid="admin-external-rankings-panel" className="space-y-4 pt-2 sm:pt-1">
      {/* Sub-tab switcher: Sources & Sync vs Pro Player Avatars vs Health Scanner */}
      <div className="grid grid-cols-3 gap-1.5 rounded-2xl bg-white border border-slate-200/80 p-1.5 shadow-xs">
        <button
          type="button"
          data-testid="admin-rankings-subtab-sources"
          onClick={() => setSubTab('sources')}
          className={cn(
            'min-h-[42px] rounded-xl px-2 text-[11px] sm:text-sm font-extrabold transition leading-tight',
            subTab === 'sources'
              ? 'bg-[#0F3D2E] text-white shadow-xs'
              : 'text-slate-600 hover:bg-slate-50',
          )}
        >
          📊 Nguồn &amp; Đồng bộ
        </button>
        <button
          type="button"
          data-testid="admin-rankings-subtab-avatars"
          onClick={() => setSubTab('avatars')}
          className={cn(
            'min-h-[42px] rounded-xl px-2 text-[11px] sm:text-sm font-extrabold transition leading-tight',
            subTab === 'avatars'
              ? 'bg-[#0F3D2E] text-white shadow-xs'
              : 'text-slate-600 hover:bg-slate-50',
          )}
        >
          🖼️ Ảnh VĐV
        </button>
        <button
          type="button"
          data-testid="admin-rankings-subtab-health"
          onClick={() => setSubTab('health')}
          className={cn(
            'min-h-[42px] rounded-xl px-2 text-[11px] sm:text-sm font-extrabold transition leading-tight',
            subTab === 'health'
              ? 'bg-[#0F3D2E] text-white shadow-xs'
              : 'text-slate-600 hover:bg-slate-50',
          )}
        >
          🩺 Kiểm tra lỗi
        </button>
      </div>

      {subTab === 'avatars' ? (
        <AdminProPlayerAvatarsPanel />
      ) : subTab === 'health' ? (
        <AdminRankingHealthPanel />
      ) : (
        <>
          {/* Top Hero & Controls */}
          <div className="mt-1 scroll-mt-28 overflow-visible rounded-3xl bg-gradient-to-br from-[#0F3D2E] via-[#134E3A] to-[#165B43] px-4 pt-5 pb-5 sm:p-6 text-white shadow-md space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1.5 min-w-0 flex-1 overflow-visible">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 border border-[#C9A227]/40 px-2.5 py-1 text-[11px] font-extrabold text-[#FDE68A] whitespace-normal">
              <Crown className="h-3.5 w-3.5 shrink-0" />
              <span>Cron 2 lần/tuần (Thứ 2 &amp; Thứ 5 • 06:00 VN)</span>
            </span>
            <h2 className="pt-1 text-[18px] sm:text-xl font-extrabold tracking-tight leading-[1.4] text-white break-words">
              🏆 Điều phối BXH Việt Nam &amp; Thế giới
            </h2>
            <p className="text-xs text-emerald-100/90 leading-relaxed max-w-2xl">
              Quản lý 6 nguồn tham chiếu (DUPR VN, PVNA, Sportix VN, PPA Asia, PPA World, DUPR World). Có
              lớp bảo vệ Snapshot: lỗi nguồn hoặc sụt bất thường sẽ tự động giữ nguyên kỳ BXH
              trước đó.
            </p>
          </div>

          <Link
            href="/rankings"
            target="_blank"
            className="inline-flex min-h-[42px] items-center gap-1.5 rounded-2xl border border-white/25 bg-white/10 px-3.5 text-xs font-bold text-white hover:bg-white/20 transition shrink-0"
          >
            <span>Xem trang /rankings</span>
            <ArrowUpRight className="h-4 w-4" />
          </Link>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={syncingAll}
            onClick={() => void handleSyncAll()}
            data-testid="admin-rankings-sync-all-btn"
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-2xl bg-[#C9A227] px-4 text-xs sm:text-sm font-extrabold text-[#0F3D2E] hover:bg-[#D4AF37] disabled:opacity-60 transition shadow-xs"
          >
            {syncingAll ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <RefreshCw className="h-4 w-4" />
            )}
            <span>{syncingAll ? 'Đang đồng bộ...' : '🔄 Đồng bộ tất cả ngay'}</span>
          </button>

          <button
            type="button"
            onClick={() => openImportModal()}
            data-testid="admin-rankings-quick-import-btn"
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-2xl border border-white/25 bg-white/15 px-4 text-xs sm:text-sm font-extrabold text-white hover:bg-white/25 transition"
          >
            <Upload className="h-4 w-4 text-[#FDE68A]" />
            <span>📥 Nhập nhanh bảng / CSV / Link</span>
          </button>

          <button
            type="button"
            disabled={geoTagging}
            onClick={() => void handleAutoTagVnGeo()}
            data-testid="admin-rankings-auto-geo-btn"
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-2xl border border-white/25 bg-emerald-900/50 px-4 text-xs sm:text-sm font-extrabold text-white hover:bg-emerald-900/80 disabled:opacity-60 transition"
          >
            {geoTagging ? (
              <Loader2 className="h-4 w-4 animate-spin text-[#FDE68A]" />
            ) : (
              <MapPin className="h-4 w-4 text-[#FDE68A]" />
            )}
            <span>{geoProgressText || '📍 Tự động gắn Tỉnh/Miền VN'}</span>
          </button>

          <button
            type="button"
            disabled={identitySyncing}
            onClick={() => void handleSyncVnIdentity()}
            data-testid="admin-rankings-identity-sync-btn"
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-2xl border border-[#C9A227]/60 bg-[#0A2A1F] px-4 text-xs sm:text-sm font-extrabold text-[#FDE68A] hover:bg-[#134E3A] disabled:opacity-60 transition"
          >
            {identitySyncing ? (
              <Loader2 className="h-4 w-4 animate-spin text-[#FDE68A]" />
            ) : (
              <Sparkles className="h-4 w-4 text-[#FDE68A]" />
            )}
            <span>
              {identitySyncing ? 'Đang quét gộp...' : '🔗 Tự động gộp VĐV VN ↔ Quốc tế'}
            </span>
          </button>

          {geoTagging && (
            <button
              type="button"
              onClick={() => {
                stopGeoRef.current = true;
              }}
              className="inline-flex min-h-[44px] items-center justify-center gap-1 rounded-2xl bg-rose-600 px-3.5 text-xs font-extrabold text-white"
            >
              <Square className="h-3 w-3 fill-current" />
              <span>Dừng</span>
            </button>
          )}
        </div>

        {syncAllProgress && (
          <div className="rounded-2xl bg-white/10 border border-white/20 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs font-bold">
            <span className="tabular-nums leading-relaxed">{syncAllProgress}</span>
            <button
              type="button"
              onClick={() => {
                stopAllSyncRef.current = true;
              }}
              className="inline-flex min-h-[34px] items-center gap-1 rounded-xl bg-rose-600 px-3 text-[11px] font-extrabold text-white"
            >
              <Square className="h-3 w-3 fill-current" />
              <span>⏹ Dừng</span>
            </button>
          </div>
        )}

        {chunkProgress && (
          <div className="rounded-2xl bg-white/10 border border-white/20 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs font-bold">
            <span className="tabular-nums leading-relaxed">
              ⏳ Đang đồng bộ {chunkProgress.label}: chặng {chunkProgress.rankFrom}–
              {chunkProgress.rankTo}
              {chunkProgress.lastEntriesCount > 0
                ? ` (${chunkProgress.lastEntriesCount}/500 VĐV)`
                : ''}
            </span>
            <button
              type="button"
              onClick={() => {
                stopChunkRef.current = true;
              }}
              className="inline-flex min-h-[34px] items-center gap-1 rounded-xl bg-rose-600 px-3 text-[11px] font-extrabold text-white"
            >
              <Square className="h-3 w-3 fill-current" />
              <span>⏹ Dừng</span>
            </button>
          </div>
        )}
      </div>

      {/* Sync Result Banner */}
      {syncBanner && (
        <div
          className={cn(
            'mt-3 scroll-mt-36 rounded-2xl border px-3.5 pt-4 pb-3.5 text-xs space-y-2',
            syncBanner.ok
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-amber-200 bg-amber-50 text-amber-900',
          )}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-start gap-2 font-bold leading-relaxed min-w-0">
              {syncBanner.ok ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 text-emerald-600 shrink-0" />
              ) : (
                <AlertTriangle className="mt-0.5 h-4 w-4 text-amber-600 shrink-0" />
              )}
              <span className="break-words">{syncBanner.message}</span>
            </div>
            <button
              type="button"
              aria-label="Đóng"
              onClick={() => setSyncBanner(null)}
              className="p-1 opacity-70 hover:opacity-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {syncBanner.results && syncBanner.results.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 pt-1">
              {syncBanner.results.map((r) => {
                const parserLabel =
                  r.parser_used === 'json_api'
                    ? 'JSON API'
                    : r.parser_used === 'html_dom'
                      ? 'HTML'
                      : r.parser_used === 'jina_reader_ai'
                        ? 'Reader+AI'
                        : r.parser_used === 'manual_only'
                          ? 'Nhập tay'
                          : null;
                const isManual =
                  r.status_mode === 'manual_assisted' || Boolean(r.manual_required);
                const isSynced = !isManual && r.ok;
                const statusBadgeText =
                  r.status_badge ||
                  (isManual
                    ? r.source_key === 'dupr_vietnam'
                      ? 'DUPR khóa đăng nhập'
                      : 'Cần nhập nhanh'
                    : isSynced
                      ? `✓ ${r.entries_count ?? 0} VĐV`
                      : r.http_status && r.http_status >= 300
                        ? `HTTP ${r.http_status}`
                        : 'Lỗi nguồn');
                return (
                  <div
                    key={r.source_key}
                    data-testid={`sync-result-card-${r.source_key}`}
                    className="flex flex-col gap-1.5 rounded-xl bg-white border border-black/10 p-3 min-w-0 overflow-hidden"
                  >
                    <div className="flex items-center justify-between gap-2 min-w-0">
                      <span className="font-extrabold text-slate-900 text-xs sm:text-[13px] leading-snug break-words min-w-0">
                        {r.display_name}
                      </span>
                      <span
                        className={cn(
                          'shrink-0 rounded-full px-2 py-0.5 text-[10px] font-extrabold whitespace-nowrap border',
                          isManual
                            ? 'bg-amber-100 text-amber-900 border-amber-200'
                            : isSynced
                              ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                              : 'bg-rose-100 text-rose-800 border-rose-200',
                        )}
                      >
                        {statusBadgeText}
                      </span>
                    </div>
                    <p
                      className={cn(
                        'text-xs leading-relaxed whitespace-normal break-words',
                        isSynced ? 'text-emerald-800 font-medium' : 'text-amber-900 font-medium',
                      )}
                    >
                      {parserLabel && (
                        <span className="mr-1.5 inline-block rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold text-slate-600 align-middle">
                          {parserLabel}
                        </span>
                      )}
                      {isManual
                        ? r.error ||
                          'Cần nhập nhanh (nguồn khóa đăng nhập) — giữ nguyên bản đã công bố.'
                        : isSynced
                          ? `Đã đồng bộ ${r.categories_synced ?? 1}/${r.total_categories ?? 1} bảng • Top ${r.entries_count ?? 0} VĐV`
                          : r.error || 'Giữ nguyên bản đã công bố.'}
                    </p>
                    {(isManual || !r.ok) && (
                      <div>
                        <button
                          type="button"
                          onClick={() => openImportModal(r.source_key)}
                          className="inline-flex min-h-[36px] items-center gap-1 rounded-lg bg-[#0F3D2E] px-3 text-xs font-extrabold text-white hover:bg-[#165B43] transition"
                        >
                          <span>📥 Nhập nhanh</span>
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* VN <-> International Identity Sync Results */}
      {identityResult && (
        <section
          data-testid="admin-rankings-identity-results"
          className="rounded-3xl border border-emerald-200 bg-emerald-50/70 p-4 space-y-3 text-xs"
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <h3 className="text-sm font-extrabold text-[#0F3D2E]">
                🔗 Kết quả đồng bộ định danh VN ↔ Quốc tế
              </h3>
              <p className="text-[11.5px] text-emerald-900/80">
                Đã tự gộp <strong>{identityResult.merged_pairs.length}</strong> cặp • Dọn{' '}
                <strong>{identityResult.fixed_non_vn_geo_count}</strong> nhãn tỉnh gắn nhầm nước ngoài •
                Cập nhật alias cho <strong>{identityResult.aliases_enriched_count}</strong> VĐV VN.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setIdentityResult(null)}
              className="p-1 text-slate-500 hover:text-slate-900"
              aria-label="Đóng kết quả gộp"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {identityResult.merged_pairs.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {identityResult.merged_pairs.map((mp) => (
                <div
                  key={`${mp.primary_id}-${mp.duplicate_id}`}
                  className="rounded-xl bg-white border border-emerald-200/80 px-3 py-2 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <p className="font-extrabold text-slate-900 truncate">
                      {mp.canonical_name}
                      {mp.international_name ? ` ↔ ${mp.international_name}` : ''}
                    </p>
                    <p className="text-[10.5px] text-slate-500 truncate">
                      {mp.confidence === 'exact' ? 'Khớp chính xác' : 'Khớp cao'} • {mp.reassigned_entries} dòng BXH
                      {mp.avatar_source ? ` • Ảnh: ${mp.avatar_source}` : ''}
                    </p>
                  </div>
                  <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                </div>
              ))}
            </div>
          )}

          {identityResult.ambiguous_suggestions.filter(
            (s) => !dismissedAmbiguousIds.includes(s.candidate_id),
          ).length > 0 && (
            <div className="space-y-2 pt-1">
              <p className="font-extrabold text-amber-900">
                ⚠️ Gợi ý cần Super Admin duyệt tay (tránh gộp nhầm):
              </p>
              {identityResult.ambiguous_suggestions
                .filter((s) => !dismissedAmbiguousIds.includes(s.candidate_id))
                .map((sug) => (
                  <div
                    key={sug.candidate_id}
                    className="rounded-xl bg-white border border-amber-200 p-3 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-extrabold text-slate-900">
                        {sug.candidate_name} ({sug.candidate_country})
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setDismissedAmbiguousIds((prev) => [...prev, sug.candidate_id])
                        }
                        className="text-[11px] font-bold text-slate-500 hover:text-slate-800"
                      >
                        Bỏ qua
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {sug.options.map((opt) => {
                        const pairKey = `${opt.id}:${sug.candidate_id}`;
                        const busy = mergingPairKey === pairKey;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            disabled={busy}
                            onClick={() => void handleManualMergeIdentity(opt.id, sug.candidate_id)}
                            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-[#0F3D2E] px-2.5 text-[11px] font-extrabold text-white hover:bg-[#165B43] disabled:opacity-60"
                          >
                            {busy ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <span>✓ Gộp với {opt.canonical_name}</span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
            </div>
          )}
        </section>
      )}

      {/* Top 500 Coverage Matrix */}
      {!loading && coverageItems.length > 0 && (
        <section
          data-testid="admin-rankings-coverage-matrix"
          className="rounded-3xl bg-white border border-slate-200/90 p-4 sm:p-5 shadow-xs space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm sm:text-base font-extrabold text-[#0F3D2E]">
                📊 Độ phủ Top 500, Ảnh &amp; Tỉnh/Miền VN
              </h3>
              <p className="text-[11.5px] text-slate-500">
                Hiển thị trung thực số VĐV thực tế đã đồng bộ (tối đa 500/mục); bấm &ldquo;+ Bổ
                sung&rdquo; để ghép thêm file CSV hoặc các chặng tiếp theo.
              </p>
            </div>
            <span className="rounded-full bg-slate-100 px-3 py-1 text-[11px] font-extrabold text-slate-700 tabular-nums">
              {coverageItems.filter((c) => c.published_entries_count >= c.target_top_n).length}/
              {coverageItems.length} bảng đủ Top 500
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {coverageItems.map((cov) => {
              const pct = Math.min(
                100,
                Math.round((cov.published_entries_count / Math.max(1, cov.target_top_n)) * 100),
              );
              const isFull = cov.published_entries_count >= cov.target_top_n;
              return (
                <div
                  key={`${cov.source_key}-${cov.category_key}`}
                  data-testid={`coverage-card-${cov.source_key}-${cov.category_key}`}
                  className="rounded-2xl border border-slate-200 bg-slate-50/70 p-3 flex flex-col justify-between gap-2.5"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-extrabold text-slate-900 truncate">
                        {cov.display_name}
                      </span>
                      <span
                        className={cn(
                          'rounded-full px-2 py-0.5 text-[10.5px] font-extrabold tabular-nums shrink-0',
                          isFull
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-amber-100 text-amber-800',
                        )}
                      >
                        {cov.published_entries_count}/{cov.target_top_n} VĐV
                      </span>
                    </div>
                    <p className="text-[11px] font-bold text-[#165B43] mt-0.5">
                      {EXTERNAL_RANKING_CATEGORY_LABELS_VI[cov.category_key] ?? cov.category_key}
                    </p>
                  </div>

                  <div className="space-y-1.5">
                    <div className="h-2 w-full rounded-full bg-slate-200 overflow-hidden">
                      <div
                        className={cn(
                          'h-full rounded-full transition-all',
                          isFull ? 'bg-[#165B43]' : 'bg-[#C9A227]',
                        )}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-1 text-[10.5px] text-slate-500">
                      <span className="font-semibold tabular-nums">
                        🖼️ {cov.avatars_filled_count}/{cov.published_entries_count} ảnh
                        {cov.region_scope === 'vietnam'
                          ? ` • 📍 ${cov.geo_tagged_count ?? 0} đã gắn tỉnh`
                          : ''}
                      </span>
                      {cov.missing_to_target > 0 ? (
                        <button
                          type="button"
                          onClick={() =>
                            openImportModal(cov.source_key, {
                              categoryKey: cov.category_key,
                              strategy:
                                cov.published_entries_count > 0 ? 'merge_with_current' : 'replace',
                            })
                          }
                          className="font-extrabold text-[#0F3D2E] hover:underline"
                        >
                          + Bổ sung ({cov.target_top_n})
                        </button>
                      ) : (
                        <span className="font-extrabold text-emerald-700">✓ Đủ Top {cov.target_top_n}</span>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Sources Grid */}
      {loading ? (
        <div className="rounded-3xl bg-white border border-slate-200 p-8 flex items-center justify-center gap-2 text-xs font-bold text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin text-[#0F3D2E]" />
          <span>Đang tải danh sách nguồn xếp hạng...</span>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {sources.map((src) => {
            const isSyncingOne = syncingSourceKey === src.source_key;
            const isToggling = togglingKey === src.source_key;
            const statusBadge =
              src.last_status === 'success'
                ? 'bg-emerald-100 text-emerald-800'
                : src.last_status === 'failed'
                  ? 'bg-rose-100 text-[#C81E3A]'
                  : src.last_status === 'partial'
                    ? 'bg-amber-100 text-amber-800'
                    : 'bg-slate-100 text-slate-600';

            return (
              <div
                key={src.source_key}
                data-testid={`admin-ranking-source-${src.source_key}`}
                className={cn(
                  'rounded-3xl bg-white border p-4 shadow-xs space-y-3 transition',
                  src.is_active ? 'border-slate-200/90' : 'border-slate-200/60 opacity-75',
                )}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="rounded-full bg-[#ECFDF5] px-2 py-0.5 text-[10.5px] font-extrabold text-[#0F3D2E]">
                        {EXTERNAL_RANKING_REGION_LABELS_VI[src.region_scope]}
                      </span>
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10.5px] font-bold text-slate-600">
                        {src.metric_label}
                      </span>
                      <span
                        className={cn(
                          'rounded-full px-2 py-0.5 text-[10.5px] font-extrabold',
                          src.sync_mode === 'manual_only'
                            ? 'bg-sky-100 text-sky-800'
                            : statusBadge,
                        )}
                      >
                        {src.sync_mode === 'manual_only'
                          ? 'Nhập tay'
                          : src.last_status === 'success'
                            ? 'Ổn định'
                            : src.last_status === 'failed'
                              ? 'Lỗi nguồn'
                              : src.last_status === 'partial'
                                ? 'Cập nhật 1 phần'
                                : 'Khởi tạo'}
                      </span>
                    </div>
                    <h3 className="mt-1.5 text-base font-extrabold text-slate-900 truncate">
                      {src.display_name}
                    </h3>
                  </div>

                  <button
                    type="button"
                    disabled={isToggling}
                    onClick={() => void handleToggleSource(src)}
                    className={cn(
                      'min-h-[36px] shrink-0 rounded-xl px-3 text-[11px] font-extrabold border transition',
                      src.is_active
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                        : 'border-slate-200 bg-slate-100 text-slate-600 hover:bg-slate-200',
                    )}
                  >
                    {src.is_active ? 'Đang bật' : 'Đang tắt'}
                  </button>
                </div>

                {/* Metrics row */}
                <div className="grid grid-cols-3 gap-2 rounded-2xl bg-slate-50 border border-slate-100 p-2.5 text-center">
                  <div>
                    <p className="text-[10.5px] font-semibold text-slate-400">Tổng VĐV</p>
                    <p className="text-sm font-extrabold text-[#0F3D2E] tabular-nums">
                      {Number(src.total_published_entries ?? 0).toLocaleString('vi-VN')}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10.5px] font-semibold text-slate-400">Nội dung</p>
                    <p className="text-sm font-extrabold text-slate-800 tabular-nums">
                      {src.published_categories_count ?? 0}/{src.supported_categories?.length ?? 0}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10.5px] font-semibold text-slate-400">Quét cuối</p>
                    <p className="text-[11.5px] font-bold text-slate-700 tabular-nums">
                      {formatDateTimeVi(src.last_synced_at)}
                    </p>
                  </div>
                </div>

                {src.last_error && (
                  <p className="rounded-xl bg-amber-50 border border-amber-200/80 px-3 py-2 text-[11px] font-semibold text-amber-900">
                    ⚠️ {src.last_error}
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  <button
                    type="button"
                    disabled={isSyncingOne || syncingAll}
                    onClick={() => void handleChunkedSyncTop500(src)}
                    className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#0F3D2E] px-3 text-xs font-extrabold text-white hover:bg-[#165B43] disabled:opacity-60 transition"
                  >
                    {isSyncingOne ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="h-3.5 w-3.5" />
                    )}
                    <span>Đồng bộ Top 500</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => openImportModal(src.source_key)}
                    className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-extrabold text-slate-700 hover:bg-slate-50 transition"
                  >
                    <Download className="h-3.5 w-3.5 text-[#165B43]" />
                    <span>Nhập bảng</span>
                  </button>

                  <a
                    href={src.source_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex h-[40px] w-[40px] items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100 shrink-0"
                    title={src.source_url}
                  >
                    <ExternalLink className="h-4 w-4" />
                  </a>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Quick Import Modal */}
      {importOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Nhập nhanh bảng xếp hạng"
          data-testid="admin-rankings-import-modal"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/60 backdrop-blur-xs p-0 sm:p-4"
          onClick={() => setImportOpen(false)}
        >
          <div
            className="w-full sm:max-w-2xl rounded-t-3xl sm:rounded-3xl bg-white shadow-2xl overflow-hidden max-h-[92dvh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-[#0F3D2E] px-5 py-4 text-white flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                <ShieldCheck className="h-5 w-5 text-[#C9A227] shrink-0" />
                <h3 className="text-base font-extrabold truncate">
                  📥 Nhập nhanh bảng xếp hạng (AI / CSV / Link)
                </h3>
              </div>
              <button
                type="button"
                aria-label="Đóng"
                onClick={() => setImportOpen(false)}
                className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-white/10 text-white hover:bg-white/20 shrink-0"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="p-4 sm:p-5 overflow-y-auto space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-extrabold text-slate-600 mb-1">
                    Nguồn xếp hạng
                  </label>
                  <select
                    value={importSourceKey}
                    onChange={(e) => {
                      const nextKey = e.target.value;
                      setImportSourceKey(nextKey);
                      const found = sources.find((s) => s.source_key === nextKey);
                      if (found) {
                        setImportCategoryKey(found.supported_categories?.[0] ?? 'singles_men');
                        setImportSourceUrl(found.source_url);
                      }
                      setPreviewData(null);
                    }}
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-white px-3 text-base sm:text-sm font-bold text-slate-900"
                  >
                    {sources.map((s) => (
                      <option key={s.source_key} value={s.source_key}>
                        {s.display_name} ({s.metric_label})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-extrabold text-slate-600 mb-1">
                    Nội dung thi đấu
                  </label>
                  <select
                    value={importCategoryKey}
                    onChange={(e) => {
                      setImportCategoryKey(e.target.value as ExternalRankingCategoryKey);
                      setPreviewData(null);
                    }}
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-white px-3 text-base sm:text-sm font-bold text-slate-900"
                  >
                    {(selectedImportSource?.supported_categories?.length
                      ? selectedImportSource.supported_categories
                      : (['singles_men'] as ExternalRankingCategoryKey[])
                    ).map((c) => (
                      <option key={c} value={c}>
                        {EXTERNAL_RANKING_CATEGORY_LABELS_VI[c] ?? c}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-extrabold text-slate-600 mb-1">
                    Ngày chốt kỳ BXH
                  </label>
                  <input
                    type="date"
                    value={importAsOfDate}
                    onChange={(e) => setImportAsOfDate(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-white px-3 text-base sm:text-sm font-semibold text-slate-900"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-extrabold text-slate-600 mb-1">
                    Ghi chú kỳ cập nhật (tùy chọn)
                  </label>
                  <input
                    type="text"
                    value={importNote}
                    onChange={(e) => setImportNote(e.target.value)}
                    placeholder="vd: PVNA Open Đà Nẵng T12/2026"
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-white px-3 text-base sm:text-sm font-medium text-slate-900"
                  />
                </div>
              </div>

              {/* Import Strategy Switcher: Replace vs Merge */}
              <div className="space-y-2 rounded-2xl border border-slate-200 bg-slate-50/70 p-3">
                <p className="text-[11px] font-extrabold text-slate-600 uppercase tracking-wide">
                  Chiến lược nhập dữ liệu
                </p>
                <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-white p-1 border border-slate-200">
                  <button
                    type="button"
                    data-testid="import-strategy-replace"
                    onClick={() => {
                      setImportStrategy('replace');
                      setPreviewData(null);
                    }}
                    className={cn(
                      'min-h-[38px] rounded-lg px-2 text-xs font-extrabold transition',
                      importStrategy === 'replace'
                        ? 'bg-[#0F3D2E] text-white'
                        : 'text-slate-600 hover:bg-slate-50',
                    )}
                  >
                    Thay thế toàn bộ (Replace)
                  </button>
                  <button
                    type="button"
                    data-testid="import-strategy-merge"
                    onClick={() => {
                      setImportStrategy('merge_with_current');
                      setPreviewData(null);
                    }}
                    className={cn(
                      'min-h-[38px] rounded-lg px-2 text-xs font-extrabold transition',
                      importStrategy === 'merge_with_current'
                        ? 'bg-[#0F3D2E] text-white'
                        : 'text-slate-600 hover:bg-slate-50',
                    )}
                  >
                    Ghép nối vào bảng hiện tại (Merge)
                  </button>
                </div>
                <label className="flex items-center gap-2 text-[11.5px] font-semibold text-slate-600 cursor-pointer pt-0.5">
                  <input
                    type="checkbox"
                    checked={allowShrinkOverride}
                    onChange={(e) => {
                      setAllowShrinkOverride(e.target.checked);
                      setPreviewData(null);
                    }}
                    className="h-4 w-4 rounded border-slate-300 text-[#0F3D2E]"
                  />
                  <span>Cho phép công bố dù số lượng ít hơn 50% kỳ trước</span>
                </label>
              </div>

              {/* Input source mode switcher */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5 rounded-2xl bg-slate-100 p-1">
                <button
                  type="button"
                  onClick={() => {
                    setImportInputMode('raw');
                    setPreviewData(null);
                  }}
                  className={cn(
                    'min-h-[40px] rounded-xl px-2 text-xs font-extrabold transition',
                    importInputMode === 'raw'
                      ? 'bg-[#0F3D2E] text-white'
                      : 'text-slate-600 hover:bg-white/70',
                  )}
                >
                  📋 Dán bảng / CSV / Zalo
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setImportInputMode('url');
                    setPreviewData(null);
                  }}
                  className={cn(
                    'min-h-[40px] rounded-xl px-2 text-xs font-extrabold transition',
                    importInputMode === 'url'
                      ? 'bg-[#0F3D2E] text-white'
                      : 'text-slate-600 hover:bg-white/70',
                  )}
                >
                  🔗 Lấy từ URL công khai
                </button>
                <button
                  type="button"
                  data-testid="import-mode-dupr-extract"
                  onClick={() => {
                    setImportInputMode('dupr_extract');
                    setPreviewData(null);
                  }}
                  className={cn(
                    'min-h-[40px] rounded-xl px-2 text-xs font-extrabold transition',
                    importInputMode === 'dupr_extract'
                      ? 'bg-[#C9A227] text-[#0F3D2E]'
                      : 'text-slate-700 hover:bg-white/70',
                  )}
                >
                  ⚡ Hút tự động từ DUPR (1 chạm)
                </button>
              </div>

              {importInputMode === 'dupr_extract' ? (
                <div
                  data-testid="dupr-extractor-panel"
                  className="rounded-2xl border border-[#C9A227]/45 bg-amber-50/60 p-3.5 space-y-3 text-xs"
                >
                  <div className="space-y-1 text-slate-800 leading-relaxed">
                    <p className="font-extrabold text-[#0F3D2E]">
                      Trích xuất danh sách VĐV thật từ dashboard.dupr.com (không cần mật khẩu):
                    </p>
                    <p>1. Mở trang <strong>dashboard.dupr.com</strong> (đã đăng nhập) → lọc quốc gia <strong>Vietnam</strong>.</p>
                    <p>2. Nhấn <strong>F12 → Console</strong>, dán đoạn mã bên dưới rồi nhấn <strong>Enter</strong> (kết quả tự động copy vào clipboard).</p>
                    <p>3. Quay lại đây, dán JSON hoặc CSV vào ô dưới và nhấn <strong>Công bố</strong>.</p>
                  </div>

                  <div className="relative">
                    <pre className="max-h-32 overflow-auto rounded-xl bg-[#0F3D2E] p-3 text-[11px] font-mono text-emerald-100 whitespace-pre-wrap break-all">
                      {DUPR_CONSOLE_SNIPPET}
                    </pre>
                    <button
                      type="button"
                      data-testid="copy-dupr-snippet-btn"
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(DUPR_CONSOLE_SNIPPET);
                          setDuprSnippetCopied(true);
                          window.setTimeout(() => setDuprSnippetCopied(false), 2500);
                        } catch {
                          setDuprSnippetCopied(false);
                        }
                      }}
                      className="mt-2 inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#0F3D2E] px-3.5 text-xs font-extrabold text-white hover:bg-[#165B43]"
                    >
                      <Copy className="h-3.5 w-3.5 text-[#FDE68A]" />
                      <span>
                        {duprSnippetCopied ? 'Đã copy mã trích xuất!' : 'Copy mã Console DUPR'}
                      </span>
                    </button>
                  </div>

                  <textarea
                    rows={5}
                    value={duprPasteText}
                    onChange={(e) => {
                      setDuprPasteText(e.target.value);
                      setPreviewData(null);
                    }}
                    placeholder='[{"rank":1,"player_name":"Lý Hoàng Nam","country_code":"VN","club_or_region":"TP. Hồ Chí Minh","score_value":6.24}]'
                    className="w-full rounded-2xl border border-amber-300 bg-white p-3 text-base sm:text-xs font-mono text-slate-900 focus:border-[#0F3D2E] focus:outline-none"
                  />

                  <button
                    type="button"
                    data-testid="dupr-paste-publish-btn"
                    disabled={publishLoading || !duprPasteText.trim()}
                    onClick={() => void handleDuprPasteAndPublish()}
                    className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-2xl bg-[#0F3D2E] px-4 text-xs sm:text-sm font-extrabold text-white hover:bg-[#165B43] disabled:opacity-50"
                  >
                    {publishLoading && <Loader2 className="h-4 w-4 animate-spin" />}
                    <span>📋 Dán kết quả JSON/CSV &amp; Công bố</span>
                  </button>
                </div>
              ) : importInputMode === 'raw' ? (
                <div className="space-y-2.5">
                  <input
                    ref={csvFileInputRef}
                    type="file"
                    accept=".csv,.tsv,.txt"
                    className="hidden"
                    onChange={(e) => void handleCsvFileSelected(e)}
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="text-[11px] font-extrabold text-slate-600">
                      Dán bảng hoặc tải file .CSV (tối đa 500 dòng)
                    </label>
                    <button
                      type="button"
                      onClick={() => csvFileInputRef.current?.click()}
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-[#0F3D2E]/30 bg-[#ECFDF5] px-3 text-xs font-extrabold text-[#0F3D2E] hover:bg-[#D1FAE5]"
                    >
                      <FolderOpen className="h-3.5 w-3.5" />
                      <span>📂 Chọn file .CSV</span>
                    </button>
                  </div>

                  {selectedImportSource?.region_scope === 'vietnam' && (
                    <div>
                      <label className="block text-[11px] font-extrabold text-slate-600 mb-1">
                        Gắn mặc định Tỉnh/Thành VN (tùy chọn — cho dòng chưa ghi tỉnh)
                      </label>
                      <select
                        value={importDefaultProvince}
                        onChange={(e) => {
                          setImportDefaultProvince(e.target.value);
                          setPreviewData(null);
                        }}
                        className="w-full min-h-[42px] rounded-xl border border-slate-200 bg-white px-3 text-base sm:text-sm font-semibold text-slate-900"
                      >
                        <option value="">— Tự động nhận diện từ tên CLB/địa phương —</option>
                        {VN_PROVINCES_34.map((p) => (
                          <option key={p.code} value={p.code}>
                            {p.name} ({p.regionName})
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  <textarea
                    rows={6}
                    value={importRawText}
                    onChange={(e) => {
                      setImportRawText(e.target.value);
                      setPreviewData(null);
                    }}
                    placeholder={
                      '1, Lý Hoàng Nam, VN, Tây Ninh, 6.240\n2, Trịnh Linh Giang, VN, Hà Nội, 6.185\n3, Lê Minh, VN, Đà Nẵng, 6.150'
                    }
                    className="w-full rounded-2xl border border-slate-200 bg-slate-50 p-3 text-base sm:text-xs font-mono text-slate-900 focus:border-[#0F3D2E] focus:bg-white focus:outline-none"
                  />
                </div>
              ) : (
                <div>
                  <label className="block text-[11px] font-extrabold text-slate-600 mb-1">
                    URL trang bảng xếp hạng chính thức
                  </label>
                  <input
                    type="url"
                    value={importFetchUrl}
                    onChange={(e) => {
                      setImportFetchUrl(e.target.value);
                      setPreviewData(null);
                    }}
                    placeholder="https://www.ppatour.com/rankings/"
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-base sm:text-sm font-medium text-slate-900"
                  />
                </div>
              )}

              {/* Preview Box */}
              {previewData && (
                <div
                  className={cn(
                    'rounded-2xl border p-3.5 space-y-2.5 text-xs',
                    previewData.valid
                      ? 'border-emerald-200 bg-emerald-50/70'
                      : 'border-rose-200 bg-rose-50/70',
                  )}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-extrabold text-slate-900 flex items-center gap-1.5">
                      <Sparkles className="h-4 w-4 text-[#C9A227]" />
                      Nhận diện {previewData.parsed_count ?? 0} VĐV
                      {previewData.used_ai ? ' (Gemini AI)' : ' (Bộ lọc bảng chuẩn)'}
                    </span>
                    <span className="text-[11px] font-bold text-slate-500">
                      Kỳ trước: {previewData.previous_count ?? 0} VĐV
                    </span>
                  </div>

                  {previewData.errors && previewData.errors.length > 0 && (
                    <ul className="list-disc pl-4 space-y-1 text-[#C81E3A] font-bold">
                      {previewData.errors.map((err, i) => (
                        <li key={i}>{err}</li>
                      ))}
                    </ul>
                  )}

                  {previewData.warnings && previewData.warnings.length > 0 && (
                    <ul className="list-disc pl-4 space-y-1 text-amber-800 font-semibold">
                      {previewData.warnings.map((w, i) => (
                        <li key={i}>{w}</li>
                      ))}
                    </ul>
                  )}

                  {previewData.entries_preview && previewData.entries_preview.length > 0 && (
                    <div className="max-h-56 overflow-y-auto rounded-xl border border-slate-200 bg-white divide-y divide-slate-100">
                      {previewData.entries_preview.map((row) => {
                        const isIncomingMerged =
                          previewData.import_strategy === 'merge_with_current' &&
                          Array.isArray(previewData.merged_incoming_ranks) &&
                          previewData.merged_incoming_ranks.includes(row.rank);
                        return (
                          <div
                            key={`${row.rank}-${row.player_name}`}
                            className={cn(
                              'flex items-center justify-between gap-2 px-3 py-1.5 text-[11.5px]',
                              isIncomingMerged && 'bg-emerald-50/70',
                            )}
                          >
                            <span className="font-extrabold text-slate-500 w-8 tabular-nums">
                              #{row.rank}
                            </span>
                            <span className="font-bold text-slate-900 flex-1 truncate">
                              {row.player_name}
                              {isIncomingMerged && (
                                <span className="ml-1.5 rounded-full bg-[#165B43] px-1.5 py-0.5 text-[9.5px] font-extrabold text-white">
                                  Mới ghép
                                </span>
                              )}
                            </span>
                            <span className="text-slate-500 truncate max-w-[120px]">
                              {row.club_or_region || row.country_code}
                            </span>
                            <span className="font-extrabold text-[#0F3D2E] tabular-nums">
                              {formatExternalRankingScore(
                                row.score_value,
                                selectedImportSource?.metric_type ?? 'points',
                              )}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {importInputMode !== 'dupr_extract' && (
                <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    disabled={
                      previewLoading ||
                      publishLoading ||
                      (importInputMode === 'raw' ? !importRawText.trim() : !importFetchUrl.trim())
                    }
                    onClick={() => void runQuickImport('preview')}
                    className="inline-flex min-h-[44px] flex-1 sm:flex-initial items-center justify-center gap-2 rounded-2xl border border-[#0F3D2E] bg-white px-4 text-xs font-extrabold text-[#0F3D2E] hover:bg-[#ECFDF5] disabled:opacity-50 transition"
                  >
                    {previewLoading && <Loader2 className="h-4 w-4 animate-spin" />}
                    <span>🔍 Kiểm tra &amp; Xem trước</span>
                  </button>

                  <button
                    type="button"
                    disabled={publishLoading || previewLoading || !previewData?.valid}
                    onClick={() => void runQuickImport('publish')}
                    className="inline-flex min-h-[44px] flex-1 sm:flex-initial items-center justify-center gap-2 rounded-2xl bg-[#0F3D2E] px-5 text-xs font-extrabold text-white hover:bg-[#165B43] disabled:opacity-45 transition"
                  >
                    {publishLoading && <Loader2 className="h-4 w-4 animate-spin" />}
                    <span>✅ Công bố BXH mới</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
        </>
      )}
    </div>
  );
}
