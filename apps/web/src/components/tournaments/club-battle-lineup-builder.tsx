'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Loader2,
  Lock,
  Save,
  ShieldAlert,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import {
  CLUB_BATTLE_CATEGORY_META,
  computeClubBattlePlayerCategoryMap,
  DEFAULT_CLUB_VS_CLUB_BATTLE_CONFIG,
  getClubBattleDynamicSlots,
  parseClubVsClubBattleConfig,
  validateClubBattleLineup,
  type ClubBattleDynamicSlotDescriptor,
  type ClubBattleLineupSlots,
  type ClubBattlePart1Category,
  type ClubBattleRosterPlayer,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export interface ClubBattleLineupBuilderProps {
  eventId: string;
  teamId?: string | null;
  initialTeamName?: string;
  initialRoster?: ClubBattleRosterPlayer[];
  initialSlots?: ClubBattleLineupSlots;
  clubBattleConfig?: unknown;
  maxCategoriesPerPlayer?: number | null;
  lineupLocked?: boolean;
  isAdmin?: boolean;
  onSaved?: (payload: {
    team_id: string;
    team_name: string;
    roster_players: Array<{ player_id: string; name: string; gender: string }>;
    lineup_slots: ClubBattleLineupSlots;
  }) => void | Promise<void>;
}

export function ClubBattleLineupBuilder({
  eventId,
  teamId = null,
  initialTeamName = '',
  initialRoster = [],
  initialSlots = {},
  clubBattleConfig,
  maxCategoriesPerPlayer,
  lineupLocked = false,
  isAdmin = false,
  onSaved,
}: ClubBattleLineupBuilderProps) {
  const supabase = useMemo(() => createClient(), []);

  const cbCfg = useMemo(
    () =>
      parseClubVsClubBattleConfig(clubBattleConfig) ??
      DEFAULT_CLUB_VS_CLUB_BATTLE_CONFIG,
    [clubBattleConfig],
  );

  const effectiveMaxCats =
    maxCategoriesPerPlayer !== undefined
      ? maxCategoriesPerPlayer
      : cbCfg.max_categories_per_player;

  const dynamicSlots = useMemo(
    () => getClubBattleDynamicSlots(cbCfg.part1_categories),
    [cbCfg.part1_categories],
  );

  const groupedSlots = useMemo(() => {
    const groups: Array<{
      category: ClubBattlePart1Category;
      title: string;
      subtitle: string;
      items: ClubBattleDynamicSlotDescriptor[];
    }> = [];

    for (const catCfg of cbCfg.part1_categories) {
      if (!catCfg.enabled || catCfg.slots_per_club <= 0) continue;
      const items = dynamicSlots.filter((s) => s.category === catCfg.code);
      if (items.length === 0) continue;
      const meta = CLUB_BATTLE_CATEGORY_META[catCfg.code];
      const unit = meta.teamSize === 1 ? 'VĐV' : 'cặp';
      const subtitle =
        catCfg.code === 'MD'
          ? 'Mỗi cặp gồm 2 VĐV Nam'
          : catCfg.code === 'WD'
            ? 'Mỗi cặp gồm 2 VĐV Nữ'
            : catCfg.code === 'XD'
              ? 'Mỗi cặp gồm 1 VĐV Nam + 1 VĐV Nữ'
              : catCfg.code === 'MS'
                ? 'Mỗi suất gồm 1 VĐV Nam'
                : 'Mỗi suất gồm 1 VĐV Nữ';
      groups.push({
        category: catCfg.code,
        title: `${catCfg.label || meta.label} (${catCfg.slots_per_club} ${unit})`,
        subtitle,
        items,
      });
    }
    return groups;
  }, [cbCfg.part1_categories, dynamicSlots]);

  const [teamName, setTeamName] = useState(initialTeamName);
  const [roster, setRoster] = useState<ClubBattleRosterPlayer[]>(initialRoster);
  const [slots, setSlots] = useState<ClubBattleLineupSlots>(() => {
    const init: ClubBattleLineupSlots = {};
    for (const d of dynamicSlots) {
      init[d.slotKey] = [...(initialSlots[d.slotKey] ?? [])];
    }
    return init;
  });

  useEffect(() => {
    setSlots((prev) => {
      const next: ClubBattleLineupSlots = { ...prev };
      for (const d of dynamicSlots) {
        if (!next[d.slotKey]) {
          next[d.slotKey] = [...(initialSlots[d.slotKey] ?? [])];
        }
      }
      return next;
    });
  }, [dynamicSlots, initialSlots]);

  const [newName, setNewName] = useState('');
  const [newGender, setNewGender] = useState<'male' | 'female'>('male');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const disabledEdit = lineupLocked && !isAdmin;

  const { categoriesByPlayer, categoryCountByPlayer } = useMemo(
    () => computeClubBattlePlayerCategoryMap(slots, cbCfg.part1_categories),
    [slots, cbCfg.part1_categories],
  );

  const validation = useMemo(
    () =>
      validateClubBattleLineup(
        roster,
        slots,
        effectiveMaxCats,
        cbCfg.part1_categories,
      ),
    [roster, slots, effectiveMaxCats, cbCfg.part1_categories],
  );

  const filledSlotCount = useMemo(
    () =>
      dynamicSlots.filter(
        (d) => (slots[d.slotKey]?.filter(Boolean).length ?? 0) === d.teamSize,
      ).length,
    [slots, dynamicSlots],
  );

  const handleAddPlayer = () => {
    const clean = newName.trim();
    if (!clean) return;
    const tempId = `temp-${crypto.randomUUID()}`;
    setRoster((prev) => [
      ...prev,
      { playerId: tempId, name: clean, gender: newGender },
    ]);
    setNewName('');
    setError('');
  };

  const handleRemovePlayer = (playerId: string) => {
    if (disabledEdit) return;
    setRoster((prev) => prev.filter((p) => p.playerId !== playerId));
    setSlots((prev) => {
      const next: ClubBattleLineupSlots = { ...prev };
      for (const d of dynamicSlots) {
        next[d.slotKey] = (prev[d.slotKey] ?? []).map((id) =>
          id === playerId ? '' : id,
        );
      }
      return next;
    });
  };

  const handleSlotChange = (
    desc: ClubBattleDynamicSlotDescriptor,
    posIndex: number,
    playerId: string,
  ) => {
    if (disabledEdit) return;
    setError('');
    setSuccessMsg('');
    setSlots((prev) => {
      const arr = Array.from(
        { length: desc.teamSize },
        (_, i) => prev[desc.slotKey]?.[i] ?? '',
      );
      arr[posIndex] = playerId;
      return {
        ...prev,
        [desc.slotKey]: arr,
      };
    });
  };

  const handleSave = async () => {
    setError('');
    setSuccessMsg('');
    if (!teamName.trim()) {
      setError('Vui lòng nhập Tên CLB.');
      return;
    }
    if (!validation.valid) {
      setError(
        validation.error ??
          `Vui lòng hoàn thiện đủ ${dynamicSlots.length} suất Phần 1.`,
      );
      return;
    }

    setSaving(true);
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error: rpcErr } = await (supabase as any).rpc(
        'save_club_battle_lineup',
        {
          p_event_id: eventId,
          p_team_id: teamId,
          p_team_name: teamName.trim(),
          p_roster_players: roster.map((p) => ({
            player_id: p.playerId,
            name: p.name ?? '',
            gender: p.gender ?? 'male',
          })),
          p_lineup_slots: slots,
        },
      );

      if (rpcErr) {
        const msg = rpcErr.message ?? 'Không thể lưu đội hình CLB.';
        if (msg.includes('MAX_CATEGORIES_EXCEEDED')) {
          setError(
            `Ràng buộc cứng: Mỗi VĐV chỉ được tham gia tối đa ${effectiveMaxCats ?? 2} nội dung ở Phần 1.`,
          );
        } else if (msg.includes('MAX_TWO_CLUB_TEAMS')) {
          setError('Thể thức Giao lưu 2 CLB chỉ hỗ trợ tối đa 2 đội CLB tham gia.');
        } else {
          setError(msg);
        }
        return;
      }

      const payload = data as {
        team_id: string;
        team_name: string;
        roster_players: Array<{ player_id: string; name: string; gender: string }>;
        lineup_slots: ClubBattleLineupSlots;
      };

      if (Array.isArray(payload?.roster_players)) {
        setRoster(
          payload.roster_players.map((rp) => ({
            playerId: rp.player_id,
            name: rp.name,
            gender: rp.gender as 'male' | 'female' | 'other',
          })),
        );
      }
      if (payload?.lineup_slots) {
        setSlots(payload.lineup_slots);
      }
      setSuccessMsg(
        `Đã lưu đội hình "${payload?.team_name ?? teamName}" (${dynamicSlots.length} suất Phần 1 hợp lệ)!`,
      );
      await onSaved?.(payload);
    } finally {
      setSaving(false);
    }
  };

  const renderPlayerOptions = (
    desc: ClubBattleDynamicSlotDescriptor,
    posIndex: number,
    requiredGender: 'male' | 'female',
  ) => {
    const currentId = slots[desc.slotKey]?.[posIndex] ?? '';
    const otherId =
      desc.teamSize === 2 ? slots[desc.slotKey]?.[posIndex === 0 ? 1 : 0] : '';

    return roster
      .filter((p) => p.gender === requiredGender)
      .map((p) => {
        const cats = categoriesByPlayer[p.playerId] ?? [];
        const count = categoryCountByPlayer[p.playerId] ?? 0;
        const alreadyInThisCategory = cats.includes(desc.category);
        const isCurrent = currentId === p.playerId;
        const isOtherPosInSameSlot = otherId === p.playerId;
        const lockedByMax =
          effectiveMaxCats !== null &&
          !isCurrent &&
          !alreadyInThisCategory &&
          count >= effectiveMaxCats;
        const isDisabled = isOtherPosInSameSlot || lockedByMax;

        return (
          <option key={p.playerId} value={p.playerId} disabled={isDisabled}>
            {p.name} (
            {effectiveMaxCats === null ? `${count} ND` : `${count}/${effectiveMaxCats} ND`})
            {lockedByMax
              ? ` 🔒 Đủ ${effectiveMaxCats} ND`
              : isOtherPosInSameSlot
                ? ' (Trùng vị trí)'
                : ''}
          </option>
        );
      });
  };

  const summarySlotsText = groupedSlots.map((g) => g.title).join(' • ');

  return (
    <div className="space-y-4" data-testid="club-battle-lineup-builder">
      {disabledEdit && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs font-semibold text-amber-900 flex items-center gap-2">
          <Lock className="w-4 h-4 shrink-0 text-amber-700" />
          <span>BTC đã chốt lịch thi đấu — danh sách đội hình hiện đang khóa.</span>
        </div>
      )}

      {/* 1. Tên CLB */}
      <div className="space-y-1.5">
        <Label htmlFor={`cb-team-name-${teamId ?? 'new'}`}>Tên Câu Lạc Bộ *</Label>
        <Input
          id={`cb-team-name-${teamId ?? 'new'}`}
          data-testid="club-battle-team-name-input"
          value={teamName}
          disabled={disabledEdit || saving}
          onChange={(e) => setTeamName(e.target.value)}
          placeholder="VD: CLB Pickleball Hải Châu"
          className="min-h-[44px] text-base"
        />
      </div>

      {/* 2. Master Roster */}
      <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Users className="w-4 h-4 text-[#0F3D2E]" />
            <span className="text-sm font-extrabold text-[#0F172A]">
              Danh sách VĐV CLB ({roster.length})
            </span>
          </div>
          <span className="text-[11px] font-bold text-[#0F3D2E] bg-[#ECFDF5] border border-[#0F3D2E]/20 rounded-full px-2.5 py-0.5 tabular-nums">
            {effectiveMaxCats === null
              ? 'Không giới hạn ND/VĐV'
              : `Tối đa ${effectiveMaxCats} ND/VĐV`}
          </span>
        </div>

        {!disabledEdit && (
          <div className="flex flex-col sm:flex-row gap-2">
            <Input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleAddPlayer();
                }
              }}
              placeholder="Nhập họ tên VĐV để thêm vào CLB..."
              className="min-h-[44px] bg-white text-base flex-1"
              data-testid="club-battle-add-player-input"
            />
            <div className="flex items-center gap-2">
              <div className="grid grid-cols-2 rounded-xl border border-slate-200 bg-white p-0.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setNewGender('male')}
                  className={`min-h-[40px] px-3 rounded-lg text-xs font-extrabold transition ${
                    newGender === 'male' ? 'bg-[#0F3D2E] text-white' : 'text-slate-600'
                  }`}
                >
                  Nam
                </button>
                <button
                  type="button"
                  onClick={() => setNewGender('female')}
                  className={`min-h-[40px] px-3 rounded-lg text-xs font-extrabold transition ${
                    newGender === 'female' ? 'bg-[#C81E3A] text-white' : 'text-slate-600'
                  }`}
                >
                  Nữ
                </button>
              </div>
              <Button
                type="button"
                onClick={handleAddPlayer}
                disabled={!newName.trim()}
                data-testid="club-battle-add-player-btn"
                className="min-h-[44px] bg-[#0F3D2E] hover:bg-[#165B43] text-white font-bold px-3.5 shrink-0"
              >
                <UserPlus className="w-4 h-4 mr-1" />
                Thêm
              </Button>
            </div>
          </div>
        )}

        {roster.length === 0 ? (
          <p className="text-xs text-slate-500 text-center py-3">
            Chưa có VĐV nào. Hãy thêm VĐV Nam & Nữ vào danh sách CLB trước khi gán {dynamicSlots.length} suất thi đấu.
          </p>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {roster.map((p) => {
              const count = categoryCountByPlayer[p.playerId] ?? 0;
              const isMax = effectiveMaxCats !== null && count >= effectiveMaxCats;
              return (
                <div
                  key={p.playerId}
                  data-testid={`club-battle-roster-chip-${p.playerId}`}
                  className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-semibold ${
                    isMax
                      ? 'border-amber-300 bg-amber-50 text-amber-950'
                      : 'border-slate-200 bg-white text-slate-800'
                  }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full ${
                      p.gender === 'female' ? 'bg-[#C81E3A]' : 'bg-[#0F3D2E]'
                    }`}
                  />
                  <span>{p.name}</span>
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[10px] font-extrabold tabular-nums ${
                      isMax
                        ? 'bg-[#C81E3A] text-white'
                        : count > 0
                          ? 'bg-[#0F3D2E] text-[#FDE68A]'
                          : 'bg-slate-100 text-slate-500'
                    }`}
                  >
                    {effectiveMaxCats === null ? `${count} ND` : `${count}/${effectiveMaxCats}`}
                  </span>
                  {!disabledEdit && (
                    <button
                      type="button"
                      onClick={() => handleRemovePlayer(p.playerId)}
                      aria-label={`Xóa ${p.name}`}
                      className="ml-0.5 text-slate-400 hover:text-rose-600"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 3. Gán suất Phần 1 động */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-extrabold text-[#0F3D2E] tabular-nums">
            Gán {dynamicSlots.length} suất Phần 1 ({filledSlotCount}/{dynamicSlots.length} suất)
          </p>
          <span className="text-[11px] text-slate-500 font-semibold">{summarySlotsText}</span>
        </div>

        {groupedSlots.map((group) => (
          <div
            key={group.category}
            className="rounded-2xl border border-slate-200 bg-white p-3.5 space-y-2.5"
          >
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-sm font-extrabold text-[#0F172A]">{group.title}</h4>
              <span className="text-[11px] text-slate-500">{group.subtitle}</span>
            </div>

            <div className="space-y-2">
              {group.items.map((desc) => {
                const pos0Gender: 'male' | 'female' =
                  desc.category === 'WD' || desc.category === 'WS' ? 'female' : 'male';
                const pos1Gender: 'male' | 'female' =
                  desc.category === 'MD' ? 'male' : 'female';

                return (
                  <div
                    key={desc.slotKey}
                    className="rounded-xl bg-slate-50/80 border border-slate-200/80 p-2.5 space-y-1.5"
                  >
                    <p className="text-xs font-extrabold text-[#0F3D2E]">{desc.label}</p>
                    <div
                      className={`grid gap-2 ${
                        desc.teamSize === 2 ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'
                      }`}
                    >
                      <select
                        disabled={disabledEdit || saving}
                        value={slots[desc.slotKey]?.[0] ?? ''}
                        onChange={(e) => handleSlotChange(desc, 0, e.target.value)}
                        data-testid={`slot-select-${desc.slotKey}-0`}
                        className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3 text-base text-slate-900"
                      >
                        <option value="">
                          -- Chọn VĐV {pos0Gender === 'female' ? 'Nữ' : 'Nam'} 1 --
                        </option>
                        {renderPlayerOptions(desc, 0, pos0Gender)}
                      </select>

                      {desc.teamSize === 2 && (
                        <select
                          disabled={disabledEdit || saving}
                          value={slots[desc.slotKey]?.[1] ?? ''}
                          onChange={(e) => handleSlotChange(desc, 1, e.target.value)}
                          data-testid={`slot-select-${desc.slotKey}-1`}
                          className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3 text-base text-slate-900"
                        >
                          <option value="">
                            -- Chọn VĐV {pos1Gender === 'female' ? 'Nữ' : 'Nam'} 2 --
                          </option>
                          {renderPlayerOptions(desc, 1, pos1Gender)}
                        </select>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-bold text-[#C81E3A] flex items-start gap-2">
          <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {successMsg && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-bold text-[#0F3D2E] flex items-start gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-[#165B43]" />
          <span>{successMsg}</span>
        </div>
      )}

      {!disabledEdit && (
        <Button
          type="button"
          onClick={() => void handleSave()}
          disabled={saving}
          data-testid="club-battle-save-lineup-btn"
          className="w-full min-h-[48px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white font-extrabold text-sm shadow-sm"
        >
          {saving ? (
            <Loader2 className="w-4 h-4 mr-2 animate-spin" />
          ) : (
            <Save className="w-4 h-4 mr-2" />
          )}
          {teamId
            ? `Cập nhật Đội hình CLB (${dynamicSlots.length} suất)`
            : 'Lưu & Đăng ký Đội hình CLB'}
        </Button>
      )}
    </div>
  );
}
