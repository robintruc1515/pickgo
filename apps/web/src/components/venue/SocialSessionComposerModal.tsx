'use client';

import { useMemo, useState } from 'react';
import { Loader2, X } from 'lucide-react';
import {
  formatCourtTierRangeVi,
  type SocialMatchingMode,
  type SocialRotationRule,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import type { ClubCourtRow, SocialSessionRow } from './venue-types';
import { cn } from '@/lib/utils';

interface SocialSessionComposerModalProps {
  clubId: string;
  courts: ClubCourtRow[];
  defaultFee: number;
  onClose: () => void;
  onCreated: (session: SocialSessionRow) => void;
}

export function SocialSessionComposerModal({
  clubId,
  courts,
  defaultFee,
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
  const [allowDropin, setAllowDropin] = useState(true);
  const [selectedCourtIds, setSelectedCourtIds] = useState<string[]>(() =>
    courts.filter((c) => c.is_active && c.status !== 'maintenance').map((c) => c.id),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
        p_court_tier_overrides: {},
      });

      if (rpcErr) {
        setError(rpcErr.message);
        return;
      }

      onCreated(data as SocialSessionRow);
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
              <div className="flex flex-wrap gap-1.5">
                {courts.map((c) => {
                  const active = selectedCourtIds.includes(c.id);
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => toggleCourt(c.id)}
                      className={cn(
                        'min-h-[38px] px-3 rounded-xl border text-[11px] font-bold transition',
                        active
                          ? 'border-[#0F3D2E] bg-[#ECFDF5] text-[#0F3D2E]'
                          : 'border-slate-200 bg-white text-slate-500',
                      )}
                    >
                      {c.name} • {formatCourtTierRangeVi(c.min_skill_tier, c.max_skill_tier)}
                    </button>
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
            <span>Tạo ca Xé Vé ngay</span>
          </button>
        </form>
      </div>
    </div>
  );
}
