'use client';

import { useEffect, useRef } from 'react';
import { createClient } from '@/lib/supabase/client';

/**
 * Automatically resyncs data and re-subscribes Supabase Realtime channels
 * when iOS Safari unlocks screen (`visibilitychange`) or network reconnects (`online`).
 * Supports `initialDelayMs` so background subscriptions don't compete with initial paint.
 */
export function useRealtimeResync(
  channelName: string,
  onResync: () => void | Promise<void>,
  tableFilters?: Array<{ event: '*' | 'INSERT' | 'UPDATE' | 'DELETE'; table: string; filter?: string }>,
  debounceMs = 400,
  initialDelayMs = 0,
) {
  const onResyncRef = useRef(onResync);
  onResyncRef.current = onResync;

  const filtersKey = JSON.stringify(tableFilters ?? []);

  useEffect(() => {
    let isActive = true;
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    let startTimer: ReturnType<typeof setTimeout> | null = null;
    const supabase = createClient();
    let channel: ReturnType<typeof supabase.channel> | null = null;

    const parsedFilters = JSON.parse(filtersKey) as Array<{
      event: '*' | 'INSERT' | 'UPDATE' | 'DELETE';
      table: string;
      filter?: string;
    }>;

    const triggerDebouncedResync = () => {
      if (!isActive) return;
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        debounceTimer = null;
        if (isActive) {
          void onResyncRef.current();
        }
      }, debounceMs);
    };

    const subscribeChannel = () => {
      if (!isActive || parsedFilters.length === 0) return;
      const uniqueChannelName = `${channelName}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      let nextChannel = supabase.channel(uniqueChannelName);

      for (const tf of parsedFilters) {
        nextChannel = nextChannel.on(
          'postgres_changes',
          {
            event: tf.event,
            schema: 'public',
            table: tf.table,
            ...(tf.filter ? { filter: tf.filter } : {}),
          },
          triggerDebouncedResync,
        );
      }

      channel = nextChannel;
      channel.subscribe();
    };

    if (parsedFilters.length > 0) {
      if (initialDelayMs > 0) {
        startTimer = setTimeout(() => {
          startTimer = null;
          subscribeChannel();
        }, initialDelayMs);
      } else {
        subscribeChannel();
      }
    }

    const handleReconnect = () => {
      if (!isActive) return;
      if (document.visibilityState === 'visible' || navigator.onLine) {
        triggerDebouncedResync();
      }
    };

    const handleVisibility = () => {
      if (isActive && document.visibilityState === 'visible') {
        handleReconnect();
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('online', handleReconnect);

    return () => {
      isActive = false;
      if (startTimer) clearTimeout(startTimer);
      if (debounceTimer) clearTimeout(debounceTimer);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('online', handleReconnect);
      if (channel) {
        void supabase.removeChannel(channel);
      }
    };
  }, [channelName, debounceMs, filtersKey, initialDelayMs]);
}
