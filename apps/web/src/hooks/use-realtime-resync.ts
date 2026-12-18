'use client';

import { useEffect, useRef } from 'react';
import { createClient } from '@/lib/supabase/client';

/**
 * Automatically resyncs data and re-subscribes Supabase Realtime channels
 * when iOS Safari unlocks screen (`visibilitychange`) or network reconnects (`online`).
 */
export function useRealtimeResync(
  channelName: string,
  onResync: () => void | Promise<void>,
  tableFilters?: Array<{ event: '*' | 'INSERT' | 'UPDATE' | 'DELETE'; table: string; filter?: string }>,
  debounceMs = 400,
) {
  const onResyncRef = useRef(onResync);
  onResyncRef.current = onResync;

  const filtersKey = JSON.stringify(tableFilters ?? []);

  useEffect(() => {
    let isActive = true;
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    const supabase = createClient();
    const uniqueChannelName = `${channelName}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    let channel = supabase.channel(uniqueChannelName);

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

    if (parsedFilters.length > 0) {
      for (const tf of parsedFilters) {
        channel = channel.on(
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
    }

    channel.subscribe();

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
      if (debounceTimer) clearTimeout(debounceTimer);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('online', handleReconnect);
      void supabase.removeChannel(channel);
    };
  }, [channelName, debounceMs, filtersKey]);
}
