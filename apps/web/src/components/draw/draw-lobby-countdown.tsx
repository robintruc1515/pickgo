'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { drawAudioEngine } from '@/components/draw/draw-audio-engine';
import {
  computeCountdownParts,
  formatScheduleZaloInviteLine,
  formatVietnamDrawDateTime,
  type CountdownParts,
} from '@/lib/draw/lobby-countdown';
import { cn } from '@/lib/utils';

export {
  computeCountdownParts,
  formatScheduleZaloInviteLine,
  formatVietnamDrawDateTime,
  type CountdownParts,
};

function pad2(n: number): string {
  return String(Math.max(0, Math.floor(n))).padStart(2, '0');
}

export interface DrawLobbyCountdownProps {
  scheduledStartAt: string | null | undefined;
  clockOffsetMs?: number;
  tvMode?: boolean;
  audioUnlocked?: boolean;
  muted?: boolean;
  autoStartOnCountdown?: boolean;
  isAutoStarting?: boolean;
}

export function DrawLobbyCountdown({
  scheduledStartAt,
  clockOffsetMs = 0,
  tvMode = false,
  audioUnlocked = false,
  muted = false,
  autoStartOnCountdown = false,
  isAutoStarting = false,
}: DrawLobbyCountdownProps) {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const lastAudioSecRef = useRef<number>(-1);

  useEffect(() => {
    if (!scheduledStartAt) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => {
      setNowMs(Date.now());
    }, 250);
    return () => window.clearInterval(id);
  }, [scheduledStartAt]);

  const parts = useMemo(
    () => computeCountdownParts(scheduledStartAt, nowMs + clockOffsetMs),
    [scheduledStartAt, nowMs, clockOffsetMs],
  );

  useEffect(() => {
    if (!parts.valid || !parts.isFinalTenSeconds || !audioUnlocked || muted) {
      if (!parts.isFinalTenSeconds) {
        lastAudioSecRef.current = -1;
      }
      return;
    }
    if (lastAudioSecRef.current !== parts.totalSeconds) {
      lastAudioSecRef.current = parts.totalSeconds;
      drawAudioEngine.playLobbyCountdownTick(parts.totalSeconds);
    }
  }, [parts.valid, parts.isFinalTenSeconds, parts.totalSeconds, audioUnlocked, muted]);

  if (!scheduledStartAt || !parts.valid) return null;

  const formattedTarget = formatVietnamDrawDateTime(scheduledStartAt);
  const units = parts.showDays
    ? [
        { key: 'days', value: pad2(parts.days), label: 'NGÀY' },
        { key: 'hours', value: pad2(parts.hours), label: 'GIỜ' },
        { key: 'minutes', value: pad2(parts.minutes), label: 'PHÚT' },
        { key: 'seconds', value: pad2(parts.seconds), label: 'GIÂY' },
      ]
    : [
        { key: 'hours', value: pad2(parts.hours), label: 'GIỜ' },
        { key: 'minutes', value: pad2(parts.minutes), label: 'PHÚT' },
        { key: 'seconds', value: pad2(parts.seconds), label: 'GIÂY' },
      ];

  return (
    <div
      data-testid="draw-lobby-countdown"
      className={cn(
        'w-full flex flex-col items-center space-y-2.5',
        tvMode ? 'py-3' : 'py-1',
      )}
    >
      {/* Target Timestamp Pill */}
      <div
        data-testid="draw-lobby-countdown-target"
        className={cn(
          'inline-flex items-center gap-1.5 rounded-full border border-[#C9A227]/40 bg-[#C9A227]/15 font-extrabold text-[#F3D77A] tabular-nums',
          tvMode ? 'px-5 py-2 text-sm' : 'px-3.5 py-1 text-xs',
        )}
      >
        <span>⏰ Bắt đầu lúc {formattedTarget}</span>
      </div>

      {/* Auto-Start Opt-in Badge */}
      {autoStartOnCountdown && !parts.isReached && (
        <div
          data-testid="draw-lobby-auto-start-badge"
          className={cn(
            'inline-flex items-center gap-1.5 rounded-full border border-emerald-400/45 bg-emerald-500/20 font-extrabold text-emerald-100',
            tvMode ? 'px-4 py-1.5 text-sm' : 'px-3 py-1 text-[11px]',
          )}
        >
          <span>⚡ Tự động quay ngay khi về 00:00</span>
        </div>
      )}

      {parts.isReached ? (
        autoStartOnCountdown || isAutoStarting ? (
          <div
            data-testid="draw-lobby-countdown-autostarting"
            className={cn(
              'w-full rounded-2xl border-2 border-[#C9A227] bg-gradient-to-r from-[#165B43]/60 via-[#0F3D2E]/80 to-[#165B43]/60 text-center shadow-[0_0_24px_rgba(201,162,39,0.28)]',
              tvMode ? 'max-w-2xl px-6 py-5' : 'px-4 py-3.5',
            )}
          >
            <p
              className={cn(
                'inline-flex items-center justify-center gap-2 font-black tracking-wide text-[#FDE68A]',
                tvMode ? 'text-2xl sm:text-3xl' : 'text-base',
              )}
            >
              <Loader2 className={cn('animate-spin text-[#FDE68A]', tvMode ? 'h-7 w-7' : 'h-4 w-4')} />
              <span>🎲 Đang khởi động vòng quay...</span>
            </p>
            <p
              className={cn(
                'mt-1 text-emerald-100/90 font-semibold',
                tvMode ? 'text-sm' : 'text-xs',
              )}
            >
              Máy chủ đang đồng bộ kết quả chia bảng lên toàn bộ thiết bị
            </p>
          </div>
        ) : (
          <div
            data-testid="draw-lobby-countdown-ready"
            className={cn(
              'w-full rounded-2xl border-2 border-[#C9A227] bg-gradient-to-r from-[#C9A227]/25 via-[#FDE68A]/20 to-[#C9A227]/25 text-center shadow-[0_0_24px_rgba(201,162,39,0.25)] motion-safe:animate-pulse',
              tvMode ? 'max-w-2xl px-6 py-5' : 'px-4 py-3.5',
            )}
          >
            <p
              className={cn(
                'font-black tracking-wide text-[#FDE68A]',
                tvMode ? 'text-2xl sm:text-3xl' : 'text-base',
              )}
            >
              ⚡ ĐÃ ĐẾN GIỜ BỐC THĂM!
            </p>
            <p
              className={cn(
                'mt-1 text-emerald-100/90 font-semibold',
                tvMode ? 'text-sm' : 'text-xs',
              )}
            >
              Ban Tổ Chức đang chuẩn bị bấm nút quay — Giữ màn hình sáng nhé!
            </p>
          </div>
        )
      ) : (
        <>
          <div
            className={cn(
              'flex items-center justify-center tabular-nums',
              tvMode ? 'gap-3 sm:gap-4' : 'gap-2',
            )}
          >
            {units.map((u, idx) => (
              <React.Fragment key={u.key}>
                {idx > 0 && (
                  <span
                    className={cn(
                      'font-black text-[#C9A227]',
                      tvMode ? 'text-4xl sm:text-5xl pb-5' : 'text-2xl pb-4',
                    )}
                  >
                    :
                  </span>
                )}
                <div
                  className={cn(
                    'flex flex-col items-center justify-center rounded-2xl bg-[#071D15] border transition-colors',
                    parts.isFinalTenSeconds
                      ? 'border-[#C9A227] shadow-[0_0_18px_rgba(201,162,39,0.35)] motion-safe:animate-pulse'
                      : 'border-[#C9A227]/35',
                    tvMode ? 'min-w-[88px] sm:min-w-[108px] px-4 py-3' : 'min-w-[68px] px-3 py-2',
                  )}
                >
                  <span
                    className={cn(
                      'font-black leading-none tracking-tight text-white tabular-nums',
                      parts.isFinalTenSeconds && 'text-[#FDE68A]',
                      tvMode ? 'text-[56px] sm:text-[72px]' : 'text-[30px] sm:text-[34px]',
                    )}
                  >
                    {u.value}
                  </span>
                  <span
                    className={cn(
                      'mt-1 font-extrabold tracking-widest text-[#F3D77A]/80',
                      tvMode ? 'text-xs' : 'text-[10px]',
                    )}
                  >
                    {u.label}
                  </span>
                </div>
              </React.Fragment>
            ))}
          </div>
          {autoStartOnCountdown && parts.isFinalThreeSeconds && (
            <p
              data-testid="draw-lobby-countdown-final-3s-hint"
              className={cn(
                'font-extrabold text-[#FDE68A] tracking-wide',
                tvMode ? 'text-sm' : 'text-xs',
              )}
            >
              Chuẩn bị quay tự động...
            </p>
          )}
        </>
      )}
    </div>
  );
}
