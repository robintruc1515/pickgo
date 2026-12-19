'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  ChevronDown,
  ImagePlus,
  Link2,
  Loader2,
  Lock,
  LockOpen,
  RefreshCw,
  Search,
  Square,
  Tag,
  Upload,
  X,
} from 'lucide-react';
import {
  VN_PROVINCES_34,
  getVietnamProvinceByCode,
} from '@tournament-os/engine';
import { cropAndCompressProPlayerAvatar } from '@/lib/image-compress';
import { createClient } from '@/lib/supabase/client';
import { ProPlayerAvatar } from '@/components/rankings/ProPlayerAvatar';
import { cn } from '@/lib/utils';
import type {
  AdminProPlayersPage,
  AvatarSyncBatchItem,
  AvatarSyncResult,
  ExternalAvatarSource,
  ExternalProPlayerAdminRow,
} from '@/lib/external-rankings/types';

type PlayerFilter = 'missing' | 'all' | 'vietnam' | 'asia' | 'world';
type AutoScanScope = 'all' | 'vietnam' | 'world';

const FILTER_PILLS: Array<{ key: PlayerFilter; label: string }> = [
  { key: 'missing', label: 'Thiếu ảnh (Top 50)' },
  { key: 'all', label: 'Tất cả' },
  { key: 'vietnam', label: '🇻🇳 Việt Nam' },
  { key: 'asia', label: '🌏 Châu Á' },
  { key: 'world', label: '🌐 Thế giới' },
];

const AUTO_SCOPE_OPTIONS: Array<{ key: AutoScanScope; label: string }> = [
  { key: 'all', label: 'Tất cả thiếu ảnh' },
  { key: 'vietnam', label: '🇻🇳 Ưu tiên Việt Nam' },
  { key: 'world', label: '🌐 Ưu tiên Thế giới' },
];

function getAvatarSourceLabel(source?: ExternalAvatarSource | null): string | null {
  switch (source) {
    case 'pvna_official':
      return 'PVNA';
    case 'sportix_official':
      return 'Sportix';
    case 'ppa_official':
    case 'ppa_directory':
      return 'PPA';
    case 'dupr_official':
      return 'DUPR';
    case 'wikipedia':
      return 'Wikipedia';
    case 'web_ai_discovery':
      return 'AI Web';
    case 'news_og':
      return 'Tin thể thao';
    case 'profile_og':
      return 'Hồ sơ gốc';
    case 'admin_upload':
    case 'admin_url':
      return 'Thủ công';
    default:
      return null;
  }
}

export function AdminProPlayerAvatarsPanel() {
  const supabase = useMemo(() => createClient(), []);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = supabase as any;

  const [filter, setFilter] = useState<PlayerFilter>('missing');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [items, setItems] = useState<ExternalProPlayerAdminRow[]>([]);
  const [missingCount, setMissingCount] = useState(0);
  const [withAvatarCount, setWithAvatarCount] = useState(0);
  const [total, setTotal] = useState(0);

  // Auto-discovery controls & live progress
  const [autoScope, setAutoScope] = useState<AutoScanScope>('all');
  const [includeNotFoundRetry, setIncludeNotFoundRetry] = useState(false);
  const [syncingAuto, setSyncingAuto] = useState(false);
  const [scanProgress, setScanProgress] = useState<{
    processed: number;
    total: number;
    updated: number;
    notFound: number;
    remaining: number;
    currentNames: string[];
    recentItems: AvatarSyncBatchItem[];
  } | null>(null);
  const stopScanRef = useRef(false);

  const [busyPlayerId, setBusyPlayerId] = useState<string | null>(null);
  const [cyclingPlayerId, setCyclingPlayerId] = useState<string | null>(null);
  const [auditingClean, setAuditingClean] = useState(false);
  const [banner, setBanner] = useState<{ ok: boolean; message: string } | null>(null);

  // Paste URL modal state
  const [urlTarget, setUrlTarget] = useState<ExternalProPlayerAdminRow | null>(null);
  const [urlInput, setUrlInput] = useState('');
  const [savingUrl, setSavingUrl] = useState(false);

  // Aliases modal state
  const [aliasTarget, setAliasTarget] = useState<ExternalProPlayerAdminRow | null>(null);
  const [aliasInput, setAliasInput] = useState('');
  const [savingAlias, setSavingAlias] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const uploadTargetRef = useRef<ExternalProPlayerAdminRow | null>(null);

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedSearch(searchInput.trim()), 220);
    return () => window.clearTimeout(t);
  }, [searchInput]);

  const loadPlayers = useCallback(async () => {
    setLoading(true);
    try {
      const { data, error } = await db.rpc('admin_list_external_pro_players', {
        p_filter: filter,
        p_search: debouncedSearch || null,
        p_limit: 100,
        p_offset: 0,
      });
      if (!error && data) {
        const payload = data as AdminProPlayersPage;
        setItems(Array.isArray(payload.items) ? payload.items : []);
        setMissingCount(Number(payload.missing_count ?? 0));
        setWithAvatarCount(Number(payload.with_avatar_count ?? 0));
        setTotal(Number(payload.total ?? 0));
      }
    } finally {
      setLoading(false);
    }
  }, [db, debouncedSearch, filter]);

  useEffect(() => {
    void loadPlayers();
  }, [loadPlayers]);

  const handleAutoScan = async () => {
    setSyncingAuto(true);
    setBanner(null);
    stopScanRef.current = false;

    let totalProcessed = 0;
    let totalUpdated = 0;
    let totalNotFound = 0;
    let totalFailed = 0;
    let initialTotal = missingCount;
    const recent: AvatarSyncBatchItem[] = [];

    setScanProgress({
      processed: 0,
      total: Math.max(missingCount, 1),
      updated: 0,
      notFound: 0,
      remaining: missingCount,
      currentNames: [],
      recentItems: [],
    });

    try {
      while (!stopScanRef.current) {
        const res = await fetch('/api/admin/rankings/avatars/sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            batch_size: 6,
            max_rank: 50,
            region_scope: autoScope,
            include_not_found_retry: includeNotFoundRetry,
          }),
        });
        const json = (await res.json()) as {
          ok?: boolean;
          error?: string;
        } & Partial<AvatarSyncResult>;

        if (!res.ok) {
          setBanner({ ok: false, message: json.error || 'Quét ảnh tự động thất bại.' });
          break;
        }

        const batchItems = Array.isArray(json.items) ? json.items : [];
        const batchProcessed = json.processed ?? 0;
        const batchUpdated = json.updated ?? 0;
        const batchNotFound = json.not_found ?? 0;
        const batchFailed = json.failed ?? 0;

        if (totalProcessed === 0 && typeof json.total_candidates === 'number') {
          initialTotal = Math.max(json.total_candidates, batchProcessed);
        }

        totalProcessed += batchProcessed;
        totalUpdated += batchUpdated;
        totalNotFound += batchNotFound;
        totalFailed += batchFailed;

        for (const it of batchItems) {
          if (it.status === 'updated' && it.avatar_url) {
            recent.unshift(it);
          }
        }
        const trimmedRecent = recent.slice(0, 18);
        const remaining = Number(json.remaining_missing_count ?? 0);

        setScanProgress({
          processed: totalProcessed,
          total: Math.max(initialTotal, totalProcessed + remaining, 1),
          updated: totalUpdated,
          notFound: totalNotFound,
          remaining,
          currentNames: batchItems.map((it) => it.canonical_name),
          recentItems: trimmedRecent,
        });

        // Refresh list smoothly whenever fresh avatars land
        if (batchUpdated > 0) {
          void loadPlayers();
        }

        if (remaining === 0 || !json.has_more || batchProcessed === 0) {
          break;
        }
      }

      setBanner({
        ok: true,
        message: `${stopScanRef.current ? 'Đã dừng lại — ' : ''}Hoàn tất quét ${totalProcessed} VĐV: tìm thấy ${totalUpdated} ảnh mới, chưa có nguồn ${totalNotFound}${totalFailed > 0 ? `, lỗi ${totalFailed}` : ''}.`,
      });
      await loadPlayers();
    } catch {
      setBanner({ ok: false, message: 'Lỗi mạng khi chạy tự động tìm & tải ảnh.' });
    } finally {
      setSyncingAuto(false);
      stopScanRef.current = false;
    }
  };

  const handleDiscoverSingle = async (player: ExternalProPlayerAdminRow) => {
    setBusyPlayerId(player.id);
    setBanner(null);
    try {
      const res = await fetch('/api/admin/rankings/avatars/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pro_player_id: player.id }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        error?: string;
        items?: AvatarSyncBatchItem[];
      };
      const first = json.items?.[0];
      if (!res.ok || !json.ok) {
        setBanner({ ok: false, message: json.error || 'Không thể tìm ảnh cho VĐV này.' });
      } else if (first?.status === 'updated') {
        const srcLabel = getAvatarSourceLabel(first.avatar_source) || 'tự động';
        setBanner({
          ok: true,
          message: `Đã tìm thấy & lưu ảnh WebP cho ${player.canonical_name} (${srcLabel}).`,
        });
        await loadPlayers();
      } else {
        setBanner({
          ok: false,
          message: first?.reason || `Chưa tìm thấy nguồn ảnh phù hợp cho ${player.canonical_name}.`,
        });
        await loadPlayers();
      }
    } finally {
      setBusyPlayerId(null);
    }
  };

  const handleAuditCleanBadAvatars = async () => {
    setAuditingClean(true);
    setBanner(null);
    let offset = 0;
    let totalChecked = 0;
    let totalCleaned = 0;
    let usedVision = false;

    try {
      for (let loop = 0; loop < 15; loop++) {
        const res = await fetch('/api/admin/rankings/avatars/audit-clean', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ batch_size: 12, offset }),
        });
        const json = (await res.json()) as {
          ok?: boolean;
          error?: string;
          checked?: number;
          cleaned?: number;
          has_more?: boolean;
          next_offset?: number;
          used_vision?: boolean;
        };
        if (!res.ok || !json.ok) {
          setBanner({
            ok: false,
            message: json.error || 'Không thể quét & gỡ ảnh minh họa lỗi.',
          });
          return;
        }
        totalChecked += Number(json.checked ?? 0);
        totalCleaned += Number(json.cleaned ?? 0);
        usedVision = Boolean(json.used_vision);
        if (!json.has_more || (json.checked ?? 0) === 0) break;
        offset = Number(json.next_offset ?? offset + 12);
      }

      setBanner({
        ok: true,
        message: `Đã kiểm tra ${totalChecked} ảnh chưa khóa${usedVision ? ' (Gemini Vision)' : ' (bộ lọc URL)'}: đã gỡ ${totalCleaned} ảnh minh họa/banner lỗi.`,
      });
      await loadPlayers();
    } catch {
      setBanner({ ok: false, message: 'Lỗi mạng khi kiểm duyệt ảnh minh họa.' });
    } finally {
      setAuditingClean(false);
    }
  };

  const handleCycleAvatar = async (player: ExternalProPlayerAdminRow) => {
    if (player.avatar_locked) return;
    setCyclingPlayerId(player.id);
    setBanner(null);
    try {
      const res = await fetch('/api/admin/rankings/avatars/cycle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pro_player_id: player.id }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        error?: string;
        avatar_url?: string;
        avatar_source?: ExternalAvatarSource;
        remaining_candidates?: number;
      };
      if (!res.ok || !json.ok) {
        setBanner({
          ok: false,
          message: json.error || `Không còn ứng viên ảnh khác cho ${player.canonical_name}.`,
        });
      } else {
        const srcLabel = getAvatarSourceLabel(json.avatar_source) || 'mới';
        setBanner({
          ok: true,
          message: `Đã đổi ảnh khác cho ${player.canonical_name} (${srcLabel}${typeof json.remaining_candidates === 'number' ? ` • còn ${json.remaining_candidates} ứng viên` : ''}).`,
        });
        await loadPlayers();
      }
    } catch {
      setBanner({ ok: false, message: 'Lỗi kết nối khi đổi ảnh khác.' });
    } finally {
      setCyclingPlayerId(null);
    }
  };

  const triggerUploadForPlayer = (player: ExternalProPlayerAdminRow) => {
    uploadTargetRef.current = player;
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
      fileInputRef.current.click();
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const target = uploadTargetRef.current;
    if (!file || !target) return;

    setBusyPlayerId(target.id);
    setBanner(null);
    try {
      const webpBlob = await cropAndCompressProPlayerAvatar(file);
      const form = new FormData();
      form.append('pro_player_id', target.id);
      form.append('lock', 'true');
      form.append('file', webpBlob, `${target.name_normalized || 'avatar'}.webp`);

      const res = await fetch('/api/admin/rankings/avatars/update', {
        method: 'POST',
        body: form,
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        setBanner({ ok: false, message: json.error || 'Tải ảnh lên thất bại.' });
      } else {
        setBanner({
          ok: true,
          message: `Đã lưu & khóa ảnh WebP 512×512 cho ${target.canonical_name}.`,
        });
        await loadPlayers();
      }
    } catch (err: unknown) {
      setBanner({
        ok: false,
        message: err instanceof Error ? err.message : 'Không thể nén và tải ảnh lên.',
      });
    } finally {
      setBusyPlayerId(null);
      uploadTargetRef.current = null;
    }
  };

  const handleSaveUrl = async () => {
    if (!urlTarget || !urlInput.trim()) return;
    setSavingUrl(true);
    setBanner(null);
    try {
      const res = await fetch('/api/admin/rankings/avatars/update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pro_player_id: urlTarget.id,
          image_url: urlInput.trim(),
          lock: true,
        }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        setBanner({ ok: false, message: json.error || 'Không kéo được ảnh từ URL này.' });
      } else {
        setBanner({
          ok: true,
          message: `Đã mirror ảnh WebP về Storage PickGo & khóa ảnh cho ${urlTarget.canonical_name}.`,
        });
        setUrlTarget(null);
        setUrlInput('');
        await loadPlayers();
      }
    } finally {
      setSavingUrl(false);
    }
  };

  const handleSaveAliases = async () => {
    if (!aliasTarget) return;
    setSavingAlias(true);
    setBanner(null);
    const parsedAliases = aliasInput
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    try {
      const res = await fetch('/api/admin/rankings/avatars/update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pro_player_id: aliasTarget.id,
          lock: aliasTarget.avatar_locked,
          aliases: parsedAliases,
        }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        setBanner({ ok: false, message: json.error || 'Không cập nhật được tên gọi khác.' });
      } else {
        setBanner({
          ok: true,
          message: `Đã cập nhật Aliases & đồng bộ liên kết BXH cho ${aliasTarget.canonical_name}.`,
        });
        setAliasTarget(null);
        await loadPlayers();
      }
    } finally {
      setSavingAlias(false);
    }
  };

  const handleToggleLock = async (player: ExternalProPlayerAdminRow) => {
    setBusyPlayerId(player.id);
    try {
      const res = await fetch('/api/admin/rankings/avatars/update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pro_player_id: player.id,
          lock: !player.avatar_locked,
        }),
      });
      if (res.ok) {
        setItems((prev) =>
          prev.map((item) =>
            item.id === player.id ? { ...item, avatar_locked: !player.avatar_locked } : item,
          ),
        );
      }
    } finally {
      setBusyPlayerId(null);
    }
  };

  const handleUpdateProvince = async (player: ExternalProPlayerAdminRow, nextCode: string) => {
    setBusyPlayerId(player.id);
    try {
      const res = await fetch('/api/admin/rankings/geo/auto-tag', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pro_player_id: player.id,
          vn_province_code: nextCode || null,
          lock: true,
        }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        vn_province_code?: string | null;
        vn_region_code?: 'north' | 'central' | 'south' | null;
        vn_province_name?: string | null;
      };
      if (res.ok && json.ok) {
        setItems((prev) =>
          prev.map((item) =>
            item.id === player.id
              ? {
                  ...item,
                  vn_province_code: json.vn_province_code ?? null,
                  vn_region_code: json.vn_region_code ?? null,
                  location_locked: true,
                }
              : item,
          ),
        );
        setBanner({
          ok: true,
          message: `Đã khóa địa phương ${json.vn_province_name || 'Chưa gán'} cho ${player.canonical_name}.`,
        });
      }
    } finally {
      setBusyPlayerId(null);
    }
  };

  const progressPct = scanProgress
    ? Math.min(100, Math.round((scanProgress.processed / Math.max(scanProgress.total, 1)) * 100))
    : 0;

  return (
    <div data-testid="admin-pro-player-avatars-panel" className="space-y-4">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => void handleFileChange(e)}
      />

      {/* Action Hero */}
      <div className="rounded-3xl bg-white border border-slate-200/90 p-4 sm:p-5 shadow-xs space-y-3.5 min-w-0 overflow-hidden">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <h3 className="text-base sm:text-lg font-extrabold text-[#0F3D2E] flex items-center gap-2">
              <ImagePlus className="h-5 w-5 text-[#C9A227] shrink-0" />
              <span className="break-words">Danh bạ Ảnh VĐV Chuyên Nghiệp</span>
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 leading-relaxed whitespace-normal break-words">
              Bot 4 tầng tự săn ảnh từ PPA, PVNA, Wikipedia &amp; Google Search (Gemini Flash +
              kiểm duyệt Vision), chuẩn hóa WebP 512×512 trên PickGo Storage. Ảnh đã khóa sẽ không
              bao giờ bị ghi đè.
            </p>
          </div>

          <div className="flex items-center gap-2 text-xs font-extrabold shrink-0">
            <span className="rounded-full bg-emerald-50 border border-emerald-200 px-3 py-1 text-emerald-800 tabular-nums">
              Đã có: {withAvatarCount}
            </span>
            <span className="rounded-full bg-amber-50 border border-amber-200 px-3 py-1 text-amber-800 tabular-nums">
              Thiếu ảnh: {missingCount}
            </span>
          </div>
        </div>

        {/* Auto-Discovery Scope & Retry Controls */}
        <div className="rounded-2xl bg-[#F4F8F6] border border-[#0F3D2E]/10 p-3 space-y-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {AUTO_SCOPE_OPTIONS.map((opt) => (
              <button
                key={opt.key}
                type="button"
                disabled={syncingAuto}
                onClick={() => setAutoScope(opt.key)}
                className={cn(
                  'min-h-[36px] rounded-xl px-3 text-xs font-extrabold border transition',
                  autoScope === opt.key
                    ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50',
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={includeNotFoundRetry}
              disabled={syncingAuto}
              onChange={(e) => setIncludeNotFoundRetry(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-[#0F3D2E] focus:ring-[#0F3D2E]"
            />
            <span>Quét lại các VĐV trước đó chưa tìm thấy</span>
          </label>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={syncingAuto}
              onClick={() => void handleAutoScan()}
              data-testid="admin-avatars-auto-scan-btn"
              className="inline-flex min-h-[46px] flex-1 sm:flex-none items-center justify-center gap-2 rounded-2xl bg-[#0F3D2E] px-4 text-xs sm:text-sm font-extrabold text-white hover:bg-[#165B43] disabled:opacity-60 transition shadow-xs whitespace-normal text-center"
            >
              {syncingAuto ? (
                <Loader2 className="h-4 w-4 animate-spin text-[#C9A227] shrink-0" />
              ) : (
                <Bot className="h-4 w-4 text-[#C9A227] shrink-0" />
              )}
              <span>
                {syncingAuto
                  ? 'Đang tự săn ảnh theo lô...'
                  : `🤖 Tự động tìm & tải ảnh toàn bộ (còn ${missingCount} VĐV thiếu)`}
              </span>
            </button>

            <button
              type="button"
              disabled={syncingAuto || auditingClean}
              onClick={() => void handleAuditCleanBadAvatars()}
              data-testid="admin-avatars-audit-clean-btn"
              className="inline-flex min-h-[46px] items-center justify-center gap-2 rounded-2xl border border-amber-300 bg-amber-50 px-4 text-xs sm:text-sm font-extrabold text-amber-950 hover:bg-amber-100 disabled:opacity-60 transition"
            >
              {auditingClean ? (
                <Loader2 className="h-4 w-4 animate-spin text-amber-700 shrink-0" />
              ) : (
                <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0" />
              )}
              <span>
                {auditingClean
                  ? 'Đang kiểm duyệt ảnh...'
                  : '🧹 Quét & gỡ ảnh minh họa/banner lỗi'}
              </span>
            </button>

            {syncingAuto && (
              <button
                type="button"
                onClick={() => {
                  stopScanRef.current = true;
                }}
                className="inline-flex min-h-[46px] items-center justify-center gap-1.5 rounded-2xl border border-rose-200 bg-rose-50 px-4 text-xs font-extrabold text-[#C81E3A] hover:bg-rose-100 shrink-0"
              >
                <Square className="h-3.5 w-3.5 fill-current" />
                <span>⏹ Dừng lại</span>
              </button>
            )}
          </div>
        </div>

        {/* Live Progress & Newly Fetched Strip */}
        {scanProgress && (
          <div
            data-testid="admin-avatars-live-progress"
            className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-3 space-y-2.5 min-w-0 overflow-hidden"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-extrabold text-emerald-950 tabular-nums">
              <span>
                Đã tìm thấy: {scanProgress.updated} • Chưa có nguồn: {scanProgress.notFound} • Còn
                thiếu: {scanProgress.remaining}
              </span>
              <span>{progressPct}%</span>
            </div>

            <div className="h-2 w-full rounded-full bg-emerald-200/80 overflow-hidden">
              <div
                className="h-full rounded-full bg-[#165B43] transition-all duration-300"
                style={{ width: `${progressPct}%` }}
              />
            </div>

            {syncingAuto && scanProgress.currentNames.length > 0 && (
              <p className="text-[11px] font-semibold text-emerald-800 whitespace-normal break-words">
                Đang quét lô gần nhất: {scanProgress.currentNames.join(', ')}
              </p>
            )}

            {scanProgress.recentItems.length > 0 && (
              <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
                {scanProgress.recentItems.map((it) => (
                  <div
                    key={it.pro_player_id}
                    className="flex shrink-0 items-center gap-2 rounded-xl bg-white border border-emerald-200/80 px-2.5 py-1.5 shadow-xs"
                  >
                    <ProPlayerAvatar
                      name={it.canonical_name}
                      avatarUrl={it.avatar_url ?? null}
                      size="sm"
                    />
                    <div className="min-w-0 max-w-[120px]">
                      <p className="text-[11px] font-extrabold text-slate-900 truncate">
                        {it.canonical_name}
                      </p>
                      <p className="text-[10px] font-bold text-emerald-700 truncate">
                        {getAvatarSourceLabel(it.avatar_source) || 'Tự động'}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Search + Filter Pills */}
        <div className="relative">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
          <input
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            data-testid="admin-avatars-search-input"
            placeholder="Tìm tên VĐV hoặc alias..."
            className="w-full min-h-[44px] rounded-2xl border border-slate-200 bg-slate-50 pl-10 pr-4 text-base sm:text-sm font-medium text-slate-900 focus:border-[#0F3D2E] focus:bg-white focus:outline-none"
          />
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
          {FILTER_PILLS.map((pill) => {
            const active = filter === pill.key;
            return (
              <button
                key={pill.key}
                type="button"
                data-testid={`admin-avatars-filter-${pill.key}`}
                onClick={() => setFilter(pill.key)}
                className={cn(
                  'min-h-[40px] shrink-0 rounded-full px-3.5 text-xs font-extrabold border transition',
                  active
                    ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100',
                )}
              >
                {pill.label}
              </button>
            );
          })}
          <span className="ml-auto shrink-0 text-[11px] font-bold text-slate-400 tabular-nums pl-2">
            Hiển thị {items.length}/{total}
          </span>
        </div>
      </div>

      {/* Feedback Banner */}
      {banner && (
        <div
          className={cn(
            'rounded-2xl border px-4 py-3 text-xs font-bold flex items-start justify-between gap-2 min-w-0 overflow-hidden',
            banner.ok
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-rose-200 bg-rose-50 text-[#C81E3A]',
          )}
        >
          <div className="flex items-start gap-2 min-w-0">
            {banner.ok ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="h-4 w-4 text-[#C81E3A] shrink-0 mt-0.5" />
            )}
            <span className="whitespace-normal break-words leading-relaxed">{banner.message}</span>
          </div>
          <button
            type="button"
            aria-label="Đóng"
            onClick={() => setBanner(null)}
            className="p-1 opacity-70 hover:opacity-100 shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* List */}
      {loading ? (
        <div className="rounded-3xl bg-white border border-slate-200 p-8 flex items-center justify-center gap-2 text-xs font-bold text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin text-[#0F3D2E]" />
          <span>Đang tải danh bạ VĐV...</span>
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-3xl bg-white border border-slate-200 p-8 text-center text-xs font-semibold text-slate-500">
          Không có VĐV nào khớp bộ lọc hiện tại.
        </div>
      ) : (
        <div className="space-y-2.5">
          {items.map((player) => {
            const isBusy = busyPlayerId === player.id;
            const isCycling = cyclingPlayerId === player.id;
            const srcLabel = getAvatarSourceLabel(player.avatar_source);
            const candidatesCount = Array.isArray(player.avatar_candidates)
              ? player.avatar_candidates.filter((c) => !c.rejected).length
              : 0;

            return (
              <div
                key={player.id}
                data-testid={`admin-pro-player-row-${player.id}`}
                className="rounded-3xl bg-white border border-slate-200/90 p-3.5 sm:p-4 shadow-xs flex flex-col gap-3 min-w-0 overflow-hidden"
              >
                <div className="flex items-start sm:items-center justify-between gap-3 min-w-0">
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <ProPlayerAvatar
                      name={player.canonical_name}
                      avatarUrl={player.avatar_url}
                      countryCode={player.country_code}
                      size="md"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-sm font-extrabold text-slate-900 break-words">
                          {player.canonical_name}
                        </span>
                        {player.best_rank !== null && (
                          <span className="rounded-full bg-[#ECFDF5] border border-[#0F3D2E]/20 px-2 py-0.5 text-[10.5px] font-extrabold text-[#0F3D2E] tabular-nums">
                            Cao nhất #{player.best_rank}
                          </span>
                        )}
                        {srcLabel && player.avatar_url && (
                          <span className="rounded-full bg-slate-100 border border-slate-200 px-2 py-0.5 text-[10.5px] font-bold text-slate-700">
                            {srcLabel}
                          </span>
                        )}
                        {!player.avatar_url && player.avatar_discovery_status === 'not_found' && (
                          <span className="rounded-full bg-amber-50 border border-amber-200 px-2 py-0.5 text-[10.5px] font-bold text-amber-800">
                            Chưa có nguồn
                          </span>
                        )}
                        {player.vn_province_code && (
                          <span className="rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[10.5px] font-bold text-emerald-800">
                            📍 {getVietnamProvinceByCode(player.vn_province_code)?.name ?? player.vn_province_code}
                          </span>
                        )}
                      </div>

                      <p className="mt-0.5 text-[11.5px] text-slate-500 whitespace-normal break-words">
                        {player.top_source_name || 'Chưa xếp hạng'}
                        {player.top_club_or_region ? ` • ${player.top_club_or_region}` : ''} •{' '}
                        {player.appearances_count} bảng
                        {candidatesCount > 1 ? ` • ${candidatesCount} ứng viên` : ''}
                      </p>

                      {player.aliases && player.aliases.length > 1 && (
                        <p className="mt-0.5 text-[10.5px] font-medium text-slate-400 break-words">
                          Alias: {player.aliases.join(', ')}
                        </p>
                      )}
                    </div>
                  </div>
                </div>

                {/* Primary Zero-Touch Actions + Compact Manual Dropdown */}
                <div className="flex flex-wrap items-center gap-2">
                  {player.avatar_url ? (
                    <button
                      type="button"
                      disabled={isBusy || isCycling || player.avatar_locked}
                      data-testid={`admin-avatar-cycle-btn-${player.id}`}
                      onClick={() => void handleCycleAvatar(player)}
                      title={
                        player.avatar_locked
                          ? 'Mở khóa ảnh trước khi đổi ảnh khác'
                          : 'Chuyển sang ứng viên ảnh khác'
                      }
                      className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl bg-[#0F3D2E] px-3 text-xs font-extrabold text-white hover:bg-[#165B43] disabled:opacity-50 transition"
                    >
                      {isCycling ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-[#C9A227]" />
                      ) : (
                        <RefreshCw className="h-3.5 w-3.5 text-[#C9A227]" />
                      )}
                      <span>🔄 Đổi ảnh khác</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={isBusy || isCycling || player.avatar_locked}
                      data-testid={`admin-avatar-discover-one-btn-${player.id}`}
                      onClick={() => void handleDiscoverSingle(player)}
                      className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl bg-[#0F3D2E] px-3 text-xs font-extrabold text-white hover:bg-[#165B43] disabled:opacity-50 transition"
                    >
                      {isBusy ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-[#C9A227]" />
                      ) : (
                        <Bot className="h-3.5 w-3.5 text-[#C9A227]" />
                      )}
                      <span>🤖 Tìm ảnh</span>
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={isBusy || isCycling}
                    onClick={() => void handleToggleLock(player)}
                    title={
                      player.avatar_locked
                        ? 'Ảnh đang khóa (Cron không ghi đè)'
                        : 'Chưa khóa ảnh'
                    }
                    className={cn(
                      'inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-3 text-xs font-extrabold border transition',
                      player.avatar_locked
                        ? 'bg-amber-50 border-amber-200 text-amber-900'
                        : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100',
                    )}
                  >
                    {player.avatar_locked ? (
                      <>
                        <Lock className="h-3.5 w-3.5" />
                        <span>🔒 Khóa ảnh</span>
                      </>
                    ) : (
                      <>
                        <LockOpen className="h-3.5 w-3.5" />
                        <span>Mở khóa</span>
                      </>
                    )}
                  </button>

                  <details className="group">
                    <summary className="list-none cursor-pointer inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50 select-none">
                      <span>Thủ công</span>
                      <ChevronDown className="h-3.5 w-3.5 transition group-open:rotate-180" />
                    </summary>
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        disabled={isBusy}
                        data-testid={`admin-avatar-upload-btn-${player.id}`}
                        onClick={() => triggerUploadForPlayer(player)}
                        className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-extrabold text-slate-800 hover:bg-slate-100 disabled:opacity-60 transition"
                      >
                        <Upload className="h-3.5 w-3.5 text-[#0F3D2E]" />
                        <span>Tải ảnh lên</span>
                      </button>

                      <button
                        type="button"
                        disabled={isBusy}
                        data-testid={`admin-avatar-url-btn-${player.id}`}
                        onClick={() => {
                          setUrlTarget(player);
                          setUrlInput(player.avatar_url || '');
                        }}
                        className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-extrabold text-slate-700 hover:bg-slate-50 transition"
                      >
                        <Link2 className="h-3.5 w-3.5 text-[#165B43]" />
                        <span>Dán link</span>
                      </button>

                      <button
                        type="button"
                        disabled={isBusy}
                        data-testid={`admin-avatar-alias-btn-${player.id}`}
                        onClick={() => {
                          setAliasTarget(player);
                          setAliasInput((player.aliases ?? [player.name_normalized]).join(', '));
                        }}
                        className="inline-flex min-h-[38px] items-center justify-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-xs font-bold text-slate-700 hover:bg-slate-100 transition"
                      >
                        <Tag className="h-3.5 w-3.5 text-slate-500" />
                        <span>Aliases</span>
                      </button>

                      {player.country_code === 'VN' && (
                        <select
                          aria-label={`Tỉnh/Thành của ${player.canonical_name}`}
                          disabled={isBusy}
                          value={player.vn_province_code ?? ''}
                          onChange={(e) => void handleUpdateProvince(player, e.target.value)}
                          className="min-h-[38px] rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-bold text-slate-700"
                        >
                          <option value="">📍 Chọn tỉnh VN</option>
                          {VN_PROVINCES_34.map((p) => (
                            <option key={p.code} value={p.code}>
                              {p.name}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                  </details>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Paste URL Modal */}
      {urlTarget && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/55 p-0 sm:p-4"
          onClick={() => setUrlTarget(null)}
        >
          <div
            className="w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl bg-white p-5 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-base font-extrabold text-[#0F3D2E] truncate">
                🔗 Dán link ảnh — {urlTarget.canonical_name}
              </h4>
              <button
                type="button"
                onClick={() => setUrlTarget(null)}
                className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-slate-100 text-slate-600"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex items-center gap-3">
              <ProPlayerAvatar
                name={urlTarget.canonical_name}
                avatarUrl={urlInput.trim() || urlTarget.avatar_url}
                countryCode={urlTarget.country_code}
                size="podium2"
              />
              <div className="flex-1 min-w-0">
                <label className="block text-[11px] font-bold text-slate-500 mb-1">
                  Link ảnh HTTPS công khai
                </label>
                <input
                  type="url"
                  value={urlInput}
                  onChange={(e) => setUrlInput(e.target.value)}
                  placeholder="https://..."
                  className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-base sm:text-sm font-medium text-slate-900"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setUrlTarget(null)}
                className="min-h-[42px] rounded-xl border border-slate-200 px-4 text-xs font-bold text-slate-600"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={savingUrl || !urlInput.trim()}
                onClick={() => void handleSaveUrl()}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-[#0F3D2E] px-4 text-xs font-extrabold text-white hover:bg-[#165B43] disabled:opacity-50"
              >
                {savingUrl && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>Kéo về PickGo &amp; Lưu</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Aliases Modal */}
      {aliasTarget && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/55 p-0 sm:p-4"
          onClick={() => setAliasTarget(null)}
        >
          <div
            className="w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl bg-white p-5 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-base font-extrabold text-[#0F3D2E] truncate">
                🏷️ Biến thể tên (Aliases) — {aliasTarget.canonical_name}
              </h4>
              <button
                type="button"
                onClick={() => setAliasTarget(null)}
                className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-slate-100 text-slate-600"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-500 mb-1">
                Phân cách bằng dấu phẩy (vd: Phuc Huynh, Huynh Thien Phuc)
              </label>
              <textarea
                rows={3}
                value={aliasInput}
                onChange={(e) => setAliasInput(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 p-3 text-base sm:text-sm font-medium text-slate-900"
              />
            </div>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setAliasTarget(null)}
                className="min-h-[42px] rounded-xl border border-slate-200 px-4 text-xs font-bold text-slate-600"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={savingAlias}
                onClick={() => void handleSaveAliases()}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-[#0F3D2E] px-4 text-xs font-extrabold text-white hover:bg-[#165B43] disabled:opacity-50"
              >
                {savingAlias && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>Lưu &amp; Gộp BXH</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
