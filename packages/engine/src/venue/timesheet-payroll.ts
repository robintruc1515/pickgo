export type TimesheetRoundingMode = 'exact_minute' | 'round_15m' | 'floor_30m';

export interface ShiftMinutesAndPayResult {
  durationMinutes: number;
  billedMinutes: number;
  billedHours: number;
  payVnd: number;
  isAnomalous: boolean;
}

export interface TimesheetShiftInput {
  shift_id: string;
  user_id: string;
  display_name: string;
  staff_role: string;
  status: 'open' | 'closed' | 'verified';
  clock_in_at: string;
  clock_out_at: string | null;
  hourly_rate_vnd: number | null;
  cash_variance_vnd: number | null;
  handover_note: string | null;
  adjust_reason: string | null;
  adjusted_at?: string | null;
}

export interface TimesheetStaffInput {
  user_id: string;
  staff_id: string | null;
  display_name: string;
  staff_role: string;
  display_title: string | null;
  status: string;
  current_hourly_rate_vnd: number;
}

export interface EvaluatedTimesheetShift extends TimesheetShiftInput {
  durationMinutes: number;
  billedMinutes: number;
  billedHours: number;
  appliedHourlyRateVnd: number;
  shiftPayVnd: number;
  isAnomalous: boolean;
  isCounted: boolean;
}

export interface MonthlyStaffPayrollRow {
  user_id: string;
  staff_id: string | null;
  display_name: string;
  staff_role: string;
  display_title: string | null;
  status: string;
  current_hourly_rate_vnd: number;
  verified_shifts_count: number;
  closed_shifts_count: number;
  open_shifts_count: number;
  counted_shifts_count: number;
  total_minutes: number;
  total_hours: number;
  total_pay_vnd: number;
  shifts: EvaluatedTimesheetShift[];
}

export interface MonthlyPayrollSummaryResult {
  staffRows: MonthlyStaffPayrollRow[];
  evaluatedShifts: EvaluatedTimesheetShift[];
  grandTotalShifts: number;
  grandTotalHours: number;
  grandTotalPayVnd: number;
  openShiftsCount: number;
  unverifiedShiftsCount: number;
  anomalousShiftsCount: number;
}

const ANOMALOUS_SHIFT_MINUTES = 14 * 60; // 840 minutes

export function sanitizeExcelCell(value: string | number | null | undefined): string | number {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return Number.isFinite(value) ? value : '';
  const str = String(value);
  if (/^[\s]*[=+\-@\t\r]/.test(str)) {
    return `'${str}`;
  }
  return str;
}

export function applyRoundingMinutes(
  durationMinutes: number,
  roundingMode: TimesheetRoundingMode,
): number {
  const safe = Math.max(0, durationMinutes);
  if (roundingMode === 'round_15m') {
    return Math.round(safe / 15) * 15;
  }
  if (roundingMode === 'floor_30m') {
    return Math.floor(safe / 30) * 30;
  }
  return Math.round(safe * 100) / 100;
}

export function calculateShiftMinutesAndPay(
  clockInIso: string,
  clockOutIso: string | null,
  hourlyRateVnd: number,
  roundingMode: TimesheetRoundingMode = 'exact_minute',
): ShiftMinutesAndPayResult {
  if (!clockOutIso) {
    return {
      durationMinutes: 0,
      billedMinutes: 0,
      billedHours: 0,
      payVnd: 0,
      isAnomalous: false,
    };
  }
  const inMs = Date.parse(clockInIso);
  const outMs = Date.parse(clockOutIso);
  if (!Number.isFinite(inMs) || !Number.isFinite(outMs) || outMs <= inMs) {
    return {
      durationMinutes: 0,
      billedMinutes: 0,
      billedHours: 0,
      payVnd: 0,
      isAnomalous: false,
    };
  }

  const durationMinutes = Math.round(((outMs - inMs) / 60_000) * 100) / 100;
  const billedMinutes = applyRoundingMinutes(durationMinutes, roundingMode);
  const billedHours = Math.round((billedMinutes / 60) * 100) / 100;
  const safeRate = Math.max(0, Number(hourlyRateVnd) || 0);
  const payVnd = Math.round((billedMinutes / 60) * safeRate);

  return {
    durationMinutes,
    billedMinutes,
    billedHours,
    payVnd,
    isAnomalous: durationMinutes > ANOMALOUS_SHIFT_MINUTES,
  };
}

export function buildMonthlyPayrollSummary(
  shifts: readonly TimesheetShiftInput[],
  staffList: readonly TimesheetStaffInput[],
  options: {
    includeUnverified: boolean;
    roundingMode: TimesheetRoundingMode;
  },
): MonthlyPayrollSummaryResult {
  const staffMap = new Map<string, MonthlyStaffPayrollRow>();

  for (const s of staffList) {
    staffMap.set(s.user_id, {
      user_id: s.user_id,
      staff_id: s.staff_id,
      display_name: s.display_name,
      staff_role: s.staff_role,
      display_title: s.display_title,
      status: s.status,
      current_hourly_rate_vnd: Math.max(0, Number(s.current_hourly_rate_vnd) || 0),
      verified_shifts_count: 0,
      closed_shifts_count: 0,
      open_shifts_count: 0,
      counted_shifts_count: 0,
      total_minutes: 0,
      total_hours: 0,
      total_pay_vnd: 0,
      shifts: [],
    });
  }

  let openShiftsCount = 0;
  let unverifiedShiftsCount = 0;
  let anomalousShiftsCount = 0;
  const evaluatedShifts: EvaluatedTimesheetShift[] = [];

  for (const sh of shifts) {
    let row = staffMap.get(sh.user_id);
    if (!row) {
      row = {
        user_id: sh.user_id,
        staff_id: null,
        display_name: sh.display_name,
        staff_role: sh.staff_role,
        display_title: null,
        status: 'active',
        current_hourly_rate_vnd: 0,
        verified_shifts_count: 0,
        closed_shifts_count: 0,
        open_shifts_count: 0,
        counted_shifts_count: 0,
        total_minutes: 0,
        total_hours: 0,
        total_pay_vnd: 0,
        shifts: [],
      };
      staffMap.set(sh.user_id, row);
    }

    const appliedRate =
      sh.hourly_rate_vnd !== null && sh.hourly_rate_vnd !== undefined
        ? Math.max(0, Number(sh.hourly_rate_vnd) || 0)
        : row.current_hourly_rate_vnd;

    const isOpen = sh.status === 'open';
    const isCounted =
      sh.status === 'verified' || (options.includeUnverified && sh.status === 'closed');

    const calc = isOpen
      ? { durationMinutes: 0, billedMinutes: 0, billedHours: 0, payVnd: 0, isAnomalous: false }
      : calculateShiftMinutesAndPay(sh.clock_in_at, sh.clock_out_at, appliedRate, options.roundingMode);

    if (isOpen) {
      openShiftsCount += 1;
      row.open_shifts_count += 1;
    } else if (sh.status === 'closed') {
      unverifiedShiftsCount += 1;
      row.closed_shifts_count += 1;
    } else if (sh.status === 'verified') {
      row.verified_shifts_count += 1;
    }

    if (calc.isAnomalous) {
      anomalousShiftsCount += 1;
    }

    if (isCounted) {
      row.counted_shifts_count += 1;
      row.total_minutes += calc.billedMinutes;
      row.total_pay_vnd += calc.payVnd;
    }

    const evaluated: EvaluatedTimesheetShift = {
      ...sh,
      durationMinutes: calc.durationMinutes,
      billedMinutes: calc.billedMinutes,
      billedHours: calc.billedHours,
      appliedHourlyRateVnd: appliedRate,
      shiftPayVnd: isCounted ? calc.payVnd : calc.payVnd,
      isAnomalous: calc.isAnomalous,
      isCounted,
    };
    evaluatedShifts.push(evaluated);
    row.shifts.push(evaluated);
  }

  let grandTotalShifts = 0;
  let grandTotalMinutes = 0;
  let grandTotalPayVnd = 0;

  const staffRows = Array.from(staffMap.values()).map((r) => {
    const roundedHours = Math.round((r.total_minutes / 60) * 100) / 100;
    grandTotalShifts += r.counted_shifts_count;
    grandTotalMinutes += r.total_minutes;
    grandTotalPayVnd += r.total_pay_vnd;
    return {
      ...r,
      total_minutes: Math.round(r.total_minutes * 100) / 100,
      total_hours: roundedHours,
    };
  });

  staffRows.sort((a, b) => {
    if (b.total_pay_vnd !== a.total_pay_vnd) return b.total_pay_vnd - a.total_pay_vnd;
    if (b.total_minutes !== a.total_minutes) return b.total_minutes - a.total_minutes;
    return a.display_name.localeCompare(b.display_name, 'vi');
  });

  return {
    staffRows,
    evaluatedShifts,
    grandTotalShifts,
    grandTotalHours: Math.round((grandTotalMinutes / 60) * 100) / 100,
    grandTotalPayVnd: Math.round(grandTotalPayVnd),
    openShiftsCount,
    unverifiedShiftsCount,
    anomalousShiftsCount,
  };
}
