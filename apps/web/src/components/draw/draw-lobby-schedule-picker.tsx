'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { CalendarClock, Clock, Loader2, Pencil, Plus, X } from 'lucide-react';
import {
  computeCountdownParts,
  formatVietnamDrawDateTime,
} from '@/components/draw/draw-lobby-countdown';
import { cn } from '@/lib/utils';

export interface DrawLobbySchedulePickerProps {
  scheduledStartAt: string | null;
  onChangeDraft: (iso: string | null) => void;
  isLobbyOpen: boolean;
  liveScheduledStartAt?: string | null;
  clockOffsetMs?: number;
  busy?: boolean;
  onUpdateLiveSchedule?: (nextIso: string | null) => Promise<void> | void;
}

const QUICK_MINUTES = [5, 10, 15, 30] as const;

function toVietnamInputValues(iso: string | null | undefined, nowMs: number): {
  dateStr: string;
  timeStr: string;
} {
  const targetMs = iso && Number.isFinite(Date.parse(iso)) ? Date.parse(iso) : nowMs + 10 * 60_000;
  const d = new Date(targetMs);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '00';
  const hour = get('hour') === '24' ? '00' : get('hour');
  return {
    dateStr: `${get('year')}-${get('month')}-${get('day')}`,
    timeStr: `${hour}:${get('minute')}`,
  };
}

function pad2(n: number): string {
  return String(Math.max(0, Math.floor(n))).padStart(2, '0');
}

export function DrawLobbySchedulePicker({
  scheduledStartAt,
  onChangeDraft,
  isLobbyOpen,
  liveScheduledStartAt = null,
  clockOffsetMs = 0,
  busy = false,
  onUpdateLiveSchedule,
}: DrawLobbySchedulePickerProps) {
  const [customOpen, setCustomOpen] = useState(false);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const initialInputs = useMemo(
    () => toVietnamInputValues(liveScheduledStartAt ?? scheduledStartAt, Date.now() + clockOffsetMs),
    [liveScheduledStartAt, scheduledStartAt, clockOffsetMs],
  );
  const [dateInput, setDateInput] = useState<string>(initialInputs.dateStr);
  const [timeInput, setTimeInput] = useState<string>(initialInputs.timeStr);
  const [liveUpdating, setLiveUpdating] = useState(false);

  useEffect(() => {
    setDateInput(initialInputs.dateStr);
    setTimeInput(initialInputs.timeStr);
  }, [initialInputs.dateStr, initialInputs.timeStr]);

  useEffect(() => {
    if (!isLobbyOpen || !liveScheduledStartAt) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [isLobbyOpen, liveScheduledStartAt]);

  const effectiveLiveParts = useMemo(
    () => computeCountdownParts(liveScheduledStartAt, nowMs + clockOffsetMs),
    [liveScheduledStartAt, nowMs, clockOffsetMs],
  );

  const commitSchedule = async (iso: string | null) => {
    onChangeDraft(iso);
    if (isLobbyOpen && onUpdateLiveSchedule) {
      setLiveUpdating(true);
      try {
        await onUpdateLiveSchedule(iso);
      } finally {
        setLiveUpdating(false);
      }
    }
  };

  const handleQuickMinutes = (minutes: number) => {
    const targetIso = new Date(Date.now() + clockOffsetMs + minutes * 60_000).toISOString();
    setCustomOpen(false);
    void commitSchedule(targetIso);
  };

  const handleAdd5MinLive = () => {
    const baseMs = Math.max(
      Date.now() + clockOffsetMs,
      liveScheduledStartAt && Number.isFinite(Date.parse(liveScheduledStartAt))
        ? Date.parse(liveScheduledStartAt)
        : 0,
    );
    const nextIso = new Date(baseMs + 5 * 60_000).toISOString();
    void commitSchedule(nextIso);
  };

  const handleApplyCustom = () => {
    if (!dateInput || !timeInput) return;
    const parsed = Date.parse(`${dateInput}T${timeInput}:00+07:00`);
    if (!Number.isFinite(parsed)) return;
    const nextIso = new Date(parsed).toISOString();
    setCustomOpen(false);
    void commitSchedule(nextIso);
  };

  const activeIso = isLobbyOpen ? liveScheduledStartAt : scheduledStartAt;
  const formattedActive = formatVietnamDrawDateTime(activeIso);
  const formattedTimeOnly = formattedActive ? formattedActive.split(' • ')[0] : '';
  const disabled = busy || liveUpdating;

  return (
    <div
      data-testid="draw-lobby-schedule-picker"
      className="rounded-xl border border-[#C9A227]/40 bg-[#FFFDF7] p-3 space-y-2.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="text-xs font-extrabold text-[#0F3D2E] flex items-center gap-1.5">
          <Clock className="h-3.5 w-3.5 text-[#C9A227]" />
          <span>⏰ Hẹn giờ bốc thăm (đếm ngược trong phòng chờ — tùy chọn)</span>
        </label>
        {activeIso && (
          <button
            type="button"
            data-testid="lobby-schedule-clear-btn"
            disabled={disabled}
            onClick={() => {
              setCustomOpen(false);
              void commitSchedule(null);
            }}
            className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2.5 text-[11px] font-bold text-[#C81E3A] hover:bg-red-100 disabled:opacity-50"
          >
            <X className="h-3 w-3" />
            ✕ Xóa hẹn giờ
          </button>
        )}
      </div>

      {/* Live status bar when Lobby is currently open */}
      {isLobbyOpen && (
        <div
          data-testid="lobby-schedule-live-bar"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#0F3D2E]/20 bg-[#ECFDF5] px-3 py-2"
        >
          <span className="text-xs font-extrabold text-[#0F3D2E] tabular-nums">
            {liveScheduledStartAt && effectiveLiveParts.valid ? (
              effectiveLiveParts.isReached ? (
                `⚡ Đã chạm giờ hẹn (${formattedTimeOnly}) — Sẵn sàng bấm quay!`
              ) : (
                `⏱ Đang đếm ngược tới ${formattedTimeOnly} (còn ${
                  effectiveLiveParts.hours > 0 ? `${pad2(effectiveLiveParts.hours)}:` : ''
                }${pad2(effectiveLiveParts.minutes)}:${pad2(effectiveLiveParts.seconds)})`
              )
            ) : (
              '⏱ Phòng chờ đang mở chưa có đồng hồ hẹn giờ'
            )}
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              data-testid="lobby-schedule-add-5m-btn"
              disabled={disabled}
              onClick={handleAdd5MinLive}
              className="inline-flex min-h-[36px] items-center gap-1 rounded-lg bg-[#0F3D2E] px-2.5 text-xs font-extrabold text-[#FDE68A] hover:bg-[#165B43] disabled:opacity-50"
            >
              {liveUpdating ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Plus className="h-3.5 w-3.5" />
              )}
              <span>+5p</span>
            </button>
            <button
              type="button"
              data-testid="lobby-schedule-edit-btn"
              disabled={disabled}
              onClick={() => setCustomOpen((v) => !v)}
              className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-[#0F3D2E]/25 bg-white px-2.5 text-xs font-bold text-[#0F3D2E] hover:bg-emerald-50 disabled:opacity-50"
            >
              <Pencil className="h-3 w-3" />
              <span>✏️ Đổi giờ</span>
            </button>
          </div>
        </div>
      )}

      {/* Quick 1-touch minute buttons */}
      {(!isLobbyOpen || customOpen) && (
        <div className="flex flex-wrap gap-1.5">
          {QUICK_MINUTES.map((m) => (
            <button
              key={m}
              type="button"
              data-testid={`schedule-quick-${m}m-btn`}
              disabled={disabled}
              onClick={() => handleQuickMinutes(m)}
              className={cn(
                'min-h-[38px] rounded-lg border px-3 text-xs font-bold transition disabled:opacity-50',
                'border-slate-200 bg-white text-[#0F3D2E] hover:border-[#0F3D2E] hover:bg-emerald-50',
              )}
            >
              +{m} phút
            </button>
          ))}
          <button
            type="button"
            data-testid="schedule-custom-toggle-btn"
            disabled={disabled}
            onClick={() => setCustomOpen((v) => !v)}
            className={cn(
              'min-h-[38px] rounded-lg border px-3 text-xs font-bold transition inline-flex items-center gap-1 disabled:opacity-50',
              customOpen
                ? 'border-[#0F3D2E] bg-[#0F3D2E] text-white'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50',
            )}
          >
            <CalendarClock className="h-3.5 w-3.5" />
            <span>Chọn giờ cụ thể</span>
          </button>
        </div>
      )}

      {/* Selected schedule display when setting before lobby opens */}
      {!isLobbyOpen && formattedActive && (
        <p
          data-testid="lobby-schedule-draft-preview"
          className="text-xs font-extrabold text-[#0F3D2E] tabular-nums"
        >
          ⏰ Giờ quay dự kiến: <span className="text-[#B45309]">{formattedActive}</span>
        </p>
      )}

      {/* Custom Date + Time (+07:00) Picker */}
      {customOpen && (
        <div className="flex flex-wrap items-end gap-2 rounded-xl border border-slate-200 bg-white p-2.5">
          <div className="flex-1 min-w-[130px] space-y-1">
            <label className="block text-[11px] font-bold text-slate-600">Ngày</label>
            <input
              type="date"
              value={dateInput}
              onChange={(e) => setDateInput(e.target.value)}
              className="min-h-[44px] w-full rounded-lg border border-slate-300 px-2.5 text-base text-slate-900"
            />
          </div>
          <div className="w-[115px] space-y-1">
            <label className="block text-[11px] font-bold text-slate-600">Giờ (+07:00)</label>
            <input
              type="time"
              value={timeInput}
              onChange={(e) => setTimeInput(e.target.value)}
              className="min-h-[44px] w-full rounded-lg border border-slate-300 px-2.5 text-base text-slate-900"
            />
          </div>
          <button
            type="button"
            data-testid="schedule-custom-apply-btn"
            disabled={disabled || !dateInput || !timeInput}
            onClick={handleApplyCustom}
            className="min-h-[44px] rounded-xl bg-[#0F3D2E] px-4 text-xs font-extrabold text-[#FDE68A] hover:bg-[#165B43] disabled:opacity-50"
          >
            Áp dụng giờ
          </button>
        </div>
      )}
    </div>
  );
}
