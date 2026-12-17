export interface TeamBattleFrameSubInput {
  id: string;
  parent_match_id: string;
  slot_order: number;
  sub_code: string;
  sub_label: string;
  court_id: string | null;
  scheduled_at?: string | null;
  schedule_slot_code?: string | null;
}

export interface TeamBattleFrameParentInfo {
  id: string;
  group_id: string | null;
  round: number;
  bracket_meta?: Record<string, unknown> | null;
}

export interface TeamBattleTimeFrame<T extends TeamBattleFrameSubInput> {
  key: string;
  slotCode: string | null;
  timeLabel: string;
  title: string;
  stage: 'group' | 'knockout';
  sortMs: number;
  items: T[];
}

export function resolveSubMatchPointWeight(
  subCode: string,
  slotOrder: number,
  isGroup: boolean,
  teamBattleConfig: unknown,
): number {
  if (!teamBattleConfig || typeof teamBattleConfig !== 'object') return 1;
  const cfg = teamBattleConfig as Record<string, unknown>;
  const list = isGroup ? cfg.group_sub_matches : cfg.knockout_sub_matches;
  if (!Array.isArray(list)) return 1;

  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as { code?: unknown; slot?: unknown; points?: unknown };
    if (item.code === subCode || item.slot === slotOrder) {
      if (typeof item.points === 'number' && Number.isFinite(item.points) && item.points > 0) {
        return item.points;
      }
    }
  }
  return 1;
}

export function formatVietnamHHMM(iso: string | null | undefined): string {
  if (!iso) return '';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '';
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(new Date(ms));
  const h = parts.find((p) => p.type === 'hour')?.value ?? '00';
  const m = parts.find((p) => p.type === 'minute')?.value ?? '00';
  return `${h === '24' ? '00' : h}:${m}`;
}

export function groupTeamBattleSubMatchesByFrames<T extends TeamBattleFrameSubInput>(
  subMatches: T[],
  parentById: Map<string, TeamBattleFrameParentInfo>,
  courtOrderById: Map<string, number>,
): TeamBattleTimeFrame<T>[] {
  const buckets = new Map<string, TeamBattleTimeFrame<T>>();

  for (const sm of subMatches) {
    const parent = parentById.get(sm.parent_match_id);
    const isGroup = parent ? parent.group_id !== null : true;
    const stage: 'group' | 'knockout' = isGroup ? 'group' : 'knockout';
    const timeLabel = formatVietnamHHMM(sm.scheduled_at);
    const parsedMs = sm.scheduled_at ? Date.parse(sm.scheduled_at) : Number.POSITIVE_INFINITY;
    const sortMs = Number.isFinite(parsedMs) ? parsedMs : Number.POSITIVE_INFINITY;

    const slotCode = sm.schedule_slot_code?.trim() || null;
    const roundName =
      !isGroup && typeof parent?.bracket_meta?.round_name === 'string'
        ? parent.bracket_meta.round_name
        : null;

    const key = slotCode
      ? `slot:${slotCode}`
      : timeLabel
        ? `time:${stage}:${timeLabel}`
        : `unscheduled:${stage}`;

    const existing = buckets.get(key);
    if (existing) {
      existing.items.push(sm);
      if (sortMs < existing.sortMs) existing.sortMs = sortMs;
      if (roundName && !existing.title.includes(roundName) && !slotCode) {
        existing.title = `${timeLabel} • ${existing.title.replace(`${timeLabel} • `, '')} & ${roundName}`;
      }
      continue;
    }

    const title = slotCode
      ? `${timeLabel ? `${timeLabel} • ` : ''}${slotCode}`
      : timeLabel
        ? `${timeLabel} • ${roundName ?? (isGroup ? 'Vòng bảng' : 'Knockout')}`
        : isGroup
          ? 'Vòng bảng (Chưa xếp giờ)'
          : 'Knockout (Chưa xếp giờ)';

    buckets.set(key, {
      key,
      slotCode,
      timeLabel,
      title,
      stage,
      sortMs,
      items: [sm],
    });
  }

  const frames = Array.from(buckets.values());
  for (const f of frames) {
    f.items.sort((a, b) => {
      const orderA = a.court_id ? (courtOrderById.get(a.court_id) ?? 999) : 999;
      const orderB = b.court_id ? (courtOrderById.get(b.court_id) ?? 999) : 999;
      if (orderA !== orderB) return orderA - orderB;
      return (a.slot_order ?? 0) - (b.slot_order ?? 0);
    });
  }

  frames.sort((a, b) => {
    if (a.sortMs !== b.sortMs) return a.sortMs - b.sortMs;
    if (a.slotCode && b.slotCode) {
      return a.slotCode.localeCompare(b.slotCode, undefined, { numeric: true });
    }
    return a.key.localeCompare(b.key);
  });

  return frames;
}
