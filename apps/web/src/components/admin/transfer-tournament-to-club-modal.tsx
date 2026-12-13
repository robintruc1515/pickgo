'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Crown,
  Ghost,
  Link2,
  Loader2,
  MapPin,
  Search,
  Shield,
  ShieldAlert,
  Trophy,
  Users,
  X,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { resolveMediaUrl } from '@/lib/media/storage-adapter';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn, STATUS_LABELS } from '@/lib/utils';

export interface TransferTournamentTarget {
  id: string;
  name: string;
  slug?: string | null;
  status?: string | null;
  club_id?: string | null;
  club_name?: string | null;
}

export interface TransferInspectSnapshot {
  tournament_id: string;
  name: string;
  slug: string;
  status: string;
  start_date: string | null;
  start_at: string | null;
  current_club_id: string | null;
  current_club_name: string | null;
  current_club_slug: string | null;
  organizer_type: string | null;
  organizer_name: string | null;
  events_count: number;
  matches_count: number;
  confirmed_matches_count: number;
  unique_players_count: number;
  ghost_players_count: number;
}

export interface TransferClubCandidate {
  id: string;
  name: string;
  slug: string;
  logo_url: string | null;
  plan: string;
  member_count: number;
  tournament_count: number;
  region?: string | null;
  location_label?: string | null;
}

export interface GhostMergeSuggestion {
  ghost_player_id: string;
  ghost_name: string;
  team_name: string | null;
  confirmed_matches: number;
  target_user_id: string;
  target_display_name: string;
  target_avatar_url: string | null;
  target_club_role: string | null;
  already_in_tournament: boolean;
  club_name: string | null;
}

export interface TransferTournamentResult {
  tournament_id: string;
  tournament_name: string;
  old_club_id: string | null;
  new_club_id: string;
  new_club_name: string;
  new_club_slug: string | null;
  synced_players_count: number;
  synced_child_tables: string[];
  auto_merged_count?: number;
  titles_granted_count?: number;
  attribution_synced_count?: number;
  leaderboard_entries_count?: number;
  ghost_merge_suggestions?: GhostMergeSuggestion[];
}

export interface TransferTournamentToClubModalProps {
  open: boolean;
  target: TransferTournamentTarget | null;
  initialResult?: TransferTournamentResult | null;
  onClose: () => void;
  onTransferred: (result: TransferTournamentResult) => void;
  onSuggestionsMerged?: () => void;
}

const REASON_PRESETS = [
  'CLB mới thành lập sau giải',
  'Gom giải về đúng CLB chủ quản',
];

function mapTransferErrorVN(raw: string): string {
  if (raw.includes('FORBIDDEN_PLATFORM_ADMIN_ONLY')) {
    return 'Chỉ Super Admin mới có quyền chuyển giải đấu vào CLB.';
  }
  if (raw.includes('TARGET_CLUB_NOT_FOUND_OR_ARCHIVED')) {
    return 'CLB đích không tồn tại hoặc đã bị lưu trữ.';
  }
  if (raw.includes('TOURNAMENT_ALREADY_IN_TARGET_CLUB')) {
    return 'Giải đấu đã thuộc CLB này rồi.';
  }
  if (raw.includes('TARGET_CLUB_SLUG_CONFLICT')) {
    return 'CLB đích đã có giải đấu khác sử dụng trùng slug.';
  }
  if (raw.includes('TOURNAMENT_NOT_FOUND')) {
    return 'Không tìm thấy giải đấu cần chuyển.';
  }
  return raw || 'Không thể chuyển giải đấu vào CLB. Vui lòng thử lại.';
}

export function TransferTournamentToClubModal({
  open,
  target,
  initialResult = null,
  onClose,
  onTransferred,
  onSuggestionsMerged,
}: TransferTournamentToClubModalProps) {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const [inspecting, setInspecting] = useState(false);
  const [inspect, setInspect] = useState<TransferInspectSnapshot | null>(null);
  const [clubs, setClubs] = useState<TransferClubCandidate[]>([]);
  const [loadingClubs, setLoadingClubs] = useState(false);
  const [search, setSearch] = useState('');
  const [selectedClubId, setSelectedClubId] = useState<string>('');
  const [syncPlayers, setSyncPlayers] = useState(true);
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [completedResult, setCompletedResult] = useState<TransferTournamentResult | null>(null);
  const [suggestions, setSuggestions] = useState<GhostMergeSuggestion[]>([]);
  const [selectedSuggestionIds, setSelectedSuggestionIds] = useState<Set<string>>(new Set());
  const [mergedGhostIds, setMergedGhostIds] = useState<Set<string>>(new Set());
  const [mergingId, setMergingId] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !target) return;
    let active = true;

    if (initialResult) {
      const list = Array.isArray(initialResult.ghost_merge_suggestions)
        ? initialResult.ghost_merge_suggestions
        : [];
      setCompletedResult(initialResult);
      setSuggestions(list);
      setSelectedSuggestionIds(
        new Set(list.filter((s) => !s.already_in_tournament).map((s) => s.ghost_player_id)),
      );
      setMergedGhostIds(new Set());
      setErrorMsg(null);
      setInspecting(false);
      setLoadingClubs(false);
      return;
    }

    setCompletedResult(null);
    setSuggestions([]);
    setSelectedSuggestionIds(new Set());
    setMergedGhostIds(new Set());
    setInspect(null);
    setSearch('');
    setSelectedClubId('');
    setSyncPlayers(true);
    setReason('');
    setErrorMsg(null);
    setInspecting(true);
    setLoadingClubs(true);

    const runLoad = async () => {
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const rpcClient = supabase as any;
        const [inspectRes, clubsRpcRes, clubMetaRes] = await Promise.all([
          rpcClient.rpc('admin_inspect_tournament_transfer', {
            p_tournament_id: target.id,
          }),
          rpcClient.rpc('admin_list_clubs', {
            p_search: null,
            p_plan: 'all',
            p_limit: 100,
            p_offset: 0,
          }),
          supabase
            .from('clubs')
            .select('id, region, location_label')
            .is('deleted_at', null)
            .neq('status', 'archived')
            .limit(200),
        ]);

        if (!active) return;

        if (inspectRes.error) {
          setErrorMsg(mapTransferErrorVN(inspectRes.error.message ?? ''));
        } else if (inspectRes.data) {
          setInspect(inspectRes.data as TransferInspectSnapshot);
        }

        const metaMap = new Map<
          string,
          { region?: string | null; location_label?: string | null }
        >();
        for (const m of (clubMetaRes.data ?? []) as Array<{
          id: string;
          region?: string | null;
          location_label?: string | null;
        }>) {
          metaMap.set(m.id, m);
        }

        if (clubsRpcRes.error) {
          setErrorMsg((prev) => prev || mapTransferErrorVN(clubsRpcRes.error.message ?? ''));
          setClubs([]);
        } else {
          const payload = clubsRpcRes.data as { items?: TransferClubCandidate[] } | null;
          const items = Array.isArray(payload?.items) ? payload.items : [];
          setClubs(
            items.map((c) => {
              const meta = metaMap.get(c.id);
              return {
                ...c,
                region: meta?.region ?? c.region ?? null,
                location_label: meta?.location_label ?? c.location_label ?? null,
              };
            }),
          );
        }
      } catch (err) {
        if (active) {
          setErrorMsg(err instanceof Error ? err.message : 'Lỗi tải dữ liệu chuyển giải.');
        }
      } finally {
        if (active) {
          setInspecting(false);
          setLoadingClubs(false);
        }
      }
    };

    void runLoad();
    return () => {
      active = false;
    };
  }, [open, target, initialResult, supabase]);

  const currentClubId = inspect?.current_club_id ?? target?.club_id ?? null;

  const filteredClubs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return clubs.filter((c) => {
      if (!q) return true;
      const hay = [c.name, c.slug, c.region ?? '', c.location_label ?? '']
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [clubs, search]);

  const selectedClub = useMemo(
    () => clubs.find((c) => c.id === selectedClubId) ?? null,
    [clubs, selectedClubId],
  );

  if (!open || !target) return null;

  const handleConfirm = async () => {
    if (!selectedClubId || selectedClubId === currentClubId) return;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase as any).rpc(
        'admin_transfer_tournament_to_club',
        {
          p_tournament_id: target.id,
          p_target_club_id: selectedClubId,
          p_sync_club_players: syncPlayers,
          p_reason: reason.trim() || null,
        },
      );
      if (error) {
        setErrorMsg(mapTransferErrorVN(error.message ?? ''));
        return;
      }
      if (data) {
        const res = data as TransferTournamentResult;
        const nextSuggestions = Array.isArray(res.ghost_merge_suggestions)
          ? res.ghost_merge_suggestions
          : [];
        if (nextSuggestions.length > 0) {
          setCompletedResult(res);
          setSuggestions(nextSuggestions);
          setSelectedSuggestionIds(
            new Set(
              nextSuggestions.filter((s) => !s.already_in_tournament).map((s) => s.ghost_player_id),
            ),
          );
          setMergedGhostIds(new Set());
          onSuggestionsMerged?.();
          router.refresh();
        } else {
          onTransferred(res);
        }
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Lỗi chuyển giải đấu.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleLinkSingleSuggestion = async (item: GhostMergeSuggestion) => {
    setMergingId(item.ghost_player_id);
    setErrorMsg(null);
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { error } = await (supabase as any).rpc('admin_link_ghost_to_user', {
        p_ghost_player_id: item.ghost_player_id,
        p_target_user_id: item.target_user_id,
        p_reason: 'Nối VĐV giải đấu theo gợi ý sau chuyển giải vào CLB',
      });
      if (error) {
        setErrorMsg(error.message || 'Không nối được hồ sơ VĐV.');
        return;
      }
      setMergedGhostIds((prev) => new Set([...prev, item.ghost_player_id]));
      setSelectedSuggestionIds((prev) => {
        const next = new Set(prev);
        next.delete(item.ghost_player_id);
        return next;
      });
      if (completedResult) {
        // Re-run resync silently so titles/frames/leaderboard update for linked player
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await (supabase as any).rpc('admin_resync_tournament_member_stats', {
          p_tournament_id: completedResult.tournament_id,
        });
      }
      onSuggestionsMerged?.();
      router.refresh();
    } finally {
      setMergingId(null);
    }
  };

  const handleLinkSelectedSuggestions = async () => {
    const queue = suggestions.filter(
      (s) =>
        selectedSuggestionIds.has(s.ghost_player_id) && !mergedGhostIds.has(s.ghost_player_id),
    );
    for (const item of queue) {
      await handleLinkSingleSuggestion(item);
    }
  };

  const displayStatus = inspect?.status ?? target.status ?? 'draft';
  const isReassign = Boolean(currentClubId);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-xs p-0 sm:p-4"
      onClick={() => {
        if (!submitting) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        data-testid="transfer-tournament-modal"
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[94dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 bg-gradient-to-r from-[#0F3D2E] to-[#165B43] px-5 py-4 text-white">
          <div className="min-w-0">
            <p className="text-[11px] font-extrabold uppercase tracking-wider text-[#FDE68A] flex items-center gap-1.5">
              <Shield className="w-3.5 h-3.5 text-[#C9A227]" />
              <span>
                {isReassign ? 'Super Admin • Đổi CLB chủ quản' : 'Super Admin • Chuyển giải vào CLB'}
              </span>
            </p>
            <h3 className="truncate text-base sm:text-lg font-extrabold mt-0.5">
              {inspect?.name ?? target.name}
            </h3>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label="Đóng chuyển giải"
            className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto px-4 sm:px-5 py-4 space-y-4">
          {completedResult ? (
            <div data-testid="ghost-merge-suggestions-card" className="space-y-3.5">
              <div className="rounded-2xl border border-emerald-200 bg-[#ECFDF5] p-3.5 space-y-1.5">
                <p className="text-sm font-extrabold text-[#0F3D2E] flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 text-[#0F3D2E] shrink-0" />
                  <span>Đã đồng bộ giải vào CLB {completedResult.new_club_name}</span>
                </p>
                <p className="text-xs text-slate-700 tabular-nums">
                  Đồng bộ {completedResult.synced_players_count} VĐV •{' '}
                  {completedResult.auto_merged_count ?? 0} tự nối theo SĐT •{' '}
                  +{completedResult.titles_granted_count ?? 0} danh hiệu
                </p>
              </div>

              <div className="space-y-2">
                <p className="text-xs font-extrabold text-[#0F172A] flex items-center gap-1.5">
                  <Link2 className="w-4 h-4 text-[#C9A227] shrink-0" />
                  <span>🔗 Gợi ý nối VĐV của giải vào tài khoản thành viên CLB</span>
                </p>
                <p className="text-[11px] text-slate-500">
                  Hệ thống chỉ tự nối theo trùng SĐT. Các hồ sơ trùng tên bên dưới cần bạn duyệt để tránh nối nhầm 2 người trùng tên.
                </p>

                <div className="space-y-2">
                  {suggestions.map((s) => {
                    const isMerged = mergedGhostIds.has(s.ghost_player_id);
                    const isBusy = mergingId === s.ghost_player_id;
                    const checked = selectedSuggestionIds.has(s.ghost_player_id);
                    return (
                      <div
                        key={`${s.ghost_player_id}:${s.target_user_id}`}
                        className={cn(
                          'rounded-2xl border p-3 space-y-2',
                          isMerged
                            ? 'border-emerald-200 bg-emerald-50/50'
                            : s.already_in_tournament
                              ? 'border-amber-300 bg-amber-50/40'
                              : 'border-slate-200 bg-white',
                        )}
                      >
                        <div className="flex items-start gap-2.5">
                          <input
                            type="checkbox"
                            disabled={isMerged || isBusy}
                            checked={checked}
                            onChange={(e) => {
                              setSelectedSuggestionIds((prev) => {
                                const next = new Set(prev);
                                if (e.target.checked) next.add(s.ghost_player_id);
                                else next.delete(s.ghost_player_id);
                                return next;
                              });
                            }}
                            className="mt-1 h-4 w-4 accent-[#0F3D2E] shrink-0"
                          />
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5 text-xs">
                              <span className="inline-flex items-center gap-1 font-extrabold text-slate-900">
                                <Ghost className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                                {s.ghost_name}
                              </span>
                              <span className="text-slate-400">↔</span>
                              <span className="font-extrabold text-[#0F3D2E]">
                                {s.target_display_name}
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-600 tabular-nums">
                              {s.team_name ? `Đội ${s.team_name} • ` : ''}
                              {s.confirmed_matches} trận chính thức • {s.club_name || 'CLB'}
                            </p>
                            {s.already_in_tournament && (
                              <p className="inline-flex items-center gap-1 rounded-lg bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900">
                                <AlertTriangle className="w-3 h-3 shrink-0" />
                                Tài khoản này đã có VĐV khác thi đấu trong cùng giải — kiểm tra kỹ trước khi nối
                              </p>
                            )}
                          </div>
                          {isMerged ? (
                            <span className="inline-flex items-center gap-1 rounded-xl bg-emerald-100 px-2.5 py-1.5 text-[11px] font-extrabold text-[#0F3D2E] shrink-0">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              Đã nối
                            </span>
                          ) : (
                            <button
                              type="button"
                              disabled={Boolean(mergingId)}
                              data-testid={`merge-suggestion-btn-${s.ghost_player_id}`}
                              onClick={() => void handleLinkSingleSuggestion(s)}
                              className="min-h-[38px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] px-3 text-xs font-extrabold text-white shrink-0 disabled:opacity-50"
                            >
                              {isBusy ? 'Đang nối...' : '✓ Nối ngay'}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          ) : (
            <>
              {/* Tournament summary */}
              <div className="rounded-2xl border border-[#0F3D2E]/15 bg-[#ECFDF5]/60 p-3.5 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-1 text-[11px] font-extrabold text-[#0F3D2E] border border-[#0F3D2E]/15">
                    <Trophy className="w-3.5 h-3.5 text-[#C9A227]" />
                    <span>{STATUS_LABELS[displayStatus] ?? displayStatus}</span>
                  </span>
                  {currentClubId ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-1 text-[11px] font-bold text-amber-900">
                      🏟️ Hiện thuộc: {inspect?.current_club_name ?? target.club_name ?? 'CLB'}
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-1 text-[11px] font-bold text-amber-900">
                      🏷️ Giải độc lập
                    </span>
                  )}
                </div>

                {inspecting ? (
                  <div className="flex items-center gap-2 text-xs text-slate-600 py-1">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#0F3D2E]" />
                    <span>Đang kiểm tra dữ liệu nội dung, trận đấu và VĐV...</span>
                  </div>
                ) : inspect ? (
                  <div className="grid grid-cols-3 gap-2 pt-1 text-center tabular-nums">
                    <div className="rounded-xl bg-white px-2 py-2 border border-slate-100">
                      <p className="text-[11px] text-slate-500 font-semibold">Nội dung</p>
                      <p className="text-sm font-extrabold text-[#0F172A]">{inspect.events_count}</p>
                    </div>
                    <div className="rounded-xl bg-white px-2 py-2 border border-slate-100">
                      <p className="text-[11px] text-slate-500 font-semibold">Trận đấu</p>
                      <p className="text-sm font-extrabold text-[#0F172A]">
                        {inspect.matches_count}
                        <span className="text-[10px] font-semibold text-slate-500">
                          {' '}
                          ({inspect.confirmed_matches_count} xong)
                        </span>
                      </p>
                    </div>
                    <div className="rounded-xl bg-white px-2 py-2 border border-slate-100">
                      <p className="text-[11px] text-slate-500 font-semibold">VĐV / Ghost</p>
                      <p className="text-sm font-extrabold text-[#0F3D2E]">
                        {inspect.unique_players_count} VĐV • {inspect.ghost_players_count} Ghost
                      </p>
                    </div>
                  </div>
                ) : null}
              </div>

              {/* Target club selector */}
              <div className="space-y-2">
                <label className="block text-xs font-extrabold uppercase tracking-wide text-slate-700">
                  Chọn CLB đích đang hoạt động *
                </label>
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <Input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    data-testid="transfer-club-search"
                    placeholder="Tìm theo tên CLB hoặc khu vực..."
                    className="min-h-[44px] pl-9 text-base rounded-xl border-slate-200"
                  />
                </div>

                <div className="max-h-56 overflow-y-auto rounded-2xl border border-slate-200 divide-y divide-slate-100 bg-white">
                  {loadingClubs ? (
                    <div className="p-4 flex items-center justify-center gap-2 text-xs text-slate-500">
                      <Loader2 className="w-4 h-4 animate-spin text-[#0F3D2E]" />
                      <span>Đang tải danh sách CLB...</span>
                    </div>
                  ) : filteredClubs.length === 0 ? (
                    <p className="p-4 text-center text-xs text-slate-500">
                      Không tìm thấy CLB phù hợp.
                    </p>
                  ) : (
                    filteredClubs.map((club) => {
                      const isCurrent = club.id === currentClubId;
                      const isSelected = club.id === selectedClubId;
                      const logo = resolveMediaUrl(club.logo_url);
                      const regionText = club.location_label || club.region || '';

                      return (
                        <button
                          key={club.id}
                          type="button"
                          disabled={isCurrent || submitting}
                          data-testid={`transfer-club-option-${club.id}`}
                          onClick={() => setSelectedClubId(club.id)}
                          className={cn(
                            'w-full min-h-[56px] px-3 py-2.5 flex items-center gap-3 text-left transition-colors',
                            isCurrent
                              ? 'bg-slate-50 opacity-55 cursor-not-allowed'
                              : isSelected
                                ? 'bg-[#ECFDF5]'
                                : 'hover:bg-slate-50',
                          )}
                        >
                          <div className="w-10 h-10 rounded-xl border border-slate-200 bg-white overflow-hidden shrink-0 flex items-center justify-center">
                            {logo ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img
                                src={logo}
                                alt={club.name}
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <Building2 className="w-5 h-5 text-[#0F3D2E]" />
                            )}
                          </div>

                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-sm font-extrabold text-[#0F172A] truncate">
                                {club.name}
                              </span>
                              {club.plan === 'club_pro' && (
                                <span className="inline-flex items-center gap-0.5 rounded-full bg-[#C9A227]/20 px-1.5 py-0.5 text-[10px] font-extrabold text-[#8A6D0B]">
                                  <Crown className="w-2.5 h-2.5" />
                                  Pro
                                </span>
                              )}
                              {isCurrent && (
                                <span className="rounded-full bg-slate-200 px-2 py-0.5 text-[10px] font-bold text-slate-600">
                                  Hiện tại
                                </span>
                              )}
                            </div>
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500 mt-0.5 tabular-nums">
                              <span className="inline-flex items-center gap-1">
                                <Users className="w-3 h-3 text-[#0F3D2E]" />
                                {club.member_count} thành viên
                              </span>
                              {regionText && (
                                <span className="inline-flex items-center gap-0.5 truncate max-w-[160px]">
                                  <MapPin className="w-3 h-3 text-[#C9A227] shrink-0" />
                                  <span className="truncate">{regionText}</span>
                                </span>
                              )}
                            </div>
                          </div>

                          {isSelected && !isCurrent && (
                            <CheckCircle2 className="w-5 h-5 text-[#0F3D2E] shrink-0" />
                          )}
                        </button>
                      );
                    })
                  )}
                </div>
              </div>

              {/* Player directory sync toggle */}
              <label className="flex items-start gap-3 rounded-2xl border border-slate-200 bg-[#F8FAFC] p-3.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={syncPlayers}
                  onChange={(e) => setSyncPlayers(e.target.checked)}
                  data-testid="transfer-sync-players-toggle"
                  className="mt-0.5 h-5 w-5 accent-[#0F3D2E] shrink-0"
                />
                <div className="min-w-0 space-y-1">
                  <p className="text-sm font-extrabold text-[#0F172A]">
                    Đồng bộ VĐV &amp; Ghost của giải vào danh bạ CLB đích
                  </p>
                  <p className="text-[11px] leading-relaxed text-slate-500">
                    Thêm VĐV của giải vào danh bạ VĐV (<code className="font-mono">players</code>)
                    để dễ quản lý &amp; gộp hồ sơ;{' '}
                    <strong className="text-slate-700">KHÔNG tự cộng vào sĩ số thành viên CLB</strong>.
                  </p>
                </div>
              </label>

              {/* Optional reason + presets */}
              <div className="space-y-2">
                <label className="block text-xs font-extrabold uppercase tracking-wide text-slate-700">
                  Lý do chuyển giải (tùy chọn)
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {REASON_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setReason(preset)}
                      className={cn(
                        'min-h-[36px] rounded-full border px-3 py-1 text-xs font-bold transition-colors',
                        reason === preset
                          ? 'border-[#0F3D2E] bg-[#ECFDF5] text-[#0F3D2E]'
                          : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50',
                      )}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
                <Input
                  type="text"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  data-testid="transfer-reason-input"
                  placeholder="Ví dụ: CLB mới thành lập sau giải..."
                  className="min-h-[44px] text-base rounded-xl border-slate-200"
                />
              </div>
            </>
          )}

          {errorMsg && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-bold text-[#C81E3A] flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex w-full items-center gap-2 border-t border-slate-100 bg-white px-4 sm:px-5 py-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))]">
          {completedResult ? (
            <>
              {suggestions.some(
                (s) =>
                  selectedSuggestionIds.has(s.ghost_player_id) &&
                  !mergedGhostIds.has(s.ghost_player_id),
              ) && (
                <Button
                  type="button"
                  disabled={Boolean(mergingId)}
                  data-testid="merge-selected-suggestions-btn"
                  onClick={() => void handleLinkSelectedSuggestions()}
                  className="min-h-[48px] min-w-0 flex-1 whitespace-normal rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] px-3 text-center text-xs sm:text-sm font-extrabold leading-tight text-white"
                >
                  ✓ Nối tất cả đã chọn
                </Button>
              )}
              <Button
                type="button"
                variant="outline"
                disabled={Boolean(mergingId)}
                data-testid="finish-transfer-suggestions-btn"
                onClick={() => onTransferred(completedResult)}
                className="min-h-[48px] shrink-0 rounded-xl px-4 font-bold"
              >
                Hoàn tất &amp; đóng
              </Button>
            </>
          ) : (
            <>
              <Button
                type="button"
                variant="outline"
                disabled={submitting}
                onClick={onClose}
                className="min-h-[48px] shrink-0 rounded-xl px-4 font-bold"
              >
                Hủy
              </Button>
              <Button
                type="button"
                disabled={submitting || !selectedClub || selectedClub.id === currentClubId}
                onClick={() => void handleConfirm()}
                data-testid="confirm-transfer-tournament-btn"
                className="min-h-[48px] min-w-0 flex-1 whitespace-normal rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] px-3 text-center text-xs sm:text-sm font-extrabold leading-tight text-white"
              >
                {submitting && <Loader2 className="w-4 h-4 mr-1.5 shrink-0 animate-spin" />}
                <span>✓ Xác nhận chuyển vào CLB</span>
              </Button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
