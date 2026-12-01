export interface ChannelSummaryInput {
  id: string;
  club_id: string;
  name: string;
  channel_type: string;
  tournament_id?: string | null;
  tournament_status?: string | null;
  tournament_start_date?: string | null;
  created_at?: string | null;
  last_message_at: string | null;
  last_message_preview: string | null;
  is_pinned_default?: boolean;
  is_pinned?: boolean;
  is_muted?: boolean;
  unread_count?: number;
  has_mention?: boolean;
}

/** Format unread badge count Zalo-style: 0 -> null, 1..5 -> "1".."5", >5 -> "5+" */
export function formatUnreadBadge(count: number): string | null {
  if (!Number.isFinite(count) || count <= 0) return null;
  if (count > 5) return '5+';
  return String(Math.floor(count));
}

/** Format relative time in Vietnamese ("Vừa xong", "2 phút", "3 giờ", "2 ngày") */
export function formatRelativeTimeVi(isoDate: string | null, nowMs = Date.now()): string {
  if (!isoDate) return '';
  const ts = new Date(isoDate).getTime();
  if (Number.isNaN(ts)) return '';
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 60) return `${Math.max(1, diffSec)} giây`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} phút`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour} giờ`;
  const diffDay = Math.floor(diffHour / 24);
  if (diffDay < 7) return `${diffDay} ngày`;
  return new Date(isoDate).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit' });
}

/** Sort channels with announcement channel first, then pinned channels, then newest last_message_at */
export function sortChannelsZaloStyle<T extends ChannelSummaryInput>(channels: T[]): T[] {
  return [...channels].sort((a, b) => {
    const aAnn = a.channel_type === 'announcement';
    const bAnn = b.channel_type === 'announcement';
    if (aAnn !== bAnn) return aAnn ? -1 : 1;
    const aPin = Boolean(a.is_pinned || a.is_pinned_default);
    const bPin = Boolean(b.is_pinned || b.is_pinned_default);
    if (aPin !== bPin) return aPin ? -1 : 1;
    const aTime = a.last_message_at ? new Date(a.last_message_at).getTime() : 0;
    const bTime = b.last_message_at ? new Date(b.last_message_at).getTime() : 0;
    return bTime - aTime;
  });
}

function channelScoreForDedup(c: ChannelSummaryInput): number {
  let score = 0;
  if (c.last_message_at) score += 100;
  if ((c.unread_count ?? 0) > 0) score += 50;
  if (c.tournament_id) score += 20;
  return score;
}

/** Deduplicate channels safely by id, tournament_id, and exact tournament channel name */
export function deduplicateChannels<T extends ChannelSummaryInput>(channels: T[]): T[] {
  const byId = new Map<string, T>();
  for (const ch of channels) {
    if (!byId.has(ch.id)) byId.set(ch.id, ch);
  }

  const result: T[] = [];
  const tourByTid = new Map<string, number>();
  const tourByName = new Map<string, number>();

  for (const ch of byId.values()) {
    if (ch.channel_type !== 'tournament') {
      result.push(ch);
      continue;
    }
    const normName = ch.name.trim().toLowerCase();
    const existingIdx =
      (ch.tournament_id ? tourByTid.get(ch.tournament_id) : undefined) ??
      tourByName.get(normName);

    if (existingIdx === undefined) {
      const idx = result.length;
      result.push(ch);
      if (ch.tournament_id) tourByTid.set(ch.tournament_id, idx);
      tourByName.set(normName, idx);
    } else {
      const prev = result[existingIdx]!;
      if (channelScoreForDedup(ch) > channelScoreForDedup(prev)) {
        result[existingIdx] = ch;
        if (ch.tournament_id) tourByTid.set(ch.tournament_id, existingIdx);
      }
    }
  }
  return result;
}

function extractSeasonNumber(name: string): number {
  const m = name.match(/mùa\s*(\d+)/i) ?? name.match(/season\s*(\d+)/i);
  return m ? Number(m[1]) : 0;
}

/** Partition channels into always-visible primary channels and collapsible past tournament channels (sorted newest first) */
export function partitionChatChannels<T extends ChannelSummaryInput>(
  channels: T[],
): { primary: T[]; pastTournaments: T[] } {
  const deduped = deduplicateChannels(channels);
  const totalTournaments = deduped.filter((c) => c.channel_type === 'tournament').length;

  const primary: T[] = [];
  const pastTournaments: T[] = [];

  for (const ch of deduped) {
    if (ch.channel_type !== 'tournament') {
      primary.push(ch);
      continue;
    }
    const isFinished =
      ch.tournament_status === 'completed' || ch.tournament_status === 'archived';
    const hasUnread = (ch.unread_count ?? 0) > 0;
    const shouldCollapse =
      !hasUnread && (isFinished || (totalTournaments >= 3 && !ch.tournament_status));

    if (shouldCollapse) {
      pastTournaments.push(ch);
    } else {
      primary.push(ch);
    }
  }

  pastTournaments.sort((a, b) => {
    const aMsg = a.last_message_at ? new Date(a.last_message_at).getTime() : 0;
    const bMsg = b.last_message_at ? new Date(b.last_message_at).getTime() : 0;
    if (aMsg !== bMsg) return bMsg - aMsg;

    const aStart = a.tournament_start_date ? new Date(a.tournament_start_date).getTime() : 0;
    const bStart = b.tournament_start_date ? new Date(b.tournament_start_date).getTime() : 0;
    if (aStart !== bStart) return bStart - aStart;

    const aSeason = extractSeasonNumber(a.name);
    const bSeason = extractSeasonNumber(b.name);
    if (aSeason !== bSeason) return bSeason - aSeason;

    const aCreated = a.created_at ? new Date(a.created_at).getTime() : 0;
    const bCreated = b.created_at ? new Date(b.created_at).getTime() : 0;
    return bCreated - aCreated;
  });

  return { primary, pastTournaments };
}

/** Anonymity guard: never expose voter identity when poll is anonymous */
export function canViewPollVoterIdentity(isAnonymous: boolean): boolean {
  return !isAnonymous;
}

/** Club isolation guard: ensure channel/poll belongs to the active club */
export function isSameClubScope(resourceClubId: string, activeClubId: string): boolean {
  return Boolean(resourceClubId) && resourceClubId === activeClubId;
}

/** Granular club permission check (mirrors club_has_permission in SQL) */
export function canUserPerformClubAction(
  role: 'owner' | 'admin' | 'member',
  status: 'active' | 'pending' | 'blocked' | 'left',
  permValue: 'all_members' | 'staff_only' | undefined,
): boolean {
  if (status !== 'active') return false;
  if (role === 'owner' || role === 'admin') return true;
  return permValue === 'all_members';
}

/** Feed & Story visibility guard (mirrors RLS club_posts_select & club_stories_select) */
export function canViewClubFeedOrStory(
  visibility: 'club_only' | 'public_community',
  viewerClubId: string,
  resourceClubId: string,
  viewerStatus: 'active' | 'pending' | 'blocked' | 'left' | null,
): boolean {
  if (visibility === 'public_community') {
    return viewerStatus !== 'blocked';
  }
  return viewerStatus === 'active' && isSameClubScope(resourceClubId, viewerClubId);
}

/** Tournament invitation anti-spam & membership guard */
export function canSendTournamentInvite(
  senderStatus: 'active' | 'pending' | 'blocked' | 'left' | null,
  alreadyInvitedWithin24h: boolean,
): boolean {
  if (senderStatus !== 'active') return false;
  return !alreadyInvitedWithin24h;
}
