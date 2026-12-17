export interface CountdownParts {
  valid: boolean;
  totalSeconds: number;
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
  showDays: boolean;
  isFinalTenSeconds: boolean;
  isFinalThreeSeconds: boolean;
  isReached: boolean;
}

export function computeCountdownParts(
  targetIso: string | null | undefined,
  serverNowMs: number,
): CountdownParts {
  if (!targetIso) {
    return {
      valid: false,
      totalSeconds: 0,
      days: 0,
      hours: 0,
      minutes: 0,
      seconds: 0,
      showDays: false,
      isFinalTenSeconds: false,
      isFinalThreeSeconds: false,
      isReached: false,
    };
  }
  const targetMs = Date.parse(targetIso);
  if (!Number.isFinite(targetMs)) {
    return {
      valid: false,
      totalSeconds: 0,
      days: 0,
      hours: 0,
      minutes: 0,
      seconds: 0,
      showDays: false,
      isFinalTenSeconds: false,
      isFinalThreeSeconds: false,
      isReached: false,
    };
  }

  const remainingMs = Math.max(0, targetMs - serverNowMs);
  if (remainingMs <= 0) {
    return {
      valid: true,
      totalSeconds: 0,
      days: 0,
      hours: 0,
      minutes: 0,
      seconds: 0,
      showDays: false,
      isFinalTenSeconds: false,
      isFinalThreeSeconds: false,
      isReached: true,
    };
  }

  const totalSeconds = Math.ceil(remainingMs / 1000);
  const showDays = totalSeconds >= 86400;
  const days = Math.floor(totalSeconds / 86400);
  const hours = showDays
    ? Math.floor((totalSeconds % 86400) / 3600)
    : Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  return {
    valid: true,
    totalSeconds,
    days,
    hours,
    minutes,
    seconds,
    showDays,
    isFinalTenSeconds: totalSeconds >= 1 && totalSeconds <= 10,
    isFinalThreeSeconds: totalSeconds >= 1 && totalSeconds <= 3,
    isReached: false,
  };
}

/**
 * Staggers auto-start trigger delays so BTC / Super Admin / TV Mode trigger
 * first (0-150ms) and spectators stagger over 600-1400ms (Zero Thundering Herd).
 */
export function computeAutoStartTriggerDelayMs(
  isPriorityClient: boolean,
  randomFraction: number = Math.random(),
): number {
  const clamped = Math.max(0, Math.min(1, Number.isFinite(randomFraction) ? randomFraction : 0.5));
  if (isPriorityClient) {
    return Math.round(clamped * 150);
  }
  return Math.round(600 + clamped * 800);
}

function getVietnamDateParts(iso: string): {
  hhmm: string;
  ddmmyyyy: string;
} | null {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  const d = new Date(ms);
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const parts = formatter.formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '00';
  const hour = get('hour') === '24' ? '00' : get('hour');
  return {
    hhmm: `${hour}:${get('minute')}`,
    ddmmyyyy: `${get('day')}/${get('month')}/${get('year')}`,
  };
}

/**
 * Formats ISO timestamp as `HH:mm • DD/MM/YYYY` in Vietnam timezone (+07:00).
 */
export function formatVietnamDrawDateTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const parts = getVietnamDateParts(iso);
  if (!parts) return '';
  return `${parts.hhmm} • ${parts.ddmmyyyy}`;
}

/**
 * Formats optional Zalo invite line when a lobby schedule exists.
 */
export function formatScheduleZaloInviteLine(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const parts = getVietnamDateParts(iso);
  if (!parts) return null;
  return `⏰ Giờ quay dự kiến: ${parts.hhmm} ngày ${parts.ddmmyyyy} — Vào phòng chờ ngay để cùng đếm ngược!`;
}
