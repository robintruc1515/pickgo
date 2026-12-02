'use client';

import React, { useState } from 'react';
import { Award, Check, Loader2, X } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { PickleballTitleIcon } from '@/components/prestige/PickleballTitleIcon';
import {
  MANUAL_CLUB_SOCIAL_TITLES,
  getRarityDotClass,
  getRarityViLabel,
} from '@/lib/prestige-vi';

interface StaffClubOption {
  clubId: string;
  clubName: string;
}

interface ClubQuickAwardSheetProps {
  open: boolean;
  targetUserId: string;
  targetName: string;
  staffClubs: StaffClubOption[];
  onClose: () => void;
  onAwarded: (awardedTitleName: string) => void;
}

export function ClubQuickAwardSheet({
  open,
  targetUserId,
  targetName,
  staffClubs,
  onClose,
  onAwarded,
}: ClubQuickAwardSheetProps) {
  const supabase = createClient();
  const [selectedClubId, setSelectedClubId] = useState(staffClubs[0]?.clubId ?? '');
  const [selectedKey, setSelectedKey] = useState<string>(MANUAL_CLUB_SOCIAL_TITLES[0]!.key);
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!open || staffClubs.length === 0) return null;

  const activeClubId = selectedClubId || staffClubs[0]!.clubId;

  const handleConfirm = async () => {
    setSubmitting(true);
    setErrorMsg(null);
    const rpcClient = supabase as unknown as {
      rpc: (
        fn: string,
        args: Record<string, unknown>,
      ) => Promise<{ data: { title_name?: string } | null; error: { message: string } | null }>;
    };
    const { data, error } = await rpcClient.rpc('award_club_social_title', {
      p_club_id: activeClubId,
      p_target_user_id: targetUserId,
      p_title_key: selectedKey,
      p_award_note: note.trim() || null,
    });
    setSubmitting(false);

    if (error) {
      setErrorMsg(error.message);
      return;
    }

    const res = data as { title_name?: string } | null;
    const picked = MANUAL_CLUB_SOCIAL_TITLES.find((t) => t.key === selectedKey);
    setNote('');
    onAwarded(res?.title_name ?? picked?.name ?? 'Danh hiệu CLB');
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-t-3xl sm:rounded-3xl bg-white p-5 pb-7 sm:pb-5 space-y-4 shadow-2xl max-h-[88vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-[#C9A227] flex items-center gap-1">
              <Award className="h-3.5 w-3.5" />
              Ban điều hành CLB trao nhanh
            </p>
            <h3 className="text-base font-extrabold text-[#0F3D2E] mt-0.5">
              Trao danh hiệu cho {targetName}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng hộp trao danh hiệu"
            className="rounded-full p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {staffClubs.length > 1 && (
          <div className="space-y-1">
            <label className="text-xs font-semibold text-slate-600">Chọn CLB trao danh hiệu</label>
            <select
              value={activeClubId}
              onChange={(e) => setSelectedClubId(e.target.value)}
              className="w-full h-10 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-[#0F172A]"
            >
              {staffClubs.map((c) => (
                <option key={c.clubId} value={c.clubId}>
                  {c.clubName}
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="overflow-y-auto space-y-2 pr-0.5">
          {MANUAL_CLUB_SOCIAL_TITLES.map((item) => {
            const active = selectedKey === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => setSelectedKey(item.key)}
                className={`w-full flex items-center gap-3 rounded-2xl border p-3 text-left transition ${
                  active
                    ? 'border-[#0F3D2E] bg-[#ECFDF5] shadow-sm'
                    : 'border-slate-200 bg-white hover:border-[#C9A227]'
                }`}
              >
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white border border-slate-200/80 shadow-sm">
                  <PickleballTitleIcon titleKey={item.key} rarity={item.rarity} size={22} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <p className="text-xs font-bold text-[#0F172A] truncate">{item.name}</p>
                    <span className="inline-flex items-center gap-1 text-[10px] font-medium text-slate-500">
                      <span className={`h-1.5 w-1.5 rounded-full ${getRarityDotClass(item.rarity)}`} />
                      {getRarityViLabel(item.rarity)}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 line-clamp-1 mt-0.5">
                    {item.description}
                  </p>
                </div>
                {active && (
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#0F3D2E] text-white">
                    <Check className="h-3.5 w-3.5" />
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div className="space-y-1">
          <label className="text-xs font-semibold text-slate-600">
            Lời nhắn ghi nhận (tùy chọn)
          </label>
          <input
            type="text"
            maxLength={120}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="VD: Bỏ nhỏ Kitchen khét lẹt buổi giao lưu sáng nay!"
            className="w-full h-10 rounded-xl border border-slate-200 bg-[#F8F9FA] px-3 text-xs text-[#0F172A] placeholder:text-slate-400 focus:border-[#0F3D2E] focus:outline-none"
          />
        </div>

        {errorMsg && (
          <p className="rounded-xl bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
            {errorMsg}
          </p>
        )}

        <div className="flex gap-2">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] rounded-xl border border-slate-200 px-4 text-xs font-bold text-slate-600"
          >
            Hủy
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={() => void handleConfirm()}
            className="flex-1 min-h-[44px] rounded-xl bg-[#0F3D2E] px-4 text-xs font-extrabold text-white flex items-center justify-center gap-1.5 hover:bg-[#165B43] disabled:opacity-60"
          >
            {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
            Xác nhận trao danh hiệu
          </button>
        </div>
      </div>
    </div>
  );
}
