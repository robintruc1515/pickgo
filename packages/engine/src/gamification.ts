export interface ActivityLevelInfo {
  level: number;
  title: string;
  minPoints: number;
  nextLevelPoints: number | null;
  progressPercent: number;
}

const LEVEL_THRESHOLDS: Array<{ level: number; minPoints: number; title: string }> = [
  { level: 1, minPoints: 0, title: 'Tân Binh CLB' },
  { level: 2, minPoints: 100, title: 'Thành Viên Tích Cực' },
  { level: 3, minPoints: 250, title: 'Hạt Nhân Sân Bãi' },
  { level: 4, minPoints: 500, title: 'Đầu Tàu Kết Nối' },
  { level: 5, minPoints: 1000, title: 'Đại Sứ CLB' },
];

/**
 * Computes community Activity Level strictly from club activity points.
 * Completely independent from Pickleball skill_tier / DUPR rating and match wins.
 */
export function computeActivityLevel(totalPoints: number): ActivityLevelInfo {
  const safePts = Math.max(0, Math.floor(totalPoints));
  let current = LEVEL_THRESHOLDS[0];
  let next: (typeof LEVEL_THRESHOLDS)[number] | null = LEVEL_THRESHOLDS[1];

  for (let i = 0; i < LEVEL_THRESHOLDS.length; i++) {
    if (safePts >= LEVEL_THRESHOLDS[i].minPoints) {
      current = LEVEL_THRESHOLDS[i];
      next = LEVEL_THRESHOLDS[i + 1] ?? null;
    }
  }

  const progressPercent = next
    ? Math.min(
        100,
        Math.round(
          ((safePts - current.minPoints) / (next.minPoints - current.minPoints)) * 100,
        ),
      )
    : 100;

  return {
    level: current.level,
    title: current.title,
    minPoints: current.minPoints,
    nextLevelPoints: next ? next.minPoints : null,
    progressPercent,
  };
}
