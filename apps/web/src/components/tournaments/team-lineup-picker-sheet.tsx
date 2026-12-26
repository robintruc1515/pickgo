'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  Check,
  Loader2,
  Plus,
  RefreshCw,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import {
  detectLineupMode,
  getDreambreakerOrderIds,
  getExpectedPlayersPerSide,
  parseLineupSegments,
  type TeamBattleLineupSegment,
  type TeamLineupMode,
} from '@/lib/tournaments/team-lineup-helpers';

interface RosterEntry {
  player_id: string;
  roster_id?: string;
  name: string;
  gender?: string | null;
  avatar_url?: string | null;
  role?: string | null;
}

interface SiblingSubMatch {
  id: string;
  sub_code: string;
  sub_label: string;
  category_type: string;
  is_tiebreaker: boolean;
  status: string;
  team_a_player_ids: string[];
  team_b_player_ids: string[];
}

interface LineupWarning {
  code: string;
  side?: 'a' | 'b';
  player_id?: string;
  message: string;
}

interface LineupContextPayload {
  sub_match: {
    id: string;
    parent_match_id: string;
    sub_code: string;
    sub_label: string;
    category_type: string;
    is_tiebreaker: boolean;
    lineup_mode: TeamLineupMode;
    status: string;
    score_a: number;
    score_b: number;
    version: number;
    team_a_player_ids: string[];
    team_b_player_ids: string[];
    lineup_metadata: Record<string, unknown>;
    lineup_updated_by_role: string | null;
    lineup_updated_at: string | null;
    substitution_logs: Array<{
      timestamp?: string;
      side?: 'a' | 'b';
      player_out_name?: string;
      player_in_name?: string;
      segment_order?: number | null;
      note?: string | null;
      confirmed_by?: string;
    }>;
  };
  team_a: {
    id: string | null;
    name: string;
    roster: RosterEntry[];
  };
  team_b: {
    id: string | null;
    name: string;
    roster: RosterEntry[];
  };
  other_sub_matches: SiblingSubMatch[];
  rules: {
    format_preset?: string;
    is_mlb?: boolean;
    max_doubles_per_player?: number;
    require_balanced_gender?: boolean;
    dreambreaker_rotate_every?: number;
    dreambreaker_switch_ends_at?: number;
    team_battle_relay?: Record<string, unknown> | null;
  };
  caller: {
    role: 'btc' | 'referee';
    label: string;
    is_btc: boolean;
  };
}

export interface TeamLineupPickerSheetProps {
  open: boolean;
  subMatchId: string | null;
  refereeToken?: string | null;
  refereePin?: string | null;
  initialSegmentOrder?: number | null;
  onClose: () => void;
  onSaved?: (payload: {
    subMatchId: string;
    teamAPlayerIds: string[];
    teamBPlayerIds: string[];
    lineupMetadata: Record<string, unknown>;
    newVersion?: number;
  }) => void | Promise<void>;
}

const DEFAULT_RELAY_LABELS: Array<{ label: string; category_type: string }> = [
  { label: 'Đôi Nam', category_type: 'mens_doubles' },
  { label: 'Đôi Nữ', category_type: 'womens_doubles' },
  { label: 'Đôi Nam Nữ', category_type: 'mixed_doubles' },
];

function genderTag(gender?: string | null): { text: string; cls: string } | null {
  const g = (gender ?? '').toLowerCase();
  if (g === 'male') {
    return { text: 'Nam', cls: 'bg-sky-50 text-sky-800 border-sky-200' };
  }
  if (g === 'female') {
    return { text: 'Nữ', cls: 'bg-rose-50 text-rose-800 border-rose-200' };
  }
  return null;
}

function buildDefaultSegments(
  relayCfg: Record<string, unknown> | null | undefined,
  currentA: string[],
  currentB: string[],
): TeamBattleLineupSegment[] {
  const step =
    typeof relayCfg?.points_per_turn === 'number' && relayCfg.points_per_turn > 0
      ? relayCfg.points_per_turn
      : 5;
  const target =
    typeof relayCfg?.target_score === 'number' && relayCfg.target_score > 0
      ? relayCfg.target_score
      : 75;
  const turnRule =
    relayCfg?.turn_rule === 'per_team_points' ? 'per_team_points' : 'fixed_milestone';
  const count = Math.min(6, Math.max(3, Math.ceil(target / Math.max(step, 5))));
  const result: TeamBattleLineupSegment[] = [];
  for (let i = 0; i < Math.min(count, 3); i++) {
    const preset = DEFAULT_RELAY_LABELS[i % DEFAULT_RELAY_LABELS.length];
    result.push({
      segment_order: i + 1,
      label: preset.label,
      category_type: preset.category_type,
      milestone_start: turnRule === 'fixed_milestone' ? i * step : null,
      milestone_end: turnRule === 'fixed_milestone' ? (i + 1) * step : null,
      team_a_player_ids: i === 0 ? [...currentA] : [],
      team_b_player_ids: i === 0 ? [...currentB] : [],
    });
  }
  return result;
}

function mapLineupErrorVi(raw: string): string {
  if (raw.includes('FORBIDDEN_LINEUP_EDIT')) {
    return 'Bạn không có quyền chỉnh sửa danh sách VĐV của trận này.';
  }
  if (raw.includes('LINEUP_LOCKED_AFTER_CONFIRM')) {
    return 'Trận đã chốt điểm nên trọng tài không thể sửa VĐV. Liên hệ BTC nếu cần điều chỉnh.';
  }
  if (raw.includes('REASON_REQUIRED_FOR_CONFIRMED_EDIT')) {
    return 'Trận đã chốt điểm: BTC bắt buộc nhập lý do (tối thiểu 3 ký tự) để lưu nhật ký.';
  }
  if (raw.includes('LINEUP_MATCH_CANCELLED')) {
    return 'Trận này đã bị hủy nên không thể cập nhật danh sách VĐV.';
  }
  if (raw.includes('PLAYER_NOT_IN_TEAM_ROSTER')) {
    return 'Có VĐV không nằm trong danh sách đăng ký hợp lệ của đội.';
  }
  if (raw.includes('PLAYER_IN_NOT_IN_TEAM_ROSTER')) {
    return 'VĐV vào thay không thuộc danh sách hợp lệ của đội.';
  }
  if (raw.includes('PLAYER_OUT_NOT_ON_COURT')) {
    return 'Không tìm thấy VĐV rời sân trong đội hình hiện tại.';
  }
  return raw || 'Không thể lưu danh sách VĐV.';
}

export function TeamLineupPickerSheet({
  open,
  subMatchId,
  refereeToken = null,
  refereePin = null,
  initialSegmentOrder = null,
  onClose,
  onSaved,
}: TeamLineupPickerSheetProps) {
  const supabase = useMemo(() => createClient(), []);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [ctx, setCtx] = useState<LineupContextPayload | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<LineupWarning[]>([]);
  const [activeTab, setActiveTab] = useState<'lineup' | 'substitute'>('lineup');
  const [sideTab, setSideTab] = useState<'a' | 'b'>('a');
  const [reason, setReason] = useState('');

  // Editable selection state
  const [pickedA, setPickedA] = useState<string[]>([]);
  const [pickedB, setPickedB] = useState<string[]>([]);
  const [segments, setSegments] = useState<TeamBattleLineupSegment[]>([]);
  const [activeSegIdx, setActiveSegIdx] = useState(0);

  // Hot Time-out substitution state
  const [subSide, setSubSide] = useState<'a' | 'b'>('a');
  const [subOutId, setSubOutId] = useState('');
  const [subInId, setSubInId] = useState('');
  const [subNote, setSubNote] = useState('');
  const [subSegOrder, setSubSegOrder] = useState<number | null>(null);
  const [subSuccess, setSubSuccess] = useState<string | null>(null);

  const fetchContext = useCallback(async () => {
    if (!subMatchId) return;
    setLoading(true);
    setLoadError(null);
    setActionError(null);
    setWarnings([]);
    setSubSuccess(null);
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase as any).rpc('get_team_sub_match_lineup_context', {
        p_sub_match_id: subMatchId,
        p_referee_token: refereeToken ?? null,
        p_referee_pin: refereePin ?? null,
      });
      if (error) {
        setLoadError(mapLineupErrorVi(error.message || ''));
        setCtx(null);
        return;
      }
      const payload = data as LineupContextPayload;
      setCtx(payload);
      const mode =
        payload.sub_match.lineup_mode ??
        detectLineupMode(payload.sub_match.sub_code, payload.sub_match.category_type);

      if (mode === 'dreambreaker') {
        setPickedA(
          getDreambreakerOrderIds(
            payload.sub_match.lineup_metadata,
            payload.sub_match.team_a_player_ids ?? [],
            'a',
          ),
        );
        setPickedB(
          getDreambreakerOrderIds(
            payload.sub_match.lineup_metadata,
            payload.sub_match.team_b_player_ids ?? [],
            'b',
          ),
        );
      } else {
        setPickedA([...(payload.sub_match.team_a_player_ids ?? [])]);
        setPickedB([...(payload.sub_match.team_b_player_ids ?? [])]);
      }

      if (mode === 'team_battle') {
        const existingSegs = parseLineupSegments(payload.sub_match.lineup_metadata);
        const initSegs =
          existingSegs.length > 0
            ? existingSegs
            : buildDefaultSegments(
                payload.rules.team_battle_relay,
                payload.sub_match.team_a_player_ids ?? [],
                payload.sub_match.team_b_player_ids ?? [],
              );
        setSegments(initSegs);
        if (initialSegmentOrder) {
          const idx = initSegs.findIndex((s) => s.segment_order === initialSegmentOrder);
          setActiveSegIdx(idx >= 0 ? idx : 0);
          setSubSegOrder(initialSegmentOrder);
        } else {
          setActiveSegIdx(0);
          setSubSegOrder(initSegs[0]?.segment_order ?? null);
        }
      } else {
        setSegments([]);
        setSubSegOrder(null);
      }

      setActiveTab('lineup');
      setReason('');
      setSubOutId('');
      setSubInId('');
      setSubNote('');
    } catch (err) {
      setLoadError(err instanceof Error ? mapLineupErrorVi(err.message) : 'Lỗi tải danh sách VĐV.');
    } finally {
      setLoading(false);
    }
  }, [subMatchId, refereeToken, refereePin, initialSegmentOrder, supabase]);

  useEffect(() => {
    if (open && subMatchId) {
      void fetchContext();
    }
  }, [open, subMatchId, fetchContext]);

  const mode: TeamLineupMode = ctx
    ? (ctx.sub_match.lineup_mode ??
      detectLineupMode(ctx.sub_match.sub_code, ctx.sub_match.category_type))
    : 'team_sub_match';

  const expectedPerSide = ctx
    ? getExpectedPlayersPerSide(ctx.sub_match.sub_code, ctx.sub_match.category_type)
    : 2;

  const isLockedForReferee = Boolean(
    ctx &&
      !ctx.caller.is_btc &&
      (ctx.sub_match.status === 'confirmed' || ctx.sub_match.status === 'walkover'),
  );
  const isCancelled = ctx?.sub_match.status === 'cancelled';
  const requiresBtcReason = Boolean(
    ctx &&
      ctx.caller.is_btc &&
      (ctx.sub_match.status === 'confirmed' || ctx.sub_match.status === 'walkover'),
  );

  // Count sibling doubles appearances per player
  const siblingDoublesCount = useMemo(() => {
    const aMap = new Map<string, number>();
    const bMap = new Map<string, number>();
    if (!ctx) return { a: aMap, b: bMap };
    for (const sm of ctx.other_sub_matches) {
      if (sm.is_tiebreaker || sm.status === 'cancelled') continue;
      if (!['mens_doubles', 'womens_doubles', 'mixed_doubles'].includes(sm.category_type)) continue;
      for (const pid of sm.team_a_player_ids ?? []) {
        aMap.set(pid, (aMap.get(pid) ?? 0) + 1);
      }
      for (const pid of sm.team_b_player_ids ?? []) {
        bMap.set(pid, (bMap.get(pid) ?? 0) + 1);
      }
    }
    return { a: aMap, b: bMap };
  }, [ctx]);

  const playerNameMap = useMemo(() => {
    const map = new Map<string, RosterEntry>();
    for (const r of ctx?.team_a.roster ?? []) map.set(r.player_id, r);
    for (const r of ctx?.team_b.roster ?? []) map.set(r.player_id, r);
    return map;
  }, [ctx]);

  const togglePlayer = (side: 'a' | 'b', playerId: string) => {
    setWarnings([]);
    setActionError(null);
    if (mode === 'team_battle') {
      setSegments((prev) =>
        prev.map((seg, idx) => {
          if (idx !== activeSegIdx) return seg;
          const key = side === 'a' ? 'team_a_player_ids' : 'team_b_player_ids';
          const cur = seg[key];
          if (cur.includes(playerId)) {
            return { ...seg, [key]: cur.filter((id) => id !== playerId) };
          }
          if (cur.length >= 2) {
            return { ...seg, [key]: [...cur.slice(1), playerId] };
          }
          return { ...seg, [key]: [...cur, playerId] };
        }),
      );
      return;
    }

    const setter = side === 'a' ? setPickedA : setPickedB;
    setter((prev) => {
      if (prev.includes(playerId)) return prev.filter((id) => id !== playerId);
      if (prev.length >= expectedPerSide) {
        if (mode === 'dreambreaker') return prev;
        return [...prev.slice(1), playerId];
      }
      return [...prev, playerId];
    });
  };

  const moveOrder = (side: 'a' | 'b', idx: number, dir: -1 | 1) => {
    const setter = side === 'a' ? setPickedA : setPickedB;
    setter((prev) => {
      const target = idx + dir;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      const tmp = copy[idx];
      copy[idx] = copy[target];
      copy[target] = tmp;
      return copy;
    });
  };

  const addSegment = () => {
    setSegments((prev) => {
      const nextOrder =
        prev.length > 0 ? Math.max(...prev.map((s) => s.segment_order)) + 1 : 1;
      const preset = DEFAULT_RELAY_LABELS[prev.length % DEFAULT_RELAY_LABELS.length];
      const next = [
        ...prev,
        {
          segment_order: nextOrder,
          label: `${preset.label} (Chặng ${nextOrder})`,
          category_type: preset.category_type,
          milestone_start: null,
          milestone_end: null,
          team_a_player_ids: [],
          team_b_player_ids: [],
        },
      ];
      setActiveSegIdx(next.length - 1);
      return next;
    });
  };

  const removeSegment = (idx: number) => {
    setSegments((prev) => {
      if (prev.length <= 1) return prev;
      const next = prev.filter((_, i) => i !== idx);
      setActiveSegIdx(Math.max(0, Math.min(activeSegIdx, next.length - 1)));
      return next;
    });
  };

  const handleSave = async (overrideWarnings: boolean) => {
    if (!ctx || !subMatchId) return;
    if (requiresBtcReason && reason.trim().length < 3) {
      setActionError('Trận đã chốt điểm: vui lòng nhập lý do tối thiểu 3 ký tự.');
      return;
    }

    setSaving(true);
    setActionError(null);
    try {
      let nextA = pickedA;
      let nextB = pickedB;
      let metaPayload: Record<string, unknown> | null = null;

      if (mode === 'dreambreaker') {
        metaPayload = {
          order_a: pickedA,
          order_b: pickedB,
          rotate_every_points: ctx.rules.dreambreaker_rotate_every ?? 4,
        };
      } else if (mode === 'team_battle') {
        const curSeg = segments[activeSegIdx] ?? segments[0];
        nextA = curSeg?.team_a_player_ids?.length ? curSeg.team_a_player_ids : pickedA;
        nextB = curSeg?.team_b_player_ids?.length ? curSeg.team_b_player_ids : pickedB;
        metaPayload = { segments };
      }

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase as any).rpc('set_team_sub_match_lineup', {
        p_sub_match_id: subMatchId,
        p_team_a_player_ids: nextA,
        p_team_b_player_ids: nextB,
        p_lineup_metadata: metaPayload,
        p_referee_token: refereeToken ?? null,
        p_referee_pin: refereePin ?? null,
        p_override_warnings: overrideWarnings,
        p_reason: reason.trim() || null,
      });

      if (error) {
        setActionError(mapLineupErrorVi(error.message || ''));
        return;
      }

      const res = (data ?? {}) as {
        saved?: boolean;
        requires_override?: boolean;
        warnings?: LineupWarning[];
        new_version?: number;
        team_a_player_ids?: string[];
        team_b_player_ids?: string[];
        lineup_metadata?: Record<string, unknown>;
      };

      if (res.requires_override && !res.saved) {
        setWarnings(res.warnings ?? []);
        return;
      }

      await onSaved?.({
        subMatchId,
        teamAPlayerIds: res.team_a_player_ids ?? nextA,
        teamBPlayerIds: res.team_b_player_ids ?? nextB,
        lineupMetadata: res.lineup_metadata ?? metaPayload ?? {},
        newVersion: res.new_version,
      });
      onClose();
    } catch (err) {
      setActionError(err instanceof Error ? mapLineupErrorVi(err.message) : 'Không thể lưu VĐV.');
    } finally {
      setSaving(false);
    }
  };

  // Current on-court / bench options for hot substitution
  const subCurrentIds = useMemo(() => {
    if (!ctx) return [];
    if (mode === 'team_battle' && subSegOrder !== null) {
      const seg = segments.find((s) => s.segment_order === subSegOrder);
      if (seg) return subSide === 'a' ? seg.team_a_player_ids : seg.team_b_player_ids;
    }
    if (mode === 'dreambreaker') {
      return subSide === 'a' ? pickedA : pickedB;
    }
    return subSide === 'a'
      ? (ctx.sub_match.team_a_player_ids ?? [])
      : (ctx.sub_match.team_b_player_ids ?? []);
  }, [ctx, mode, subSegOrder, segments, subSide, pickedA, pickedB]);

  const subRoster = subSide === 'a' ? (ctx?.team_a.roster ?? []) : (ctx?.team_b.roster ?? []);
  const subOnCourt = subCurrentIds
    .map((id) => playerNameMap.get(id) ?? { player_id: id, name: 'VĐV' })
    .filter(Boolean);
  const subBench = subRoster.filter((r) => !subCurrentIds.includes(r.player_id));

  const handleSubstitute = async () => {
    if (!ctx || !subMatchId || !subOutId || !subInId) return;
    if (requiresBtcReason && subNote.trim().length < 3) {
      setActionError('Trận đã chốt: vui lòng nhập lý do thay người (≥ 3 ký tự).');
      return;
    }
    setSaving(true);
    setActionError(null);
    setSubSuccess(null);
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase as any).rpc('referee_or_btc_substitute_player', {
        p_sub_match_id: subMatchId,
        p_side: subSide,
        p_player_out_id: subOutId,
        p_player_in_id: subInId,
        p_segment_order: mode === 'team_battle' ? subSegOrder : null,
        p_referee_token: refereeToken ?? null,
        p_referee_pin: refereePin ?? null,
        p_note: subNote.trim() || null,
      });
      if (error) {
        setActionError(mapLineupErrorVi(error.message || ''));
        return;
      }
      const res = (data ?? {}) as {
        new_version?: number;
        team_a_player_ids?: string[];
        team_b_player_ids?: string[];
        lineup_metadata?: Record<string, unknown>;
        log_entry?: { player_out_name?: string; player_in_name?: string };
      };
      setSubSuccess(
        `Đã thay ${res.log_entry?.player_out_name ?? 'VĐV'} → ${res.log_entry?.player_in_name ?? 'VĐV'} (Giữ nguyên điểm số).`,
      );
      setSubOutId('');
      setSubInId('');
      setSubNote('');
      await onSaved?.({
        subMatchId,
        teamAPlayerIds: res.team_a_player_ids ?? ctx.sub_match.team_a_player_ids,
        teamBPlayerIds: res.team_b_player_ids ?? ctx.sub_match.team_b_player_ids,
        lineupMetadata: res.lineup_metadata ?? ctx.sub_match.lineup_metadata,
        newVersion: res.new_version,
      });
      await fetchContext();
    } catch (err) {
      setActionError(err instanceof Error ? mapLineupErrorVi(err.message) : 'Không thể thay người.');
    } finally {
      setSaving(false);
    }
  };

  if (!open) return null;

  const activeTeam = sideTab === 'a' ? ctx?.team_a : ctx?.team_b;
  const activeRoster = activeTeam?.roster ?? [];
  const activePicked =
    mode === 'team_battle'
      ? (sideTab === 'a'
          ? segments[activeSegIdx]?.team_a_player_ids
          : segments[activeSegIdx]?.team_b_player_ids) ?? []
      : sideTab === 'a'
        ? pickedA
        : pickedB;
  const activeSiblingCounts = sideTab === 'a' ? siblingDoublesCount.a : siblingDoublesCount.b;
  const rotateEvery = ctx?.rules.dreambreaker_rotate_every ?? 4;
  const canHotSubstitute = Boolean(
    ctx &&
      !isCancelled &&
      !isLockedForReferee &&
      (ctx.sub_match.team_a_player_ids.length > 0 ||
        ctx.sub_match.team_b_player_ids.length > 0 ||
        segments.some((s) => s.team_a_player_ids.length > 0 || s.team_b_player_ids.length > 0)),
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      data-testid="team-lineup-picker-sheet"
      className="fixed inset-0 z-[130] flex items-end sm:items-center justify-center bg-slate-950/65 p-0 sm:p-4 backdrop-blur-[2px]"
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving) onClose();
      }}
    >
      <div className="flex max-h-[92dvh] w-full max-w-[540px] flex-col overflow-hidden rounded-t-3xl sm:rounded-3xl bg-[#F8FAFC] shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 bg-[#0F3D2E] px-4 py-3.5 text-white shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              <Users className="h-4 w-4 text-[#C9A227] shrink-0" />
              <h2 className="text-sm sm:text-base font-black truncate">
                {ctx?.sub_match.sub_label || 'Chọn danh sách VĐV ra sân'}
              </h2>
              {mode === 'dreambreaker' && (
                <span className="rounded-full bg-[#C9A227] px-2 py-0.5 text-[10px] font-black text-[#0F3D2E]">
                  XOAY VÒNG {rotateEvery}đ
                </span>
              )}
              {mode === 'team_battle' && (
                <span className="rounded-full bg-[#C9A227] px-2 py-0.5 text-[10px] font-black text-[#0F3D2E]">
                  CHẶNG RELAY
                </span>
              )}
            </div>
            {ctx && (
              <p className="mt-0.5 text-[11px] font-semibold text-emerald-100/90 truncate tabular-nums">
                {ctx.team_a.name} vs {ctx.team_b.name} • Tỷ số {ctx.sub_match.score_a}–
                {ctx.sub_match.score_b} • Vai trò:{' '}
                <strong className="text-[#FDE68A]">
                  {ctx.caller.is_btc ? 'BTC' : ctx.caller.label}
                </strong>
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/15 text-white hover:bg-white/25"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-3.5 sm:p-4 space-y-3">
          {loading ? (
            <div className="flex flex-col items-center justify-center gap-2 py-12 text-slate-600">
              <Loader2 className="h-6 w-6 animate-spin text-[#0F3D2E]" />
              <span className="text-xs font-bold">Đang tải danh sách VĐV 2 đội...</span>
            </div>
          ) : loadError ? (
            <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-center space-y-2">
              <p className="text-sm font-bold text-rose-800">{loadError}</p>
              <button
                type="button"
                onClick={() => void fetchContext()}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#0F3D2E] px-4 text-xs font-extrabold text-white"
              >
                <RefreshCw className="h-4 w-4" /> Thử lại
              </button>
            </div>
          ) : ctx ? (
            <>
              {(isLockedForReferee || isCancelled) && (
                <div className="rounded-2xl border border-amber-300 bg-amber-50 px-3 py-2.5 text-xs font-bold text-amber-950 flex items-center gap-2">
                  <AlertTriangle className="h-4 w-4 text-[#D97706] shrink-0" />
                  <span>
                    {isCancelled
                      ? 'Trận đã hủy — chỉ xem danh sách.'
                      : 'Trận đã chốt điểm — Trọng tài không thể chỉnh sửa VĐV.'}
                  </span>
                </div>
              )}

              {/* Primary mode tabs: Lineup vs Time-out Substitution */}
              {canHotSubstitute && (
                <div className="grid grid-cols-2 gap-1.5 rounded-2xl bg-slate-200/80 p-1">
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab('lineup');
                      setActionError(null);
                    }}
                    className={`min-h-[44px] rounded-xl text-xs font-extrabold transition ${
                      activeTab === 'lineup'
                        ? 'bg-[#0F3D2E] text-white shadow-xs'
                        : 'text-slate-700 hover:bg-white/60'
                    }`}
                  >
                    👥 Đội hình ra sân
                  </button>
                  <button
                    type="button"
                    data-testid="lineup-sheet-sub-tab"
                    onClick={() => {
                      setActiveTab('substitute');
                      setActionError(null);
                      setWarnings([]);
                    }}
                    className={`min-h-[44px] rounded-xl text-xs font-extrabold transition ${
                      activeTab === 'substitute'
                        ? 'bg-[#D97706] text-white shadow-xs'
                        : 'text-slate-700 hover:bg-white/60'
                    }`}
                  >
                    ⏱ Thay người (Time-out)
                  </button>
                </div>
              )}

              {activeTab === 'lineup' ? (
                <>
                  {/* Team Battle Segment Tabs */}
                  {mode === 'team_battle' && (
                    <div className="rounded-2xl border border-slate-200 bg-white p-3 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-black text-[#0F3D2E]">
                          Chặng thi đấu ({segments.length})
                        </span>
                        {!isLockedForReferee && !isCancelled && (
                          <button
                            type="button"
                            onClick={addSegment}
                            className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-[#165B43]/30 bg-emerald-50 px-2.5 text-[11px] font-extrabold text-[#0F3D2E]"
                          >
                            <Plus className="h-3.5 w-3.5" /> Thêm chặng
                          </button>
                        )}
                      </div>
                      <div className="flex gap-1.5 overflow-x-auto pb-1">
                        {segments.map((seg, idx) => {
                          const isActive = idx === activeSegIdx;
                          const rangeTxt =
                            seg.milestone_start !== null &&
                            seg.milestone_start !== undefined &&
                            seg.milestone_end !== null &&
                            seg.milestone_end !== undefined
                              ? ` (${seg.milestone_start}–${seg.milestone_end})`
                              : '';
                          return (
                            <button
                              key={`${seg.segment_order}-${idx}`}
                              type="button"
                              onClick={() => setActiveSegIdx(idx)}
                              className={`shrink-0 min-h-[40px] rounded-xl px-3 text-xs font-extrabold border transition tabular-nums ${
                                isActive
                                  ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                                  : 'bg-slate-50 text-slate-700 border-slate-200'
                              }`}
                            >
                              #{seg.segment_order} {seg.label}
                              {rangeTxt}
                              <span className="ml-1.5 text-[10px] opacity-80">
                                {seg.team_a_player_ids.length}/{seg.team_b_player_ids.length}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                      {segments[activeSegIdx] && !isLockedForReferee && !isCancelled && (
                        <div className="flex items-center gap-2">
                          <input
                            type="text"
                            value={segments[activeSegIdx].label}
                            onChange={(e) => {
                              const val = e.target.value;
                              setSegments((prev) =>
                                prev.map((s, i) => (i === activeSegIdx ? { ...s, label: val } : s)),
                              );
                            }}
                            placeholder="Tên chặng (VD: Đôi Nam)"
                            className="flex-1 min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-base font-semibold text-slate-900"
                          />
                          {segments.length > 1 && (
                            <button
                              type="button"
                              onClick={() => removeSegment(activeSegIdx)}
                              title="Xóa chặng"
                              className="flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-xl border border-rose-200 bg-rose-50 text-rose-700"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Team A / Team B Switcher */}
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      data-testid="lineup-side-a-btn"
                      onClick={() => setSideTab('a')}
                      className={`min-h-[48px] rounded-2xl border-2 px-3 py-1.5 text-left transition ${
                        sideTab === 'a'
                          ? 'border-[#0F3D2E] bg-emerald-50 text-[#0F3D2E]'
                          : 'border-slate-200 bg-white text-slate-700'
                      }`}
                    >
                      <div className="text-[10px] font-bold uppercase tracking-wider opacity-75">
                        Đội A
                      </div>
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-xs font-black truncate">{ctx.team_a.name}</span>
                        <span className="rounded-full bg-[#0F3D2E] px-1.5 py-0.5 text-[10px] font-black text-white tabular-nums">
                          {mode === 'team_battle'
                            ? segments[activeSegIdx]?.team_a_player_ids.length ?? 0
                            : pickedA.length}
                          /{expectedPerSide}
                        </span>
                      </div>
                    </button>

                    <button
                      type="button"
                      data-testid="lineup-side-b-btn"
                      onClick={() => setSideTab('b')}
                      className={`min-h-[48px] rounded-2xl border-2 px-3 py-1.5 text-left transition ${
                        sideTab === 'b'
                          ? 'border-[#165B43] bg-emerald-50 text-[#0F3D2E]'
                          : 'border-slate-200 bg-white text-slate-700'
                      }`}
                    >
                      <div className="text-[10px] font-bold uppercase tracking-wider opacity-75">
                        Đội B
                      </div>
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-xs font-black truncate">{ctx.team_b.name}</span>
                        <span className="rounded-full bg-[#165B43] px-1.5 py-0.5 text-[10px] font-black text-white tabular-nums">
                          {mode === 'team_battle'
                            ? segments[activeSegIdx]?.team_b_player_ids.length ?? 0
                            : pickedB.length}
                          /{expectedPerSide}
                        </span>
                      </div>
                    </button>
                  </div>

                  {/* Dream Breaker Order Preview (#1 -> #4) */}
                  {mode === 'dreambreaker' && (
                    <div className="rounded-2xl border border-[#C9A227]/45 bg-amber-50/70 p-3 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-black text-[#0F3D2E]">
                          Thứ tự xoay vòng {sideTab === 'a' ? ctx.team_a.name : ctx.team_b.name}
                        </span>
                        <span className="text-[10.5px] font-bold text-amber-900 tabular-nums">
                          Đổi người mỗi {rotateEvery} điểm
                        </span>
                      </div>
                      {activePicked.length === 0 ? (
                        <p className="text-xs text-amber-900/80">
                          Chạm chọn 4 VĐV bên dưới để xếp thứ tự #1 → #4.
                        </p>
                      ) : (
                        <div className="space-y-1.5">
                          {activePicked.map((pid, idx) => {
                            const p = playerNameMap.get(pid);
                            const startPt = idx * rotateEvery + 1;
                            const endPt = (idx + 1) * rotateEvery;
                            return (
                              <div
                                key={pid}
                                className="flex items-center justify-between gap-2 rounded-xl border border-amber-200 bg-white px-2.5 py-1.5"
                              >
                                <div className="flex items-center gap-2 min-w-0">
                                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#0F3D2E] text-xs font-black text-[#FACC15] tabular-nums">
                                    #{idx + 1}
                                  </span>
                                  <div className="min-w-0">
                                    <div className="text-xs font-black text-slate-900 truncate">
                                      {p?.name ?? 'VĐV'}
                                    </div>
                                    <div className="text-[10px] font-semibold text-slate-500 tabular-nums">
                                      Pha {startPt}–{endPt}
                                    </div>
                                  </div>
                                </div>
                                {!isLockedForReferee && !isCancelled && (
                                  <div className="flex items-center gap-1 shrink-0">
                                    <button
                                      type="button"
                                      disabled={idx === 0}
                                      onClick={() => moveOrder(sideTab, idx, -1)}
                                      className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-700 disabled:opacity-30"
                                      aria-label="Lên trên"
                                    >
                                      <ArrowUp className="h-4 w-4" />
                                    </button>
                                    <button
                                      type="button"
                                      disabled={idx === activePicked.length - 1}
                                      onClick={() => moveOrder(sideTab, idx, 1)}
                                      className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-700 disabled:opacity-30"
                                      aria-label="Xuống dưới"
                                    >
                                      <ArrowDown className="h-4 w-4" />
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

                  {/* Roster List */}
                  <div className="rounded-2xl border border-slate-200 bg-white p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-black text-slate-800">
                        Danh sách VĐV {activeTeam?.name} ({activeRoster.length})
                      </span>
                      <span className="text-[11px] font-bold text-[#165B43] tabular-nums">
                        Đã chọn {activePicked.length}/{expectedPerSide}
                      </span>
                    </div>

                    {activeRoster.length === 0 ? (
                      <p className="py-4 text-center text-xs text-slate-500">
                        Đội này chưa có VĐV nào trong danh sách đăng ký.
                      </p>
                    ) : (
                      <div className="space-y-1.5">
                        {activeRoster.map((player) => {
                          const selectedIdx = activePicked.indexOf(player.player_id);
                          const isSelected = selectedIdx >= 0;
                          const gTag = genderTag(player.gender);
                          const playedCount = activeSiblingCounts.get(player.player_id) ?? 0;
                          const maxDoubles = ctx.rules.max_doubles_per_player ?? 2;
                          const overLimit = Boolean(
                            ctx.rules.is_mlb &&
                              mode === 'team_sub_match' &&
                              playedCount >= maxDoubles,
                          );

                          return (
                            <button
                              key={player.player_id}
                              type="button"
                              disabled={isLockedForReferee || isCancelled}
                              data-testid={`lineup-player-option-${player.player_id}`}
                              onClick={() => togglePlayer(sideTab, player.player_id)}
                              className={`flex min-h-[50px] w-full items-center justify-between gap-2 rounded-2xl border-2 px-3 py-2 text-left transition disabled:opacity-60 ${
                                isSelected
                                  ? 'border-[#0F3D2E] bg-emerald-50 text-[#0F3D2E]'
                                  : 'border-slate-200 bg-white text-slate-800 hover:bg-slate-50'
                              }`}
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                <span
                                  className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-black tabular-nums ${
                                    isSelected
                                      ? 'bg-[#0F3D2E] text-[#FACC15]'
                                      : 'border border-slate-300 bg-slate-100 text-slate-500'
                                  }`}
                                >
                                  {isSelected ? (
                                    mode === 'dreambreaker' ? (
                                      `#${selectedIdx + 1}`
                                    ) : (
                                      <Check className="h-4 w-4" />
                                    )
                                  ) : (
                                    ''
                                  )}
                                </span>
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span className="text-sm font-bold truncate">
                                      {player.name}
                                    </span>
                                    {player.role === 'captain' && (
                                      <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[9.5px] font-black text-amber-900">
                                        Đội trưởng
                                      </span>
                                    )}
                                  </div>
                                  <div className="mt-0.5 flex items-center gap-1.5 flex-wrap">
                                    {gTag && (
                                      <span
                                        className={`rounded border px-1.5 py-0.5 text-[10px] font-extrabold ${gTag.cls}`}
                                      >
                                        {gTag.text}
                                      </span>
                                    )}
                                    {playedCount > 0 && (
                                      <span
                                        className={`rounded px-1.5 py-0.5 text-[10px] font-bold tabular-nums ${
                                          overLimit
                                            ? 'bg-amber-100 text-amber-900 border border-amber-300'
                                            : 'bg-slate-100 text-slate-600'
                                        }`}
                                      >
                                        Đã đánh {playedCount} trận đôi
                                        {overLimit ? ' ⚠️' : ''}
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* BTC mandatory reason when editing confirmed match */}
                  {requiresBtcReason && (
                    <div className="rounded-2xl border border-amber-300 bg-amber-50 p-3 space-y-1.5">
                      <label className="block text-xs font-black text-amber-950">
                        Lý do điều chỉnh trận đã chốt điểm (Bắt buộc cho BTC) *
                      </label>
                      <input
                        type="text"
                        value={reason}
                        onChange={(e) => setReason(e.target.value)}
                        placeholder="VD: Nhập nhầm VĐV theo biên bản giấy..."
                        className="w-full min-h-[46px] rounded-xl border border-amber-300 bg-white px-3 text-base text-slate-900"
                      />
                    </div>
                  )}

                  {/* Soft Warnings Confirmation Box */}
                  {warnings.length > 0 && (
                    <div
                      data-testid="lineup-warnings-box"
                      className="rounded-2xl border-2 border-[#D97706] bg-amber-50 p-3 space-y-2"
                    >
                      <div className="flex items-center gap-1.5 text-xs font-black text-amber-950">
                        <AlertTriangle className="h-4 w-4 text-[#D97706] shrink-0" />
                        <span>Cảnh báo đội hình ({warnings.length})</span>
                      </div>
                      <ul className="space-y-1 pl-5 text-xs font-semibold text-amber-900 list-disc">
                        {warnings.map((w, idx) => (
                          <li key={idx}>{w.message}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </>
              ) : (
                /* HOT TIME-OUT SUBSTITUTION TAB */
                <div className="space-y-3">
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setSubSide('a');
                        setSubOutId('');
                        setSubInId('');
                      }}
                      className={`min-h-[46px] rounded-xl border-2 px-3 text-xs font-black transition ${
                        subSide === 'a'
                          ? 'border-[#0F3D2E] bg-emerald-50 text-[#0F3D2E]'
                          : 'border-slate-200 bg-white text-slate-700'
                      }`}
                    >
                      Đội A: {ctx.team_a.name}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSubSide('b');
                        setSubOutId('');
                        setSubInId('');
                      }}
                      className={`min-h-[46px] rounded-xl border-2 px-3 text-xs font-black transition ${
                        subSide === 'b'
                          ? 'border-[#165B43] bg-emerald-50 text-[#0F3D2E]'
                          : 'border-slate-200 bg-white text-slate-700'
                      }`}
                    >
                      Đội B: {ctx.team_b.name}
                    </button>
                  </div>

                  {mode === 'team_battle' && segments.length > 0 && (
                    <div className="rounded-2xl border border-slate-200 bg-white p-3 space-y-1.5">
                      <div className="text-xs font-black text-slate-700">Chặng áp dụng</div>
                      <div className="flex gap-1.5 overflow-x-auto">
                        {segments.map((seg) => (
                          <button
                            key={seg.segment_order}
                            type="button"
                            onClick={() => {
                              setSubSegOrder(seg.segment_order);
                              setSubOutId('');
                              setSubInId('');
                            }}
                            className={`shrink-0 min-h-[40px] rounded-xl px-3 text-xs font-extrabold border ${
                              subSegOrder === seg.segment_order
                                ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                                : 'bg-slate-50 text-slate-700 border-slate-200'
                            }`}
                          >
                            #{seg.segment_order} {seg.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div className="rounded-2xl border border-slate-200 bg-white p-3 space-y-1.5">
                      <div className="text-xs font-black text-rose-700">1. VĐV rời sân</div>
                      {subOnCourt.length === 0 ? (
                        <p className="text-xs text-slate-500">Chưa có VĐV trên sân.</p>
                      ) : (
                        subOnCourt.map((p) => (
                          <button
                            key={p.player_id}
                            type="button"
                            onClick={() => setSubOutId(p.player_id)}
                            className={`min-h-[44px] w-full rounded-xl border px-3 text-left text-xs font-bold ${
                              subOutId === p.player_id
                                ? 'border-rose-600 bg-rose-50 text-rose-900'
                                : 'border-slate-200 text-slate-800'
                            }`}
                          >
                            {p.name}
                          </button>
                        ))
                      )}
                    </div>

                    <div className="rounded-2xl border border-slate-200 bg-white p-3 space-y-1.5">
                      <div className="text-xs font-black text-[#0F3D2E]">2. VĐV vào thay</div>
                      {subBench.length === 0 ? (
                        <p className="text-xs text-slate-500">Không còn VĐV dự bị trong đội.</p>
                      ) : (
                        subBench.map((p) => {
                          const gTag = genderTag(p.gender);
                          return (
                            <button
                              key={p.player_id}
                              type="button"
                              onClick={() => setSubInId(p.player_id)}
                              className={`flex min-h-[44px] w-full items-center justify-between rounded-xl border px-3 text-left text-xs font-bold ${
                                subInId === p.player_id
                                  ? 'border-[#0F3D2E] bg-emerald-50 text-[#0F3D2E]'
                                  : 'border-slate-200 text-slate-800'
                              }`}
                            >
                              <span className="truncate">{p.name}</span>
                              {gTag && (
                                <span
                                  className={`ml-2 shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-extrabold ${gTag.cls}`}
                                >
                                  {gTag.text}
                                </span>
                              )}
                            </button>
                          );
                        })
                      )}
                    </div>
                  </div>

                  <div className="rounded-2xl border border-slate-200 bg-white p-3 space-y-1.5">
                    <label className="block text-xs font-black text-slate-700">
                      Ghi chú thay người {requiresBtcReason ? '(Bắt buộc *)' : '(tùy chọn)'}
                    </label>
                    <input
                      type="text"
                      value={subNote}
                      onChange={(e) => setSubNote(e.target.value)}
                      placeholder="VD: Chấn thương / chiến thuật Time-out..."
                      className="w-full min-h-[46px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-base text-slate-900"
                    />
                  </div>

                  {subSuccess && (
                    <div className="rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-900">
                      ✓ {subSuccess}
                    </div>
                  )}

                  <button
                    type="button"
                    data-testid="lineup-confirm-sub-btn"
                    disabled={saving || !subOutId || !subInId}
                    onClick={() => void handleSubstitute()}
                    className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl bg-[#D97706] text-sm font-black text-white disabled:opacity-50"
                  >
                    {saving ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <ArrowLeftRight className="h-4 w-4" />
                    )}
                    Xác nhận thay người (Giữ nguyên điểm)
                  </button>
                </div>
              )}

              {actionError && (
                <div className="rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-800">
                  {actionError}
                </div>
              )}
            </>
          ) : null}
        </div>

        {/* Footer Actions */}
        {ctx && activeTab === 'lineup' && !isLockedForReferee && !isCancelled && (
          <div className="shrink-0 border-t border-slate-200 bg-white p-3.5 sm:p-4">
            {warnings.length > 0 ? (
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => setWarnings([])}
                  className="min-h-[48px] rounded-2xl border border-slate-300 bg-white text-xs font-extrabold text-slate-700"
                >
                  Chỉnh lại
                </button>
                <button
                  type="button"
                  data-testid="lineup-override-save-btn"
                  disabled={saving}
                  onClick={() => void handleSave(true)}
                  className="flex min-h-[48px] items-center justify-center gap-1.5 rounded-2xl bg-[#D97706] px-3 text-xs font-black text-white disabled:opacity-50"
                >
                  {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                  <span>✓ Vẫn lưu & Bỏ qua cảnh báo</span>
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-[auto_1fr] gap-2">
                <button
                  type="button"
                  disabled={saving}
                  onClick={onClose}
                  className="min-h-[48px] rounded-2xl border border-slate-300 bg-white px-4 text-xs font-extrabold text-slate-700"
                >
                  Hủy
                </button>
                <button
                  type="button"
                  data-testid="lineup-save-btn"
                  disabled={saving}
                  onClick={() => void handleSave(false)}
                  className="flex min-h-[48px] items-center justify-center gap-1.5 rounded-2xl bg-[#0F3D2E] px-4 text-sm font-black text-white shadow-xs disabled:opacity-50"
                >
                  {saving ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Check className="h-4 w-4 text-[#C9A227]" />
                  )}
                  <span>Lưu danh sách VĐV</span>
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
