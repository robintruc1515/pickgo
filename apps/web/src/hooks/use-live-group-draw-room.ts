'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { shouldReplayLiveDraw } from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { useRealtimeResync } from '@/hooks/use-realtime-resync';
import type {
  CeremonyReactionBroadcast,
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

interface RoomSubscriber {
  onPresence: (list: GroupDrawPresenceMember[]) => void;
  onConnected: (connected: boolean) => void;
  onLobbyOpened: () => void;
  onDrawStarted: (payload: GroupDrawStartedBroadcast | undefined) => void;
  onDrawPublished: () => void;
  onCeremonyTickUpdated: () => void;
  onScheduleUpdated: (
    payload:
      | {
          scheduled_start_at?: string | null;
          auto_start_on_countdown?: boolean;
          server_now?: string;
        }
      | undefined,
  ) => void;
  onAutoStartFailed: (payload: { draw_id?: string; error?: string } | undefined) => void;
  onCeremonyReaction: (item: CeremonyReactionBroadcast) => void;
  onDbChange: () => void;
}

interface SharedRoomEntry {
  channel: RealtimeChannel;
  subscribers: Set<RoomSubscriber>;
  connected: boolean;
  lastPresence: GroupDrawPresenceMember[];
}

const sharedRooms = new Map<string, SharedRoomEntry>();
const TAB_INSTANCE_ID = `grp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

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
  const [clockOffsetMs, setClockOffsetMs] = useState<number>(0);
  const [reactions, setReactions] = useState<CeremonyReactionBroadcast[]>([]);
  const [autoStartError, setAutoStartError] = useState<string | null>(null);
  const lastReactionSentRef = useRef<number>(0);
  const dbChangeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const channelRef = useRef<RealtimeChannel | null>(null);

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
        if (typed.server_now) {
          const parsedServer = Date.parse(typed.server_now);
          if (Number.isFinite(parsedServer)) {
            setClockOffsetMs(parsedServer - Date.now());
          }
        }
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
    const channelName = `group-draw-room:${eventId}`;

    const subscriber: RoomSubscriber = {
      onPresence: (list) => setOnlineMembers(list),
      onConnected: (isConn) => setConnected(isConn),
      onLobbyOpened: () => {
        setAutoStartError(null);
        void refreshState();
        onLobbyOpenedRef.current?.();
      },
      onDrawStarted: (payload) => {
        setAutoStartError(null);
        if (payload?.versionNumber) {
          setLiveTriggerVersion(payload.versionNumber);
        }
        void refreshState();
        if (payload) {
          onDrawStartedRef.current?.(payload);
        }
      },
      onDrawPublished: () => {
        void refreshState();
        onPublishedRef.current?.();
      },
      onCeremonyTickUpdated: () => {
        void refreshState();
      },
      onScheduleUpdated: (payload) => {
        setAutoStartError(null);
        if (payload?.server_now) {
          const parsedServer = Date.parse(payload.server_now);
          if (Number.isFinite(parsedServer)) {
            setClockOffsetMs(parsedServer - Date.now());
          }
        }
        if (payload && ('scheduled_start_at' in payload || 'auto_start_on_countdown' in payload)) {
          setState((prev) =>
            prev?.active_draw
              ? {
                  ...prev,
                  active_draw: {
                    ...prev.active_draw,
                    ...('scheduled_start_at' in payload
                      ? { scheduled_start_at: payload.scheduled_start_at ?? null }
                      : {}),
                    ...('auto_start_on_countdown' in payload
                      ? { auto_start_on_countdown: Boolean(payload.auto_start_on_countdown) }
                      : {}),
                  },
                }
              : prev,
          );
        }
        void refreshState();
      },
      onAutoStartFailed: (payload) => {
        setAutoStartError(
          payload?.error || 'Không thể tự động khởi chạy vòng quay khi hết giờ.',
        );
        void refreshState();
      },
      onCeremonyReaction: (item) => {
        setReactions((prev) => [...prev.slice(-18), item]);
        window.setTimeout(() => {
          setReactions((prev) => prev.filter((r) => r.id !== item.id));
        }, 2800);
      },
      onDbChange: () => {
        if (dbChangeTimerRef.current) clearTimeout(dbChangeTimerRef.current);
        dbChangeTimerRef.current = setTimeout(() => {
          dbChangeTimerRef.current = null;
          void refreshState();
        }, 400);
      },
    };

    let entry = sharedRooms.get(channelName);
    if (!entry) {
      // Remove any orphaned channel for this topic (e.g., HMR) before registering callbacks
      for (const existing of supabase.getChannels()) {
        if (existing.topic === `realtime:${channelName}`) {
          void supabase.removeChannel(existing);
        }
      }

      const subscribers = new Set<RoomSubscriber>([subscriber]);
      const channel = supabase.channel(channelName, {
        config: {
          presence: { key: TAB_INSTANCE_ID },
          broadcast: { self: true },
        },
      });

      const createdEntry: SharedRoomEntry = {
        channel,
        subscribers,
        connected: false,
        lastPresence: [],
      };
      sharedRooms.set(channelName, createdEntry);
      entry = createdEntry;

      channel
        .on('presence', { event: 'sync' }, () => {
          const presenceState = channel.presenceState<GroupDrawPresenceMember>();
          const list: GroupDrawPresenceMember[] = [];
          for (const entries of Object.values(presenceState)) {
            for (const member of entries) {
              list.push(member);
            }
          }
          createdEntry.lastPresence = list;
          createdEntry.subscribers.forEach((s) => s.onPresence(list));
        })
        .on('broadcast', { event: 'group_lobby_opened' }, () => {
          createdEntry.subscribers.forEach((s) => s.onLobbyOpened());
        })
        .on('broadcast', { event: 'group_draw_started' }, (msg) => {
          const payload = msg.payload as GroupDrawStartedBroadcast | undefined;
          createdEntry.subscribers.forEach((s) => s.onDrawStarted(payload));
        })
        .on('broadcast', { event: 'group_draw_published' }, () => {
          createdEntry.subscribers.forEach((s) => s.onDrawPublished());
        })
        .on('broadcast', { event: 'ceremony_tick_updated' }, () => {
          createdEntry.subscribers.forEach((s) => s.onCeremonyTickUpdated());
        })
        .on('broadcast', { event: 'draw_schedule_updated' }, (msg) => {
          const payload = msg.payload as
            | {
                scheduled_start_at?: string | null;
                auto_start_on_countdown?: boolean;
                server_now?: string;
              }
            | undefined;
          createdEntry.subscribers.forEach((s) => s.onScheduleUpdated(payload));
        })
        .on('broadcast', { event: 'draw_auto_start_failed' }, (msg) => {
          const payload = msg.payload as { draw_id?: string; error?: string } | undefined;
          createdEntry.subscribers.forEach((s) => s.onAutoStartFailed(payload));
        })
        .on('broadcast', { event: 'ceremony_reaction' }, (msg) => {
          const raw = msg.payload as Partial<CeremonyReactionBroadcast> | undefined;
          if (!raw?.emoji || !['🔥', '😱', '👏', '🍀'].includes(raw.emoji)) return;
          const item: CeremonyReactionBroadcast = {
            id: raw.id || `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            emoji: raw.emoji,
            senderId: raw.senderId ?? null,
            createdAt: raw.createdAt ?? Date.now(),
          };
          createdEntry.subscribers.forEach((s) => s.onCeremonyReaction(item));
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
            createdEntry.subscribers.forEach((s) => s.onDbChange());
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
            createdEntry.subscribers.forEach((s) => s.onDbChange());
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
            createdEntry.subscribers.forEach((s) => s.onDbChange());
          },
        )
        .subscribe(async (status) => {
          const isConn = status === 'SUBSCRIBED';
          createdEntry.connected = isConn;
          createdEntry.subscribers.forEach((s) => s.onConnected(isConn));
          if (isConn) {
            await channel.track({
              instanceId: TAB_INSTANCE_ID,
              userId: currentUserIdRef.current,
              teamId: activeTeamIdRef.current,
              role: roleRef.current,
              joinedAt: new Date().toISOString(),
            } satisfies GroupDrawPresenceMember);
          }
        });
    } else {
      entry.subscribers.add(subscriber);
      if (entry.connected) {
        subscriber.onConnected(true);
        if (entry.lastPresence.length > 0) {
          subscriber.onPresence(entry.lastPresence);
        }
      }
    }

    channelRef.current = entry.channel;
    return () => {
      channelRef.current = null;
      setConnected(false);
      if (dbChangeTimerRef.current) {
        clearTimeout(dbChangeTimerRef.current);
        dbChangeTimerRef.current = null;
      }
      const currentEntry = sharedRooms.get(channelName);
      if (!currentEntry) return;
      currentEntry.subscribers.delete(subscriber);
      if (currentEntry.subscribers.size === 0) {
        sharedRooms.delete(channelName);
        void supabase.removeChannel(currentEntry.channel);
      }
    };
  }, [enabled, eventId, refreshState]);

  useEffect(() => {
    const channel = channelRef.current;
    if (!channel || !connected) return;
    void channel.track({
      instanceId: TAB_INSTANCE_ID,
      userId: currentUserId,
      teamId: activeTeamId,
      role,
      joinedAt: new Date().toISOString(),
    } satisfies GroupDrawPresenceMember);
  }, [activeTeamId, connected, currentUserId, role]);

  useRealtimeResync(
    eventId && enabled ? `live-group-draw-reconnect-${eventId}` : 'live-group-draw-idle',
    () => {
      void refreshState();
    },
  );

  const sendBroadcast = useCallback(
    async (
      event:
        | 'group_lobby_opened'
        | 'group_draw_started'
        | 'group_draw_published'
        | 'ceremony_tick_updated'
        | 'draw_schedule_updated'
        | 'ceremony_reaction',
      payload: Record<string, unknown>,
    ) => {
      const channel = channelRef.current;
      if (!channel) return;
      await channel.send({ type: 'broadcast', event, payload });
    },
    [],
  );

  const sendReaction = useCallback(
    async (emoji: CeremonyReactionBroadcast['emoji']): Promise<boolean> => {
      const now = Date.now();
      if (now - lastReactionSentRef.current < 1000) {
        return false;
      }
      lastReactionSentRef.current = now;
      await sendBroadcast('ceremony_reaction', {
        id: `${now}-${Math.random().toString(36).slice(2, 7)}`,
        emoji,
        senderId: currentUserIdRef.current ?? TAB_INSTANCE_ID,
        createdAt: now,
      });
      return true;
    },
    [sendBroadcast],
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

  const clearAutoStartError = useCallback(() => {
    setAutoStartError(null);
  }, []);

  return {
    state,
    loading,
    isOfflineCache,
    error,
    autoStartError,
    clearAutoStartError,
    connected,
    onlineMembers,
    onlineCount: onlineMembers.length,
    onlineTeamIds,
    liveTriggerVersion,
    clockOffsetMs,
    reactions,
    shouldReplayActiveDraw,
    refreshState,
    sendBroadcast,
    sendReaction,
    markDrawSeen,
  };
}
