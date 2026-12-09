export interface RefereeCourtOption {
  id: string;
  name: string;
  is_active?: boolean;
  status?: string | null;
}

export interface RefereeCourtMatchRef {
  id: string;
  court_id: string | null;
  status: string;
}

export function isVenueRecentlyChanged(
  venueChangedAt: string | null | undefined,
  nowMs: number = Date.now(),
  windowHours = 24,
): boolean {
  if (!venueChangedAt) return false;
  const ts = new Date(venueChangedAt).getTime();
  if (!Number.isFinite(ts)) return false;
  const diff = nowMs - ts;
  return diff >= -60_000 && diff <= windowHours * 3600 * 1000;
}

export function formatVenueChangeZaloPost({
  tournamentName,
  previousLocation,
  newLocation,
  venueChangeNote,
  venueMapsUrl,
  liveUrl,
}: {
  tournamentName: string;
  previousLocation?: string | null;
  newLocation: string;
  venueChangeNote?: string | null;
  venueMapsUrl?: string | null;
  liveUrl?: string | null;
}): string {
  const lines: string[] = [
    `📢 THÔNG BÁO ĐỔI ĐỊA ĐIỂM THI ĐẤU — ${tournamentName}`,
    '',
  ];
  if (previousLocation?.trim() && previousLocation.trim() !== newLocation.trim()) {
    lines.push(`• Địa điểm cũ: ${previousLocation.trim()}`);
  }
  lines.push(`📍 Địa điểm mới: ${newLocation.trim()}`);
  if (venueChangeNote?.trim()) {
    lines.push(`📝 Ghi chú BTC: ${venueChangeNote.trim()}`);
  }
  if (venueMapsUrl?.trim()) {
    lines.push(`🗺️ Chỉ đường Google Maps: ${venueMapsUrl.trim()}`);
  }
  if (liveUrl?.trim()) {
    lines.push(`🏓 Xem lịch & tỷ số trực tiếp: ${liveUrl.trim()}`);
  }
  return lines.join('\n');
}

export function resolveRefereeVisibleCourts<T extends RefereeCourtOption>(
  allCourts: T[],
  assignedCourtIds: string[] | null | undefined,
  matches: RefereeCourtMatchRef[],
): T[] {
  const assignedSet = new Set((assignedCourtIds ?? []).filter(Boolean));
  if (assignedSet.size > 0) {
    return allCourts.filter((c) => assignedSet.has(c.id));
  }
  return allCourts.filter(
    (c) =>
      (c.is_active !== false && c.status !== 'maintenance' && c.status !== 'disabled') ||
      matches.some((m) => m.court_id === c.id),
  );
}

export function detectRefereeCourtAssignmentChange(
  prevIds: string[] | null | undefined,
  nextIds: string[] | null | undefined,
  courtNameMap: Map<string, string>,
): {
  changed: boolean;
  addedIds: string[];
  removedIds: string[];
  toastMessage: string | null;
} {
  const prevSet = new Set((prevIds ?? []).filter(Boolean));
  const nextSet = new Set((nextIds ?? []).filter(Boolean));

  const addedIds = Array.from(nextSet).filter((id) => !prevSet.has(id));
  const removedIds = Array.from(prevSet).filter((id) => !nextSet.has(id));

  if (addedIds.length === 0 && removedIds.length === 0) {
    return { changed: false, addedIds: [], removedIds: [], toastMessage: null };
  }

  const nextNames = Array.from(nextSet)
    .map((id) => courtNameMap.get(id) ?? 'Sân mới')
    .filter(Boolean);

  if (nextSet.size === 0) {
    return {
      changed: true,
      addedIds,
      removedIds,
      toastMessage: 'BTC vừa chuyển bạn về chế độ theo dõi toàn bộ sân của giải.',
    };
  }

  return {
    changed: true,
    addedIds,
    removedIds,
    toastMessage: `BTC vừa chuyển bạn sang phụ trách ${nextNames.join(', ')}`,
  };
}
