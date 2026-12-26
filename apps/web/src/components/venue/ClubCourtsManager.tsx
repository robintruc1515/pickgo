'use client';

import { useMemo, useState } from 'react';
import { Loader2, Plus, QrCode, Settings2, X } from 'lucide-react';
import {
  formatCourtTierRangeVi,
  SKILL_TIER_META,
  type SkillTierNumber,
  type SocialCourtStatus,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import {
  COURT_STATUS_META,
  formatVnd,
  SURFACE_LABELS,
  type ClubCourtRow,
  type CourtSurfaceType,
} from './venue-types';
import { cn } from '@/lib/utils';

interface ClubCourtsManagerProps {
  clubId: string;
  courts: ClubCourtRow[];
  isHost: boolean;
  activeSessionSlug?: string | null;
  onChanged: () => void;
}

export function ClubCourtsManager({
  clubId,
  courts,
  isHost,
  activeSessionSlug = null,
  onChanged,
}: ClubCourtsManagerProps) {
  const supabase = useMemo(() => createClient(), []);
  const [editing, setEditing] = useState<ClubCourtRow | null>(null);
  const [qrCourt, setQrCourt] = useState<ClubCourtRow | null>(null);
  const [batchOpen, setBatchOpen] = useState(false);
  const [batchCount, setBatchCount] = useState('4');
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Edit form fields
  const [formName, setFormName] = useState('');
  const [formSurface, setFormSurface] = useState<CourtSurfaceType>('outdoor_covered');
  const [formMinTier, setFormMinTier] = useState<SkillTierNumber>(1);
  const [formMaxTier, setFormMaxTier] = useState<SkillTierNumber>(4);
  const [formHourlyRate, setFormHourlyRate] = useState('0');
  const [formStatus, setFormStatus] = useState<SocialCourtStatus>('available');
  const [formNotes, setFormNotes] = useState('');

  const openEditCourt = (court: ClubCourtRow) => {
    setEditing(court);
    setFormName(court.name);
    setFormSurface(court.surface_type);
    setFormMinTier(court.min_skill_tier);
    setFormMaxTier(court.max_skill_tier);
    setFormHourlyRate(String(court.hourly_rate ?? 0));
    setFormStatus(court.status);
    setFormNotes(court.notes ?? '');
    setNotice(null);
  };

  const handleBatchCreate = async () => {
    if (!isHost || saving) return;
    const count = Math.max(1, Math.min(20, Math.floor(Number(batchCount) || 4)));
    setSaving(true);
    setNotice(null);

    try {
      const existingMax = courts.reduce((max, c) => Math.max(max, c.court_number), 0);
      const half = Math.ceil(count / 2);

      for (let i = 1; i <= count; i++) {
        const num = existingMax + i;
        const isLow = i <= half && count >= 2;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { error } = await (supabase as any).rpc('upsert_club_court', {
          p_club_id: clubId,
          p_court_number: num,
          p_name: `Sân ${num}`,
          p_surface_type: 'outdoor_covered',
          p_min_skill_tier: isLow ? 1 : count >= 2 ? 3 : 1,
          p_max_skill_tier: isLow ? 2 : 4,
          p_hourly_rate: 120000,
          p_is_active: true,
          p_sort_order: num,
        });
        if (error) {
          setNotice({ type: 'err', text: error.message });
          return;
        }
      }

      setBatchOpen(false);
      setNotice({ type: 'ok', text: `Đã tạo nhanh ${count} sân cho CLB!` });
      onChanged();
    } finally {
      setSaving(false);
    }
  };

  const handleSaveCourt = async () => {
    if (!editing || !isHost || saving) return;
    if (formMaxTier < formMinTier) {
      setNotice({ type: 'err', text: 'Bậc vợt tối đa phải lớn hơn hoặc bằng bậc tối thiểu.' });
      return;
    }
    setSaving(true);
    setNotice(null);

    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { error } = await (supabase as any).rpc('upsert_club_court', {
        p_club_id: clubId,
        p_court_id: editing.id,
        p_court_number: editing.court_number,
        p_name: formName.trim() || editing.name,
        p_surface_type: formSurface,
        p_min_skill_tier: formMinTier,
        p_max_skill_tier: formMaxTier,
        p_hourly_rate: Math.max(0, Number(formHourlyRate) || 0),
        p_notes: formNotes,
        p_is_active: editing.is_active,
        p_sort_order: editing.sort_order,
      });
      if (error) {
        setNotice({ type: 'err', text: error.message });
        return;
      }

      if (formStatus !== editing.status) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await (supabase as any).rpc('toggle_club_court_status', {
          p_court_id: editing.id,
          p_status: formStatus,
        });
      }

      setEditing(null);
      setNotice({ type: 'ok', text: `Đã cập nhật ${formName.trim() || editing.name}.` });
      onChanged();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-3" data-testid="club-courts-manager">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div>
          <h3 className="text-sm font-extrabold text-[#0F3D2E]">
            Cụm sân vật lý ({courts.length} sân)
          </h3>
          <p className="text-[11px] text-slate-500">
            Chạm vào từng sân để sửa tên, dải bậc vợt mặc định hoặc chuyển bảo trì.
          </p>
        </div>

        {isHost && (
          <button
            type="button"
            data-testid="open-batch-courts-btn"
            onClick={() => setBatchOpen(true)}
            className="min-h-[40px] px-3.5 rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-xs font-bold inline-flex items-center gap-1.5 transition shrink-0"
          >
            <Plus className="w-4 h-4 text-[#C9A227]" />
            <span>Thêm sân nhanh</span>
          </button>
        )}
      </div>

      {notice && (
        <div
          className={cn(
            'rounded-xl border px-3 py-2 text-xs font-semibold',
            notice.type === 'ok'
              ? 'border-emerald-200 bg-[#ECFDF5] text-[#0F3D2E]'
              : 'border-rose-200 bg-rose-50 text-[#C81E3A]',
          )}
        >
          {notice.text}
        </div>
      )}

      {courts.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-center space-y-2">
          <p className="text-sm font-bold text-slate-700">Chưa có sân nào được khai báo</p>
          <p className="text-xs text-slate-500">
            Bấm <strong>+ Thêm sân nhanh</strong> để tạo ngay Sân 1 → Sân N trong 1 chạm.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-2.5">
          {courts.map((court) => {
            const stMeta = COURT_STATUS_META[court.status] ?? COURT_STATUS_META.available;
            return (
              <button
                key={court.id}
                type="button"
                disabled={!isHost}
                data-testid={`club-court-card-${court.court_number}`}
                onClick={() => openEditCourt(court)}
                className={cn(
                  'rounded-2xl border-2 bg-white p-3 text-left space-y-2 transition shadow-[0_1px_2px_rgba(15,23,42,0.04)]',
                  stMeta.borderClass,
                  isHost && 'hover:shadow-md active:scale-[0.98]',
                )}
              >
                <div className="flex items-start justify-between gap-1">
                  <div className="min-w-0">
                    <div className="text-sm font-extrabold text-[#0F172A] truncate">
                      {court.name}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {SURFACE_LABELS[court.surface_type] ?? court.surface_type}
                    </div>
                  </div>
                  {isHost && <Settings2 className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />}
                </div>

                <div className="flex flex-wrap gap-1">
                  <span
                    className={cn(
                      'px-2 py-0.5 rounded-full border text-[10px] font-bold',
                      stMeta.badgeClass,
                    )}
                  >
                    {stMeta.label}
                  </span>
                </div>

                <div className="text-[11px] font-bold text-[#0F3D2E] bg-[#ECFDF5]/80 rounded-lg px-2 py-1 truncate">
                  {formatCourtTierRangeVi(court.min_skill_tier, court.max_skill_tier)}
                </div>

                {court.hourly_rate > 0 && (
                  <div className="text-[10.5px] font-semibold text-slate-500 tabular-nums">
                    Giá thuê: {formatVnd(court.hourly_rate)}/giờ
                  </div>
                )}

                {activeSessionSlug && (
                  <span
                    role="button"
                    tabIndex={0}
                    onClick={(e) => {
                      e.stopPropagation();
                      setQrCourt(court);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.stopPropagation();
                        setQrCourt(court);
                      }
                    }}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-amber-50 border border-[#C9A227]/40 text-[10.5px] font-bold text-[#0F3D2E] hover:bg-amber-100"
                  >
                    <QrCode className="w-3 h-3" /> QR gọi nước
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}

      {/* Court Drink QR Modal */}
      {qrCourt && activeSessionSlug && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/70 flex items-center justify-center p-4"
          onClick={() => setQrCourt(null)}
          role="dialog"
          aria-modal="true"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm bg-white rounded-3xl p-5 text-center space-y-3 shadow-2xl"
          >
            <h4 className="text-base font-extrabold text-[#0F3D2E]">
              📲 QR gọi nước — {qrCourt.name}
            </h4>
            <p className="text-xs text-slate-500">
              In &amp; dán tại cột lưới {qrCourt.name} để khách quét gọi nước tự nhận đúng sân.
            </p>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={`https://api.qrserver.com/v1/create-qr-code/?size=240x240&data=${encodeURIComponent(
                `${typeof window !== 'undefined' ? window.location.origin : ''}/social/${activeSessionSlug}?order=1&court=${qrCourt.id}`,
              )}`}
              alt={`QR gọi nước ${qrCourt.name}`}
              className="w-48 h-48 mx-auto rounded-xl border border-slate-200 p-1"
            />
            <button
              type="button"
              onClick={() => setQrCourt(null)}
              className="w-full min-h-[44px] rounded-xl bg-[#0F3D2E] text-white text-xs font-bold"
            >
              Đóng
            </button>
          </div>
        </div>
      )}

      {/* Batch create modal */}
      {batchOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setBatchOpen(false)}
          role="dialog"
          aria-modal="true"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm bg-white rounded-t-3xl sm:rounded-3xl p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h4 className="text-base font-extrabold text-[#0F3D2E]">
                Tạo nhanh cụm sân
              </h4>
              <button
                type="button"
                onClick={() => setBatchOpen(false)}
                className="min-w-[40px] min-h-[40px] rounded-full hover:bg-slate-100 flex items-center justify-center"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-slate-500">
              Hệ thống tự tạo nối tiếp Sân 1 → Sân N và gợi ý chia nửa sân Đồng–Bạc, nửa sân
              Vàng–Bạch Kim.
            </p>
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-700">Số sân muốn tạo</label>
              <div className="flex items-center gap-2">
                {['2', '4', '6', '8'].map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setBatchCount(n)}
                    className={cn(
                      'flex-1 min-h-[42px] rounded-xl border text-sm font-extrabold tabular-nums transition',
                      batchCount === n
                        ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                        : 'bg-slate-50 text-slate-700 border-slate-200',
                    )}
                  >
                    {n}
                  </button>
                ))}
              </div>
              <input
                type="number"
                min="1"
                max="20"
                inputMode="numeric"
                value={batchCount}
                onChange={(e) => setBatchCount(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-base font-bold tabular-nums"
              />
            </div>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleBatchCreate()}
              className="w-full min-h-[46px] rounded-2xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-sm font-bold flex items-center justify-center gap-2"
            >
              {saving && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>Tạo {batchCount} sân ngay</span>
            </button>
          </div>
        </div>
      )}

      {/* Edit single court sheet */}
      {editing && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setEditing(null)}
          role="dialog"
          aria-modal="true"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md max-h-[90vh] overflow-y-auto bg-white rounded-t-3xl sm:rounded-3xl p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h4 className="text-base font-extrabold text-[#0F3D2E]">
                Chỉnh sửa {editing.name}
              </h4>
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="min-w-[40px] min-h-[40px] rounded-full hover:bg-slate-100 flex items-center justify-center"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3">
              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-700">Tên sân</label>
                <input
                  type="text"
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-base font-semibold"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-700">Loại sân</label>
                  <select
                    value={formSurface}
                    onChange={(e) => setFormSurface(e.target.value as CourtSurfaceType)}
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-sm font-semibold"
                  >
                    <option value="outdoor_covered">Mái che</option>
                    <option value="indoor">Trong nhà</option>
                    <option value="outdoor_open">Ngoài trời</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-700">Trạng thái sân</label>
                  <select
                    value={formStatus}
                    onChange={(e) => setFormStatus(e.target.value as SocialCourtStatus)}
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-sm font-semibold"
                  >
                    <option value="available">Trống (Sẵn sàng)</option>
                    <option value="occupied">Đang đấu</option>
                    <option value="reserved_private">Khách thuê riêng</option>
                    <option value="maintenance">Bảo trì</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-700">Bậc vợt tối thiểu</label>
                  <select
                    value={formMinTier}
                    onChange={(e) => setFormMinTier(Number(e.target.value) as SkillTierNumber)}
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-sm font-semibold"
                  >
                    {([1, 2, 3, 4] as SkillTierNumber[]).map((t) => (
                      <option key={t} value={t}>
                        {SKILL_TIER_META[t].emoji} {SKILL_TIER_META[t].name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-700">Bậc vợt tối đa</label>
                  <select
                    value={formMaxTier}
                    onChange={(e) => setFormMaxTier(Number(e.target.value) as SkillTierNumber)}
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-sm font-semibold"
                  >
                    {([1, 2, 3, 4] as SkillTierNumber[]).map((t) => (
                      <option key={t} value={t}>
                        {SKILL_TIER_META[t].emoji} {SKILL_TIER_META[t].name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-700">Giá thuê giờ (VND)</label>
                <input
                  type="number"
                  min="0"
                  step="10000"
                  inputMode="numeric"
                  value={formHourlyRate}
                  onChange={(e) => setFormHourlyRate(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-base font-bold tabular-nums"
                />
              </div>

              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-700">Ghi chú</label>
                <input
                  type="text"
                  value={formNotes}
                  onChange={(e) => setFormNotes(e.target.value)}
                  placeholder="VD: Gần quầy nước, có đèn sáng..."
                  className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-base"
                />
              </div>
            </div>

            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSaveCourt()}
              className="w-full min-h-[46px] rounded-2xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-sm font-bold flex items-center justify-center gap-2"
            >
              {saving && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>Lưu thay đổi sân</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
