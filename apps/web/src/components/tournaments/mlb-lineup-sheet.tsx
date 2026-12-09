'use client';

import { useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Check, Flame, Loader2, ShieldCheck, Users, X } from 'lucide-react';
import {
  DEFAULT_MLB_MLP_PRO_CONFIG,
  validateMlbLineup,
  type MlbMlpConfig,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';

export interface MlbLineupRosterMember {
  player_id: string | null;
  profile_id?: string | null;
  name: string;
  gender: string | null;
  role?: string | null;
}

export interface MlbSideLineupSnapshot {
  wd_player_ids?: string[];
  md_player_ids?: string[];
  xd1_player_ids?: string[];
  xd2_player_ids?: string[];
  dreambreaker_order?: string[];
}

export interface MlbLineupSheetProps {
  open: boolean;
  mode: 'full' | 'dreambreaker_only';
  parentMatchId: string;
  mlbConfig?: MlbMlpConfig | null;
  isAdmin: boolean;
  captainTeamIds?: Set<string>;
  teamA: {
    id: string;
    name: string;
    members: MlbLineupRosterMember[];
    initialLineup?: MlbSideLineupSnapshot | null;
  } | null;
  teamB: {
    id: string;
    name: string;
    members: MlbLineupRosterMember[];
    initialLineup?: MlbSideLineupSnapshot | null;
  } | null;
  initialSide?: 'a' | 'b';
  onClose: () => void;
  onSaved: (message: string) => void;
}

type DoublesSlotKey = 'wd' | 'md' | 'xd1' | 'xd2';

function buildDefaultLineupForTeam(
  members: MlbLineupRosterMember[],
  existing?: MlbSideLineupSnapshot | null,
) {
  const validIds = new Set(members.map((m) => m.player_id).filter(Boolean) as string[]);
  const males = members.filter((m) => m.player_id && m.gender === 'male').map((m) => m.player_id!);
  const females = members.filter((m) => m.player_id && m.gender === 'female').map((m) => m.player_id!);

  const pickExisting = (arr?: string[]) =>
    Array.isArray(arr) ? arr.filter((id) => validIds.has(id)) : [];

  const wdExisting = pickExisting(existing?.wd_player_ids);
  const mdExisting = pickExisting(existing?.md_player_ids);
  const xd1Existing = pickExisting(existing?.xd1_player_ids);
  const xd2Existing = pickExisting(existing?.xd2_player_ids);
  const dbExisting = pickExisting(existing?.dreambreaker_order);

  const wd = wdExisting.length === 2 ? wdExisting : females.length === 2 ? females.slice(0, 2) : [];
  const md = mdExisting.length === 2 ? mdExisting : males.length === 2 ? males.slice(0, 2) : [];

  const defaultDb: string[] = [];
  if (males[0]) defaultDb.push(males[0]);
  if (females[0]) defaultDb.push(females[0]);
  if (males[1]) defaultDb.push(males[1]);
  if (females[1]) defaultDb.push(females[1]);

  return {
    wd,
    md,
    xd1: xd1Existing.length === 2 ? xd1Existing : [],
    xd2: xd2Existing.length === 2 ? xd2Existing : [],
    dreambreakerOrder: dbExisting.length === 4 ? dbExisting : defaultDb,
  };
}

export function MlbLineupSheet({
  open,
  mode,
  parentMatchId,
  mlbConfig = null,
  isAdmin,
  captainTeamIds,
  teamA,
  teamB,
  initialSide = 'a',
  onClose,
  onSaved,
}: MlbLineupSheetProps) {
  const supabase = useMemo(() => createClient(), []);
  const cfg = mlbConfig ?? DEFAULT_MLB_MLP_PRO_CONFIG;

  const canEditA = Boolean(teamA && (isAdmin || captainTeamIds?.has(teamA.id)));
  const canEditB = Boolean(teamB && (isAdmin || captainTeamIds?.has(teamB.id)));

  const [side, setSide] = useState<'a' | 'b'>(() => {
    if (initialSide === 'b' && canEditB) return 'b';
    if (canEditA) return 'a';
    if (canEditB) return 'b';
    return 'a';
  });
  const [activeTab, setActiveTab] = useState<'doubles' | 'dreambreaker'>(
    mode === 'dreambreaker_only' ? 'dreambreaker' : 'doubles',
  );
  const [activeSlot, setActiveSlot] = useState<DoublesSlotKey>('xd1');

  const activeTeam = side === 'a' ? teamA : teamB;
  const roster = useMemo(
    () =>
      (activeTeam?.members ?? []).filter(
        (m): m is MlbLineupRosterMember & { player_id: string } => Boolean(m.player_id),
      ),
    [activeTeam],
  );

  const [wd, setWd] = useState<string[]>([]);
  const [md, setMd] = useState<string[]>([]);
  const [xd1, setXd1] = useState<string[]>([]);
  const [xd2, setXd2] = useState<string[]>([]);
  const [dbOrder, setDbOrder] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    if (initialSide === 'b' && canEditB) setSide('b');
    else if (canEditA) setSide('a');
    else if (canEditB) setSide('b');
    setActiveTab(mode === 'dreambreaker_only' ? 'dreambreaker' : 'doubles');
    setErrorMsg(null);
  }, [canEditA, canEditB, initialSide, mode, open]);

  useEffect(() => {
    if (!open || !activeTeam) return;
    const init = buildDefaultLineupForTeam(activeTeam.members, activeTeam.initialLineup);
    setWd(init.wd);
    setMd(init.md);
    setXd1(init.xd1);
    setXd2(init.xd2);
    setDbOrder(init.dreambreakerOrder);
    if (init.wd.length < 2) setActiveSlot('wd');
    else if (init.md.length < 2) setActiveSlot('md');
    else if (init.xd1.length < 2) setActiveSlot('xd1');
    else setActiveSlot('xd2');
    setErrorMsg(null);
  }, [activeTeam, open]);

  const validation = useMemo(
    () =>
      validateMlbLineup(
        roster.map((r) => ({
          playerId: r.player_id,
          name: r.name,
          gender: r.gender,
        })),
        {
          wdPlayerIds: wd,
          mdPlayerIds: md,
          xd1PlayerIds: xd1,
          xd2PlayerIds: xd2,
          dreambreakerOrder: dbOrder,
        },
        cfg,
      ),
    [cfg, dbOrder, md, roster, wd, xd1, xd2],
  );

  const dbOnlyErrors = useMemo(() => {
    if (dbOrder.length !== 4 || new Set(dbOrder).size !== 4) {
      return ['DREAMBREAKER™: phải chọn đủ 4 VĐV khác nhau (#1 → #4).'];
    }
    if (cfg.tiebreaker_2_2.require_balanced_gender) {
      let m = 0;
      let f = 0;
      for (const pid of dbOrder) {
        const g = roster.find((r) => r.player_id === pid)?.gender;
        if (g === 'male') m += 1;
        else if (g === 'female') f += 1;
      }
      if (m !== 2 || f !== 2) {
        return [`DREAMBREAKER™ bắt buộc 2 Nam + 2 Nữ (hiện ${m} Nam + ${f} Nữ).`];
      }
    }
    return [] as string[];
  }, [cfg.tiebreaker_2_2.require_balanced_gender, dbOrder, roster]);

  if (!open || !activeTeam) return null;

  const maxDoubles = cfg.max_doubles_per_player || 2;
  const slotValueMap: Record<DoublesSlotKey, string[]> = { wd, md, xd1, xd2 };
  const setSlotMap: Record<DoublesSlotKey, (ids: string[]) => void> = {
    wd: setWd,
    md: setMd,
    xd1: setXd1,
    xd2: setXd2,
  };

  const togglePlayerInSlot = (pid: string, gender: string | null) => {
    const current = slotValueMap[activeSlot];
    const setter = setSlotMap[activeSlot];
    if (current.includes(pid)) {
      setter(current.filter((x) => x !== pid));
      return;
    }

    if (activeSlot === 'wd' && gender !== 'female') return;
    if (activeSlot === 'md' && gender !== 'male') return;

    if (activeSlot === 'xd1' || activeSlot === 'xd2') {
      const otherMixed = activeSlot === 'xd1' ? xd2 : xd1;
      if (otherMixed.includes(pid)) return;
      if (current.length === 1) {
        const firstGender = roster.find((r) => r.player_id === current[0])?.gender;
        if (firstGender && firstGender === gender) {
          // Replace the same-gender player cleanly for 1M+1F
          setter([pid]);
          return;
        }
      }
    }

    const curLoad = validation.playerDoublesLoad[pid] ?? 0;
    if (curLoad >= maxDoubles && current.length < 2) return;

    if (current.length >= 2) {
      setter([current[1]!, pid]);
    } else {
      setter([...current, pid]);
    }
  };

  const togglePlayerInDreambreaker = (pid: string) => {
    if (dbOrder.includes(pid)) {
      setDbOrder((prev) => prev.filter((x) => x !== pid));
    } else if (dbOrder.length < 4) {
      setDbOrder((prev) => [...prev, pid]);
    }
  };

  const moveDbIndex = (index: number, delta: -1 | 1) => {
    const nextIdx = index + delta;
    if (nextIdx < 0 || nextIdx >= dbOrder.length) return;
    setDbOrder((prev) => {
      const copy = [...prev];
      const temp = copy[index]!;
      copy[index] = copy[nextIdx]!;
      copy[nextIdx] = temp;
      return copy;
    });
  };

  const mapServerError = (raw: string): string => {
    if (raw.includes('MIXED_OVERLAP_NOT_ALLOWED')) {
      return 'XD1 và XD2 không được dùng chung bất kỳ VĐV nào.';
    }
    if (raw.includes('MAX_DOUBLES_EXCEEDED')) {
      return `Mỗi VĐV chỉ được đánh tối đa ${maxDoubles} trận đôi trong 1 trận đồng đội.`;
    }
    if (raw.includes('DREAMBREAKER_GENDER_IMBALANCE')) {
      return 'Đội hình DREAMBREAKER™ phải gồm 2 Nam và 2 Nữ.';
    }
    if (raw.includes('DREAMBREAKER_ALREADY_STARTED')) {
      return 'Trận DREAMBREAKER™ đã bắt đầu — không thể đổi thứ tự.';
    }
    if (raw.includes('FORBIDDEN')) {
      return 'Chỉ Đội trưởng của đội này hoặc BTC giải mới có quyền chốt đội hình.';
    }
    return raw;
  };

  const handleSave = async () => {
    setErrorMsg(null);
    if (mode === 'dreambreaker_only') {
      if (dbOnlyErrors.length > 0) {
        setErrorMsg(dbOnlyErrors[0]!);
        return;
      }
      setSaving(true);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { error } = await (supabase as any).rpc('update_mlb_dreambreaker_order', {
        p_parent_match_id: parentMatchId,
        p_side: side,
        p_dreambreaker_order: dbOrder,
      });
      setSaving(false);
      if (error) {
        setErrorMsg(mapServerError(error.message));
        return;
      }
      onSaved(`⚡ Đã cập nhật thứ tự 4 VĐV DREAMBREAKER™ cho ${activeTeam.name}!`);
      return;
    }

    if (!validation.valid) {
      setErrorMsg(validation.errors[0] ?? 'Đội hình chưa hợp lệ theo luật MLB.');
      return;
    }

    setSaving(true);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error } = await (supabase as any).rpc('set_mlb_match_lineup', {
      p_parent_match_id: parentMatchId,
      p_side: side,
      p_wd_ids: wd,
      p_md_ids: md,
      p_xd1_ids: xd1,
      p_xd2_ids: xd2,
      p_dreambreaker_order: dbOrder,
    });
    setSaving(false);
    if (error) {
      setErrorMsg(mapServerError(error.message));
      return;
    }
    onSaved(`✓ Đã chốt đội hình MLB (4 trận đôi + DREAMBREAKER™) cho ${activeTeam.name}!`);
  };

  const getName = (pid: string) => roster.find((r) => r.player_id === pid)?.name ?? 'VĐV';
  const getGender = (pid: string) => roster.find((r) => r.player_id === pid)?.gender;

  return (
    <div
      role="dialog"
      aria-modal="true"
      data-testid="mlb-lineup-sheet"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-lg max-h-[92dvh] overflow-y-auto rounded-t-3xl sm:rounded-2xl bg-white p-4 space-y-3.5 shadow-2xl pb-[max(1rem,env(safe-area-inset-bottom))]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Sheet Header */}
        <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-3">
          <div>
            <p className="text-[11px] font-black uppercase tracking-wider text-[#C9A227]">
              {mode === 'dreambreaker_only'
                ? '🔥 Chiến thuật DREAMBREAKER™'
                : '📋 Bảng Chốt Đội Hình MLB / MLP'}
            </p>
            <h3 className="text-base font-extrabold text-[#0F3D2E]">{activeTeam.name}</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-full bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-600"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Team Side Toggle for BTC */}
        {canEditA && canEditB && teamA && teamB && (
          <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-slate-100 p-1">
            <button
              type="button"
              data-testid="lineup-side-a-btn"
              onClick={() => setSide('a')}
              className={`min-h-[40px] px-2 rounded-lg text-xs font-extrabold truncate transition ${
                side === 'a' ? 'bg-[#0F3D2E] text-white shadow-xs' : 'text-slate-600'
              }`}
            >
              Đội A: {teamA.name}
            </button>
            <button
              type="button"
              data-testid="lineup-side-b-btn"
              onClick={() => setSide('b')}
              className={`min-h-[40px] px-2 rounded-lg text-xs font-extrabold truncate transition ${
                side === 'b' ? 'bg-[#0F3D2E] text-white shadow-xs' : 'text-slate-600'
              }`}
            >
              Đội B: {teamB.name}
            </button>
          </div>
        )}

        {/* Section Tabs */}
        {mode === 'full' && (
          <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-emerald-50 p-1 border border-emerald-200">
            <button
              type="button"
              data-testid="lineup-tab-doubles"
              onClick={() => setActiveTab('doubles')}
              className={`min-h-[40px] rounded-lg text-xs font-extrabold transition ${
                activeTab === 'doubles'
                  ? 'bg-[#0F3D2E] text-white shadow-xs'
                  : 'text-[#0F3D2E]/80'
              }`}
            >
              1. 4 Trận Đôi (WD, MD, XD1, XD2)
            </button>
            <button
              type="button"
              data-testid="lineup-tab-dreambreaker"
              onClick={() => setActiveTab('dreambreaker')}
              className={`min-h-[40px] rounded-lg text-xs font-extrabold transition ${
                activeTab === 'dreambreaker'
                  ? 'bg-[#C81E3A] text-white shadow-xs'
                  : 'text-[#0F3D2E]/80'
              }`}
            >
              2. Thứ tự DREAMBREAKER™ ({dbOrder.length}/4)
            </button>
          </div>
        )}

        {/* PART 1: 4 DOUBLES */}
        {mode === 'full' && activeTab === 'doubles' && (
          <div className="space-y-3">
            {/* Slot Selector Pills */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
              {(
                [
                  { key: 'wd', code: 'WD', title: 'Đôi nữ', ids: wd },
                  { key: 'md', code: 'MD', title: 'Đôi nam', ids: md },
                  { key: 'xd1', code: 'XD1', title: 'Nam Nữ 1', ids: xd1 },
                  { key: 'xd2', code: 'XD2', title: 'Nam Nữ 2', ids: xd2 },
                ] as const
              ).map((s) => {
                const isSelected = activeSlot === s.key;
                const isReady = s.ids.length === 2;
                return (
                  <button
                    key={s.key}
                    type="button"
                    data-testid={`mlb-lineup-slot-pill-${s.key}`}
                    onClick={() => setActiveSlot(s.key)}
                    className={`min-h-[48px] rounded-xl border px-2 py-1.5 text-left transition ${
                      isSelected
                        ? 'border-[#0F3D2E] bg-[#0F3D2E] text-white shadow-xs'
                        : isReady
                          ? 'border-emerald-300 bg-emerald-50 text-[#0F3D2E]'
                          : 'border-amber-300 bg-amber-50/70 text-amber-950'
                    }`}
                  >
                    <div className="flex items-center justify-between text-[11px] font-black">
                      <span>{s.code}</span>
                      <span>{isReady ? '✓ 2/2' : `${s.ids.length}/2`}</span>
                    </div>
                    <p className="text-[10px] truncate opacity-85">
                      {s.ids.length > 0 ? s.ids.map(getName).join(' – ') : s.title}
                    </p>
                  </button>
                );
              })}
            </div>

            <div className="rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-xs text-slate-700 font-semibold">
              {activeSlot === 'wd' && 'Chọn 2 VĐV Nữ đánh Đôi nữ (WD):'}
              {activeSlot === 'md' && 'Chọn 2 VĐV Nam đánh Đôi nam (MD):'}
              {activeSlot === 'xd1' && 'Chọn 1 Nam + 1 Nữ cho XD1 (không trùng VĐV với XD2):'}
              {activeSlot === 'xd2' && 'Chọn 1 Nam + 1 Nữ cho XD2 (không trùng VĐV với XD1):'}
            </div>

            {/* Roster List with Doubles Load Badges */}
            <div className="space-y-1.5">
              {roster.map((mb) => {
                const pid = mb.player_id;
                const currentSlotIds = slotValueMap[activeSlot];
                const isPickedHere = currentSlotIds.includes(pid);
                const load = validation.playerDoublesLoad[pid] ?? 0;

                const wrongGender =
                  (activeSlot === 'wd' && mb.gender !== 'female') ||
                  (activeSlot === 'md' && mb.gender !== 'male');
                const usedInOtherMixed =
                  (activeSlot === 'xd1' && xd2.includes(pid)) ||
                  (activeSlot === 'xd2' && xd1.includes(pid));
                const overloaded = !isPickedHere && load >= maxDoubles && currentSlotIds.length < 2;
                const disabled = !isPickedHere && (wrongGender || usedInOtherMixed || overloaded);

                return (
                  <button
                    key={pid}
                    type="button"
                    data-testid={`lineup-player-btn-${pid}`}
                    disabled={disabled}
                    onClick={() => togglePlayerInSlot(pid, mb.gender)}
                    className={`w-full min-h-[48px] rounded-xl border px-3 py-2 flex items-center justify-between gap-2 text-left transition ${
                      isPickedHere
                        ? 'border-[#0F3D2E] bg-[#ECFDF5] text-[#0F3D2E]'
                        : disabled
                          ? 'border-slate-100 bg-slate-100 text-slate-400 cursor-not-allowed'
                          : 'border-slate-200 bg-white text-slate-900 hover:bg-slate-50'
                    }`}
                  >
                    <div className="min-w-0 flex items-center gap-2">
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-black shrink-0 ${
                          mb.gender === 'female'
                            ? 'bg-rose-100 text-[#C81E3A]'
                            : 'bg-emerald-100 text-[#0F3D2E]'
                        }`}
                      >
                        {mb.gender === 'female' ? '♀ Nữ' : '♂ Nam'}
                      </span>
                      <span className="text-sm font-bold truncate">{mb.name}</span>
                      {mb.role === 'substitute' && (
                        <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-extrabold shrink-0">
                          Dự bị
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {usedInOtherMixed && (
                        <span className="text-[10px] font-bold text-slate-400">
                          Đã ở {activeSlot === 'xd1' ? 'XD2' : 'XD1'}
                        </span>
                      )}
                      <span
                        className={`px-2 py-0.5 rounded-full text-[11px] font-extrabold tabular-nums ${
                          load >= maxDoubles
                            ? 'bg-amber-100 text-amber-900'
                            : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        ({load}/{maxDoubles})
                      </span>
                      {isPickedHere && <Check className="w-4 h-4 text-[#0F3D2E]" />}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* PART 2: DREAMBREAKER ORDER */}
        {(mode === 'dreambreaker_only' || activeTab === 'dreambreaker') && (
          <div className="space-y-3">
            <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs font-semibold text-amber-950 flex items-start gap-2">
              <Flame className="w-4 h-4 text-[#C81E3A] shrink-0 mt-0.5" />
              <span>
                Chọn <strong>2 Nam + 2 Nữ</strong> vào đội hình đơn luân phiên 4 điểm (có thể đưa{' '}
                <strong>Dự bị</strong> tươi sức vào đánh đơn), rồi sắp thứ tự <strong>#1 → #4</strong>.
              </span>
            </div>

            {/* Selected Order #1..#4 */}
            <div className="space-y-1.5">
              {dbOrder.map((pid, idx) => (
                <div
                  key={pid}
                  data-testid={`db-order-slot-${idx}`}
                  className="rounded-xl border border-[#0F3D2E]/25 bg-[#ECFDF5]/60 px-3 py-2 flex items-center justify-between gap-2"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="w-6 h-6 rounded-full bg-[#0F3D2E] text-[#FDE68A] text-xs font-black flex items-center justify-center shrink-0 tabular-nums">
                      #{idx + 1}
                    </span>
                    <span className="text-sm font-bold text-[#0F3D2E] truncate">{getName(pid)}</span>
                    <span className="text-[11px] font-semibold text-slate-500">
                      ({getGender(pid) === 'female' ? 'Nữ' : 'Nam'})
                    </span>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => moveDbIndex(idx, -1)}
                      aria-label="Lên thứ tự"
                      className="w-9 h-9 rounded-lg border border-slate-200 bg-white flex items-center justify-center text-slate-700 disabled:opacity-35"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === dbOrder.length - 1}
                      onClick={() => moveDbIndex(idx, 1)}
                      aria-label="Xuống thứ tự"
                      className="w-9 h-9 rounded-lg border border-slate-200 bg-white flex items-center justify-center text-slate-700 disabled:opacity-35"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>

            {/* Roster Picker to include/exclude players (especially for 5-6 player bench rotation) */}
            <div className="space-y-1.5 pt-1 border-t border-slate-100">
              <p className="text-[11px] font-bold text-slate-500 flex items-center gap-1">
                <Users className="w-3.5 h-3.5" />
                Chạm để bật/tắt VĐV trong 4 suất DREAMBREAKER™:
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                {roster.map((mb) => {
                  const pid = mb.player_id;
                  const active = dbOrder.includes(pid);
                  return (
                    <button
                      key={pid}
                      type="button"
                      data-testid={`db-roster-toggle-${pid}`}
                      disabled={!active && dbOrder.length >= 4}
                      onClick={() => togglePlayerInDreambreaker(pid)}
                      className={`min-h-[44px] rounded-xl border px-3 py-1.5 flex items-center justify-between gap-1.5 text-xs font-bold transition ${
                        active
                          ? 'border-[#0F3D2E] bg-[#0F3D2E] text-white'
                          : 'border-slate-200 bg-white text-slate-700 disabled:opacity-40'
                      }`}
                    >
                      <span className="truncate">
                        {mb.name} ({mb.gender === 'female' ? 'Nữ' : 'Nam'})
                        {mb.role === 'substitute' ? ' • Dự bị' : ''}
                      </span>
                      {active && <Check className="w-3.5 h-3.5 shrink-0 text-[#FDE68A]" />}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* Inline Validation */}
        {(errorMsg ||
          (mode === 'dreambreaker_only' ? dbOnlyErrors[0] : validation.errors[0])) && (
          <div
            data-testid="mlb-lineup-error"
            className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-[#C81E3A]"
          >
            {errorMsg ??
              (mode === 'dreambreaker_only' ? dbOnlyErrors[0] : validation.errors[0])}
          </div>
        )}

        <div className="grid grid-cols-2 gap-2 pt-1">
          <Button type="button" variant="outline" onClick={onClose} className="min-h-[48px]">
            Đóng
          </Button>
          <Button
            type="button"
            data-testid="save-mlb-lineup-btn"
            disabled={
              saving ||
              (mode === 'dreambreaker_only' ? dbOnlyErrors.length > 0 : !validation.valid)
            }
            onClick={() => void handleSave()}
            className="min-h-[48px] bg-[#0F3D2E] hover:bg-[#165B43] text-white font-extrabold"
          >
            {saving ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <ShieldCheck className="w-4 h-4 text-[#C9A227]" />
            )}
            <span>
              {mode === 'dreambreaker_only' ? 'Lưu thứ tự 4 VĐV' : 'Chốt đội hình MLB'}
            </span>
          </Button>
        </div>
      </div>
    </div>
  );
}
