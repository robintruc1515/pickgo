'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import {
  getClubPlanLimit,
  isClubFeatureEnabled,
  isClubTournamentFormatAllowed,
  type ClubEffectiveEntitlements,
  type ClubFeatureKey,
  type ClubLimitKey,
  type TournamentFormatKey,
} from '@/lib/clubs/club-entitlements';

export const CLUB_ENTITLEMENTS_INVALIDATED_EVENT = 'pickgo:club-entitlements-invalidated';

export function invalidateClubEntitlements(clubId?: string) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent<{ clubId?: string }>(CLUB_ENTITLEMENTS_INVALIDATED_EVENT, {
      detail: { clubId },
    }),
  );
}

export function useClubEntitlements(
  clubId: string | null | undefined,
  initialEntitlements?: ClubEffectiveEntitlements | null,
) {
  const supabase = useMemo(() => createClient(), []);
  const [entitlements, setEntitlements] = useState<ClubEffectiveEntitlements | null>(
    initialEntitlements && initialEntitlements.club_id === clubId ? initialEntitlements : null,
  );
  const [loading, setLoading] = useState<boolean>(
    Boolean(clubId) && !(initialEntitlements && initialEntitlements.club_id === clubId),
  );
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    if (!clubId) {
      setEntitlements(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    const { data, error: rpcErr } = await (
      supabase as unknown as {
        rpc: (
          fn: string,
          args: { p_club_id: string },
        ) => Promise<{ data: unknown; error: { message: string } | null }>;
      }
    ).rpc('get_club_effective_entitlements', { p_club_id: clubId });

    setLoading(false);
    if (rpcErr) {
      console.warn('[useClubEntitlements] RPC failed:', rpcErr.message);
      setError(rpcErr.message);
      return;
    }
    if (data) {
      setEntitlements(data as ClubEffectiveEntitlements);
    }
  }, [clubId, supabase]);

  useEffect(() => {
    if (!clubId) {
      setEntitlements(null);
      setLoading(false);
      return;
    }
    if (initialEntitlements && initialEntitlements.club_id === clubId) {
      setEntitlements(initialEntitlements);
      setLoading(false);
      return;
    }
    setEntitlements((prev) => (prev && prev.club_id === clubId ? prev : null));
    void reload();
  }, [clubId, initialEntitlements, reload]);

  useEffect(() => {
    if (typeof window === 'undefined' || !clubId) return;
    const handleInvalidate = (event: Event) => {
      const detail = (event as CustomEvent<{ clubId?: string }>).detail;
      if (!detail?.clubId || detail.clubId === clubId) {
        void reload();
      }
    };
    window.addEventListener(CLUB_ENTITLEMENTS_INVALIDATED_EVENT, handleInvalidate);
    return () => {
      window.removeEventListener(CLUB_ENTITLEMENTS_INVALIDATED_EVENT, handleInvalidate);
    };
  }, [clubId, reload]);

  const hasFeature = useCallback(
    (feature: ClubFeatureKey) => isClubFeatureEnabled(entitlements, feature),
    [entitlements],
  );

  const canUseFormat = useCallback(
    (formatKey: TournamentFormatKey) => isClubTournamentFormatAllowed(entitlements, formatKey),
    [entitlements],
  );

  const getLimit = useCallback(
    (limitKey: ClubLimitKey) => getClubPlanLimit(entitlements, limitKey),
    [entitlements],
  );

  return {
    entitlements,
    loading,
    error,
    hasFeature,
    canUseFormat,
    getLimit,
    reload,
  };
}
