'use client';

import { useMemo } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Flame,
  Lock,
  Minus,
  Plus,
  Sparkles,
  X,
} from 'lucide-react';
import {
  ALL_CLUB_BATTLE_RELAY_CODES,
  CLUB_BATTLE_RELAY_LABELS,
  computeClubBattleConfigPreview,
  DEFAULT_CLUB_VS_CLUB_BATTLE_CONFIG,
  syncLegacyPart1Slots,
  type ClubBattlePart1Category,
  type ClubBattlePart1CategoryConfig,
  type ClubBattleRelayCode,
  type ClubBattleTiebreakOnDraw,
  type ClubVsClubBattleConfig,
} from '@tournament-os/engine';
import { Label } from '@/components/ui/label';

export interface ClubBattleConfigEditorProps {
  value: ClubVsClubBattleConfig;
  onChange: (next: ClubVsClubBattleConfig) => void;
  lockPart1?: boolean;
  lockPart2?: boolean;
  part1LockReason?: string;
  part2LockReason?: string;
}

export function ClubBattleConfigEditor({
  value,
  onChange,
  lockPart1 = false,
  lockPart2 = false,
  part1LockReason = 'Phần 1 đã có trận đấu đang diễn ra/hoàn tất — không thể sửa số cặp Phần 1.',
  part2LockReason = 'Trận Team Battle đã có điểm (> 0–0) — đã khóa cấu hình Phần 2.',
}: ClubBattleConfigEditorProps) {
  const preview = useMemo(() => computeClubBattleConfigPreview(value), [value]);

  const updateCategories = (nextCats: ClubBattlePart1CategoryConfig[]) => {
    onChange({
      ...value,
      part1_categories: nextCats,
      part1_slots: syncLegacyPart1Slots(nextCats),
    });
  };

  const patchCategory = (
    code: ClubBattlePart1Category,
    patch: Partial<ClubBattlePart1CategoryConfig>,
  ) => {
    if (lockPart1) return;
    const nextCats = value.part1_categories.map((c) =>
      c.code === code ? { ...c, ...patch } : c,
    );
    updateCategories(nextCats);
  };

  const updatePart2 = (
    patch: Partial<ClubVsClubBattleConfig['part2_team_battle']>,
  ) => {
    if (lockPart2) return;
    const nextP2 = {
      ...value.part2_team_battle,
      ...patch,
    };
    onChange({
      ...value,
      part2_team_battle: nextP2,
      tiebreak_18_18: nextP2.tiebreak_on_draw,
    });
  };

  const moveRotationItem = (idx: number, dir: -1 | 1) => {
    if (lockPart2) return;
    const target = idx + dir;
    const arr = [...value.part2_team_battle.rotation];
    if (target < 0 || target >= arr.length) return;
    const [picked] = arr.splice(idx, 1);
    if (!picked) return;
    arr.splice(target, 0, picked);
    updatePart2({ rotation: arr });
  };

  const removeRotationItem = (idx: number) => {
    if (lockPart2) return;
    if (value.part2_team_battle.rotation.length <= 1) return;
    const arr = value.part2_team_battle.rotation.filter((_, i) => i !== idx);
    updatePart2({ rotation: arr });
  };

  const addRotationItem = (code: ClubBattleRelayCode) => {
    if (lockPart2) return;
    if (value.part2_team_battle.rotation.length >= 12) return;
    updatePart2({ rotation: [...value.part2_team_battle.rotation, code] });
  };

  const applyStandardPreset = () => {
    if (lockPart1 || lockPart2) return;
    onChange({
      ...DEFAULT_CLUB_VS_CLUB_BATTLE_CONFIG,
      part1_categories: DEFAULT_CLUB_VS_CLUB_BATTLE_CONFIG.part1_categories.map((c) => ({
        ...c,
      })),
      part1_slots: { ...DEFAULT_CLUB_VS_CLUB_BATTLE_CONFIG.part1_slots },
      part2_team_battle: {
        ...DEFAULT_CLUB_VS_CLUB_BATTLE_CONFIG.part2_team_battle,
        rotation: [...DEFAULT_CLUB_VS_CLUB_BATTLE_CONFIG.part2_team_battle.rotation],
      },
    });
  };

  const ptsPerTurn = value.part2_team_battle.points_per_turn;

  return (
    <div
      data-testid="club-vs-club-config-panel"
      className="rounded-2xl border border-[#0F3D2E]/20 bg-[#ECFDF5]/70 p-3.5 space-y-4"
    >
      {/* Header + 1-tap standard 36pt preset */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="space-y-0.5">
          <p className="text-xs font-extrabold text-[#0F3D2E] uppercase tracking-wide">
            Cấu hình Giao lưu 2 CLB linh hoạt
          </p>
          <p className="text-[11px] text-slate-600">
            Tùy chỉnh nội dung, số cặp mỗi CLB, kiểu đấu & luật Team Battle
          </p>
        </div>
        {!lockPart1 && !lockPart2 && (
          <button
            type="button"
            data-testid="cb-load-standard-36-btn"
            onClick={applyStandardPreset}
            className="inline-flex items-center gap-1.5 min-h-[38px] rounded-full border border-[#C9A227]/60 bg-white px-3 text-[11px] font-extrabold text-[#0F3D2E] hover:bg-amber-50 transition shrink-0"
          >
            <Sparkles className="w-3.5 h-3.5 text-[#C9A227]" />
            ⚡ Nạp mẫu chuẩn 36 điểm (31 trận + TB 75đ)
          </button>
        )}
      </div>

      {/* PART 1: 5 Nội dung linh hoạt */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <Label className="text-xs font-extrabold text-[#0F3D2E]">
            1. Phần 1 — Đôi & Đơn ({preview.part1MatchesCount} trận • {preview.part1MaxPoints}đ)
          </Label>
          {lockPart1 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900">
              <Lock className="w-3 h-3" /> Đã khóa Phần 1
            </span>
          )}
        </div>

        {lockPart1 && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] font-semibold text-amber-900">
            {part1LockReason}
          </div>
        )}

        <div className="space-y-2">
          {value.part1_categories.map((cat) => {
            const matchCount = cat.enabled
              ? cat.pairing_mode === 'paired_1v1'
                ? cat.slots_per_club
                : cat.slots_per_club * cat.slots_per_club
              : 0;
            const unitLabel = cat.code === 'MS' || cat.code === 'WS' ? 'VĐV' : 'cặp';

            return (
              <div
                key={cat.code}
                data-testid={`cb-part1-cat-row-${cat.code}`}
                className={`rounded-xl border p-2.5 transition ${
                  cat.enabled
                    ? 'border-[#0F3D2E]/25 bg-white shadow-2xs'
                    : 'border-slate-200 bg-slate-50/80 opacity-75'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  {/* Bật/tắt nội dung */}
                  <button
                    type="button"
                    disabled={lockPart1}
                    data-testid={`cb-cat-toggle-${cat.code}`}
                    onClick={() => patchCategory(cat.code, { enabled: !cat.enabled })}
                    className="inline-flex items-center gap-2 min-h-[38px] text-left disabled:opacity-60"
                  >
                    <span
                      className={`inline-flex h-5 w-9 items-center rounded-full p-0.5 transition ${
                        cat.enabled ? 'bg-[#0F3D2E]' : 'bg-slate-300'
                      }`}
                    >
                      <span
                        className={`h-4 w-4 rounded-full bg-white transition-transform ${
                          cat.enabled ? 'translate-x-4' : 'translate-x-0'
                        }`}
                      />
                    </span>
                    <span className="text-xs sm:text-sm font-extrabold text-[#0F172A]">
                      {cat.label}
                    </span>
                  </button>

                  {cat.enabled ? (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {/* Stepper số cặp / VĐV mỗi CLB */}
                      <div className="inline-flex items-center rounded-xl border border-slate-200 bg-slate-50 p-0.5">
                        <button
                          type="button"
                          disabled={lockPart1 || cat.slots_per_club <= 1}
                          onClick={() =>
                            patchCategory(cat.code, {
                              slots_per_club: Math.max(1, cat.slots_per_club - 1),
                            })
                          }
                          aria-label={`Giảm số ${unitLabel} ${cat.label}`}
                          className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-700 hover:bg-white disabled:opacity-35"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <span className="px-2 text-xs font-extrabold text-[#0F3D2E] tabular-nums">
                          {cat.slots_per_club} {unitLabel}
                        </span>
                        <button
                          type="button"
                          disabled={lockPart1 || cat.slots_per_club >= 10}
                          onClick={() =>
                            patchCategory(cat.code, {
                              slots_per_club: Math.min(10, cat.slots_per_club + 1),
                            })
                          }
                          aria-label={`Tăng số ${unitLabel} ${cat.label}`}
                          className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-700 hover:bg-white disabled:opacity-35"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      {/* Nút gạt Đấu chéo / Đối xứng 1-1 */}
                      <button
                        type="button"
                        disabled={lockPart1}
                        data-testid={`cb-cat-mode-${cat.code}`}
                        onClick={() =>
                          patchCategory(cat.code, {
                            pairing_mode:
                              cat.pairing_mode === 'full_cross' ? 'paired_1v1' : 'full_cross',
                          })
                        }
                        className={`min-h-[34px] px-2.5 rounded-lg border text-[11px] font-extrabold transition disabled:opacity-60 ${
                          cat.pairing_mode === 'full_cross'
                            ? 'border-[#0F3D2E]/30 bg-[#ECFDF5] text-[#0F3D2E]'
                            : 'border-[#C9A227]/60 bg-amber-50 text-amber-900'
                        }`}
                      >
                        {cat.pairing_mode === 'full_cross' ? 'Đấu chéo' : 'Đối xứng 1-1'}
                      </button>

                      {/* Điểm / trận thắng */}
                      <button
                        type="button"
                        disabled={lockPart1}
                        onClick={() =>
                          patchCategory(cat.code, {
                            points_per_win: cat.points_per_win >= 2 ? 1 : 2,
                          })
                        }
                        title="Điểm chung cuộc cho mỗi trận thắng"
                        className="min-h-[34px] px-2 rounded-lg border border-slate-200 bg-white text-[11px] font-extrabold text-slate-700 tabular-nums hover:bg-slate-50 disabled:opacity-60"
                      >
                        {cat.points_per_win}đ/trận
                      </button>

                      <span className="rounded-full bg-[#0F3D2E] px-2 py-0.5 text-[10.5px] font-extrabold text-[#FDE68A] tabular-nums">
                        = {matchCount} trận
                      </span>
                    </div>
                  ) : (
                    <span className="text-[11px] font-semibold text-slate-400">
                      Không thi đấu
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* Giới hạn nội dung mỗi VĐV */}
        <div className="space-y-1.5 pt-1">
          <Label className="text-[11px] font-bold text-[#0F3D2E]">
            Giới hạn số nội dung mỗi VĐV được đăng ký ở Phần 1
          </Label>
          <div className="grid grid-cols-4 gap-1.5">
            {(
              [
                { value: 1, label: 'Tối đa 1' },
                { value: 2, label: 'Tối đa 2' },
                { value: 3, label: 'Tối đa 3' },
                { value: null, label: 'Không GH' },
              ] as const
            ).map((opt) => {
              const active = value.max_categories_per_player === opt.value;
              return (
                <button
                  key={String(opt.value)}
                  type="button"
                  disabled={lockPart1}
                  data-testid={`cb-max-cats-${opt.value === null ? 'unlimited' : opt.value}`}
                  onClick={() =>
                    onChange({
                      ...value,
                      max_categories_per_player: opt.value,
                    })
                  }
                  className={`min-h-[40px] rounded-xl border px-2 text-xs font-extrabold transition disabled:opacity-60 ${
                    active
                      ? 'border-[#0F3D2E] bg-[#0F3D2E] text-[#FDE68A]'
                      : 'border-slate-200 bg-white text-slate-700'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* PART 2: Team Battle (Rally Relay) — Bật/Tắt + Luật chuyển lượt + Rotation động */}
      <div className="space-y-2.5 pt-2 border-t border-[#0F3D2E]/15">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            disabled={lockPart2}
            data-testid="cb-part2-enabled-toggle"
            onClick={() => updatePart2({ enabled: !value.part2_team_battle.enabled })}
            className="inline-flex items-center gap-2 min-h-[38px] text-left disabled:opacity-60"
          >
            <span
              className={`inline-flex h-5 w-9 items-center rounded-full p-0.5 transition ${
                value.part2_team_battle.enabled ? 'bg-[#C81E3A]' : 'bg-slate-300'
              }`}
            >
              <span
                className={`h-4 w-4 rounded-full bg-white transition-transform ${
                  value.part2_team_battle.enabled ? 'translate-x-4' : 'translate-x-0'
                }`}
              />
            </span>
            <span className="text-xs font-extrabold text-[#0F3D2E] inline-flex items-center gap-1">
              <Flame className="w-3.5 h-3.5 text-[#C81E3A]" />
              2. Phần 2 — Team Battle (Rally Relay)
            </span>
          </button>

          {lockPart2 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900">
              <Lock className="w-3 h-3" /> Đã khóa Phần 2
            </span>
          )}
        </div>

        {lockPart2 && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] font-semibold text-amber-900">
            {part2LockReason}
          </div>
        )}

        {!value.part2_team_battle.enabled ? (
          <div className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-xs font-semibold text-slate-600">
            Đã tắt Team Battle — hai CLB chỉ thi đấu tính điểm theo các trận Phần 1.
          </div>
        ) : (
          <div className="space-y-3">
            {/* Chế độ chuyển lượt */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                disabled={lockPart2}
                data-testid="cb-turn-rule-fixed"
                onClick={() => updatePart2({ turn_rule: 'fixed_milestone' })}
                className={`min-h-[50px] px-3 py-2 rounded-xl border text-left transition disabled:opacity-60 ${
                  value.part2_team_battle.turn_rule === 'fixed_milestone'
                    ? 'border-[#0F3D2E] bg-[#0F3D2E] text-white shadow-xs'
                    : 'border-slate-200 bg-white text-slate-700'
                }`}
              >
                <div className="text-xs font-extrabold tabular-nums">
                  🎯 Mốc cố định ({ptsPerTurn}, {ptsPerTurn * 2}, {ptsPerTurn * 3}...)
                </div>
                <div
                  className={`text-[11px] mt-0.5 ${
                    value.part2_team_battle.turn_rule === 'fixed_milestone'
                      ? 'text-emerald-100'
                      : 'text-slate-500'
                  }`}
                >
                  Đội nào chạm mốc kế tiếp trước sẽ đổi nội dung
                </div>
              </button>

              <button
                type="button"
                disabled={lockPart2}
                data-testid="cb-turn-rule-delta"
                onClick={() => updatePart2({ turn_rule: 'delta_per_turn' })}
                className={`min-h-[50px] px-3 py-2 rounded-xl border text-left transition disabled:opacity-60 ${
                  value.part2_team_battle.turn_rule === 'delta_per_turn'
                    ? 'border-[#0F3D2E] bg-[#0F3D2E] text-white shadow-xs'
                    : 'border-slate-200 bg-white text-slate-700'
                }`}
              >
                <div className="text-xs font-extrabold tabular-nums">
                  ⚡ Đủ +{ptsPerTurn} điểm/lượt
                </div>
                <div
                  className={`text-[11px] mt-0.5 ${
                    value.part2_team_battle.turn_rule === 'delta_per_turn'
                      ? 'text-emerald-100'
                      : 'text-slate-500'
                  }`}
                >
                  Đội nào ghi đủ +{ptsPerTurn}đ trong lượt sẽ đổi nội dung
                </div>
              </button>
            </div>

            {/* Điểm/lượt, Đích Rally, Điểm thưởng */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div className="space-y-1">
                <Label className="text-[11px] font-bold text-[#0F3D2E]">Điểm / lượt</Label>
                <div className="grid grid-cols-3 gap-1.5">
                  {[4, 5, 6].map((pts) => (
                    <button
                      key={pts}
                      type="button"
                      disabled={lockPart2}
                      onClick={() => updatePart2({ points_per_turn: pts })}
                      className={`min-h-[42px] rounded-xl border text-xs font-extrabold tabular-nums disabled:opacity-60 ${
                        value.part2_team_battle.points_per_turn === pts
                          ? 'border-[#0F3D2E] bg-[#0F3D2E] text-[#FDE68A]'
                          : 'border-slate-200 bg-white text-slate-700'
                      }`}
                    >
                      {pts}đ
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1">
                <Label className="text-[11px] font-bold text-[#0F3D2E]">
                  Đích Rally Phần 2
                </Label>
                <div className="grid grid-cols-4 gap-1">
                  {[50, 60, 75, 100].map((target) => (
                    <button
                      key={target}
                      type="button"
                      disabled={lockPart2}
                      onClick={() => updatePart2({ target_score: target })}
                      className={`min-h-[42px] rounded-xl border text-xs font-extrabold tabular-nums disabled:opacity-60 ${
                        value.part2_team_battle.target_score === target
                          ? 'border-[#0F3D2E] bg-[#0F3D2E] text-[#FDE68A]'
                          : 'border-slate-200 bg-white text-slate-700'
                      }`}
                    >
                      {target}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1">
                <Label className="text-[11px] font-bold text-[#0F3D2E]">
                  Điểm thưởng thắng TB
                </Label>
                <div className="grid grid-cols-3 gap-1.5">
                  {[3, 5, 7].map((bonus) => (
                    <button
                      key={bonus}
                      type="button"
                      disabled={lockPart2}
                      onClick={() => updatePart2({ bonus_points: bonus })}
                      className={`min-h-[42px] rounded-xl border text-xs font-extrabold tabular-nums disabled:opacity-60 ${
                        value.part2_team_battle.bonus_points === bonus
                          ? 'border-[#0F3D2E] bg-[#0F3D2E] text-[#FDE68A]'
                          : 'border-slate-200 bg-white text-slate-700'
                      }`}
                    >
                      +{bonus}đ
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Danh sách nội dung luân phiên (rotation) động */}
            <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-extrabold text-[#0F3D2E]">
                  Thứ tự xoay vòng Team Battle ({value.part2_team_battle.rotation.length} lượt)
                </span>
                <span className="text-[10.5px] text-slate-500">Bấm ← / → để đổi thứ tự</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {value.part2_team_battle.rotation.map((code, idx) => (
                  <div
                    key={`${code}-${idx}`}
                    className="inline-flex items-center gap-1 rounded-xl border border-[#0F3D2E]/25 bg-[#ECFDF5] px-2 py-1 text-[11px] font-bold text-[#0F3D2E]"
                  >
                    <span className="tabular-nums text-[10px] font-black text-[#C81E3A]">
                      {idx + 1}.
                    </span>
                    <span>{CLUB_BATTLE_RELAY_LABELS[code]}</span>
                    {!lockPart2 && (
                      <div className="inline-flex items-center gap-0.5 ml-0.5">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => moveRotationItem(idx, -1)}
                          aria-label="Chuyển lên"
                          className="p-0.5 rounded hover:bg-white disabled:opacity-30"
                        >
                          <ArrowLeft className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === value.part2_team_battle.rotation.length - 1}
                          onClick={() => moveRotationItem(idx, 1)}
                          aria-label="Chuyển xuống"
                          className="p-0.5 rounded hover:bg-white disabled:opacity-30"
                        >
                          <ArrowRight className="w-3 h-3" />
                        </button>
                        {value.part2_team_battle.rotation.length > 1 && (
                          <button
                            type="button"
                            onClick={() => removeRotationItem(idx)}
                            aria-label="Xóa khỏi vòng xoay"
                            className="p-0.5 rounded text-rose-600 hover:bg-white"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
              {!lockPart2 && (
                <div className="flex flex-wrap items-center gap-1 pt-1 border-t border-slate-100">
                  <span className="text-[10.5px] font-semibold text-slate-500 mr-1">
                    + Thêm lượt:
                  </span>
                  {ALL_CLUB_BATTLE_RELAY_CODES.map((code) => (
                    <button
                      key={code}
                      type="button"
                      onClick={() => addRotationItem(code)}
                      className="min-h-[28px] rounded-lg border border-slate-200 bg-slate-50 px-2 text-[10.5px] font-bold text-slate-700 hover:bg-[#ECFDF5] hover:border-[#0F3D2E]/30"
                    >
                      + {CLUB_BATTLE_RELAY_LABELS[code]}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Tiebreak khi tổng điểm chung cuộc hòa */}
      <div className="space-y-1.5">
        <Label className="text-xs font-bold text-[#0F3D2E]">
          Phân định khi tổng điểm chung cuộc hòa
        </Label>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          {(
            [
              { id: 'part1_point_diff', label: 'Hiệu số điểm Phần 1' },
              { id: 'extra_rally_11', label: 'Rally phụ chạm 11' },
              { id: 'shared_draw', label: 'Công nhận hòa 2 CLB' },
            ] as Array<{ id: ClubBattleTiebreakOnDraw; label: string }>
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              disabled={lockPart2}
              onClick={() => updatePart2({ tiebreak_on_draw: opt.id })}
              className={`min-h-[42px] px-3 rounded-xl border text-xs font-extrabold transition disabled:opacity-60 ${
                value.part2_team_battle.tiebreak_on_draw === opt.id
                  ? 'border-[#0F3D2E] bg-[#0F3D2E] text-white'
                  : 'border-slate-200 bg-white text-slate-700'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Thanh tóm tắt nhảy số tức thì */}
      <div
        data-testid="club-battle-config-summary"
        className="rounded-xl bg-[#0F3D2E] px-3.5 py-2.5 text-xs font-extrabold text-white flex flex-wrap items-center justify-between gap-2 tabular-nums"
      >
        <span>
          Tổng Phần 1: <strong className="text-[#FDE68A]">{preview.part1MatchesCount} trận</strong>{' '}
          ({preview.part1MaxPoints}đ)
        </span>
        <span>•</span>
        <span>
          Team Battle:{' '}
          <strong className="text-[#FDE68A]">
            {value.part2_team_battle.enabled ? `+${preview.part2BonusPoints}đ` : 'Tắt'}
          </strong>
        </span>
        <span>•</span>
        <span>
          Chung cuộc: <strong className="text-[#FACC15]">{preview.maxTotalPoints} điểm</strong>
        </span>
      </div>
    </div>
  );
}
