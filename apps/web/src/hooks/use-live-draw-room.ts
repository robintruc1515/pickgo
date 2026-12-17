'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { shouldReplayLiveDraw } from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { useRealtimeResync } from '@/hooks/use-realtime-resync';
import {
  isGroupOrCeremonyDrawRecord,
  safeArray,
} from '@/lib/draw/safe-draw-snapshot';
import type {
  DrawPresenceMember,
  DrawStartedBroadcastPayload,
  PublicDrawRoomState,
} from '@/lib/draw/types';

export interface UseLiveDrawRoomOptions {
  eventId: string | null | undefined;
  currentUserId?: string | null;
  activePlayerId?: string | null;
  role?: 'player' | 'spectator' | 'director';
  enabled?: boolean;
  onDrawStarted?: (payload: DrawStartedBroadcastPayload) => void;
  onLobbyOpened?: () => void;
  onDrawPublished?: () => void;
}

function readSeenDrawVersion(eventId: string): number {
  if (typeof window === 'undefined') return 0;
  try {
    const raw = window.localStorage.getItem(`pickgo_seen_draw_${eventId}`);
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

function writeSeenDrawVersion(eventId: string, version: number): void {
  if (typeof window === 'undefined' || !Number.isFinite(version) || version <= 0) return;
  try {
    window.localStorage.setItem(`pickgo_seen_draw_${eventId}`, String(version));
  } catch {
    // Ignore storage quota / private mode errors
  }
}

export function useLiveDrawRoom({
  eventId,
  currentUserId = null,
  activePlayerId = null,
  role = 'spectator',
  enabled = true,
  onDrawStarted,
  onLobbyOpened,
  onDrawPublished,
}: UseLiveDrawRoomOptions) {
  const [roomState, setRoomState] = useState<PublicDrawRoomState | null>(null);
  const [loading, setLoading] = useState<boolean>(Boolean(eventId && enabled));
  const [error, setError] = useState<string | null>(null);
  const [onlineMembers, setOnlineMembers] = useState<DrawPresenceMember[]>([]);
  const [connected, setConnected] = useState<boolean>(false);
  const [lastSeenVersion, setLastSeenVersion] = useState<number>(() =>
    eventId ? readSeenDrawVersion(eventId) : 0,
  );
  const [liveTriggerVersion, setLiveTriggerVersion] = useState<number>(0);
  const [clockOffsetMs, setClockOffsetMs] = useState<number>(0);

  const channelRef = useRef<RealtimeChannel | null>(null);
  const instanceIdRef = useRef<string>(
    `inst-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  );

  const onDrawStartedRef = useRef(onDrawStarted);
  onDrawStartedRef.current = onDrawStarted;
  const onLobbyOpenedRef = useRef(onLobbyOpened);
  onLobbyOpenedRef.current = onLobbyOpened;
  const onDrawPublishedRef = useRef(onDrawPublished);
  onDrawPublishedRef.current = onDrawPublished;

  const activePlayerIdRef = useRef(activePlayerId);
  activePlayerIdRef.current = activePlayerId;
  const currentUserIdRef = useRef(currentUserId);
  currentUserIdRef.current = currentUserId;
  const roleRef = useRef(role);
  roleRef.current = role;

  useEffect(() => {
    if (eventId) {
      setLastSeenVersion(readSeenDrawVersion(eventId));
    }
  }, [eventId]);

  const refreshRoomState = useCallback(async (): Promise<PublicDrawRoomState | null> => {
    if (!eventId || !enabled) return null;
    try {
      const supabase = createClient();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error: rpcError } = await (supabase as any).rpc(
        'get_public_draw_room_state',
        { p_event_id: eventId },
      );
      if (rpcError) {
        setError(rpcError.message);
        return null;
      }
      const raw = (data ?? null) as PublicDrawRoomState | null;
      const next: PublicDrawRoomState | null = raw
        ? {
            ...raw,
            draw: raw.draw && isGroupOrCeremonyDrawRecord(raw.draw) ? null : (raw.draw ?? null),
            players: safeArray(raw.players),
            fixed_pairs: safeArray(raw.fixed_pairs),
          }
        : null;
      if (next?.server_now) {
        const parsedServer = Date.parse(next.server_now);
        if (Number.isFinite(parsedServer)) {
          setClockOffsetMs(parsedServer - Date.now());
        }
      }
      setRoomState(next);
      setError(null);
      return next;
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Không thể tải trạng thái phòng bốc thăm.');
      return null;
    } finally {
      setLoading(false);
    }
  }, [eventId, enabled]);

  const refreshRoomStateRef = useRef(refreshRoomState);
  refreshRoomStateRef.current = refreshRoomState;

  // Initial fetch
  useEffect(() => {
    if (!eventId || !enabled) {
      setLoading(false);
      return;
    }
    setLoading(true);
    void refreshRoomState();
  }, [eventId, enabled, refreshRoomState]);

  // Shared Broadcast + Presence room channel (with unique presence key per client instance)
  useEffect(() => {
    if (!eventId || !enabled) return;

    let mounted = true;
    const supabase = createClient();
    const presenceKey = instanceIdRef.current;
    const topicName = `partner-draw-room:${eventId}`;
    let activeChannel: RealtimeChannel | null = null;

    const connect = async () => {
      // Remove any stale channel with the same topic (e.g. StrictMode / rapid remount)
      const staleChannels = supabase
        .getChannels()
        .filter((ch) => ch.topic === `realtime:${topicName}` || ch.topic === topicName);
      for (const ch of staleChannels) {
        await supabase.removeChannel(ch);
      }
      if (!mounted) return;

      const channel = supabase.channel(topicName, {
        config: {
          presence: { key: presenceKey },
          broadcast: { self: false },
        },
      });
      activeChannel = channel;
      channelRef.current = channel;

      const syncPresenceState = () => {
        if (!mounted) return;
        const rawState = channel.presenceState<Record<string, unknown>>();
        const list: DrawPresenceMember[] = [];
        for (const [key, metas] of Object.entries(rawState)) {
          const latest = Array.isArray(metas) && metas.length > 0 ? metas[metas.length - 1] : null;
          if (!latest) continue;
          list.push({
            presenceKey: key,
            player_id: typeof latest.player_id === 'string' ? latest.player_id : null,
            user_id: typeof latest.user_id === 'string' ? latest.user_id : null,
            role:
              latest.role === 'director' || latest.role === 'player'
                ? latest.role
                : 'spectator',
            joined_at: typeof latest.joined_at === 'string' ? latest.joined_at : new Date().toISOString(),
          });
        }
        setOnlineMembers(list);
      };

      channel
        .on('presence', { event: 'sync' }, syncPresenceState)
        .on('presence', { event: 'join' }, syncPresenceState)
        .on('presence', { event: 'leave' }, syncPresenceState)
        .on('broadcast', { event: 'lobby_opened' }, () => {
          if (!mounted) return;
          void refreshRoomStateRef.current();
          onLobbyOpenedRef.current?.();
        })
        .on('broadcast', { event: 'draw_started' }, (msg) => {
          if (!mounted) return;
          const payload = (msg?.payload ?? {}) as DrawStartedBroadcastPayload;
          if (typeof payload.version === 'number') {
            setLiveTriggerVersion(payload.version);
          }
          void refreshRoomStateRef.current().then(() => {
            if (mounted) {
              onDrawStartedRef.current?.(payload);
            }
          });
        })
        .on('broadcast', { event: 'draw_published' }, () => {
          if (!mounted) return;
          void refreshRoomStateRef.current();
          onDrawPublishedRef.current?.();
        })
        .on('broadcast', { event: 'draw_schedule_updated' }, (msg) => {
          if (!mounted) return;
          const payload = msg?.payload as
            | { scheduled_start_at?: string | null; server_now?: string }
            | undefined;
          if (payload?.server_now) {
            const parsedServer = Date.parse(payload.server_now);
            if (Number.isFinite(parsedServer)) {
              setClockOffsetMs(parsedServer - Date.now());
            }
          }
          if (payload && 'scheduled_start_at' in payload) {
            setRoomState((prev) =>
              prev?.draw
                ? {
                    ...prev,
                    draw: {
                      ...prev.draw,
                      scheduled_start_at: payload.scheduled_start_at ?? null,
                    },
                  }
                : prev,
            );
          }
          void refreshRoomStateRef.current();
        })
        .subscribe((status) => {
          if (!mounted) return;
          if (status === 'SUBSCRIBED') {
            setConnected(true);
            void channel.track({
              player_id: activePlayerIdRef.current ?? null,
              user_id: currentUserIdRef.current ?? null,
              role: roleRef.current,
              joined_at: new Date().toISOString(),
            });
          } else if (status === 'CLOSED' || status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
            setConnected(false);
          }
        });
    };

    void connect();

    return () => {
      mounted = false;
      setConnected(false);
      channelRef.current = null;
      if (activeChannel) {
        void supabase.removeChannel(activeChannel);
      }
    };
  }, [eventId, enabled]);

  // Re-track presence whenever player identity (e.g. Ghost Player selection) or role changes
  useEffect(() => {
    const channel = channelRef.current;
    if (!channel || !connected) return;
    void channel.track({
      player_id: activePlayerId ?? null,
      user_id: currentUserId ?? null,
      role,
      joined_at: new Date().toISOString(),
    });
  }, [activePlayerId, currentUserId, role, connected]);

  // Postgres Changes + iOS Safari screen-unlock (visibilitychange / online) resync
  const handleResync = useCallback(async () => {
    await refreshRoomState();
  }, [refreshRoomState]);

  useRealtimeResync(
    eventId && enabled ? `draw-room-db-${eventId}` : 'draw-room-db-idle',
    handleResync,
    eventId && enabled
      ? [{ event: '*', table: 'draws', filter: `category_id=eq.${eventId}` }]
      : undefined,
  );

  const broadcastEvent = useCallback(
    async (
      eventName: 'lobby_opened' | 'draw_started' | 'draw_published' | 'draw_schedule_updated',
      payload: Record<string, unknown> = {},
    ) => {
      const channel = channelRef.current;
      if (!channel) return;
      try {
        await channel.send({
          type: 'broadcast',
          event: eventName,
          payload,
        });
      } catch {
        // Non-blocking fallback: Postgres Changes + visibility resync guarantee consistency
      }
    },
    [],
  );

  const markDrawSeen = useCallback(
    (version: number) => {
      if (!eventId || !Number.isFinite(version) || version <= 0) return;
      writeSeenDrawVersion(eventId, version);
      setLastSeenVersion((prev) => Math.max(prev, version));
    },
    [eventId],
  );

  // Determine whether an iPhone late-unlock / fresh arrival should replay the reveal animation
  const shouldReplayActiveDraw = useMemo(() => {
    const draw = roomState?.draw;
    if (!draw || (draw.reveal_status !== 'revealing' && draw.reveal_status !== 'published')) {
      return false;
    }
    if (liveTriggerVersion === draw.version && lastSeenVersion < draw.version) {
      return true;
    }
    return shouldReplayLiveDraw({
      revealStatus: draw.reveal_status,
      revealStartedAt: draw.reveal_started_at,
      version: draw.version,
      seenVersion: lastSeenVersion > 0 ? lastSeenVersion : null,
      nowMs: Date.now(),
      windowMs: 120_000,
    });
  }, [roomState?.draw, lastSeenVersion, liveTriggerVersion]);

  const onlinePlayerIds = useMemo(() => {
    const ids = new Set<string>();
    for (const m of onlineMembers) {
      if (m.player_id) ids.add(m.player_id);
    }
    return Array.from(ids);
  }, [onlineMembers]);

  const onlineCount = onlineMembers.length;

  return {
    roomState,
    loading,
    error,
    connected,
    onlineCount,
    onlineMembers,
    onlinePlayerIds,
    lastSeenVersion,
    clockOffsetMs,
    shouldReplayActiveDraw,
    refreshRoomState,
    broadcastEvent,
    markDrawSeen,
  };
}
