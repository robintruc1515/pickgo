export const MAX_POST_MEDIA_ITEMS = 10;

export const MEMORY_EDIT_CATEGORIES: Array<{ value: string; label: string }> = [
  { value: 'general', label: '📷 Giao lưu' },
  { value: 'opening', label: '🎉 Khai mạc' },
  { value: 'match', label: '🎾 Thi đấu' },
  { value: 'podium', label: '🏆 Trao giải' },
  { value: 'gala', label: '🥂 Gala' },
  { value: 'highlight', label: '✨ Khoảnh khắc' },
];

export const EDIT_FEELING_OPTIONS: string[] = [
  '🔥 Đang cháy sân',
  '🏆 Vừa lụm cúp',
  '😄 Giao lưu vui vẻ',
  '🤝 Tìm Partner',
];

export function reorderList<T>(items: T[], fromIdx: number, toIdx: number): T[] {
  if (
    fromIdx === toIdx ||
    fromIdx < 0 ||
    toIdx < 0 ||
    fromIdx >= items.length ||
    toIdx >= items.length
  ) {
    return items;
  }
  const next = items.slice();
  const [moved] = next.splice(fromIdx, 1);
  if (moved !== undefined) {
    next.splice(toIdx, 0, moved);
  }
  return next;
}

/**
 * Computes only newly added mention targets when editing a post so previously
 * notified members do not receive duplicate notifications.
 */
export function computeNewMentionTargets(
  nextUserIds: string[],
  nextMentionAll: boolean,
  existingUserIds: string[],
  existingMentionAll: boolean,
): { newUserIds: string[]; shouldInsertMentionAll: boolean } {
  const existingSet = new Set(existingUserIds.filter(Boolean));
  const seenNext = new Set<string>();
  const newUserIds: string[] = [];

  for (const uid of nextUserIds) {
    if (!uid || existingSet.has(uid) || seenNext.has(uid)) continue;
    seenNext.add(uid);
    newUserIds.push(uid);
  }

  return {
    newUserIds,
    shouldInsertMentionAll: Boolean(nextMentionAll && !existingMentionAll),
  };
}

/**
 * Returns deduplicated storage paths safe to delete AFTER a successful DB update.
 * Never returns paths belonging to external `google_drive` or `google_photos` sources.
 */
export function collectRemovableStoragePaths(
  removedItems: Array<{
    storage_path: string;
    thumbnail_path?: string | null;
    source_type?: string | null;
  }>,
): string[] {
  const unique = new Set<string>();
  for (const item of removedItems) {
    if (item.source_type === 'google_drive' || item.source_type === 'google_photos') {
      continue;
    }
    const full = item.storage_path?.trim();
    if (full && !/^https?:\/\//i.test(full)) {
      unique.add(full);
    }
    const thumb = item.thumbnail_path?.trim();
    if (thumb && !/^https?:\/\//i.test(thumb)) {
      unique.add(thumb);
    }
  }
  return Array.from(unique);
}

export interface EditablePostSnapshot {
  content: string;
  feeling_tag: string | null;
  visibility: string;
  mediaSignature: string;
}

export function buildMediaSignature(
  items: Array<{
    id: string;
    isNew?: boolean;
    tags: Array<{ tagged_user_id: string | null; pos_x: number; pos_y: number }>;
  }>,
): string {
  return items
    .map((item) => {
      const tagsKey = item.tags
        .map((t) => `${t.tagged_user_id ?? ''}:${Math.round(t.pos_x)}:${Math.round(t.pos_y)}`)
        .sort()
        .join(',');
      return `${item.isNew ? 'new:' : ''}${item.id}[${tagsKey}]`;
    })
    .join('|');
}

export function hasPostEditChanges(
  initial: EditablePostSnapshot,
  current: EditablePostSnapshot,
): boolean {
  return (
    initial.content.trim() !== current.content.trim() ||
    (initial.feeling_tag ?? '') !== (current.feeling_tag ?? '') ||
    initial.visibility !== current.visibility ||
    initial.mediaSignature !== current.mediaSignature
  );
}
