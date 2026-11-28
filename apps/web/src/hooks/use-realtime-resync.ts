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
) {
  const onResyncRef = useRef(onResync);
  onResyncRef.current = onResync;

  useEffect(() => {
    const supabase = createClient();
    let channel = supabase.channel(channelName);

    if (tableFilters && tableFilters.length > 0) {
      for (const tf of tableFilters) {
        channel = channel.on(
          'postgres_changes',
          {
            event: tf.event,
            schema: 'public',
            table: tf.table,
            ...(tf.filter ? { filter: tf.filter } : {}),
          },
          () => {
            void onResyncRef.current();
          },
        );
      }
    }

    channel.subscribe();

    const handleReconnect = () => {
      if (document.visibilityState === 'visible' || navigator.onLine) {
        void onResyncRef.current();
      }
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        handleReconnect();
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('online', handleReconnect);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('online', handleReconnect);
      void supabase.removeChannel(channel);
    };
  }, [channelName, JSON.stringify(tableFilters)]);
}
