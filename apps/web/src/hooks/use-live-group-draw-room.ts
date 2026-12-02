'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { shouldReplayLiveDraw } from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { useRealtimeResync } from '@/hooks/use-realtime-resync';
import type {
  GroupDrawPresenceMember,
  GroupDrawStartedBroadcast,
  PublicBracketAndDrawState,
} from '@/lib/draw/group-draw-types';

export interface UseLiveGroupDrawRoomOptions {
  eventId: string | null | undefined;
  currentUserId?: string | null;
  activeTeamId?: string | null;
  role?: 'player' | 'spectator' | 'director';
  enabled?: boolean;
  onGroupDrawStarted?: (payload: GroupDrawStartedBroadcast) => void;
  onLobbyOpened?: () => void;
  onBracketPublished?: () => void;
}

function readSeenVersion(eventId: string): number {
  if (typeof window === 'undefined') return 0;
  try {
    const raw = window.localStorage.getItem(`pickgo_seen_group_draw_${eventId}`);
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

function writeSeenVersion(eventId: string, version: number): void {
  if (typeof window === 'undefined' || !Number.isFinite(version) || version <= 0) return;
  try {
    window.localStorage.setItem(`pickgo_seen_group_draw_${eventId}`, String(version));
  } catch {
    // Ignore storage quota errors
  }
}

function readCachedBracketState(eventId: string): PublicBracketAndDrawState | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(`pickgo_bracket_cache_${eventId}`);
    if (!raw) return null;
    return JSON.parse(raw) as PublicBracketAndDrawState;
  } catch {
    return null;
  }
}

function writeCachedBracketState(eventId: string, state: PublicBracketAndDrawState): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(`pickgo_bracket_cache_${eventId}`, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors
  }
}

export function useLiveGroupDrawRoom({
  eventId,
  currentUserId = null,
  activeTeamId = null,
  role = 'spectator',
  enabled = true,
  onGroupDrawStarted,
  onLobbyOpened,
  onBracketPublished,
}: UseLiveGroupDrawRoomOptions) {
  const [state, setState] = useState<PublicBracketAndDrawState | null>(null);
  const [loading, setLoading] = useState<boolean>(Boolean(eventId && enabled));
  const [isOfflineCache, setIsOfflineCache] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [onlineMembers, setOnlineMembers] = useState<GroupDrawPresenceMember[]>([]);
  const [connected, setConnected] = useState<boolean>(false);
  const [lastSeenVersion, setLastSeenVersion] = useState<number>(() =>
    eventId ? readSeenVersion(eventId) : 0,
  );
  const [liveTriggerVersion, setLiveTriggerVersion] = useState<number>(0);

  const channelRef = useRef<RealtimeChannel | null>(null);
  const instanceIdRef = useRef<string>(
    `grp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  );

  const onDrawStartedRef = useRef(onGroupDrawStarted);
  onDrawStartedRef.current = onGroupDrawStarted;
  const onLobbyOpenedRef = useRef(onLobbyOpened);
  onLobbyOpenedRef.current = onLobbyOpened;
  const onPublishedRef = useRef(onBracketPublished);
  onPublishedRef.current = onBracketPublished;

  const activeTeamIdRef = useRef(activeTeamId);
  activeTeamIdRef.current = activeTeamId;
  const currentUserIdRef = useRef(currentUserId);
  currentUserIdRef.current = currentUserId;
  const roleRef = useRef(role);
  roleRef.current = role;

  useEffect(() => {
    if (eventId) {
      setLastSeenVersion(readSeenVersion(eventId));
      const cached = readCachedBracketState(eventId);
      if (cached) setState(cached);
    }
  }, [eventId]);

  const refreshState = useCallback(async (): Promise<PublicBracketAndDrawState | null> => {
    if (!eventId || !enabled) return null;
    try {
      const supabase = createClient();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error: rpcError } = await (supabase as any).rpc(
        'get_public_bracket_and_draw_state',
        { p_event_id: eventId },
      );
      if (rpcError) {
        const cached = readCachedBracketState(eventId);
        if (cached) {
          setState(cached);
          setIsOfflineCache(true);
        }
        setError(rpcError.message);
        return cached;
      }
      const typed = (data as PublicBracketAndDrawState | null) ?? null;
      if (typed) {
        setState(typed);
        writeCachedBracketState(eventId, typed);
        setIsOfflineCache(false);
      }
      setError(null);
      return typed;
    } catch (err) {
      const cached = readCachedBracketState(eventId);
      if (cached) {
        setState(cached);
        setIsOfflineCache(true);
      }
      setError(err instanceof Error ? err.message : 'Đang mất kết nối mạng');
      return cached;
    } finally {
      setLoading(false);
    }
  }, [enabled, eventId]);

  useEffect(() => {
    if (!eventId || !enabled) return;
    setLoading(true);
    void refreshState();
  }, [enabled, eventId, refreshState]);

  useEffect(() => {
    if (!eventId || !enabled) return;
    const supabase = createClient();
    const channelName = `group-draw-room:${eventId}:${instanceIdRef.current}`;

    const channel = supabase
      .channel(channelName, {
        config: {
          presence: { key: instanceIdRef.current },
          broadcast: { self: true },
        },
      })
      .on('presence', { event: 'sync' }, () => {
        const presenceState = channel.presenceState<GroupDrawPresenceMember>();
        const list: GroupDrawPresenceMember[] = [];
        for (const entries of Object.values(presenceState)) {
          for (const entry of entries) {
            list.push(entry);
          }
        }
        setOnlineMembers(list);
      })
      .on('broadcast', { event: 'group_lobby_opened' }, () => {
        void refreshState();
        onLobbyOpenedRef.current?.();
      })
      .on('broadcast', { event: 'group_draw_started' }, (msg) => {
        const payload = msg.payload as GroupDrawStartedBroadcast | undefined;
        if (payload?.versionNumber) {
          setLiveTriggerVersion(payload.versionNumber);
        }
        void refreshState();
        if (payload) {
          onDrawStartedRef.current?.(payload);
        }
      })
      .on('broadcast', { event: 'group_draw_published' }, () => {
        void refreshState();
        onPublishedRef.current?.();
      })
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'draws',
          filter: `category_id=eq.${eventId}`,
        },
        () => {
          void refreshState();
        },
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'matches',
          filter: `category_id=eq.${eventId}`,
        },
        () => {
          void refreshState();
        },
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'groups',
          filter: `category_id=eq.${eventId}`,
        },
        () => {
          void refreshState();
        },
      )
      .subscribe(async (status) => {
        setConnected(status === 'SUBSCRIBED');
        if (status === 'SUBSCRIBED') {
          await channel.track({
            instanceId: instanceIdRef.current,
            userId: currentUserIdRef.current,
            teamId: activeTeamIdRef.current,
            role: roleRef.current,
            joinedAt: new Date().toISOString(),
          } satisfies GroupDrawPresenceMember);
        }
      });

    channelRef.current = channel;
    return () => {
      channelRef.current = null;
      setConnected(false);
      void supabase.removeChannel(channel);
    };
  }, [enabled, eventId, refreshState]);

  useEffect(() => {
    const channel = channelRef.current;
    if (!channel || !connected) return;
    void channel.track({
      instanceId: instanceIdRef.current,
      userId: currentUserId,
      teamId: activeTeamId,
      role,
      joinedAt: new Date().toISOString(),
    } satisfies GroupDrawPresenceMember);
  }, [activeTeamId, connected, currentUserId, role]);

  useRealtimeResync(
    eventId && enabled ? `live-group-draw-${eventId}` : 'live-group-draw-idle',
    () => {
      void refreshState();
    },
    eventId && enabled
      ? [{ event: '*', table: 'draws', filter: `category_id=eq.${eventId}` }]
      : undefined,
  );

  const sendBroadcast = useCallback(
    async (
      event: 'group_lobby_opened' | 'group_draw_started' | 'group_draw_published',
      payload: Record<string, unknown>,
    ) => {
      const channel = channelRef.current;
      if (!channel) return;
      await channel.send({ type: 'broadcast', event, payload });
    },
    [],
  );

  const markDrawSeen = useCallback(
    (version: number) => {
      if (!eventId) return;
      writeSeenVersion(eventId, version);
      setLastSeenVersion(version);
    },
    [eventId],
  );

  const shouldReplayActiveDraw = useMemo(() => {
    const draw = state?.active_draw;
    if (!draw) return false;
    if (draw.reveal_status === 'revealing') return true;
    if (liveTriggerVersion === draw.version_number && lastSeenVersion < draw.version_number) {
      return true;
    }
    return shouldReplayLiveDraw({
      revealStatus: draw.reveal_status,
      revealStartedAt: draw.reveal_started_at,
      version: draw.version_number,
      seenVersion: lastSeenVersion,
    });
  }, [lastSeenVersion, liveTriggerVersion, state?.active_draw]);

  const onlineTeamIds = useMemo(() => {
    return new Set(
      onlineMembers.map((m) => m.teamId).filter((id): id is string => Boolean(id)),
    );
  }, [onlineMembers]);

  return {
    state,
    loading,
    isOfflineCache,
    error,
    connected,
    onlineMembers,
    onlineCount: onlineMembers.length,
    onlineTeamIds,
    liveTriggerVersion,
    shouldReplayActiveDraw,
    refreshState,
    sendBroadcast,
    markDrawSeen,
  };
}
