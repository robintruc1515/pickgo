'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';

export interface ActiveClubSummary {
  id: string;
  name: string;
  slug: string;
  logo_url: string | null;
  role: string;
  functional_role?: string | null;
  member_count: number;
  pending_count: number;
}

const PINNED_CLUBS_KEY = 'pickgo_pinned_club_ids';
const LAST_CHAT_CLUB_KEY = 'pickgo_last_chat_club_id';
const LAST_POSTED_CLUB_KEY = 'pickgo_last_posted_club_id';

interface ActiveClubContextValue {
  clubs: ActiveClubSummary[];
  sortedClubs: ActiveClubSummary[];
  pinnedClubIds: string[];
  lastChatClubId: string | null;
  lastPostedClubId: string | null;
  togglePinClub: (clubId: string) => void;
  setLastChatClubId: (clubId: string) => void;
  setLastPostedClubId: (clubId: string) => void;
  resolveDefaultChatClubId: () => string | null;
  resolveDefaultPostClubId: (preferredClubId?: string | null) => string | null;
  isHydrated: boolean;
}

const ActiveClubContext = createContext<ActiveClubContextValue | null>(null);

export function ActiveClubProvider({
  clubs,
  children,
}: {
  clubs: ActiveClubSummary[];
  children: ReactNode;
}) {
  const [pinnedClubIds, setPinnedClubIds] = useState<string[]>([]);
  const [lastChatClubId, setLastChatClubState] = useState<string | null>(null);
  const [lastPostedClubId, setLastPostedClubState] = useState<string | null>(null);
  const [isHydrated, setIsHydrated] = useState(false);

  useEffect(() => {
    try {
      const rawPins = localStorage.getItem(PINNED_CLUBS_KEY);
      if (rawPins) {
        const parsed = JSON.parse(rawPins);
        if (Array.isArray(parsed)) {
          setPinnedClubIds(parsed.filter((x): x is string => typeof x === 'string'));
        }
      }
      setLastChatClubState(localStorage.getItem(LAST_CHAT_CLUB_KEY));
      setLastPostedClubState(localStorage.getItem(LAST_POSTED_CLUB_KEY));
    } catch {
      // ignore localStorage errors
    } finally {
      setIsHydrated(true);
    }
  }, []);

  const togglePinClub = useCallback((clubId: string) => {
    setPinnedClubIds((prev) => {
      const exists = prev.includes(clubId);
      const next = exists ? prev.filter((id) => id !== clubId) : [clubId, ...prev];
      try {
        localStorage.setItem(PINNED_CLUBS_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const setLastChatClubId = useCallback((clubId: string) => {
    setLastChatClubState(clubId);
    try {
      localStorage.setItem(LAST_CHAT_CLUB_KEY, clubId);
    } catch {
      // ignore
    }
  }, []);

  const setLastPostedClubId = useCallback((clubId: string) => {
    setLastPostedClubState(clubId);
    try {
      localStorage.setItem(LAST_POSTED_CLUB_KEY, clubId);
    } catch {
      // ignore
    }
  }, []);

  const sortedClubs = useMemo(() => {
    const pinSet = new Set(pinnedClubIds);
    const pinned = clubs.filter((c) => pinSet.has(c.id));
    const unpinned = clubs.filter((c) => !pinSet.has(c.id));
    return [...pinned, ...unpinned];
  }, [clubs, pinnedClubIds]);

  const activeIdSet = useMemo(() => new Set(clubs.map((c) => c.id)), [clubs]);

  useEffect(() => {
    if (!isHydrated) return;
    setPinnedClubIds((prev) => {
      const next = prev.filter((id) => activeIdSet.has(id));
      if (next.length === prev.length) return prev;
      try {
        localStorage.setItem(PINNED_CLUBS_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
    if (lastChatClubId && !activeIdSet.has(lastChatClubId)) {
      const fallback = clubs[0]?.id ?? null;
      setLastChatClubState(fallback);
      try {
        if (fallback) localStorage.setItem(LAST_CHAT_CLUB_KEY, fallback);
        else localStorage.removeItem(LAST_CHAT_CLUB_KEY);
      } catch {
        // ignore
      }
    }
    if (lastPostedClubId && !activeIdSet.has(lastPostedClubId)) {
      const fallback = clubs[0]?.id ?? null;
      setLastPostedClubState(fallback);
      try {
        if (fallback) localStorage.setItem(LAST_POSTED_CLUB_KEY, fallback);
        else localStorage.removeItem(LAST_POSTED_CLUB_KEY);
      } catch {
        // ignore
      }
    }
  }, [isHydrated, activeIdSet, clubs, lastChatClubId, lastPostedClubId]);

  const resolveDefaultChatClubId = useCallback((): string | null => {
    if (lastChatClubId && activeIdSet.has(lastChatClubId)) return lastChatClubId;
    const firstPinned = sortedClubs.find((c) => pinnedClubIds.includes(c.id));
    if (firstPinned) return firstPinned.id;
    return sortedClubs[0]?.id ?? null;
  }, [lastChatClubId, activeIdSet, sortedClubs, pinnedClubIds]);

  const resolveDefaultPostClubId = useCallback(
    (preferredClubId?: string | null): string | null => {
      if (preferredClubId && activeIdSet.has(preferredClubId)) return preferredClubId;
      if (lastPostedClubId && activeIdSet.has(lastPostedClubId)) return lastPostedClubId;
      const firstPinned = sortedClubs.find((c) => pinnedClubIds.includes(c.id));
      if (firstPinned) return firstPinned.id;
      return sortedClubs[0]?.id ?? null;
    },
    [activeIdSet, lastPostedClubId, sortedClubs, pinnedClubIds],
  );

  const value = useMemo<ActiveClubContextValue>(
    () => ({
      clubs,
      sortedClubs,
      pinnedClubIds,
      lastChatClubId,
      lastPostedClubId,
      togglePinClub,
      setLastChatClubId,
      setLastPostedClubId,
      resolveDefaultChatClubId,
      resolveDefaultPostClubId,
      isHydrated,
    }),
    [
      clubs,
      sortedClubs,
      pinnedClubIds,
      lastChatClubId,
      lastPostedClubId,
      togglePinClub,
      setLastChatClubId,
      setLastPostedClubId,
      resolveDefaultChatClubId,
      resolveDefaultPostClubId,
      isHydrated,
    ],
  );

  return <ActiveClubContext.Provider value={value}>{children}</ActiveClubContext.Provider>;
}

export function useActiveClub(): ActiveClubContextValue {
  const ctx = useContext(ActiveClubContext);
  if (!ctx) {
    throw new Error('useActiveClub must be used inside ActiveClubProvider');
  }
  return ctx;
}

export function formatClubRoleLabel(role: string, functionalRole?: string | null): string {
  if (role === 'owner') return 'Chủ CLB';
  if (role === 'admin') return 'Phó nhóm';
  if (functionalRole === 'organizer') return 'BTC Giải';
  return 'Thành viên';
}
