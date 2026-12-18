'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ImagePlus,
  Link2,
  Loader2,
  Lock,
  LockOpen,
  Search,
  Sparkles,
  Tag,
  Upload,
  X,
} from 'lucide-react';
import { cropAndCompressProPlayerAvatar } from '@/lib/image-compress';
import { createClient } from '@/lib/supabase/client';
import { ProPlayerAvatar } from '@/components/rankings/ProPlayerAvatar';
import { cn } from '@/lib/utils';
import type {
  AdminProPlayersPage,
  AvatarSyncResult,
  ExternalProPlayerAdminRow,
} from '@/lib/external-rankings/types';

type PlayerFilter = 'missing' | 'all' | 'vietnam' | 'asia' | 'world';

const FILTER_PILLS: Array<{ key: PlayerFilter; label: string }> = [
  { key: 'missing', label: 'Thiếu ảnh (Top 50)' },
  { key: 'all', label: 'Tất cả' },
  { key: 'vietnam', label: '🇻🇳 Việt Nam' },
  { key: 'asia', label: '🌏 Châu Á' },
  { key: 'world', label: '🌐 Thế giới' },
];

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

  const [syncingAuto, setSyncingAuto] = useState(false);
  const [scanProgress, setScanProgress] = useState<{
    processed: number;
    total: number;
    updated: number;
  } | null>(null);
  const stopScanRef = useRef(false);
  const [busyPlayerId, setBusyPlayerId] = useState<string | null>(null);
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

    let cursor = 0;
    let totalProcessed = 0;
    let totalUpdated = 0;
    let totalSkipped = 0;
    let totalFailed = 0;
    let totalCandidates = 0;

    try {
      while (!stopScanRef.current) {
        const res = await fetch('/api/admin/rankings/avatars/sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            batch_size: 12,
            max_rank: 50,
            region_scope: filter === 'vietnam' || filter === 'asia' || filter === 'world' ? filter : 'all',
            cursor_offset: cursor,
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

        totalProcessed += json.processed ?? 0;
        totalUpdated += json.updated ?? 0;
        totalSkipped += json.skipped ?? 0;
        totalFailed += json.failed ?? 0;
        totalCandidates = json.total_candidates ?? totalCandidates;

        setScanProgress({
          processed: totalProcessed,
          total: Math.max(totalCandidates, totalProcessed),
          updated: totalUpdated,
        });

        if (!json.has_more || (json.processed ?? 0) === 0) {
          break;
        }
        cursor = json.next_cursor_offset ?? cursor + 12;
      }

      setBanner({
        ok: true,
        message: `${stopScanRef.current ? 'Đã dừng giữa chừng — ' : ''}Quét Top 50 hoàn tất ${totalProcessed} VĐV: cập nhật ${totalUpdated}, bỏ qua ${totalSkipped} (chưa có link hồ sơ), lỗi ${totalFailed}.`,
      });
      await loadPlayers();
    } catch {
      setBanner({ ok: false, message: 'Lỗi mạng khi quét ảnh tự động theo lô.' });
    } finally {
      setSyncingAuto(false);
      setScanProgress(null);
      stopScanRef.current = false;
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
          message: `Đã mirror ảnh về Storage PickGo & khóa ảnh cho ${urlTarget.canonical_name}.`,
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
      <div className="rounded-3xl bg-white border border-slate-200/90 p-4 sm:p-5 shadow-xs space-y-3.5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-base sm:text-lg font-extrabold text-[#0F3D2E] flex items-center gap-2">
              <ImagePlus className="h-5 w-5 text-[#C9A227]" />
              <span>Danh bạ Ảnh VĐV Chuyên Nghiệp</span>
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 leading-relaxed">
              Ảnh được chuẩn hóa WebP và lưu trên Storage PickGo. Các kỳ đồng bộ BXH sau sẽ tự kế
              thừa ảnh (khóa cứng nếu bật Khóa ảnh).
            </p>
          </div>

          <div className="flex items-center gap-2 text-xs font-extrabold">
            <span className="rounded-full bg-emerald-50 border border-emerald-200 px-3 py-1 text-emerald-800 tabular-nums">
              Đã có: {withAvatarCount}
            </span>
            <span className="rounded-full bg-amber-50 border border-amber-200 px-3 py-1 text-amber-800 tabular-nums">
              Thiếu ảnh: {missingCount}
            </span>
          </div>
        </div>

        {/* Auto-Scan + Search */}
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={syncingAuto}
            onClick={() => void handleAutoScan()}
            data-testid="admin-avatars-auto-scan-btn"
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-2xl bg-[#0F3D2E] px-4 text-xs sm:text-sm font-extrabold text-white hover:bg-[#165B43] disabled:opacity-60 transition"
          >
            {syncingAuto ? (
              <Loader2 className="h-4 w-4 animate-spin text-[#C9A227]" />
            ) : (
              <Sparkles className="h-4 w-4 text-[#C9A227]" />
            )}
            <span>
              {syncingAuto && scanProgress
                ? `Đang quét ảnh Top 50: ${scanProgress.processed}/${scanProgress.total}...`
                : '✨ Tự động quét ảnh Top 50'}
            </span>
          </button>

          {syncingAuto && (
            <button
              type="button"
              onClick={() => {
                stopScanRef.current = true;
              }}
              className="inline-flex min-h-[44px] items-center justify-center rounded-2xl border border-rose-200 bg-rose-50 px-3.5 text-xs font-extrabold text-[#C81E3A] hover:bg-rose-100"
            >
              Dừng
            </button>
          )}

          <div className="relative flex-1 min-w-[220px]">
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
        </div>

        {/* Filter Pills */}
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
            'rounded-2xl border px-4 py-3 text-xs font-bold flex items-center justify-between gap-2',
            banner.ok
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-rose-200 bg-rose-50 text-[#C81E3A]',
          )}
        >
          <div className="flex items-center gap-2 min-w-0">
            {banner.ok ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
            ) : (
              <AlertTriangle className="h-4 w-4 text-[#C81E3A] shrink-0" />
            )}
            <span>{banner.message}</span>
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
            return (
              <div
                key={player.id}
                data-testid={`admin-pro-player-row-${player.id}`}
                className="rounded-3xl bg-white border border-slate-200/90 p-3.5 sm:p-4 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <ProPlayerAvatar
                    name={player.canonical_name}
                    avatarUrl={player.avatar_url}
                    countryCode={player.country_code}
                    size="md"
                  />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-sm font-extrabold text-slate-900 truncate">
                        {player.canonical_name}
                      </span>
                      {player.best_rank !== null && (
                        <span className="rounded-full bg-[#ECFDF5] border border-[#0F3D2E]/20 px-2 py-0.5 text-[10.5px] font-extrabold text-[#0F3D2E] tabular-nums">
                          Cao nhất #{player.best_rank}
                        </span>
                      )}
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleToggleLock(player)}
                        title={
                          player.avatar_locked
                            ? 'Ảnh đang khóa (Cron không ghi đè)'
                            : 'Chưa khóa ảnh'
                        }
                        className={cn(
                          'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-bold border transition',
                          player.avatar_locked
                            ? 'bg-amber-50 border-amber-200 text-amber-900'
                            : 'bg-slate-50 border-slate-200 text-slate-500 hover:bg-slate-100',
                        )}
                      >
                        {player.avatar_locked ? (
                          <>
                            <Lock className="h-3 w-3" />
                            <span>Khóa ảnh</span>
                          </>
                        ) : (
                          <>
                            <LockOpen className="h-3 w-3" />
                            <span>Tự động</span>
                          </>
                        )}
                      </button>
                    </div>

                    <p className="mt-0.5 text-[11.5px] text-slate-500 truncate">
                      {player.top_source_name || 'Chưa xếp hạng'}
                      {player.top_club_or_region ? ` • ${player.top_club_or_region}` : ''} •{' '}
                      {player.appearances_count} bảng
                    </p>

                    {player.aliases && player.aliases.length > 1 && (
                      <p className="mt-0.5 text-[10.5px] font-medium text-slate-400 truncate">
                        Alias: {player.aliases.join(', ')}
                      </p>
                    )}
                  </div>
                </div>

                {/* Action buttons */}
                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={isBusy}
                    data-testid={`admin-avatar-upload-btn-${player.id}`}
                    onClick={() => triggerUploadForPlayer(player)}
                    className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl bg-[#0F3D2E] px-3 text-xs font-extrabold text-white hover:bg-[#165B43] disabled:opacity-60 transition"
                  >
                    {isBusy ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Upload className="h-3.5 w-3.5 text-[#C9A227]" />
                    )}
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
                    className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-extrabold text-slate-700 hover:bg-slate-50 transition"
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
                    className="inline-flex min-h-[40px] items-center justify-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-xs font-bold text-slate-700 hover:bg-slate-100 transition"
                  >
                    <Tag className="h-3.5 w-3.5 text-slate-500" />
                    <span>Aliases</span>
                  </button>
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
