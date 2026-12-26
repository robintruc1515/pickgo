'use client';

import { useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import { Loader2, Sparkles, X } from 'lucide-react';
import {
  formatCourtTierRangeVi,
  formatRatingBandLabel,
  getPresetsForRatingSystem,
  RATING_SYSTEM_LABELS_VI,
  suggestCourtTierOverridesFromZaloCandidates,
  type RatingPresetBand,
  type SkillTierNumber,
  type SocialDivisionMode,
  type SocialMatchingMode,
  type SocialRatingSystem,
  type SocialRotationRule,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import type { ClubCourtRow, ClubMemberOption, CourtTierOverrideEntry, SocialSessionRow } from './venue-types';
import type { ZaloDraftSessionResult, ZaloSyncEntryPayload } from './ZaloPollSyncSheet';
import { cn } from '@/lib/utils';

const ZaloPollSyncSheet = dynamic(
  () => import('./ZaloPollSyncSheet').then((m) => m.ZaloPollSyncSheet),
  { ssr: false },
);

interface SocialSessionComposerModalProps {
  clubId: string;
  courts: ClubCourtRow[];
  clubMembers?: ClubMemberOption[];
  defaultFee: number;
  defaultDivisionMode?: SocialDivisionMode;
  defaultRatingSystem?: SocialRatingSystem;
  customRatingPresets?: RatingPresetBand[];
  onClose: () => void;
  onCreated: (session: SocialSessionRow, syncedZaloCount?: number) => void;
}

export function SocialSessionComposerModal({
  clubId,
  courts,
  clubMembers = [],
  defaultFee,
  defaultDivisionMode = 'paddle_tier',
  defaultRatingSystem = 'pvna',
  customRatingPresets = [],
  onClose,
  onCreated,
}: SocialSessionComposerModalProps) {
  const supabase = useMemo(() => createClient(), []);
  const todayIso = useMemo(() => new Date().toISOString().slice(0, 10), []);

  const [title, setTitle] = useState('Xé vé Chiều hôm nay • 4 Bậc Vợt');
  const [sessionDate, setSessionDate] = useState(todayIso);
  const [startTime, setStartTime] = useState('17:00');
  const [endTime, setEndTime] = useState('20:00');
  const [maxPlayers, setMaxPlayers] = useState('24');
  const [memberFee, setMemberFee] = useState(String(defaultFee || 50000));
  const [guestFee, setGuestFee] = useState(String((defaultFee || 50000) + 20000));
  const [matchingMode, setMatchingMode] = useState<SocialMatchingMode>('tier_courts');
  const [rotationRule, setRotationRule] = useState<SocialRotationRule>('four_out');
  const [targetScore, setTargetScore] = useState(11);
  const [divisionMode, setDivisionMode] = useState<SocialDivisionMode>(defaultDivisionMode);
  const [ratingSystem, setRatingSystem] = useState<SocialRatingSystem>(defaultRatingSystem);
  const [allowDropin, setAllowDropin] = useState(true);
  const [selectedCourtIds, setSelectedCourtIds] = useState<string[]>(() =>
    courts.filter((c) => c.is_active && c.status !== 'maintenance').map((c) => c.id),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [zaloOpen, setZaloOpen] = useState(false);
  const [pendingZaloEntries, setPendingZaloEntries] = useState<ZaloSyncEntryPayload[]>([]);
  const [courtTierOverrides, setCourtTierOverrides] = useState<
    Record<string, CourtTierOverrideEntry>
  >({});

  const ratingPresets = useMemo(
    () => getPresetsForRatingSystem(ratingSystem, customRatingPresets),
    [ratingSystem, customRatingPresets],
  );

  const handleZaloDraftReady = (draft: ZaloDraftSessionResult) => {
    setZaloOpen(false);
    if (draft.suggestedTitle) setTitle(draft.suggestedTitle);
    if (draft.suggestedDate) setSessionDate(draft.suggestedDate);
    if (draft.suggestedStartTime) setStartTime(draft.suggestedStartTime);
    if (draft.suggestedEndTime) setEndTime(draft.suggestedEndTime);
    if (draft.selectedEntries.length > 0) {
      setPendingZaloEntries(draft.selectedEntries);
      if (draft.selectedEntries.length > Number(maxPlayers)) {
        setMaxPlayers(String(Math.max(24, draft.selectedEntries.length + 4)));
      }
      const suggested = suggestCourtTierOverridesFromZaloCandidates(
        courts,
        draft.selectedEntries.map((e) => ({ skillTier: e.skill_tier })),
      );
      setCourtTierOverrides(suggested);
    }
  };

  const toggleCourt = (id: string) => {
    setSelectedCourtIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    if (!title.trim()) {
      setError('Vui lòng nhập tên ca xé vé.');
      return;
    }
    setSaving(true);
    setError(null);

    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error: rpcErr } = await (supabase as any).rpc('create_social_session', {
        p_club_id: clubId,
        p_title: title.trim(),
        p_session_date: sessionDate,
        p_start_time: startTime,
        p_end_time: endTime,
        p_max_players: Math.max(4, Number(maxPlayers) || 24),
        p_member_fee: Math.max(0, Number(memberFee) || 0),
        p_guest_fee: Math.max(0, Number(guestFee) || 0),
        p_allow_public_dropin: allowDropin,
        p_matching_mode: matchingMode,
        p_rotation_rule: rotationRule,
        p_target_score: targetScore,
        p_active_court_ids: selectedCourtIds,
        p_court_tier_overrides: courtTierOverrides,
        p_division_mode: divisionMode,
        p_rating_system: ratingSystem,
        p_rating_tolerance: 0.15,
        p_rating_max_spread: 0.6,
      });

      if (rpcErr) {
        setError(rpcErr.message);
        return;
      }

      const created = data as SocialSessionRow;
      let syncedZaloCount = 0;
      if (pendingZaloEntries.length > 0 && created?.id) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { data: syncRes } = await (supabase as any).rpc(
          'bulk_sync_social_entries_from_zalo',
          {
            p_session_id: created.id,
            p_entries: pendingZaloEntries,
          },
        );
        syncedZaloCount = Number(syncRes?.inserted_count ?? pendingZaloEntries.length);
      }

      onCreated(created, syncedZaloCount);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg max-h-[92vh] overflow-y-auto bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl flex flex-col"
      >
        <div className="bg-[#0F3D2E] text-white px-4 py-3.5 flex items-center justify-between rounded-t-3xl sticky top-0 z-10">
          <h3 className="text-base font-extrabold">Mở ca Xé Vé (Social / Open Play)</h3>
          <button
            type="button"
            onClick={onClose}
            className="min-w-[40px] min-h-[40px] rounded-full hover:bg-white/10 flex items-center justify-center"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-4 space-y-3.5">
          <button
            type="button"
            data-testid="composer-open-zalo-poll-btn"
            onClick={() => setZaloOpen(true)}
            className="w-full min-h-[44px] px-3.5 rounded-2xl border-2 border-[#C9A227] bg-[#FEF3C7]/75 hover:bg-[#FEF3C7] text-[#0F3D2E] text-xs font-extrabold flex items-center justify-center gap-1.5"
          >
            <Sparkles className="w-4 h-4 text-[#C9A227]" />
            <span>
              {pendingZaloEntries.length > 0
                ? `Đã nạp ${pendingZaloEntries.length} người từ Poll Zalo (chạm để sửa)`
                : 'Tạo ca nhanh từ ảnh Poll Zalo'}
            </span>
          </button>

          {error && (
            <div className="rounded-xl bg-rose-50 border border-rose-200 px-3 py-2 text-xs font-semibold text-[#C81E3A]">
              {error}
            </div>
          )}

          <div className="space-y-1">
            <label className="text-xs font-bold text-slate-700">Tên ca xé vé</label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-base font-semibold"
            />
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div className="space-y-1">
              <label className="text-[11px] font-bold text-slate-600">Ngày</label>
              <input
                type="date"
                value={sessionDate}
                onChange={(e) => setSessionDate(e.target.value)}
                className="w-full min-h-[42px] rounded-xl border border-slate-200 bg-slate-50 px-2 text-xs font-bold"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-bold text-slate-600">Bắt đầu</label>
              <input
                type="time"
                value={startTime}
                onChange={(e) => setStartTime(e.target.value)}
                className="w-full min-h-[42px] rounded-xl border border-slate-200 bg-slate-50 px-2 text-xs font-bold tabular-nums"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-bold text-slate-600">Kết thúc</label>
              <input
                type="time"
                value={endTime}
                onChange={(e) => setEndTime(e.target.value)}
                className="w-full min-h-[42px] rounded-xl border border-slate-200 bg-slate-50 px-2 text-xs font-bold tabular-nums"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div className="space-y-1">
              <label className="text-[11px] font-bold text-slate-600">Số người tối đa</label>
              <input
                type="number"
                min="4"
                inputMode="numeric"
                value={maxPlayers}
                onChange={(e) => setMaxPlayers(e.target.value)}
                className="w-full min-h-[42px] rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-sm font-bold tabular-nums"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-bold text-slate-600">Vé thành viên</label>
              <input
                type="number"
                min="0"
                step="5000"
                inputMode="numeric"
                value={memberFee}
                onChange={(e) => setMemberFee(e.target.value)}
                className="w-full min-h-[42px] rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-sm font-bold tabular-nums"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-bold text-slate-600">Vé khách lẻ</label>
              <input
                type="number"
                min="0"
                step="5000"
                inputMode="numeric"
                value={guestFee}
                onChange={(e) => setGuestFee(e.target.value)}
                className="w-full min-h-[42px] rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-sm font-bold tabular-nums"
              />
            </div>
          </div>

          <div className="space-y-2 rounded-2xl border border-slate-200 bg-slate-50 p-2.5">
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => setDivisionMode('paddle_tier')}
                className={cn(
                  'min-h-[38px] rounded-xl text-[11.5px] font-extrabold border transition',
                  divisionMode === 'paddle_tier'
                    ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                    : 'bg-white text-slate-700 border-slate-200',
                )}
              >
                🏅 4 Bậc Vợt
              </button>
              <button
                type="button"
                onClick={() => setDivisionMode('rating_scale')}
                className={cn(
                  'min-h-[38px] rounded-xl text-[11.5px] font-extrabold border transition',
                  divisionMode === 'rating_scale'
                    ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                    : 'bg-white text-slate-700 border-slate-200',
                )}
              >
                🎯 Hệ Điểm
              </button>
            </div>
            {divisionMode === 'rating_scale' && (
              <div className="flex flex-wrap items-center gap-1.5">
                {(['pvna', 'dupr', 'custom'] as SocialRatingSystem[]).map((sys) => (
                  <button
                    key={sys}
                    type="button"
                    onClick={() => setRatingSystem(sys)}
                    className={cn(
                      'min-h-[32px] rounded-full border px-2.5 text-[11px] font-bold',
                      ratingSystem === sys
                        ? 'border-[#C9A227] bg-[#FEF3C7] text-[#854D0E]'
                        : 'border-slate-200 bg-white text-slate-600',
                    )}
                  >
                    {RATING_SYSTEM_LABELS_VI[sys]}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <label className="text-xs font-bold text-slate-700">Chế độ xếp sân</label>
              <select
                value={matchingMode}
                onChange={(e) => setMatchingMode(e.target.value as SocialMatchingMode)}
                className="w-full min-h-[42px] rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-xs font-bold"
              >
                <option value="tier_courts">🎯 Chia sân theo bậc vợt</option>
                <option value="balanced_mix">⚖️ Cân trình hỗn hợp</option>
                <option value="open_queue">🔄 Hàng chờ tự do</option>
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-xs font-bold text-slate-700">Luật xoay vòng</label>
              <select
                value={rotationRule}
                onChange={(e) => setRotationRule(e.target.value as SocialRotationRule)}
                className="w-full min-h-[42px] rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-xs font-bold"
              >
                <option value="four_out">4 ra 4 vào</option>
                <option value="winner_stays_cap2">Thắng giữ sân (tối đa 2)</option>
                <option value="winner_split_cap2">Thắng tách đôi (tối đa 2)</option>
              </select>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span className="text-xs font-bold text-slate-700 shrink-0">Chạm điểm:</span>
            {[11, 15, 21].map((pts) => (
              <button
                key={pts}
                type="button"
                onClick={() => setTargetScore(pts)}
                className={cn(
                  'min-h-[36px] px-3.5 rounded-full text-xs font-bold border tabular-nums',
                  targetScore === pts
                    ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                    : 'bg-slate-50 text-slate-700 border-slate-200',
                )}
              >
                {pts} điểm
              </button>
            ))}
          </div>

          {courts.length > 0 && (
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-700">
                Chọn sân mở cho ca này ({selectedCourtIds.length}/{courts.length})
              </label>
              <div className="space-y-1.5">
                {courts.map((c) => {
                  const active = selectedCourtIds.includes(c.id);
                  const ov = courtTierOverrides[c.id];
                  const bandText = formatRatingBandLabel(
                    ov && 'min_rating' in ov ? ov.min_rating : c.min_rating,
                    ov && 'max_rating' in ov ? ov.max_rating : c.max_rating,
                    ov?.label ?? c.rating_band_label,
                  );
                  return (
                    <div key={c.id} className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => toggleCourt(c.id)}
                        className={cn(
                          'min-h-[38px] px-3 rounded-xl border text-[11px] font-bold transition',
                          active
                            ? 'border-[#0F3D2E] bg-[#ECFDF5] text-[#0F3D2E]'
                            : 'border-slate-200 bg-white text-slate-500',
                        )}
                      >
                        {c.name} •{' '}
                        {divisionMode === 'rating_scale'
                          ? `🎯 ${bandText}`
                          : formatCourtTierRangeVi(c.min_skill_tier, c.max_skill_tier)}
                      </button>
                      {active && divisionMode === 'rating_scale' && (
                        <select
                          aria-label={`Khung điểm ${c.name}`}
                          value={bandText}
                          onChange={(e) => {
                            const preset = ratingPresets.find((p) => p.label === e.target.value);
                            if (!preset) return;
                            setCourtTierOverrides((prev) => ({
                              ...prev,
                              [c.id]: {
                                ...(prev[c.id] ?? {}),
                                min_rating: preset.min,
                                max_rating: preset.max,
                                label: preset.label,
                              },
                            }));
                          }}
                          className="min-h-[36px] rounded-xl border border-[#C9A227]/50 bg-[#FFFBEB] px-2 text-[11px] font-bold text-[#854D0E]"
                        >
                          {!ratingPresets.some((p) => p.label === bandText) && (
                            <option value={bandText}>{bandText}</option>
                          )}
                          {ratingPresets.map((p) => (
                            <option key={p.label} value={p.label}>
                              {p.label}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <label className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 cursor-pointer min-h-[44px]">
            <span className="text-xs font-semibold text-slate-700">
              Cho phép khách vãng lai đăng ký qua link / QR công khai
            </span>
            <input
              type="checkbox"
              checked={allowDropin}
              onChange={(e) => setAllowDropin(e.target.checked)}
              className="w-4 h-4 accent-[#0F3D2E]"
            />
          </label>

          <button
            type="submit"
            disabled={saving}
            className="w-full min-h-[48px] rounded-2xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-sm font-bold flex items-center justify-center gap-2"
          >
            {saving && <Loader2 className="w-4 h-4 animate-spin" />}
            <span>
              {pendingZaloEntries.length > 0
                ? `Tạo ca & nhập ${pendingZaloEntries.length} người`
                : 'Tạo ca Xé Vé ngay'}
            </span>
          </button>
        </form>
      </div>

      {zaloOpen && (
        <ZaloPollSyncSheet
          open={zaloOpen}
          mode="draft_for_new_session"
          clubId={clubId}
          divisionMode={divisionMode}
          ratingSystem={ratingSystem}
          clubRoster={clubMembers.map((m) => ({
            userId: m.user_id,
            playerId: m.player_id,
            displayName: m.display_name,
            gender: m.gender,
            skillTier: m.skill_tier,
            pvnaRating: m.pvna_rating ?? null,
            pvnaVerified: m.pvna_verified ?? false,
            duprRating: m.dupr_rating ?? null,
          }))}
          onClose={() => setZaloOpen(false)}
          onDraftReady={handleZaloDraftReady}
        />
      )}
    </div>
  );
}
