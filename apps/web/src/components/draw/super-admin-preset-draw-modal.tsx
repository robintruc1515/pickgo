'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  CheckCircle2,
  Dices,
  Loader2,
  Shield,
  ShieldCheck,
  Sparkles,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import type { PresetDrawMode } from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { cn } from '@/lib/utils';

const GROUP_LETTERS = 'ABCDEFGHIJKLMNOP'.split('');
const GROUP_COUNT_OPTIONS = [2, 3, 4, 6, 8] as const;

export interface PresetTeamMember {
  player_id: string;
  name: string;
  role?: string | null;
  gender?: string | null;
}

export interface PresetTeamItem {
  id: string;
  name: string;
  seed: number | null;
  club_id: string | null;
  club_name: string | null;
  members: PresetTeamMember[];
}

export interface PresetRecord {
  id: string;
  tournament_id: string;
  event_id: string;
  group_count: number;
  preset_mode: PresetDrawMode;
  slot_assignments: Array<{
    group_code: string;
    slot_index: number;
    slot_code?: string;
    team_id: string;
  }>;
  status: 'draft' | 'armed' | 'consumed' | 'disabled';
  display_mode: 'standard_live_reveal' | 'show_seeded_badge';
  notes: string | null;
  consumed_draw_id: string | null;
  consumed_draw_version: number | null;
  consumed_at: string | null;
  updated_at: string;
}

interface PresetCategoryOption {
  event_id: string;
  event_name: string;
  format: string;
  category_type: string;
  group_count: number;
  team_count: number;
  preset_status: string | null;
  preset_mode: string | null;
}

export interface SuperAdminPresetDrawModalProps {
  open: boolean;
  onClose: () => void;
  eventId?: string | null;
  tournamentId?: string | null;
  tournamentName?: string | null;
  onSaved?: () => void;
}

type SlotKey = string; // e.g., "A:1"

function makeSlotKey(groupCode: string, slotIndex: number): SlotKey {
  return `${groupCode}:${slotIndex}`;
}

export function SuperAdminPresetDrawModal({
  open,
  onClose,
  eventId = null,
  tournamentId = null,
  tournamentName = null,
  onSaved,
}: SuperAdminPresetDrawModalProps) {
  const supabase = createClient();

  const [categoryOptions, setCategoryOptions] = useState<PresetCategoryOption[]>([]);
  const [activeEventId, setActiveEventId] = useState<string | null>(eventId ?? null);
  const [eventMeta, setEventMeta] = useState<{
    id: string;
    name: string;
    tournament_name: string;
    group_count: number;
  } | null>(null);
  const [teams, setTeams] = useState<PresetTeamItem[]>([]);
  const [serverPreset, setServerPreset] = useState<PresetRecord | null>(null);

  const [groupCount, setGroupCount] = useState<number>(2);
  const [presetMode, setPresetMode] = useState<PresetDrawMode>('full');
  const [displayMode, setDisplayMode] = useState<'standard_live_reveal' | 'show_seeded_badge'>(
    'standard_live_reveal',
  );
  const [slotMap, setSlotMap] = useState<Record<SlotKey, string>>({});

  // Mobile 2-tap & Swap state
  const [selectedSlotKey, setSelectedSlotKey] = useState<SlotKey | null>(null);
  const [selectedTeamId, setSelectedTeamId] = useState<string | null>(null);
  const [swapSourceSlotKey, setSwapSourceSlotKey] = useState<SlotKey | null>(null);

  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState<'arm' | 'disable' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const hydrateFromPayload = useCallback(
    (payload: {
      event: { id: string; name: string; tournament_name: string; group_count: number };
      preset: PresetRecord | null;
      teams: PresetTeamItem[];
    }) => {
      setEventMeta(payload.event);
      setTeams(payload.teams ?? []);
      setServerPreset(payload.preset);

      const maxReasonableGroups = Math.max(2, Math.floor((payload.teams?.length ?? 0) / 2));
      const initialGroups =
        payload.preset?.group_count ??
        Math.min(
          Math.max(2, payload.event.group_count || 2),
          Math.max(2, maxReasonableGroups),
        );
      setGroupCount(initialGroups);
      setPresetMode(payload.preset?.preset_mode ?? 'full');
      setDisplayMode(payload.preset?.display_mode ?? 'standard_live_reveal');

      const validTeamIds = new Set((payload.teams ?? []).map((t) => t.id));
      const nextMap: Record<SlotKey, string> = {};
      for (const a of payload.preset?.slot_assignments ?? []) {
        if (validTeamIds.has(a.team_id) && a.group_code && a.slot_index >= 1) {
          nextMap[makeSlotKey(a.group_code.toUpperCase(), a.slot_index)] = a.team_id;
        }
      }
      setSlotMap(nextMap);
      setSelectedSlotKey(null);
      setSelectedTeamId(null);
      setSwapSourceSlotKey(null);
    },
    [],
  );

  const loadPresetForEvent = useCallback(
    async (targetEventId: string) => {
      setLoading(true);
      setError(null);
      setFeedback(null);
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { data, error: rpcErr } = await (supabase as any).rpc('admin_get_event_draw_preset', {
          p_event_id: targetEventId,
        });
        if (rpcErr) {
          setError(rpcErr.message || 'Không thể tải kịch bản chia bảng.');
          return;
        }
        if (data) {
          hydrateFromPayload(
            data as {
              event: { id: string; name: string; tournament_name: string; group_count: number };
              preset: PresetRecord | null;
              teams: PresetTeamItem[];
            },
          );
        }
      } finally {
        setLoading(false);
      }
    },
    [hydrateFromPayload, supabase],
  );

  useEffect(() => {
    if (!open) return;
    setError(null);
    setFeedback(null);

    if (eventId) {
      setActiveEventId(eventId);
      setCategoryOptions([]);
      void loadPresetForEvent(eventId);
      return;
    }

    if (tournamentId) {
      setLoading(true);
      void (async () => {
        try {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const { data, error: listErr } = await (supabase as any).rpc(
            'admin_list_tournament_draw_preset_events',
            { p_tournament_id: tournamentId },
          );
          if (listErr) {
            setError(listErr.message || 'Không thể tải danh sách nội dung chia bảng.');
            return;
          }
          const events = ((data as { events?: PresetCategoryOption[] } | null)?.events ?? []);
          setCategoryOptions(events);
          if (events.length > 0) {
            const firstId = events[0]!.event_id;
            setActiveEventId(firstId);
            await loadPresetForEvent(firstId);
          } else {
            setActiveEventId(null);
            setEventMeta(null);
            setTeams([]);
            setServerPreset(null);
            setSlotMap({});
          }
        } finally {
          setLoading(false);
        }
      })();
    }
  }, [eventId, loadPresetForEvent, open, supabase, tournamentId]);

  const groupCodes = useMemo(() => GROUP_LETTERS.slice(0, groupCount), [groupCount]);

  const teamById = useMemo(() => {
    const map = new Map<string, PresetTeamItem>();
    for (const t of teams) map.set(t.id, t);
    return map;
  }, [teams]);

  const slotsPerGroup = useMemo(() => {
    if (teams.length === 0) return 3;
    return Math.max(2, Math.ceil(teams.length / groupCount));
  }, [groupCount, teams.length]);

  const assignedTeamIds = useMemo(() => new Set(Object.values(slotMap)), [slotMap]);
  const unassignedTeams = useMemo(
    () => teams.filter((t) => !assignedTeamIds.has(t.id)),
    [assignedTeamIds, teams],
  );

  const groupSizes = useMemo(() => {
    return groupCodes.map((code) => {
      let count = 0;
      for (let s = 1; s <= slotsPerGroup; s++) {
        if (slotMap[makeSlotKey(code, s)]) count += 1;
      }
      return { code, count };
    });
  }, [groupCodes, slotMap, slotsPerGroup]);

  const sizeBalanceWarning = useMemo(() => {
    if (teams.length < groupCount * 2) {
      return `Nội dung hiện có ${teams.length} đội, cần tối thiểu ${groupCount * 2} đội cho ${groupCount} bảng.`;
    }
    if (presetMode === 'full' && unassignedTeams.length > 0) {
      return `Chế độ Sắp xếp toàn bộ cần xếp đủ ${teams.length} đội (còn ${unassignedTeams.length} đội chưa xếp).`;
    }
    const counts = groupSizes.map((g) => g.count);
    if (presetMode === 'full' && counts.length > 0 && Math.max(...counts) - Math.min(...counts) > 1) {
      return 'Chênh lệch số đội giữa các bảng vượt quá 1 đội. Vui lòng cân lại.';
    }
    if (presetMode === 'partial' && assignedTeamIds.size === 0) {
      return 'Chế độ Khóa một phần cần khóa ít nhất 1 đội vào bảng.';
    }
    return null;
  }, [assignedTeamIds.size, groupCount, groupSizes, presetMode, teams.length, unassignedTeams.length]);

  const handleGroupCountChange = (nextCount: number) => {
    setGroupCount(nextCount);
    const validCodes = new Set(GROUP_LETTERS.slice(0, nextCount));
    const nextSlotsPerGroup = Math.max(2, Math.ceil(Math.max(teams.length, nextCount * 2) / nextCount));
    setSlotMap((prev) => {
      const next: Record<SlotKey, string> = {};
      for (const [k, tid] of Object.entries(prev)) {
        const [code, idxStr] = k.split(':');
        const idx = Number(idxStr);
        if (code && validCodes.has(code) && idx >= 1 && idx <= nextSlotsPerGroup) {
          next[k] = tid;
        }
      }
      return next;
    });
    setSelectedSlotKey(null);
    setSwapSourceSlotKey(null);
  };

  const assignTeamToSlot = (teamId: string, targetKey: SlotKey) => {
    setSlotMap((prev) => {
      const next = { ...prev };
      // Find if teamId was already in another slot
      const prevSlotOfTeam = Object.entries(next).find(([, v]) => v === teamId)?.[0];
      const existingTargetTeam = next[targetKey];

      if (prevSlotOfTeam && prevSlotOfTeam !== targetKey) {
        if (existingTargetTeam) {
          next[prevSlotOfTeam] = existingTargetTeam;
        } else {
          delete next[prevSlotOfTeam];
        }
      }
      next[targetKey] = teamId;
      return next;
    });
    setSelectedSlotKey(null);
    setSelectedTeamId(null);
    setSwapSourceSlotKey(null);
  };

  const handleSlotClick = (key: SlotKey) => {
    const occupantId = slotMap[key];

    if (swapSourceSlotKey) {
      if (swapSourceSlotKey === key) {
        setSwapSourceSlotKey(null);
        return;
      }
      const sourceTeam = slotMap[swapSourceSlotKey];
      if (!sourceTeam) {
        setSwapSourceSlotKey(null);
        return;
      }
      setSlotMap((prev) => {
        const next = { ...prev };
        const destTeam = next[key];
        next[key] = sourceTeam;
        if (destTeam) {
          next[swapSourceSlotKey] = destTeam;
        } else {
          delete next[swapSourceSlotKey];
        }
        return next;
      });
      setSwapSourceSlotKey(null);
      setSelectedSlotKey(null);
      setSelectedTeamId(null);
      return;
    }

    if (selectedTeamId) {
      assignTeamToSlot(selectedTeamId, key);
      return;
    }

    if (occupantId && selectedSlotKey && selectedSlotKey !== key) {
      assignTeamToSlot(occupantId, selectedSlotKey);
      return;
    }

    setSelectedSlotKey((prev) => (prev === key ? null : key));
  };

  const handleTeamChipClick = (teamId: string) => {
    if (selectedSlotKey) {
      assignTeamToSlot(teamId, selectedSlotKey);
      return;
    }
    setSelectedTeamId((prev) => (prev === teamId ? null : teamId));
  };

  const handleRemoveFromSlot = (key: SlotKey) => {
    setSlotMap((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
    if (swapSourceSlotKey === key) setSwapSourceSlotKey(null);
    if (selectedSlotKey === key) setSelectedSlotKey(null);
  };

  const handleFillRemainingRandom = () => {
    if (unassignedTeams.length === 0) return;
    const shuffled = [...unassignedTeams];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = shuffled[i]!;
      shuffled[i] = shuffled[j]!;
      shuffled[j] = tmp;
    }

    const baseSize = Math.floor(teams.length / groupCount);
    let extra = teams.length % groupCount;
    const capByGroup: Record<string, number> = {};
    for (const code of groupCodes) {
      const currentCount = groupSizes.find((g) => g.code === code)?.count ?? 0;
      if (currentCount > baseSize) {
        capByGroup[code] = baseSize + 1;
        extra = Math.max(0, extra - 1);
      } else {
        capByGroup[code] = baseSize;
      }
    }
    for (const code of groupCodes) {
      if (extra <= 0) break;
      if (capByGroup[code] === baseSize) {
        capByGroup[code] = baseSize + 1;
        extra -= 1;
      }
    }

    setSlotMap((prev) => {
      const next = { ...prev };
      let cursor = 0;
      // Round-robin fill across groups up to capByGroup
      let progressed = true;
      while (cursor < shuffled.length && progressed) {
        progressed = false;
        for (const code of groupCodes) {
          if (cursor >= shuffled.length) break;
          const cap = capByGroup[code] ?? slotsPerGroup;
          for (let s = 1; s <= cap; s++) {
            const key = makeSlotKey(code, s);
            if (!next[key]) {
              next[key] = shuffled[cursor++]!.id;
              progressed = true;
              break;
            }
          }
        }
      }
      return next;
    });
    setFeedback('Đã điền ngẫu nhiên các đội còn lại vào ô trống cân bằng.');
  };

  const handleSaveAndArm = async () => {
    if (!activeEventId) return;
    setSaving('arm');
    setError(null);
    setFeedback(null);
    try {
      const assignmentsPayload = Object.entries(slotMap)
        .map(([key, teamId]) => {
          const [group_code, idxStr] = key.split(':');
          const slot_index = Number(idxStr);
          return {
            group_code: String(group_code),
            slot_index,
            slot_code: `${group_code}${slot_index}`,
            team_id: teamId,
          };
        })
        .sort((a, b) =>
          a.group_code === b.group_code
            ? a.slot_index - b.slot_index
            : a.group_code.localeCompare(b.group_code),
        );

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { error: rpcErr } = await (supabase as any).rpc('admin_upsert_event_draw_preset', {
        p_event_id: activeEventId,
        p_group_count: groupCount,
        p_preset_mode: presetMode,
        p_slot_assignments: assignmentsPayload,
        p_status: 'armed',
        p_display_mode: displayMode,
        p_notes: null,
      });

      if (rpcErr) {
        setError(rpcErr.message || 'Không thể lưu kịch bản chia bảng.');
        return;
      }

      await loadPresetForEvent(activeEventId);
      setFeedback('🛡️ Đã lưu & kích hoạt kịch bản (Armed) cho lần quay chia bảng tiếp theo!');
      onSaved?.();
    } finally {
      setSaving(null);
    }
  };

  const handleDisablePreset = async () => {
    if (!activeEventId) return;
    setSaving('disable');
    setError(null);
    setFeedback(null);
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { error: rpcErr } = await (supabase as any).rpc(
        'admin_clear_or_disable_event_draw_preset',
        { p_event_id: activeEventId },
      );
      if (rpcErr) {
        setError(rpcErr.message || 'Không thể tắt kịch bản chia bảng.');
        return;
      }
      await loadPresetForEvent(activeEventId);
      setFeedback('Đã tắt kịch bản — lần quay tiếp theo sẽ chạy bốc thăm ngẫu nhiên chuẩn.');
      onSaved?.();
    } finally {
      setSaving(null);
    }
  };

  if (!open) return null;

  const statusBadge = (() => {
    if (!serverPreset || serverPreset.status === 'disabled' || serverPreset.status === 'draft') {
      return {
        label: '⚪ Chưa kích hoạt',
        cls: 'bg-slate-100 text-slate-700 border-slate-200',
      };
    }
    if (serverPreset.status === 'armed') {
      return {
        label: '🟢 Đang bật sẵn sàng cho lần quay tới (Armed)',
        cls: 'bg-emerald-50 text-[#0F3D2E] border-emerald-300',
      };
    }
    return {
      label: `✓ Đã dùng ở lần quay #${serverPreset.consumed_draw_version ?? '?'}`,
      cls: 'bg-amber-50 text-amber-900 border-amber-300',
    };
  })();

  return (
    <div
      role="dialog"
      aria-modal="true"
      data-testid="super-admin-preset-draw-modal"
      className="fixed inset-0 z-[90] flex items-end sm:items-center justify-center bg-black/65 p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-4xl max-h-[94dvh] sm:max-h-[90vh] flex flex-col rounded-t-3xl sm:rounded-3xl bg-white shadow-2xl overflow-hidden border border-[#C9A227]/40"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="bg-gradient-to-r from-[#0F3D2E] via-[#165B43] to-[#0F3D2E] px-4 py-3.5 text-white flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded-full bg-[#C9A227] px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wide text-[#071D15]">
                <Shield className="h-3 w-3" />
                Super Admin Only
              </span>
              <span
                data-testid="preset-status-badge"
                className={cn(
                  'inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-bold',
                  statusBadge.cls,
                )}
              >
                {statusBadge.label}
              </span>
            </div>
            <h3 className="text-base font-extrabold leading-tight truncate">
              Kịch bản Sắp xếp Bảng đấu trước khi Quay
            </h3>
            <p className="text-xs text-emerald-100/90 truncate">
              {eventMeta?.tournament_name || tournamentName || 'Giải đấu'}
              {eventMeta ? ` • ${eventMeta.name} (${teams.length} đội)` : ''}
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng bảng sắp xếp"
            className="min-h-[44px] min-w-[44px] rounded-full bg-white/15 flex items-center justify-center text-white hover:bg-white/25 shrink-0"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4 bg-[#F8FAFC]">
          {/* Category selector when opened from /admin */}
          {categoryOptions.length > 1 && (
            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
              {categoryOptions.map((cat) => {
                const active = cat.event_id === activeEventId;
                return (
                  <button
                    key={cat.event_id}
                    type="button"
                    onClick={() => {
                      setActiveEventId(cat.event_id);
                      void loadPresetForEvent(cat.event_id);
                    }}
                    className={cn(
                      'min-h-[44px] rounded-xl px-3.5 text-xs font-bold whitespace-nowrap border transition',
                      active
                        ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50',
                    )}
                  >
                    {cat.event_name} ({cat.team_count} đội)
                    {cat.preset_status === 'armed' ? ' 🟢' : ''}
                  </button>
                );
              })}
            </div>
          )}

          {loading ? (
            <div className="py-16 flex flex-col items-center justify-center gap-2 text-slate-500 text-xs">
              <Loader2 className="h-6 w-6 animate-spin text-[#0F3D2E]" />
              <span>Đang tải danh sách đội &amp; kịch bản...</span>
            </div>
          ) : !activeEventId || (categoryOptions.length === 0 && !eventMeta) ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center space-y-2">
              <Sparkles className="h-7 w-7 mx-auto text-[#C9A227]" />
              <p className="text-sm font-bold text-slate-800">
                Chưa có nội dung Chia bảng → Knockout (rr_to_ko)
              </p>
              <p className="text-xs text-slate-500">
                Kịch bản sắp xếp bảng chỉ áp dụng cho nội dung có vòng bảng chia nhiều bảng.
              </p>
            </div>
          ) : (
            <>
              {/* Quick Config Card */}
              <div className="rounded-2xl border border-slate-200/80 bg-white p-3.5 space-y-3">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {/* Group count */}
                  <div className="space-y-1.5">
                    <label className="text-xs font-extrabold text-[#0F3D2E]">
                      1. Số bảng đấu
                    </label>
                    <div className="grid grid-cols-5 gap-1.5">
                      {GROUP_COUNT_OPTIONS.map((cnt) => {
                        const disabled = teams.length < cnt * 2;
                        const active = groupCount === cnt;
                        return (
                          <button
                            key={cnt}
                            type="button"
                            disabled={disabled}
                            data-testid={`preset-group-count-${cnt}`}
                            onClick={() => handleGroupCountChange(cnt)}
                            className={cn(
                              'min-h-[44px] rounded-xl border text-xs font-bold transition disabled:opacity-40',
                              active
                                ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50',
                            )}
                          >
                            {cnt} bảng
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Mode */}
                  <div className="space-y-1.5">
                    <label className="text-xs font-extrabold text-[#0F3D2E]">
                      2. Chế độ áp dụng
                    </label>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        data-testid="preset-mode-full"
                        onClick={() => setPresetMode('full')}
                        className={cn(
                          'min-h-[44px] rounded-xl border px-2.5 text-xs font-bold transition',
                          presetMode === 'full'
                            ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50',
                        )}
                      >
                        Sắp xếp toàn bộ (100%)
                      </button>
                      <button
                        type="button"
                        data-testid="preset-mode-partial"
                        onClick={() => setPresetMode('partial')}
                        className={cn(
                          'min-h-[44px] rounded-xl border px-2.5 text-xs font-bold transition',
                          presetMode === 'partial'
                            ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50',
                        )}
                      >
                        Chỉ khóa một số đội
                      </button>
                    </div>
                  </div>
                </div>

                {/* Display label + Utility fill button */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] font-bold text-slate-500">Hiển thị lúc quay:</span>
                    {(
                      [
                        { id: 'standard_live_reveal', label: 'Quay tiêu chuẩn' },
                        { id: 'show_seeded_badge', label: 'Nhãn Hạt giống' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setDisplayMode(opt.id)}
                        className={cn(
                          'min-h-[36px] rounded-lg px-2.5 text-[11px] font-bold border transition',
                          displayMode === opt.id
                            ? 'border-[#C9A227] bg-[#FFFDF5] text-[#0F3D2E]'
                            : 'border-slate-200 bg-white text-slate-600',
                        )}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>

                  <button
                    type="button"
                    data-testid="preset-fill-random-btn"
                    disabled={unassignedTeams.length === 0}
                    onClick={handleFillRemainingRandom}
                    className="min-h-[44px] rounded-xl border border-[#C9A227] bg-[#FFFDF5] px-3 text-xs font-extrabold text-[#0F3D2E] hover:bg-[#FEF3C7] disabled:opacity-45 inline-flex items-center gap-1.5"
                  >
                    <Dices className="h-4 w-4 text-[#C9A227]" />
                    <span>🎲 Điền ngẫu nhiên các ô còn trống ({unassignedTeams.length})</span>
                  </button>
                </div>
              </div>

              {/* Mobile helper hint */}
              {(selectedSlotKey || selectedTeamId || swapSourceSlotKey) && (
                <div className="rounded-xl border border-[#C9A227] bg-[#FFFBEB] px-3 py-2 text-xs font-bold text-[#92400E] flex items-center justify-between gap-2">
                  <span>
                    {swapSourceSlotKey
                      ? `⇄ Đang đổi vị trí từ ô ${swapSourceSlotKey.replace(':', '')} — chạm vào ô đích để hoán đổi.`
                      : selectedSlotKey
                        ? `📍 Đang chọn ô ${selectedSlotKey.replace(':', '')} — chạm một đội bên dưới để xếp vào.`
                        : `✅ Đã chọn "${teamById.get(selectedTeamId ?? '')?.name ?? ''}" — chạm vào một ô bảng đấu (A1, B2...) để đặt vào.`}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedSlotKey(null);
                      setSelectedTeamId(null);
                      setSwapSourceSlotKey(null);
                    }}
                    className="text-[11px] underline shrink-0"
                  >
                    Hủy chọn
                  </button>
                </div>
              )}

              {/* Unassigned Teams Pool */}
              <div className="rounded-2xl border border-slate-200/80 bg-white p-3.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-extrabold text-[#0F3D2E] flex items-center gap-1.5">
                    <Users className="h-3.5 w-3.5 text-[#C9A227]" />
                    <span>Đội chưa xếp ({unassignedTeams.length} / {teams.length} đội)</span>
                  </p>
                  <span className="text-[11px] text-slate-500">
                    Chạm đội → Chạm ô (hoặc kéo thả)
                  </span>
                </div>

                {unassignedTeams.length === 0 ? (
                  <p className="rounded-xl bg-[#ECFDF5] border border-emerald-200 px-3 py-2 text-xs font-semibold text-[#0F3D2E]">
                    ✓ Tất cả {teams.length} đội đã được xếp vào các bảng đấu.
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {unassignedTeams.map((team) => {
                      const isPicked = selectedTeamId === team.id;
                      const memberSummary = team.members.map((m) => m.name).filter(Boolean).join(' • ');
                      return (
                        <button
                          key={team.id}
                          type="button"
                          draggable
                          data-testid={`preset-unassigned-team-${team.id}`}
                          onDragStart={(e) => {
                            e.dataTransfer.setData('text/plain', team.id);
                          }}
                          onClick={() => handleTeamChipClick(team.id)}
                          className={cn(
                            'min-h-[44px] max-w-full rounded-xl border px-3 py-1.5 text-left transition cursor-pointer',
                            isPicked
                              ? 'border-[#0F3D2E] bg-[#ECFDF5] ring-2 ring-[#0F3D2E]'
                              : 'border-slate-200 bg-[#F8FAFC] hover:border-[#C9A227]',
                          )}
                        >
                          <div className="text-xs font-extrabold text-[#0F172A] truncate">
                            {team.name}
                          </div>
                          {memberSummary && (
                            <div className="text-[11px] text-slate-500 truncate max-w-[240px]">
                              {memberSummary}
                            </div>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Group Columns */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {groupCodes.map((code) => {
                  const gCount = groupSizes.find((g) => g.code === code)?.count ?? 0;
                  return (
                    <div
                      key={code}
                      data-testid={`preset-group-card-${code}`}
                      className="rounded-2xl border border-slate-200 bg-white p-3 space-y-2 shadow-xs"
                    >
                      <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-slate-100">
                        <span className="text-sm font-extrabold text-[#0F3D2E]">
                          Bảng {code}
                        </span>
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-600 tabular-nums">
                          {gCount}/{slotsPerGroup} đội
                        </span>
                      </div>

                      <div className="space-y-2">
                        {Array.from({ length: slotsPerGroup }, (_, idx) => idx + 1).map((slotIdx) => {
                          const key = makeSlotKey(code, slotIdx);
                          const teamId = slotMap[key];
                          const team = teamId ? teamById.get(teamId) : null;
                          const isSelectedTarget = selectedSlotKey === key;
                          const isSwapSource = swapSourceSlotKey === key;
                          const memberSummary = team
                            ? team.members.map((m) => m.name).filter(Boolean).join(' • ')
                            : '';

                          return (
                            <div
                              key={key}
                              onDragOver={(e) => e.preventDefault()}
                              onDrop={(e) => {
                                e.preventDefault();
                                const draggedId = e.dataTransfer.getData('text/plain');
                                if (draggedId) assignTeamToSlot(draggedId, key);
                              }}
                              className={cn(
                                'rounded-xl border p-2 transition',
                                isSwapSource
                                  ? 'border-[#C81E3A] bg-rose-50 ring-2 ring-[#C81E3A]/40'
                                  : isSelectedTarget
                                    ? 'border-[#C9A227] bg-[#FFFBEB] ring-2 ring-[#C9A227]/50'
                                    : team
                                      ? 'border-emerald-200 bg-[#F8FAFC]'
                                      : 'border-dashed border-slate-300 bg-white',
                              )}
                            >
                              <div className="flex items-center justify-between gap-1.5">
                                <button
                                  type="button"
                                  data-testid={`preset-slot-${code}${slotIdx}`}
                                  onClick={() => handleSlotClick(key)}
                                  className="min-h-[40px] flex-1 min-w-0 flex items-center gap-2 text-left"
                                >
                                  <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#0F3D2E] text-[11px] font-extrabold text-[#FDE68A] tabular-nums">
                                    {code}
                                    {slotIdx}
                                  </span>
                                  {team ? (
                                    <div className="min-w-0 flex-1">
                                      <p className="text-xs font-extrabold text-[#0F172A] truncate">
                                        {team.name}
                                      </p>
                                      {memberSummary && (
                                        <p className="text-[10.5px] text-slate-500 truncate">
                                          {memberSummary}
                                        </p>
                                      )}
                                    </div>
                                  ) : (
                                    <span className="text-xs font-medium text-slate-400">
                                      {selectedTeamId
                                        ? '+ Chạm để đặt đội vào đây'
                                        : '+ Chạm để chọn đội'}
                                    </span>
                                  )}
                                </button>

                                {team && (
                                  <div className="flex items-center gap-1 shrink-0">
                                    <button
                                      type="button"
                                      title="Đổi vị trí với ô khác"
                                      aria-label={`Đổi vị trí ${code}${slotIdx}`}
                                      onClick={() =>
                                        setSwapSourceSlotKey((prev) => (prev === key ? null : key))
                                      }
                                      className={cn(
                                        'h-8 w-8 rounded-lg border flex items-center justify-center transition',
                                        isSwapSource
                                          ? 'border-[#C81E3A] bg-[#C81E3A] text-white'
                                          : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100',
                                      )}
                                    >
                                      <ArrowLeftRight className="h-3.5 w-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      title="Gỡ khỏi ô này"
                                      aria-label={`Gỡ khỏi ${code}${slotIdx}`}
                                      onClick={() => handleRemoveFromSlot(key)}
                                      className="h-8 w-8 rounded-lg border border-slate-200 bg-white text-slate-500 hover:text-[#C81E3A] hover:border-rose-200 flex items-center justify-center transition"
                                    >
                                      <Trash2 className="h-3.5 w-3.5" />
                                    </button>
                                  </div>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>

              {sizeBalanceWarning && (
                <div
                  data-testid="preset-validation-warning"
                  className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2.5 text-xs font-semibold text-amber-900 flex items-start gap-2"
                >
                  <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-700" />
                  <span>{sizeBalanceWarning}</span>
                </div>
              )}

              {error && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 text-xs font-semibold text-red-700">
                  {error}
                </div>
              )}
              {feedback && (
                <div className="rounded-xl border border-emerald-200 bg-[#ECFDF5] px-3 py-2.5 text-xs font-semibold text-[#0F3D2E] flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-[#165B43]" />
                  <span>{feedback}</span>
                </div>
              )}
            </>
          )}
        </div>

        {/* Sticky Footer */}
        <div className="border-t border-slate-200 bg-white px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            data-testid="preset-disable-btn"
            disabled={saving !== null || loading || !activeEventId}
            onClick={() => void handleDisablePreset()}
            className="min-h-[48px] rounded-xl border border-slate-300 bg-white px-4 text-xs font-extrabold text-slate-700 hover:bg-slate-50 disabled:opacity-45"
          >
            {saving === 'disable' ? 'Đang tắt...' : 'Tắt kịch bản'}
          </button>

          <button
            type="button"
            data-testid="preset-save-arm-btn"
            disabled={saving !== null || loading || !activeEventId || Boolean(sizeBalanceWarning)}
            onClick={() => void handleSaveAndArm()}
            className="min-h-[48px] flex-1 sm:flex-initial rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] px-5 text-xs font-extrabold text-white shadow-md disabled:opacity-45 inline-flex items-center justify-center gap-2"
          >
            {saving === 'arm' ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <ShieldCheck className="h-4 w-4 text-[#C9A227]" />
            )}
            <span>🛡️ Lưu &amp; Kích hoạt cho lần quay tới</span>
          </button>
        </div>
      </div>
    </div>
  );
}
