'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import {
  Check,
  Clock,
  Copy,
  ExternalLink,
  Loader2,
  MapPin,
  PauseCircle,
  PlayCircle,
  Plus,
  QrCode,
  Radio,
  Search,
  Sparkles,
  Tv,
  UserPlus,
  X,
} from 'lucide-react';
import {
  buildCombinedSocialVietQrMemo,
  computeSocialEntryCombinedBill,
  doesRatingFitCourt,
  formatCourtTierRangeVi,
  formatRatingBandLabel,
  formatRatingValue,
  formatSocialSessionSummaryForZalo,
  getPresetsForRatingSystem,
  RATING_SYSTEM_LABELS_VI,
  SKILL_TIER_META,
  suggestAutoFillAllFreeCourts,
  suggestNextCourtMatch,
  type CanteenItemLite,
  type SkillTierNumber,
  type SocialCourtConfig,
  type SocialDrinkOrderItemLite,
  type SocialMatchingMode,
  type SocialRotationRule,
  type SuggestedCourtMatch,
} from '@tournament-os/engine';

const CourtDrinkOrderSheet = dynamic(
  () => import('./CourtDrinkOrderSheet').then((m) => m.CourtDrinkOrderSheet),
  { ssr: false },
);
const ZaloPollSyncSheet = dynamic(
  () => import('./ZaloPollSyncSheet').then((m) => m.ZaloPollSyncSheet),
  { ssr: false },
);
const VenuePaymentCollectSheet = dynamic(
  () => import('./VenuePaymentCollectSheet').then((m) => m.VenuePaymentCollectSheet),
  { ssr: false },
);
import type { ActiveVenueRentalAlertItem } from './VenuePaymentCollectSheet';

export interface SocialDrinkOrderFull {
  id: string;
  session_id: string | null;
  club_id: string;
  entry_id: string | null;
  water_match_id?: string | null;
  order_source?: 'social_session' | 'water_match' | 'walk_in';
  ordered_by_user_id: string | null;
  customer_name: string;
  court_id: string | null;
  delivery_location_label: string;
  note: string | null;
  total_amount_vnd: number;
  status: 'pending' | 'preparing' | 'delivering' | 'delivered' | 'cancelled';
  payment_mode: 'add_to_tab' | 'transfer_now' | 'cash_on_delivery';
  payment_status: 'unpaid' | 'paid' | 'waived';
  payment_method?: VenuePaymentMethod;
  payment_note?: string | null;
  cancel_reason: string | null;
  created_at: string;
  items: SocialDrinkOrderItemLite[];
}
import { createClient } from '@/lib/supabase/client';
import { useRealtimeResync } from '@/hooks/use-realtime-resync';
import {
  buildVietQrUrl,
  COURT_STATUS_META,
  formatVnd,
  type ClubCourtRow,
  type ClubMemberOption,
  type PaymentChannelInfo,
  type SocialCourtMatchRow,
  type SocialSessionEntryRow,
  type SocialSessionRow,
  type VenuePaymentMethod,
} from './venue-types';
import { PAYMENT_METHOD_META } from '@/lib/venue/revenue-reconciliation';
import { cn } from '@/lib/utils';

interface SocialCourtBoardClientProps {
  clubId: string;
  clubSlug: string;
  clubName: string;
  session: SocialSessionRow;
  courts: ClubCourtRow[];
  initialEntries: SocialSessionEntryRow[];
  initialMatches: SocialCourtMatchRow[];
  initialCanteenItems?: CanteenItemLite[];
  initialDrinkOrders?: SocialDrinkOrderFull[];
  clubMembers: ClubMemberOption[];
  paymentChannel: PaymentChannelInfo | null;
  isHost: boolean;
  initialSubTab?: 'board' | 'checkin' | 'drinks' | 'tv';
  onCourtsChanged?: () => void;
}

function formatWaitMinutes(iso: string, nowMs: number): number {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return 0;
  return Math.max(0, Math.floor((nowMs - ts) / 60_000));
}

export function SocialCourtBoardClient({
  clubId,
  clubSlug,
  clubName,
  session: initialSession,
  courts: initialCourts,
  initialEntries,
  initialMatches,
  initialCanteenItems = [],
  initialDrinkOrders = [],
  clubMembers,
  paymentChannel,
  isHost,
  initialSubTab = 'board',
  onCourtsChanged,
}: SocialCourtBoardClientProps) {
  const supabase = useMemo(() => createClient(), []);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = supabase as any;

  const [session, setSession] = useState<SocialSessionRow>(initialSession);
  const [courts, setCourts] = useState<ClubCourtRow[]>(initialCourts);
  const [entries, setEntries] = useState<SocialSessionEntryRow[]>(initialEntries);
  const [matches, setMatches] = useState<SocialCourtMatchRow[]>(initialMatches);
  const [drinkOrders, setDrinkOrders] = useState<SocialDrinkOrderFull[]>(initialDrinkOrders);
  const [canteenItems, setCanteenItems] = useState<CanteenItemLite[]>(initialCanteenItems);
  const [subTab, setSubTab] = useState<'board' | 'checkin' | 'drinks' | 'tv'>(initialSubTab);
  const [counterOrderOpen, setCounterOrderOpen] = useState(false);
  const [zaloSyncOpen, setZaloSyncOpen] = useState(false);
  const [combinedQrTarget, setCombinedQrTarget] = useState<{
    name: string;
    sessionFeeUnpaid: number;
    drinksUnpaid: number;
    totalUnpaid: number;
  } | null>(null);
  const [collectTarget, setCollectTarget] = useState<
    | {
        kind: 'entry_settle';
        entry: SocialSessionEntryRow;
        amountVnd: number;
        drinksUnpaidVnd: number;
      }
    | {
        kind: 'entry_edit';
        entry: SocialSessionEntryRow;
        amountVnd: number;
      }
    | {
        kind: 'drink_collect';
        order: SocialDrinkOrderFull;
      }
    | {
        kind: 'drink_edit';
        order: SocialDrinkOrderFull;
      }
    | null
  >(null);
  const [tierFilter, setTierFilter] = useState<'all' | SkillTierNumber>('all');
  const [ratingBandFilter, setRatingBandFilter] = useState<string>('all');
  const [ratingEditTarget, setRatingEditTarget] = useState<SocialSessionEntryRow | null>(null);
  const [ratingEditValue, setRatingEditValue] = useState<string>('');
  const [overrideMinRating, setOverrideMinRating] = useState<string>('');
  const [overrideMaxRating, setOverrideMaxRating] = useState<string>('');
  const [overrideNoCap, setOverrideNoCap] = useState<boolean>(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Per-court suggested drafts so host can swap players before calling
  const [courtDrafts, setCourtDrafts] = useState<Record<string, SuggestedCourtMatch>>({});
  const [stayByCourt, setStayByCourt] = useState<Record<string, string[]>>({});

  // Modals
  const [finishModalMatch, setFinishModalMatch] = useState<{
    match: SocialCourtMatchRow;
    courtName: string;
  } | null>(null);
  const [scoreA, setScoreA] = useState('');
  const [scoreB, setScoreB] = useState('');
  const [tierOverrideCourt, setTierOverrideCourt] = useState<ClubCourtRow | null>(null);
  const [overrideMin, setOverrideMin] = useState<SkillTierNumber>(1);
  const [overrideMax, setOverrideMax] = useState<SkillTierNumber>(4);
  const [addGuestOpen, setAddGuestOpen] = useState(false);
  const [guestName, setGuestName] = useState('');
  const [guestGender, setGuestGender] = useState<'male' | 'female'>('male');
  const [guestTier, setGuestTier] = useState<SkillTierNumber>(2);
  const [memberSearch, setMemberSearch] = useState('');
  const [qrOpen, setQrOpen] = useState(false);

  // Active asset rentals per check-in entry for orange badge + hard checkout alert
  const [activeRentalsCountByEntry, setActiveRentalsCountByEntry] = useState<Record<string, number>>({});
  const [collectActiveRentals, setCollectActiveRentals] = useState<ActiveVenueRentalAlertItem[]>([]);

  const loadActiveRentalCounts = useCallback(async () => {
    if (!isHost) return;
    const { data } = await db
      .from('venue_asset_rentals')
      .select('entry_id')
      .eq('club_id', clubId)
      .eq('status', 'rented')
      .not('entry_id', 'is', null);
    if (!Array.isArray(data)) return;
    const map: Record<string, number> = {};
    for (const row of data as Array<{ entry_id: string | null }>) {
      if (row.entry_id) map[row.entry_id] = (map[row.entry_id] ?? 0) + 1;
    }
    setActiveRentalsCountByEntry(map);
  }, [clubId, db, isHost]);

  useEffect(() => {
    void loadActiveRentalCounts();
  }, [loadActiveRentalCounts]);

  useEffect(() => {
    setSession(initialSession);
    setCourts(initialCourts);
    setEntries(initialEntries);
    setMatches(initialMatches);
  }, [initialSession, initialCourts, initialEntries, initialMatches]);

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const reloadSessionData = useCallback(async () => {
    const [sessRes, courtRes, entryRes, matchRes, canteenRes, menuRes] = await Promise.all([
      db.from('social_sessions').select('*').eq('id', session.id).maybeSingle(),
      db
        .from('club_courts')
        .select('*')
        .eq('club_id', clubId)
        .eq('is_active', true)
        .order('sort_order', { ascending: true })
        .order('court_number', { ascending: true }),
      db
        .from('social_session_entries')
        .select('*')
        .eq('session_id', session.id)
        .order('games_played', { ascending: true })
        .order('queue_joined_at', { ascending: true }),
      db
        .from('social_court_matches')
        .select('*')
        .eq('session_id', session.id)
        .order('started_at', { ascending: false })
        .limit(60),
      db.rpc('get_social_session_canteen_summary', { p_session_id: session.id }),
      db
        .from('club_canteen_items')
        .select('id, name, category, price_vnd, unit_label, image_url, is_available, track_inventory, case_size, stock_qty, low_stock_threshold')
        .eq('club_id', clubId)
        .eq('is_active', true)
        .order('sort_order', { ascending: true }),
    ]);

    if (sessRes.data) setSession(sessRes.data as SocialSessionRow);
    if (Array.isArray(courtRes.data)) setCourts(courtRes.data as ClubCourtRow[]);
    if (Array.isArray(entryRes.data)) setEntries(entryRes.data as SocialSessionEntryRow[]);
    if (Array.isArray(matchRes.data)) setMatches(matchRes.data as SocialCourtMatchRow[]);
    if (Array.isArray(canteenRes.data?.orders)) {
      setDrinkOrders(canteenRes.data.orders as SocialDrinkOrderFull[]);
    }
    if (Array.isArray(menuRes.data)) setCanteenItems(menuRes.data as CanteenItemLite[]);
  }, [db, session.id, clubId]);

  useRealtimeResync(`social-board-${session.id}`, reloadSessionData, [
    { event: '*', table: 'social_session_entries', filter: `session_id=eq.${session.id}` },
    { event: '*', table: 'social_court_matches', filter: `session_id=eq.${session.id}` },
    { event: '*', table: 'social_drink_orders', filter: `session_id=eq.${session.id}` },
    { event: '*', table: 'social_drink_order_items' },
    { event: '*', table: 'club_courts', filter: `club_id=eq.${clubId}` },
    { event: '*', table: 'social_sessions', filter: `id=eq.${session.id}` },
  ]);

  const entryMap = useMemo(() => new Map(entries.map((e) => [e.id, e])), [entries]);

  // Effective active courts with per-session tier overrides applied
  const sessionCourts: SocialCourtConfig[] = useMemo(() => {
    const allowedIds =
      Array.isArray(session.active_court_ids) && session.active_court_ids.length > 0
        ? new Set(session.active_court_ids)
        : null;
    const overrides = session.court_tier_overrides ?? {};

    return courts
      .filter((c) => c.is_active && (!allowedIds || allowedIds.has(c.id)))
      .map((c) => {
        const ov = overrides[c.id];
        const minR = ov && 'min_rating' in ov ? ov.min_rating : (c.min_rating ?? null);
        const maxR = ov && 'max_rating' in ov ? ov.max_rating : (c.max_rating ?? null);
        return {
          id: c.id,
          court_number: c.court_number,
          name: c.name,
          status: c.status,
          min_skill_tier: (ov?.min_tier ?? c.min_skill_tier) as SkillTierNumber,
          max_skill_tier: (ov?.max_tier ?? c.max_skill_tier) as SkillTierNumber,
          min_rating: minR,
          max_rating: maxR,
          rating_band_label: ov?.label ?? c.rating_band_label ?? null,
          is_active: c.is_active,
          override_label: ov?.label ?? null,
        };
      });
  }, [courts, session.active_court_ids, session.court_tier_overrides]);

  const waitingEntries = useMemo(
    () => entries.filter((e) => e.checkin_status === 'checked_in'),
    [entries],
  );

  const activeMatchByCourt = useMemo(() => {
    const map = new Map<string, SocialCourtMatchRow>();
    for (const m of matches) {
      if (m.status === 'calling' || m.status === 'playing') {
        map.set(m.court_id, m);
      }
    }
    return map;
  }, [matches]);

  const tierCounts = useMemo(() => {
    const counts: Record<SkillTierNumber, number> = { 1: 0, 2: 0, 3: 0, 4: 0 };
    for (const e of waitingEntries) {
      counts[e.skill_tier] = (counts[e.skill_tier] ?? 0) + 1;
    }
    return counts;
  }, [waitingEntries]);

  const isRatingMode = session.division_mode === 'rating_scale';
  const sessionRatingSystem = session.rating_system ?? 'pvna';
  const schedulerOptions = useMemo(
    () => ({
      divisionMode: session.division_mode ?? ('paddle_tier' as const),
      ratingTolerance: Number(session.rating_tolerance ?? 0.15),
      ratingMaxSpread: Number(session.rating_max_spread ?? 0.6),
    }),
    [session.division_mode, session.rating_tolerance, session.rating_max_spread],
  );
  const ratingBandsForFilter = useMemo(() => {
    if (!isRatingMode) return [];
    const seen = new Set<string>();
    const list: Array<{ label: string; min: number | null; max: number | null; count: number }> = [];
    for (const c of sessionCourts) {
      const lbl = formatRatingBandLabel(c.min_rating, c.max_rating, c.rating_band_label);
      if (seen.has(lbl)) continue;
      seen.add(lbl);
      const count = waitingEntries.filter((e) =>
        c.min_rating == null && c.max_rating == null
          ? true
          : doesRatingFitCourt(e.rating_value, c.min_rating, c.max_rating, 0),
      ).length;
      list.push({ label: lbl, min: c.min_rating ?? null, max: c.max_rating ?? null, count });
    }
    return list;
  }, [isRatingMode, sessionCourts, waitingEntries]);

  const unratedWaitingCount = useMemo(
    () => waitingEntries.filter((e) => e.rating_value == null).length,
    [waitingEntries],
  );

  const filteredQueue = useMemo(() => {
    const sorted = [...waitingEntries].sort((a, b) => {
      if (a.games_played !== b.games_played) return a.games_played - b.games_played;
      return Date.parse(a.queue_joined_at) - Date.parse(b.queue_joined_at);
    });
    if (isRatingMode) {
      if (ratingBandFilter === 'all') return sorted;
      if (ratingBandFilter === 'unset') return sorted.filter((e) => e.rating_value == null);
      const band = ratingBandsForFilter.find((b) => b.label === ratingBandFilter);
      if (!band) return sorted;
      return sorted.filter((e) =>
        band.min == null && band.max == null
          ? true
          : doesRatingFitCourt(e.rating_value, band.min, band.max, 0),
      );
    }
    if (tierFilter === 'all') return sorted;
    return sorted.filter((e) => e.skill_tier === tierFilter);
  }, [waitingEntries, tierFilter, isRatingMode, ratingBandFilter, ratingBandsForFilter]);

  const kpis = useMemo(() => {
    const activeEntries = entries.filter(
      (e) => e.checkin_status !== 'cancelled' && e.checkin_status !== 'left',
    );
    const checkedInCount = activeEntries.filter((e) =>
      ['checked_in', 'playing', 'resting'].includes(e.checkin_status),
    ).length;
    const paidSum = activeEntries
      .filter((e) => e.payment_status === 'paid')
      .reduce((sum, e) => sum + Number(e.fee_amount ?? 0), 0);
    const unpaidCount = activeEntries.filter((e) => e.payment_status === 'unpaid').length;
    return { checkedInCount, totalCount: activeEntries.length, paidSum, unpaidCount };
  }, [entries]);

  const handleUpdateMode = async (
    nextMode?: SocialMatchingMode,
    nextRotation?: SocialRotationRule,
  ) => {
    if (!isHost) return;
    setNotice(null);
    const { data, error } = await db.rpc('update_social_session_settings', {
      p_session_id: session.id,
      p_matching_mode: nextMode ?? null,
      p_rotation_rule: nextRotation ?? null,
    });
    if (error) {
      setNotice({ type: 'err', text: error.message });
      return;
    }
    if (data) setSession(data as SocialSessionRow);
    setCourtDrafts({});
  };

  const handleAutoFillFreeCourts = () => {
    const suggestions = suggestAutoFillAllFreeCourts(
      sessionCourts,
      waitingEntries,
      matches,
      session.matching_mode,
      session.rotation_rule,
      nowMs,
      schedulerOptions,
    );
    const nextDrafts: Record<string, SuggestedCourtMatch> = {};
    for (const s of suggestions) {
      nextDrafts[s.courtId] = s;
    }
    setCourtDrafts(nextDrafts);
    if (suggestions.length === 0) {
      setNotice({
        type: 'err',
        text: isRatingMode
          ? 'Không đủ người chờ phù hợp khung điểm sân (hoặc chưa có sân trống).'
          : 'Không đủ người chờ phù hợp bậc vợt (hoặc chưa có sân trống khả dụng).',
      });
    } else {
      setNotice({
        type: 'ok',
        text: `Đã gợi ý xếp tự động ${suggestions.length} sân trống (0% trùng người)!`,
      });
    }
  };

  const getEffectiveDraft = (court: SocialCourtConfig): SuggestedCourtMatch | null => {
    if (courtDrafts[court.id]) return courtDrafts[court.id];
    const stayIds = stayByCourt[court.id] ?? [];
    const stayEntries = stayIds
      .map((id) => entryMap.get(id))
      .filter((e): e is SocialSessionEntryRow => Boolean(e));
    return suggestNextCourtMatch(
      court,
      waitingEntries,
      matches,
      session.matching_mode,
      session.rotation_rule,
      stayEntries.length === 2 ? stayEntries : undefined,
      nowMs,
      schedulerOptions,
    );
  };

  const handleAssignMatch = async (court: SocialCourtConfig, draft: SuggestedCourtMatch) => {
    if (!isHost || busyKey) return;
    setBusyKey(`assign:${court.id}`);
    setNotice(null);
    try {
      const teamAIds = draft.teamA.map((p) => p.id);
      const teamBIds = draft.teamB.map((p) => p.id);
      const { error } = await db.rpc('assign_social_court_match', {
        p_session_id: session.id,
        p_court_id: court.id,
        p_team_a_entry_ids: teamAIds,
        p_team_b_entry_ids: teamBIds,
      });
      if (error) {
        setNotice({
          type: 'err',
          text: error.message.includes('PLAYER_ALREADY_PLAYING')
            ? 'Có VĐV đang đánh ở sân khác — không thể xếp trùng!'
            : error.message,
        });
        return;
      }

      // Non-blocking Web Push callout to the 4 players
      const matchupLabel = `${draft.teamA[0].display_name} & ${draft.teamA[1].display_name} vs ${draft.teamB[0].display_name} & ${draft.teamB[1].display_name}`;
      void fetch(`/api/clubs/${clubId}/social/notify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: session.id,
          courtName: court.name,
          matchupLabel,
          publicSlug: session.public_slug,
          entryIds: [...teamAIds, ...teamBIds],
        }),
        keepalive: true,
      }).catch(() => {});

      setCourtDrafts((prev) => {
        const next = { ...prev };
        delete next[court.id];
        return next;
      });
      setStayByCourt((prev) => {
        const next = { ...prev };
        delete next[court.id];
        return next;
      });
      await reloadSessionData();
      onCourtsChanged?.();
      setNotice({ type: 'ok', text: `📣 Đã gọi 4 VĐV lên ${court.name}!` });
    } finally {
      setBusyKey(null);
    }
  };

  const handleCompleteMatch = async (winnerSide: 'a' | 'b' | null) => {
    if (!finishModalMatch || !isHost || busyKey) return;
    setBusyKey(`complete:${finishModalMatch.match.id}`);
    setNotice(null);
    try {
      const sa = scoreA.trim() ? Number(scoreA) : null;
      const sb = scoreB.trim() ? Number(scoreB) : null;
      const { data, error } = await db.rpc('complete_social_court_match', {
        p_match_id: finishModalMatch.match.id,
        p_score_a: sa,
        p_score_b: sb,
        p_winner_side: winnerSide,
      });
      if (error) {
        setNotice({ type: 'err', text: error.message });
        return;
      }
      const stayIds = Array.isArray(data?.stay_suggestion_entry_ids)
        ? (data.stay_suggestion_entry_ids as string[])
        : [];
      if (stayIds.length === 2) {
        setStayByCourt((prev) => ({
          ...prev,
          [finishModalMatch.match.court_id]: stayIds,
        }));
      }
      setFinishModalMatch(null);
      setScoreA('');
      setScoreB('');
      await reloadSessionData();
      onCourtsChanged?.();
      setNotice({
        type: 'ok',
        text:
          stayIds.length === 2
            ? `Đã xong trận trên ${finishModalMatch.courtName} — Gợi ý giữ 2 người thắng cho lượt tiếp theo!`
            : `Đã xong trận trên ${finishModalMatch.courtName} — 4 VĐV đã trở lại hàng chờ!`,
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleSaveTierOverride = async () => {
    if (!tierOverrideCourt || !isHost) return;
    let nextOverrides: SocialSessionRow['court_tier_overrides'];

    if (isRatingMode) {
      const minR = overrideMinRating.trim() === '' ? null : Number(overrideMinRating);
      const maxR = overrideNoCap || overrideMaxRating.trim() === '' ? null : Number(overrideMaxRating);
      if (minR !== null && maxR !== null && maxR < minR) {
        setNotice({ type: 'err', text: 'Điểm tối đa phải >= điểm tối thiểu.' });
        return;
      }
      nextOverrides = {
        ...(session.court_tier_overrides ?? {}),
        [tierOverrideCourt.id]: {
          ...(session.court_tier_overrides?.[tierOverrideCourt.id] ?? {}),
          min_rating: minR,
          max_rating: maxR,
          label: formatRatingBandLabel(minR, maxR),
        },
      };
    } else {
      if (overrideMax < overrideMin) {
        setNotice({ type: 'err', text: 'Bậc vợt tối đa phải >= bậc tối thiểu.' });
        return;
      }
      nextOverrides = {
        ...(session.court_tier_overrides ?? {}),
        [tierOverrideCourt.id]: {
          min_tier: overrideMin,
          max_tier: overrideMax,
          label: formatCourtTierRangeVi(overrideMin, overrideMax),
        },
      };
    }
    const { data, error } = await db.rpc('update_social_session_settings', {
      p_session_id: session.id,
      p_court_tier_overrides: nextOverrides,
    });
    if (error) {
      setNotice({ type: 'err', text: error.message });
      return;
    }
    if (data) setSession(data as SocialSessionRow);
    setCourtDrafts((prev) => {
      const next = { ...prev };
      delete next[tierOverrideCourt.id];
      return next;
    });
    setTierOverrideCourt(null);
    setNotice({
      type: 'ok',
      text: isRatingMode
        ? `Đã đổi khung điểm cho ${tierOverrideCourt.name} trong ca này!`
        : `Đã đổi dải bậc vợt cho ${tierOverrideCourt.name} trong ca này.`,
    });
  };

  const handleUpdateEntry = async (
    entryId: string,
    patch: {
      checkin_status?: string | null;
      payment_status?: string | null;
      skill_tier?: SkillTierNumber | null;
    },
  ) => {
    if (busyKey) return;
    setBusyKey(`entry:${entryId}`);
    try {
      const { error } = await db.rpc('update_social_entry_status', {
        p_entry_id: entryId,
        p_checkin_status: patch.checkin_status ?? null,
        p_payment_status: patch.payment_status ?? null,
        p_skill_tier: patch.skill_tier ?? null,
      });
      if (error) {
        setNotice({ type: 'err', text: error.message });
        return;
      }
      await reloadSessionData();
    } finally {
      setBusyKey(null);
    }
  };

  const handleAddCounterGuest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!guestName.trim() || busyKey) return;
    setBusyKey('add-guest');
    try {
      const { error } = await db.rpc('join_or_add_social_entry', {
        p_session_id: session.id,
        p_display_name: guestName.trim(),
        p_gender: guestGender,
        p_is_guest: true,
        p_skill_tier: guestTier,
        p_auto_checkin: true,
      });
      if (error) {
        setNotice({ type: 'err', text: error.message });
        return;
      }
      setGuestName('');
      setAddGuestOpen(false);
      await reloadSessionData();
      setNotice({ type: 'ok', text: 'Đã thêm khách vãng lai & check-in tại quầy!' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleAddClubMember = async (member: ClubMemberOption) => {
    if (busyKey) return;
    setBusyKey(`add-member:${member.user_id}`);
    try {
      const { error } = await db.rpc('join_or_add_social_entry', {
        p_session_id: session.id,
        p_user_id: member.user_id,
        p_player_id: member.player_id,
        p_display_name: member.display_name,
        p_gender: member.gender,
        p_is_guest: false,
        p_skill_tier: member.skill_tier,
        p_auto_checkin: true,
      });
      if (error) {
        setNotice({ type: 'err', text: error.message });
        return;
      }
      await reloadSessionData();
      setNotice({ type: 'ok', text: `Đã check-in ${member.display_name}!` });
    } finally {
      setBusyKey(null);
    }
  };

  const copyZaloList = async () => {
    const baseUrl = (process.env.NEXT_PUBLIC_APP_URL || 'https://pickgo.live').replace(/\/$/, '');
    const shareUrl = `${baseUrl}/social/${session.public_slug}`;
    const text = formatSocialSessionSummaryForZalo(
      {
        title: `${session.title} — ${clubName}`,
        session_date: session.session_date,
        start_time: session.start_time,
        end_time: session.end_time,
        max_players: session.max_players,
      },
      entries,
      shareUrl,
    );
    await navigator.clipboard.writeText(text).catch(() => {});
    setNotice({ type: 'ok', text: 'Đã copy danh sách chốt Zalo kèm link PickGo!' });
  };

  const publicUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/social/${session.public_slug}`
      : `/social/${session.public_slug}`;
  const tvHref = `/clubs/${clubSlug}/social/${session.id}/tv`;
  const qrImgUrl = buildVietQrUrl(
    paymentChannel,
    session.guest_fee,
    `Xe ve ${session.public_slug}`,
  );

  const existingMemberUserIds = new Set(entries.map((e) => e.user_id).filter(Boolean));
  const filteredClubMembers = clubMembers.filter(
    (m) =>
      !existingMemberUserIds.has(m.user_id) &&
      (!memberSearch.trim() ||
        m.display_name.toLowerCase().includes(memberSearch.trim().toLowerCase())),
  );

  return (
    <div className="space-y-3" data-testid="social-court-board">
      {/* 4 Sub-Tabs for 1-handed counter ops */}
      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
        {(() => {
          const pendingDrinks = drinkOrders.filter((o) => o.status === 'pending').length;
          return (
            [
              { id: 'board', label: '🏓 Xếp sân', badge: 0 },
              { id: 'checkin', label: `🎟️ Check-in & Thu vé (${kpis.checkedInCount})`, badge: 0 },
              { id: 'drinks', label: '🥤 Đơn nước', badge: pendingDrinks },
              { id: 'tv', label: '📺 Màn hình TV Sân', badge: 0 },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              data-testid={`social-subtab-${t.id}`}
              className={cn(
                'min-h-[40px] px-3.5 rounded-full text-xs font-bold whitespace-nowrap shrink-0 transition border inline-flex items-center gap-1.5',
                subTab === t.id
                  ? 'bg-[#0F3D2E] text-white border-[#0F3D2E] shadow-xs'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50',
              )}
            >
              <span>{t.label}</span>
              {t.badge > 0 && (
                <span
                  data-testid="pending-drinks-badge"
                  className="px-1.5 py-0.5 rounded-full bg-[#C81E3A] text-white text-[10px] font-extrabold tabular-nums leading-none"
                >
                  {t.badge}
                </span>
              )}
            </button>
          ));
        })()}
      </div>

      {notice && (
        <div
          className={cn(
            'rounded-xl border px-3 py-2.5 text-xs font-semibold flex items-center justify-between gap-2',
            notice.type === 'ok'
              ? 'border-emerald-200 bg-[#ECFDF5] text-[#0F3D2E]'
              : 'border-rose-200 bg-rose-50 text-[#C81E3A]',
          )}
        >
          <span>{notice.text}</span>
          <button type="button" onClick={() => setNotice(null)}>
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* TAB 1: LIVE SOCIAL COURT BOARD */}
      {subTab === 'board' && (
        <div className="space-y-3">
          {/* Mode Switcher + Auto-fill CTA */}
          {isHost && (
            <div className="rounded-2xl bg-white border border-slate-200 p-3 space-y-2.5">
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                {(
                  [
                    { id: 'tier_courts', label: '🎯 Chia sân theo bậc vợt' },
                    { id: 'balanced_mix', label: '⚖️ Cân trình hỗn hợp' },
                    { id: 'open_queue', label: '🔄 Hàng chờ tự do' },
                  ] as const
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => void handleUpdateMode(m.id)}
                    className={cn(
                      'min-h-[36px] px-3 rounded-full text-[11px] font-bold whitespace-nowrap shrink-0 border transition',
                      session.matching_mode === m.id
                        ? 'bg-[#165B43] text-white border-[#165B43]'
                        : 'bg-slate-50 text-slate-700 border-slate-200',
                    )}
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                <select
                  value={session.rotation_rule}
                  onChange={(e) =>
                    void handleUpdateMode(undefined, e.target.value as SocialRotationRule)
                  }
                  className="flex-1 min-w-[160px] min-h-[42px] rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-xs font-bold text-slate-800"
                >
                  <option value="four_out">🔄 4 ra 4 vào</option>
                  <option value="winner_stays_cap2">🏆 Thắng giữ sân (tối đa 2)</option>
                  <option value="winner_split_cap2">🔀 Thắng tách đôi (tối đa 2)</option>
                </select>

                <button
                  type="button"
                  data-testid="auto-fill-free-courts-btn"
                  onClick={handleAutoFillFreeCourts}
                  className="min-h-[42px] px-4 rounded-xl bg-[#C9A227] hover:bg-[#b8921f] text-[#0F172A] text-xs font-extrabold inline-flex items-center gap-1.5 shadow-xs transition"
                >
                  <Sparkles className="w-4 h-4" />
                  <span>Gợi ý xếp sân trống</span>
                </button>
              </div>
            </div>
          )}

          {/* Court Cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {sessionCourts.map((court) => {
              const activeMatch = activeMatchByCourt.get(court.id);
              const rawCourt = courts.find((c) => c.id === court.id);
              const stMeta = COURT_STATUS_META[court.status] ?? COURT_STATUS_META.available;
              const draft = !activeMatch && court.status === 'available' ? getEffectiveDraft(court) : null;
              const elapsedMin = activeMatch
                ? Math.max(0, Math.floor((nowMs - Date.parse(activeMatch.started_at)) / 60_000))
                : 0;

              return (
                <article
                  key={court.id}
                  data-testid={`social-court-card-${court.court_number}`}
                  className={cn(
                    'rounded-2xl bg-white border-2 p-3.5 space-y-2.5 shadow-[0_1px_2px_rgba(15,23,42,0.04)]',
                    stMeta.borderClass,
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <h4 className="text-sm font-extrabold text-[#0F172A] truncate">
                        {court.name}
                      </h4>
                      <span
                        className={cn(
                          'px-2 py-0.5 rounded-full border text-[10px] font-bold shrink-0',
                          stMeta.badgeClass,
                        )}
                      >
                        {stMeta.label}
                      </span>
                    </div>

                    <button
                      type="button"
                      disabled={!isHost || !rawCourt}
                      onClick={() => {
                        if (!rawCourt) return;
                        setTierOverrideCourt(rawCourt);
                        setOverrideMin(court.min_skill_tier);
                        setOverrideMax(court.max_skill_tier);
                        setOverrideMinRating(
                          court.min_rating != null ? String(court.min_rating) : '',
                        );
                        setOverrideMaxRating(
                          court.max_rating != null ? String(court.max_rating) : '',
                        );
                        setOverrideNoCap(court.min_rating != null && court.max_rating == null);
                      }}
                      className="px-2.5 py-1 rounded-full bg-[#ECFDF5] border border-[#0F3D2E]/20 text-[10.5px] font-bold text-[#0F3D2E] shrink-0 tabular-nums"
                    >
                      {isRatingMode
                        ? court.min_rating == null && court.max_rating == null
                          ? '🌐 Mở tự do'
                          : `🎯 ${formatRatingBandLabel(court.min_rating, court.max_rating, court.rating_band_label)}`
                        : formatCourtTierRangeVi(
                            court.min_skill_tier,
                            court.max_skill_tier,
                            court.override_label,
                          )}
                    </button>
                  </div>

                  {/* Playing Match */}
                  {activeMatch ? (
                    <div className="space-y-2.5">
                      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 bg-amber-50/70 rounded-xl p-2.5 border border-[#C9A227]/30">
                        <div className="space-y-1 min-w-0">
                          {activeMatch.team_a_entry_ids.map((eid) => {
                            const p = entryMap.get(eid);
                            const tm = SKILL_TIER_META[p?.skill_tier ?? 2];
                            return (
                              <div key={eid} className="text-xs font-bold text-slate-900 truncate">
                                {tm.emoji} {p?.display_name ?? 'VĐV'}
                              </div>
                            );
                          })}
                        </div>
                        <div className="text-center">
                          <div className="text-[10px] font-extrabold text-[#854D0E]">VS</div>
                          <div className="text-[10px] font-bold text-slate-500 tabular-nums inline-flex items-center gap-0.5">
                            <Clock className="w-3 h-3" /> {elapsedMin}p
                          </div>
                        </div>
                        <div className="space-y-1 text-right min-w-0">
                          {activeMatch.team_b_entry_ids.map((eid) => {
                            const p = entryMap.get(eid);
                            const tm = SKILL_TIER_META[p?.skill_tier ?? 2];
                            return (
                              <div key={eid} className="text-xs font-bold text-slate-900 truncate">
                                {p?.display_name ?? 'VĐV'} {tm.emoji}
                              </div>
                            );
                          })}
                        </div>
                      </div>

                      {isHost && (
                        <button
                          type="button"
                          data-testid={`finish-match-btn-${court.court_number}`}
                          onClick={() => {
                            setFinishModalMatch({ match: activeMatch, courtName: court.name });
                            setScoreA('');
                            setScoreB('');
                          }}
                          className="w-full min-h-[44px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-xs font-bold flex items-center justify-center gap-1.5"
                        >
                          <Check className="w-4 h-4 text-[#C9A227]" />
                          <span>Xong trận &amp; Trả sân</span>
                        </button>
                      )}
                    </div>
                  ) : court.status === 'maintenance' || court.status === 'reserved_private' ? (
                    <div className="rounded-xl bg-slate-100 p-3 text-center text-xs font-semibold text-slate-500">
                      {court.status === 'maintenance'
                        ? 'Sân đang bảo trì — bỏ qua khi xếp tự động'
                        : 'Sân đang có khách thuê riêng'}
                    </div>
                  ) : draft ? (
                    <div className="space-y-2">
                      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 bg-emerald-50/60 rounded-xl p-2.5 border border-emerald-200/80">
                        <div className="space-y-1 min-w-0">
                          {draft.teamA.map((p) => {
                            const tm = SKILL_TIER_META[p.skill_tier];
                            return (
                              <div key={p.id} className="text-xs font-bold text-slate-900 truncate tabular-nums">
                                {isRatingMode ? (
                                  <span className="mr-1 rounded bg-[#ECFDF5] px-1 py-0.5 text-[10px] font-extrabold text-[#0F3D2E]">
                                    {formatRatingValue(p.rating_value)}
                                  </span>
                                ) : (
                                  <span>{tm.emoji} </span>
                                )}
                                {p.display_name}
                                <span className="ml-1 text-[10px] font-medium text-slate-500">
                                  ({p.games_played}t)
                                </span>
                              </div>
                            );
                          })}
                        </div>
                        <span className="text-[10px] font-extrabold text-[#0F3D2E]">VS</span>
                        <div className="space-y-1 text-right min-w-0">
                          {draft.teamB.map((p) => {
                            const tm = SKILL_TIER_META[p.skill_tier];
                            return (
                              <div key={p.id} className="text-xs font-bold text-slate-900 truncate tabular-nums">
                                {p.display_name}{' '}
                                {isRatingMode ? (
                                  <span className="rounded bg-[#ECFDF5] px-1 py-0.5 text-[10px] font-extrabold text-[#0F3D2E]">
                                    {formatRatingValue(p.rating_value)}
                                  </span>
                                ) : (
                                  tm.emoji
                                )}
                                <span className="ml-1 text-[10px] font-medium text-slate-500">
                                  ({p.games_played}t)
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      </div>

                      {isRatingMode && draft.teamARatingSum != null && draft.teamBRatingSum != null && (
                        <div className="flex items-center justify-between rounded-lg bg-[#ECFDF5]/80 px-2.5 py-1 text-[10.5px] font-bold text-[#0F3D2E] tabular-nums">
                          <span>
                            Đội A: {draft.teamARatingSum.toFixed(2)} vs Đội B: {draft.teamBRatingSum.toFixed(2)}
                          </span>
                          <span>
                            {(draft.ratingDiff ?? 0) <= 0.15
                              ? 'Rất cân ✓'
                              : `Lệch ${(draft.ratingDiff ?? 0).toFixed(2)}`}
                          </span>
                        </div>
                      )}

                      {draft.note && (
                        <p className="text-[10.5px] font-medium text-amber-900 bg-amber-50 rounded-lg px-2 py-1">
                          {draft.note}
                        </p>
                      )}

                      {isHost && (
                        <button
                          type="button"
                          disabled={busyKey === `assign:${court.id}`}
                          data-testid={`call-court-btn-${court.court_number}`}
                          onClick={() => void handleAssignMatch(court, draft)}
                          className="w-full min-h-[44px] rounded-xl bg-[#165B43] hover:bg-[#0F3D2E] text-white text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-60"
                        >
                          {busyKey === `assign:${court.id}` ? (
                            <Loader2 className="w-4 h-4 animate-spin" />
                          ) : (
                            <Radio className="w-4 h-4 text-[#FDE68A]" />
                          )}
                          <span>📣 Gọi lên {court.name}</span>
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="rounded-xl bg-slate-50 border border-dashed border-slate-200 p-3 text-center text-xs text-slate-500">
                      Cần đủ 4 VĐV chờ phù hợp bậc vợt để gợi ý lượt tiếp theo.
                    </div>
                  )}
                </article>
              );
            })}
          </div>

          {/* Waiting Queue with 4-tier pills */}
          <div className="rounded-2xl bg-white border border-slate-200 p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-sm font-extrabold text-[#0F3D2E]">
                Hàng chờ ({waitingEntries.length} VĐV)
              </h4>
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
              {isRatingMode ? (
                <>
                  <button
                    type="button"
                    onClick={() => setRatingBandFilter('all')}
                    className={cn(
                      'min-h-[34px] px-3 rounded-full text-[11px] font-bold shrink-0 tabular-nums',
                      ratingBandFilter === 'all'
                        ? 'bg-[#0F3D2E] text-white'
                        : 'bg-slate-100 text-slate-600',
                    )}
                  >
                    Tất cả ({waitingEntries.length})
                  </button>
                  {ratingBandsForFilter.map((b) => (
                    <button
                      key={b.label}
                      type="button"
                      onClick={() => setRatingBandFilter(b.label)}
                      className={cn(
                        'min-h-[34px] px-3 rounded-full text-[11px] font-bold shrink-0 tabular-nums',
                        ratingBandFilter === b.label
                          ? 'bg-[#0F3D2E] text-white'
                          : 'bg-slate-100 text-slate-700',
                      )}
                    >
                      {b.label} ({b.count})
                    </button>
                  ))}
                  {unratedWaitingCount > 0 && (
                    <button
                      type="button"
                      onClick={() => setRatingBandFilter('unset')}
                      className={cn(
                        'min-h-[34px] px-3 rounded-full text-[11px] font-bold shrink-0 tabular-nums',
                        ratingBandFilter === 'unset'
                          ? 'bg-[#C9A227] text-[#0F172A]'
                          : 'bg-amber-50 text-amber-900 border border-amber-200',
                      )}
                    >
                      Chưa có điểm ({unratedWaitingCount})
                    </button>
                  )}
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => setTierFilter('all')}
                    className={cn(
                      'min-h-[34px] px-3 rounded-full text-[11px] font-bold shrink-0',
                      tierFilter === 'all'
                        ? 'bg-[#0F3D2E] text-white'
                        : 'bg-slate-100 text-slate-600',
                    )}
                  >
                    Tất cả ({waitingEntries.length})
                  </button>
                  {([1, 2, 3, 4] as SkillTierNumber[]).map((t) => {
                    const tm = SKILL_TIER_META[t];
                    return (
                      <button
                        key={t}
                        type="button"
                        onClick={() => setTierFilter(t)}
                        className={cn(
                          'min-h-[34px] px-3 rounded-full text-[11px] font-bold shrink-0',
                          tierFilter === t
                            ? 'bg-[#0F3D2E] text-white'
                            : 'bg-slate-100 text-slate-700',
                        )}
                      >
                        {tm.emoji} {tm.shortName} ({tierCounts[t]})
                      </button>
                    );
                  })}
                </>
              )}
            </div>

            {filteredQueue.length === 0 ? (
              <p className="text-xs text-slate-400 text-center py-4">
                Chưa có VĐV nào trong hàng chờ bậc này.
              </p>
            ) : (
              <div className="divide-y divide-slate-100">
                {filteredQueue.map((entry, idx) => {
                  const tm = SKILL_TIER_META[entry.skill_tier];
                  const waitMin = formatWaitMinutes(entry.queue_joined_at, nowMs);
                  return (
                    <div
                      key={entry.id}
                      className="py-2.5 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-[11px] font-extrabold text-slate-400 tabular-nums w-5">
                            #{idx + 1}
                          </span>
                          <span className="text-xs font-extrabold text-slate-900 truncate">
                            {entry.display_name}
                          </span>
                          <span
                            className="px-2 py-0.5 rounded-full text-[10px] font-bold border"
                            style={{
                              backgroundColor: tm.badgeBg,
                              color: tm.badgeText,
                              borderColor: tm.border,
                            }}
                          >
                            {tm.emoji} {tm.shortName}
                          </span>
                          {entry.is_guest && (
                            <span className="text-[10px] font-semibold text-amber-800 bg-amber-50 px-1.5 py-0.5 rounded">
                              Khách
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-500 pl-6 tabular-nums">
                          Đã đánh {entry.games_played} trận • Chờ {waitMin} phút
                          {entry.consecutive_wins > 0 ? ` • Chuỗi ${entry.consecutive_wins} thắng` : ''}
                        </p>
                      </div>

                      {isHost && (
                        <div className="flex items-center gap-1.5 shrink-0">
                          {isRatingMode ? (
                            <button
                              type="button"
                              onClick={() => {
                                setRatingEditTarget(entry);
                                setRatingEditValue(
                                  entry.rating_value != null ? String(entry.rating_value) : '',
                                );
                              }}
                              className="min-h-[34px] rounded-lg border border-[#C9A227]/60 bg-[#FFFBEB] px-2.5 text-[11px] font-extrabold text-[#0F3D2E] tabular-nums"
                            >
                              {entry.rating_value != null
                                ? `${formatRatingValue(entry.rating_value)}${entry.rating_source === 'pvna_verified' ? ' ✓' : ''}`
                                : '+ Điểm'}
                            </button>
                          ) : (
                            <select
                              aria-label="Đổi bậc ca này"
                              value={entry.skill_tier}
                              onChange={(e) =>
                                void handleUpdateEntry(entry.id, {
                                  skill_tier: Number(e.target.value) as SkillTierNumber,
                                })
                              }
                              className="min-h-[34px] rounded-lg border border-slate-200 bg-slate-50 px-1.5 text-[11px] font-bold"
                            >
                              {([1, 2, 3, 4] as SkillTierNumber[]).map((t) => (
                                <option key={t} value={t}>
                                  {SKILL_TIER_META[t].emoji} {SKILL_TIER_META[t].shortName}
                                </option>
                              ))}
                            </select>
                          )}
                          <button
                            type="button"
                            title="Tạm nghỉ"
                            onClick={() =>
                              void handleUpdateEntry(entry.id, { checkin_status: 'resting' })
                            }
                            className="min-w-[34px] min-h-[34px] rounded-lg border border-slate-200 bg-white hover:bg-slate-50 flex items-center justify-center text-slate-500"
                          >
                            <PauseCircle className="w-4 h-4" />
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: CHECK-IN & COMBINED FEE COLLECTION */}
      {subTab === 'checkin' && (
        <div className="space-y-3">
          {/* 3 KPI Cards: Vé xé | Tiền nước | Tổng doanh thu ca */}
          {(() => {
            const drinksPaid = drinkOrders
              .filter((o) => o.status !== 'cancelled' && o.payment_status === 'paid')
              .reduce((s, o) => s + Number(o.total_amount_vnd ?? 0), 0);
            const drinksTotal = drinkOrders
              .filter((o) => o.status !== 'cancelled')
              .reduce((s, o) => s + Number(o.total_amount_vnd ?? 0), 0);
            const sessionTotal = entries
              .filter((e) => e.checkin_status !== 'cancelled' && e.checkin_status !== 'left')
              .reduce((s, e) => s + Number(e.fee_amount ?? 0), 0);
            return (
              <div className="grid grid-cols-3 gap-2">
                <div className="rounded-2xl bg-white border border-slate-200 p-3 text-center">
                  <div className="text-[10.5px] font-semibold text-slate-500">Vé xé</div>
                  <div className="text-sm font-extrabold tabular-nums text-[#0F3D2E] mt-0.5">
                    {formatVnd(kpis.paidSum)}
                  </div>
                  <div className="text-[10px] text-slate-400 tabular-nums">
                    /{formatVnd(sessionTotal)}
                  </div>
                </div>
                <div className="rounded-2xl bg-white border border-slate-200 p-3 text-center">
                  <div className="text-[10.5px] font-semibold text-slate-500">Tiền nước</div>
                  <div className="text-sm font-extrabold tabular-nums text-[#165B43] mt-0.5">
                    {formatVnd(drinksPaid)}
                  </div>
                  <div className="text-[10px] text-slate-400 tabular-nums">
                    /{formatVnd(drinksTotal)}
                  </div>
                </div>
                <div className="rounded-2xl bg-white border border-[#C9A227]/50 bg-amber-50/40 p-3 text-center">
                  <div className="text-[10.5px] font-semibold text-[#854D0E]">Tổng doanh thu</div>
                  <div className="text-sm font-extrabold tabular-nums text-[#0F3D2E] mt-0.5">
                    {formatVnd(kpis.paidSum + drinksPaid)}
                  </div>
                  <div className="text-[10px] text-[#854D0E]/80 tabular-nums">
                    /{formatVnd(sessionTotal + drinksTotal)}
                  </div>
                </div>
              </div>
            );
          })()}

          {/* Counter Action Buttons */}
          <div className="flex flex-wrap gap-2">
            {isHost && (
              <button
                type="button"
                data-testid="open-zalo-poll-sync-btn"
                onClick={() => setZaloSyncOpen(true)}
                className="w-full sm:w-auto min-h-[44px] px-3.5 rounded-xl bg-[#C9A227] hover:bg-[#b8921f] text-[#0F172A] text-xs font-extrabold inline-flex items-center justify-center gap-1.5 shadow-xs"
              >
                <span>📥 Nhập từ Poll Zalo</span>
              </button>
            )}
            {isHost && (
              <button
                type="button"
                data-testid="open-add-counter-guest-btn"
                onClick={() => setAddGuestOpen(true)}
                className="flex-1 min-h-[44px] px-3 rounded-xl bg-[#0F3D2E] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5"
              >
                <UserPlus className="w-4 h-4 text-[#C9A227]" />
                <span>Thêm khách tại quầy</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setQrOpen(true)}
              className="min-h-[44px] px-3 rounded-xl border border-[#0F3D2E]/25 bg-white text-[#0F3D2E] text-xs font-bold inline-flex items-center gap-1.5"
            >
              <QrCode className="w-4 h-4" />
              <span>Mã QR Check-in</span>
            </button>
            <button
              type="button"
              data-testid="copy-zalo-summary-btn"
              onClick={() => void copyZaloList()}
              className="min-h-[44px] px-3 rounded-xl border border-slate-200 bg-white text-slate-700 text-xs font-bold inline-flex items-center gap-1.5"
            >
              <Copy className="w-4 h-4" />
              <span>📋 Copy danh sách chốt Zalo</span>
            </button>
          </div>

          {/* Entries List with Combined Bill */}
          <div className="rounded-2xl bg-white border border-slate-200 divide-y divide-slate-100">
            {entries
              .filter((e) => e.checkin_status !== 'cancelled')
              .map((entry) => {
                const tm = SKILL_TIER_META[entry.skill_tier];
                const isHere = ['checked_in', 'playing', 'resting'].includes(entry.checkin_status);
                const bill = computeSocialEntryCombinedBill(entry, drinkOrders);
                const allSettled = bill.grandUnpaidVnd === 0;
                return (
                  <div
                    key={entry.id}
                    data-testid={`checkin-row-${entry.id}`}
                    className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-sm font-bold text-slate-900 truncate">
                          {entry.display_name}
                        </span>
                        <span
                          className="px-2 py-0.5 rounded-full text-[10px] font-bold border"
                          style={{
                            backgroundColor: tm.badgeBg,
                            color: tm.badgeText,
                            borderColor: tm.border,
                          }}
                        >
                          {tm.emoji} {tm.shortName}
                        </span>
                        {entry.is_flexible_tier && (
                          <span className="px-2 py-0.5 rounded-full bg-[#FEF3C7] border border-[#C9A227]/60 text-[#854D0E] text-[10px] font-extrabold">
                            🔀 Linh hoạt
                          </span>
                        )}
                        {bill.drinksTotalVnd > 0 && (
                          <span className="px-2 py-0.5 rounded-full bg-amber-50 border border-[#C9A227]/50 text-[#854D0E] text-[10px] font-bold tabular-nums">
                            🥤 +{formatVnd(bill.drinksTotalVnd)} ({bill.totalItemCount} món)
                          </span>
                        )}
                        {(activeRentalsCountByEntry[entry.id] ?? 0) > 0 && (
                          <span
                            data-testid={`entry-active-rental-badge-${entry.id}`}
                            className="px-2 py-0.5 rounded-full bg-orange-100 border border-orange-300 text-orange-950 text-[10px] font-extrabold tabular-nums"
                          >
                            🎾 Đang thuê {activeRentalsCountByEntry[entry.id]}
                          </span>
                        )}
                        {entry.payment_status === 'paid' && (
                          <span
                            className={cn(
                              'px-2 py-0.5 rounded-full border text-[10px] font-bold',
                              PAYMENT_METHOD_META[entry.payment_method ?? 'unspecified'].badgeClass,
                            )}
                          >
                            {PAYMENT_METHOD_META[entry.payment_method ?? 'unspecified'].emoji}{' '}
                            {PAYMENT_METHOD_META[entry.payment_method ?? 'unspecified'].shortLabel}
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-500 tabular-nums mt-0.5">
                        Vé: {formatVnd(entry.fee_amount)}
                        {bill.drinksUnpaidVnd > 0 ? ` • Nợ nước: ${formatVnd(bill.drinksUnpaidVnd)}` : ''}
                        {!allSettled ? ` • Tổng còn thu: ${formatVnd(bill.grandUnpaidVnd)}` : ' • Đã thanh toán đủ'}
                      </p>
                      {isHost && entry.payment_status === 'paid' && entry.payment_note && (
                        <p className="text-[11px] font-medium text-slate-600 mt-0.5">
                          📝 {entry.payment_note}
                        </p>
                      )}
                    </div>

                    {isHost && (
                      <div className="flex items-center gap-1.5 flex-wrap shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            void handleUpdateEntry(entry.id, {
                              checkin_status:
                                entry.checkin_status === 'resting'
                                  ? 'checked_in'
                                  : isHere
                                    ? 'resting'
                                    : 'checked_in',
                            })
                          }
                          className={cn(
                            'min-h-[42px] px-2.5 rounded-xl border text-xs font-bold inline-flex items-center gap-1 transition',
                            isHere && entry.checkin_status !== 'resting'
                              ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                              : 'bg-slate-50 text-slate-700 border-slate-200',
                          )}
                        >
                          {entry.checkin_status === 'resting' ? (
                            <>
                              <PlayCircle className="w-3.5 h-3.5" /> Vào lại
                            </>
                          ) : (
                            <>
                              <Check className="w-3.5 h-3.5" /> Đến sân
                            </>
                          )}
                        </button>

                        {!allSettled && paymentChannel && (
                          <button
                            type="button"
                            onClick={() =>
                              setCombinedQrTarget({
                                name: entry.display_name,
                                sessionFeeUnpaid: bill.sessionFeeUnpaidVnd,
                                drinksUnpaid: bill.drinksUnpaidVnd,
                                totalUnpaid: bill.grandUnpaidVnd,
                              })
                            }
                            className="min-h-[42px] px-2.5 rounded-xl border border-[#0F3D2E]/25 bg-white text-[#0F3D2E] text-xs font-bold inline-flex items-center gap-1"
                          >
                            <QrCode className="w-3.5 h-3.5" /> QR
                          </button>
                        )}

                        <button
                          type="button"
                          data-testid={`mark-paid-btn-${entry.id}`}
                          disabled={busyKey === `settle:${entry.id}`}
                          onClick={() => {
                            if (allSettled) {
                              setCollectTarget({
                                kind: 'entry_edit',
                                entry,
                                amountVnd: entry.fee_amount + bill.drinksTotalVnd,
                              });
                              return;
                            }
                            setCollectActiveRentals([]);
                            void db
                              .rpc('list_active_venue_rentals_for_entry', {
                                p_entry_id: entry.id,
                              })
                              .then((res: { data: ActiveVenueRentalAlertItem[] | null }) => {
                                if (Array.isArray(res.data)) setCollectActiveRentals(res.data);
                              });
                            setCollectTarget({
                              kind: 'entry_settle',
                              entry,
                              amountVnd: bill.grandUnpaidVnd,
                              drinksUnpaidVnd: bill.drinksUnpaidVnd,
                            });
                          }}
                          className={cn(
                            'min-h-[42px] px-3 rounded-xl border text-xs font-bold tabular-nums transition',
                            allSettled
                              ? 'bg-[#ECFDF5] text-[#0F3D2E] border-emerald-300'
                              : 'bg-amber-50 text-amber-900 border-[#C9A227]/60',
                          )}
                        >
                          {allSettled
                            ? `${PAYMENT_METHOD_META[entry.payment_method ?? 'unspecified'].emoji} Đã thu đủ`
                            : `💰 Thu đủ (${formatVnd(bill.grandUnpaidVnd)})`}
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
          </div>
        </div>
      )}

      {/* TAB 3: LIVE DRINK ORDERS QUEUE */}
      {subTab === 'drinks' && (
        <div className="space-y-3" data-testid="social-drink-orders-tab">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-sm font-extrabold text-[#0F3D2E]">
              Quầy đơn nước từ sân ({drinkOrders.length})
            </h4>
            {isHost && canteenItems.length > 0 && (
              <button
                type="button"
                onClick={() => setCounterOrderOpen(true)}
                className="min-h-[40px] px-3.5 rounded-xl bg-[#0F3D2E] text-white text-xs font-bold inline-flex items-center gap-1.5"
              >
                <Plus className="w-4 h-4 text-[#C9A227]" />
                <span>Lên đơn hộ</span>
              </button>
            )}
          </div>

          {drinkOrders.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-center text-xs text-slate-500">
              Chưa có đơn gọi nước nào trong ca này.
            </div>
          ) : (
            <div className="space-y-2.5">
              {drinkOrders.map((order) => {
                const statusLabel =
                  order.status === 'pending'
                    ? '⏳ Mới gọi'
                    : order.status === 'delivering'
                      ? '🏃 Đang mang ra'
                      : order.status === 'delivered'
                        ? '✓ Đã giao'
                        : order.status === 'cancelled'
                          ? '✕ Đã hủy'
                          : 'Đang pha';
                return (
                  <article
                    key={order.id}
                    data-testid={`drink-order-card-${order.id}`}
                    className={cn(
                      'rounded-2xl bg-white border-2 p-3.5 space-y-2.5 shadow-[0_1px_2px_rgba(15,23,42,0.04)]',
                      order.status === 'pending'
                        ? 'border-[#C81E3A]/60'
                        : order.status === 'delivering'
                          ? 'border-[#C9A227]'
                          : 'border-slate-200',
                    )}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <div className="text-sm font-extrabold text-[#C81E3A] flex items-center gap-1">
                            <MapPin className="w-4 h-4 shrink-0" />
                            <span>{order.delivery_location_label.toUpperCase()}</span>
                          </div>
                          {order.order_source === 'water_match' && (
                            <span className="inline-flex items-center rounded-full border border-[#C9A227]/60 bg-[#FEF3C7] px-2 py-0.5 text-[10px] font-extrabold text-[#854D0E]">
                              🥤 Kèo Nước
                            </span>
                          )}
                        </div>
                        <div className="text-xs font-bold text-slate-900 mt-0.5">
                          {order.customer_name}
                        </div>
                      </div>
                      <div className="text-right space-y-0.5">
                        <span className="inline-block px-2 py-0.5 rounded-full bg-slate-100 text-[10.5px] font-bold text-slate-700">
                          {statusLabel}
                        </span>
                        <div className="text-sm font-extrabold tabular-nums text-[#0F3D2E]">
                          {formatVnd(order.total_amount_vnd)}
                        </div>
                        {order.payment_status === 'paid' && (
                          <span
                            className={cn(
                              'inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-bold',
                              PAYMENT_METHOD_META[order.payment_method ?? 'unspecified'].badgeClass,
                            )}
                          >
                            {PAYMENT_METHOD_META[order.payment_method ?? 'unspecified'].emoji}{' '}
                            {PAYMENT_METHOD_META[order.payment_method ?? 'unspecified'].shortLabel}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="rounded-xl bg-slate-50 p-2.5 space-y-1">
                      {(order.items ?? []).map((it, idx) => (
                        <div key={idx} className="text-xs font-bold text-slate-900 flex justify-between">
                          <span>
                            {it.quantity}× {it.item_name_snapshot}
                          </span>
                          <span className="tabular-nums text-slate-600">
                            {formatVnd(it.line_total_vnd)}
                          </span>
                        </div>
                      ))}
                      {order.note && (
                        <p className="text-[11px] font-semibold text-amber-900 pt-1 border-t border-slate-200/70">
                          Ghi chú: {order.note}
                        </p>
                      )}
                      {isHost && order.payment_status === 'paid' && order.payment_note && (
                        <p className="text-[11px] font-semibold text-[#0F3D2E] pt-1 border-t border-slate-200/70">
                          📝 Thu ngân: {order.payment_note}
                        </p>
                      )}
                    </div>

                    {isHost && order.status !== 'cancelled' && (
                      <div className="flex flex-wrap items-center gap-2">
                        {order.status !== 'delivered' && order.status === 'pending' && (
                          <button
                            type="button"
                            onClick={async () => {
                              await db.rpc('update_social_drink_order_status', {
                                p_order_id: order.id,
                                p_status: 'delivering',
                              });
                              await reloadSessionData();
                            }}
                            className="flex-1 min-h-[42px] rounded-xl bg-[#C9A227] text-[#0F172A] text-xs font-extrabold"
                          >
                            🏃 Đang mang ra
                          </button>
                        )}
                        {order.status !== 'delivered' && (
                          <button
                            type="button"
                            onClick={async () => {
                              const { data, error } = await db.rpc('update_social_drink_order_status', {
                                p_order_id: order.id,
                                p_status: 'delivered',
                              });
                              if (error) {
                                setNotice({ type: 'err', text: error.message });
                                return;
                              }
                              if (data?.water_match_auto_settled) {
                                setNotice({
                                  type: 'ok',
                                  text: '✓ Đã giao nước & tự động chốt sổ Kèo Nước!',
                                });
                                void fetch(`/api/clubs/${clubId}/social/drink-order-notify`, {
                                  method: 'POST',
                                  headers: { 'Content-Type': 'application/json' },
                                  body: JSON.stringify({
                                    orderId: order.id,
                                    mode: 'water_match_delivered',
                                  }),
                                }).catch(() => {});
                              }
                              await reloadSessionData();
                            }}
                            className="flex-1 min-h-[42px] rounded-xl bg-[#0F3D2E] text-white text-xs font-bold"
                          >
                            ✓ Đã giao
                          </button>
                        )}
                        {order.payment_status === 'paid' ? (
                          <button
                            type="button"
                            onClick={() => setCollectTarget({ kind: 'drink_edit', order })}
                            className="min-h-[42px] px-3 rounded-xl border border-emerald-300 bg-[#ECFDF5] text-[#0F3D2E] text-xs font-bold"
                          >
                            ✏️ Sửa PT
                          </button>
                        ) : order.payment_status === 'unpaid' ? (
                          <button
                            type="button"
                            onClick={() => setCollectTarget({ kind: 'drink_collect', order })}
                            className="min-h-[42px] px-3 rounded-xl border border-[#C9A227]/70 bg-amber-50 text-amber-950 text-xs font-extrabold"
                          >
                            💰 Thu tiền
                          </button>
                        ) : null}
                        {order.status !== 'delivered' && (
                          <button
                            type="button"
                            onClick={async () => {
                              await db.rpc('update_social_drink_order_status', {
                                p_order_id: order.id,
                                p_status: 'cancelled',
                                p_cancel_reason: 'Hết món tại quầy',
                              });
                              await reloadSessionData();
                            }}
                            className="min-h-[42px] px-3 rounded-xl border border-rose-200 bg-rose-50 text-[#C81E3A] text-xs font-bold"
                          >
                            Hủy
                          </button>
                        )}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 4: TV BOARD LAUNCHER */}
      {subTab === 'tv' && (
        <div className="rounded-2xl bg-white border border-slate-200 p-5 text-center space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-[#0F3D2E]/10 text-[#0F3D2E] mx-auto flex items-center justify-center">
            <Tv className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <h4 className="text-base font-extrabold text-[#0F3D2E]">
              Màn hình TV / iPad tại quầy sân
            </h4>
            <p className="text-xs text-slate-500 max-w-sm mx-auto">
              Giao diện chữ lớn tương phản cao, tự cập nhật Realtime, hiển thị các sân đang đấu và
              lượt sắp gọi (tuyệt đối không lộ SĐT/email).
            </p>
          </div>
          <div className="flex flex-col sm:flex-row gap-2 justify-center">
            <Link
              href={tvHref}
              target="_blank"
              className="min-h-[46px] px-5 rounded-2xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-sm font-bold inline-flex items-center justify-center gap-2"
            >
              <ExternalLink className="w-4 h-4 text-[#C9A227]" />
              <span>Mở Màn hình TV</span>
            </Link>
            <button
              type="button"
              onClick={() => {
                const full = `${window.location.origin}${tvHref}`;
                void navigator.clipboard.writeText(full).catch(() => {});
                setNotice({ type: 'ok', text: 'Đã copy link TV sân!' });
              }}
              className="min-h-[46px] px-5 rounded-2xl border border-slate-200 bg-white text-slate-700 text-sm font-bold inline-flex items-center justify-center gap-2"
            >
              <Copy className="w-4 h-4" />
              <span>Copy link TV</span>
            </button>
          </div>
        </div>
      )}

      {/* Finish Match Modal */}
      {finishModalMatch && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setFinishModalMatch(null)}
          role="dialog"
          aria-modal="true"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm bg-white rounded-t-3xl sm:rounded-3xl p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h4 className="text-base font-extrabold text-[#0F3D2E]">
                Xong trận — {finishModalMatch.courtName}
              </h4>
              <button
                type="button"
                onClick={() => setFinishModalMatch(null)}
                className="min-w-[40px] min-h-[40px] rounded-full hover:bg-slate-100 flex items-center justify-center"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <label className="text-[11px] font-bold text-slate-600">Điểm Đội A (tuỳ chọn)</label>
                <input
                  type="number"
                  min="0"
                  inputMode="numeric"
                  placeholder="11"
                  value={scoreA}
                  onChange={(e) => setScoreA(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-base font-extrabold tabular-nums text-center"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-bold text-slate-600">Điểm Đội B (tuỳ chọn)</label>
                <input
                  type="number"
                  min="0"
                  inputMode="numeric"
                  placeholder="7"
                  value={scoreB}
                  onChange={(e) => setScoreB(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-base font-extrabold tabular-nums text-center"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => void handleCompleteMatch('a')}
                className="min-h-[46px] rounded-xl bg-[#0F3D2E] text-white text-xs font-bold"
              >
                Đội A thắng
              </button>
              <button
                type="button"
                onClick={() => void handleCompleteMatch('b')}
                className="min-h-[46px] rounded-xl bg-[#165B43] text-white text-xs font-bold"
              >
                Đội B thắng
              </button>
            </div>

            <button
              type="button"
              onClick={() => void handleCompleteMatch(null)}
              className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 text-slate-700 text-xs font-bold"
            >
              Xong trận (không cần ghi điểm)
            </button>
          </div>
        </div>
      )}

      {/* Override Court Tier Range Modal */}
      {tierOverrideCourt && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setTierOverrideCourt(null)}
          role="dialog"
          aria-modal="true"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm bg-white rounded-t-3xl sm:rounded-3xl p-5 space-y-4 shadow-2xl"
          >
            <h4 className="text-base font-extrabold text-[#0F3D2E]">
              {isRatingMode
                ? `Đổi khung điểm — ${tierOverrideCourt.name} (chỉ ca này)`
                : `Đổi dải bậc vợt — ${tierOverrideCourt.name} (chỉ ca này)`}
            </h4>
            {isRatingMode ? (
              <div className="space-y-2.5">
                <div className="flex flex-wrap gap-1.5">
                  {getPresetsForRatingSystem(sessionRatingSystem).map((pr) => (
                    <button
                      key={pr.label}
                      type="button"
                      onClick={() => {
                        setOverrideMinRating(pr.min === null ? '' : String(pr.min));
                        setOverrideMaxRating(pr.max === null ? '' : String(pr.max));
                        setOverrideNoCap(pr.min !== null && pr.max === null);
                      }}
                      className="min-h-[34px] rounded-full border border-[#0F3D2E]/25 bg-slate-50 px-2.5 text-[11px] font-bold text-[#0F3D2E]"
                    >
                      {pr.label}
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="number"
                    step="0.05"
                    min="0"
                    max="10"
                    inputMode="decimal"
                    placeholder="Từ (vd 2.1)"
                    value={overrideMinRating}
                    onChange={(e) => setOverrideMinRating(e.target.value)}
                    className="min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-base font-bold tabular-nums"
                  />
                  <input
                    type="number"
                    step="0.05"
                    min="0"
                    max="10"
                    inputMode="decimal"
                    disabled={overrideNoCap}
                    placeholder={overrideNoCap ? '++' : 'Đến (vd 2.6)'}
                    value={overrideNoCap ? '' : overrideMaxRating}
                    onChange={(e) => setOverrideMaxRating(e.target.value)}
                    className="min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-base font-bold tabular-nums disabled:opacity-50"
                  />
                </div>
                <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={overrideNoCap}
                    onChange={(e) => {
                      setOverrideNoCap(e.target.checked);
                      if (e.target.checked) setOverrideMaxRating('');
                    }}
                    className="h-4 w-4 accent-[#0F3D2E]"
                  />
                  <span>Không giới hạn trần (++)</span>
                </label>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2.5">
                <select
                  value={overrideMin}
                  onChange={(e) => setOverrideMin(Number(e.target.value) as SkillTierNumber)}
                  className="min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-sm font-bold"
                >
                  {([1, 2, 3, 4] as SkillTierNumber[]).map((t) => (
                    <option key={t} value={t}>
                      {SKILL_TIER_META[t].emoji} {SKILL_TIER_META[t].name}
                    </option>
                  ))}
                </select>
                <select
                  value={overrideMax}
                  onChange={(e) => setOverrideMax(Number(e.target.value) as SkillTierNumber)}
                  className="min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-sm font-bold"
                >
                  {([1, 2, 3, 4] as SkillTierNumber[]).map((t) => (
                    <option key={t} value={t}>
                      {SKILL_TIER_META[t].emoji} {SKILL_TIER_META[t].name}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <button
              type="button"
              onClick={() => void handleSaveTierOverride()}
              className="w-full min-h-[46px] rounded-2xl bg-[#0F3D2E] text-white text-sm font-bold"
            >
              Áp dụng cho ca này
            </button>
          </div>
        </div>
      )}

      {/* Add Counter Guest / Member Modal */}
      {addGuestOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setAddGuestOpen(false)}
          role="dialog"
          aria-modal="true"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md max-h-[90vh] overflow-y-auto bg-white rounded-t-3xl sm:rounded-3xl p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h4 className="text-base font-extrabold text-[#0F3D2E]">
                Thêm người chơi tại quầy
              </h4>
              <button
                type="button"
                onClick={() => setAddGuestOpen(false)}
                className="min-w-[40px] min-h-[40px] rounded-full hover:bg-slate-100 flex items-center justify-center"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Walk-in guest form */}
            <form onSubmit={handleAddCounterGuest} className="space-y-2.5 rounded-2xl bg-slate-50 p-3 border border-slate-200">
              <div className="text-xs font-extrabold text-[#0F3D2E]">Khách vãng lai mới</div>
              <input
                type="text"
                required
                placeholder="Tên khách..."
                value={guestName}
                onChange={(e) => setGuestName(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-white px-3 text-base"
              />
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={guestGender}
                  onChange={(e) => setGuestGender(e.target.value as 'male' | 'female')}
                  className="min-h-[42px] rounded-xl border border-slate-200 bg-white px-2.5 text-sm font-semibold"
                >
                  <option value="male">Nam</option>
                  <option value="female">Nữ</option>
                </select>
                <select
                  value={guestTier}
                  onChange={(e) => setGuestTier(Number(e.target.value) as SkillTierNumber)}
                  className="min-h-[42px] rounded-xl border border-slate-200 bg-white px-2.5 text-sm font-semibold"
                >
                  {([1, 2, 3, 4] as SkillTierNumber[]).map((t) => (
                    <option key={t} value={t}>
                      {SKILL_TIER_META[t].emoji} {SKILL_TIER_META[t].name}
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="submit"
                className="w-full min-h-[44px] rounded-xl bg-[#0F3D2E] text-white text-xs font-bold"
              >
                + Thêm &amp; Check-in ngay ({formatVnd(session.guest_fee)})
              </button>
            </form>

            {/* Quick pick club member */}
            <div className="space-y-2">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="Tìm thành viên CLB..."
                  value={memberSearch}
                  onChange={(e) => setMemberSearch(e.target.value)}
                  className="w-full min-h-[42px] rounded-xl border border-slate-200 bg-slate-50 pl-9 pr-3 text-sm"
                />
              </div>
              <div className="max-h-48 overflow-y-auto divide-y divide-slate-100 rounded-xl border border-slate-200">
                {filteredClubMembers.slice(0, 20).map((m) => {
                  const tm = SKILL_TIER_META[m.skill_tier];
                  return (
                    <button
                      key={m.user_id}
                      type="button"
                      onClick={() => void handleAddClubMember(m)}
                      className="w-full px-3 py-2.5 text-left hover:bg-emerald-50/50 flex items-center justify-between gap-2"
                    >
                      <span className="text-xs font-bold text-slate-900 truncate">
                        {m.display_name}
                      </span>
                      <span className="text-[10.5px] font-bold text-[#0F3D2E] shrink-0">
                        {tm.emoji} {tm.shortName} · + Check-in
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Counter Drink Order Sheet */}
      {counterOrderOpen && (
        <CourtDrinkOrderSheet
          clubId={clubId}
          sessionId={session.id}
          entryId={null}
          customerName="Khách tại quầy"
          courts={sessionCourts.map((c) => ({ id: c.id, name: c.name }))}
          activeMatches={matches}
          menuItems={canteenItems}
          onClose={() => setCounterOrderOpen(false)}
          onOrdered={async (res) => {
            setCounterOrderOpen(false);
            await reloadSessionData();
            setNotice({
              type: 'ok',
              text: `Đã tạo đơn ${formatVnd(res.totalAmountVnd)} giao ra ${res.deliveryLabel}!`,
            });
          }}
        />
      )}

      {/* Payment Method & Cashier Note Sheet */}
      <VenuePaymentCollectSheet
        open={Boolean(collectTarget)}
        onClose={() => {
          if (!busyKey) setCollectTarget(null);
        }}
        title={
          collectTarget?.kind === 'entry_settle'
            ? `Thu tiền — ${collectTarget.entry.display_name}`
            : collectTarget?.kind === 'entry_edit'
              ? `Sửa PT / Ghi chú — ${collectTarget.entry.display_name}`
              : collectTarget?.kind === 'drink_collect'
                ? `Thu đơn nước — ${collectTarget.order.customer_name}`
                : collectTarget?.kind === 'drink_edit'
                  ? `Sửa PT đơn nước — ${collectTarget.order.customer_name}`
                  : ''
        }
        subtitle={
          collectTarget?.kind === 'entry_settle'
            ? collectTarget.drinksUnpaidVnd > 0
              ? `Gộp vé xé + ${formatVnd(collectTarget.drinksUnpaidVnd)} tiền nước chưa trả`
              : 'Xác nhận đã thu vé xé Social'
            : collectTarget?.kind === 'entry_edit'
              ? 'Cập nhật phương thức hoặc ghi chú thu ngân'
              : collectTarget?.kind === 'drink_collect' || collectTarget?.kind === 'drink_edit'
                ? `${collectTarget.order.delivery_location_label} • ${(collectTarget.order.items ?? []).map((i) => `${i.quantity}× ${i.item_name_snapshot}`).join(', ')}`
                : undefined
        }
        amountVnd={
          collectTarget?.kind === 'entry_settle' || collectTarget?.kind === 'entry_edit'
            ? collectTarget.amountVnd
            : collectTarget?.kind === 'drink_collect' || collectTarget?.kind === 'drink_edit'
              ? collectTarget.order.total_amount_vnd
              : 0
        }
        initialMethod={
          collectTarget?.kind === 'entry_edit'
            ? (collectTarget.entry.payment_method ?? 'bank_transfer')
            : collectTarget?.kind === 'drink_collect'
              ? collectTarget.order.payment_mode === 'cash_on_delivery'
                ? 'cash'
                : 'bank_transfer'
              : collectTarget?.kind === 'drink_edit'
                ? (collectTarget.order.payment_method ?? 'bank_transfer')
                : 'bank_transfer'
        }
        initialNote={
          collectTarget?.kind === 'entry_edit'
            ? (collectTarget.entry.payment_note ?? '')
            : collectTarget?.kind === 'drink_edit'
              ? (collectTarget.order.payment_note ?? '')
              : ''
        }
        mode={
          collectTarget?.kind === 'entry_edit' || collectTarget?.kind === 'drink_edit'
            ? 'edit'
            : 'collect'
        }
        busy={Boolean(busyKey)}
        activeRentals={
          collectTarget?.kind === 'entry_settle' ? collectActiveRentals : []
        }
        onSettleRental={
          collectTarget?.kind === 'entry_settle'
            ? async (rentals, method, note) => {
                for (const r of rentals) {
                  const { error } = await db.rpc('return_and_settle_venue_asset_rental', {
                    p_rental_id: r.id,
                    p_return_status: 'returned',
                    p_damage_fee_vnd: 0,
                    p_collect_payment: true,
                    p_payment_method: method,
                    p_payment_note: note || 'Thu hồi lúc chốt vé xé',
                    p_refund_deposit: r.deposit_amount_vnd > 0,
                    p_return_note: 'Thu hồi nhanh tại hộp thu tiền',
                  });
                  if (error) {
                    setNotice({ type: 'err', text: error.message });
                    return;
                  }
                }
                setCollectActiveRentals([]);
                await loadActiveRentalCounts();
                setNotice({
                  type: 'ok',
                  text: `Đã thu hồi & hoàn cọc ${rentals.length} thiết bị cho ${collectTarget.entry.display_name}!`,
                });
              }
            : undefined
        }
        onUndoUnpaid={
          collectTarget?.kind === 'entry_edit'
            ? async () => {
                setBusyKey(`entry:${collectTarget.entry.id}`);
                try {
                  const { error } = await db.rpc('update_social_entry_status', {
                    p_entry_id: collectTarget.entry.id,
                    p_payment_status: 'unpaid',
                  });
                  if (error) {
                    setNotice({ type: 'err', text: error.message });
                    return;
                  }
                  setCollectTarget(null);
                  await reloadSessionData();
                  setNotice({
                    type: 'ok',
                    text: `Đã đặt lại Chưa thu cho ${collectTarget.entry.display_name}.`,
                  });
                } finally {
                  setBusyKey(null);
                }
              }
            : collectTarget?.kind === 'drink_edit'
              ? async () => {
                  setBusyKey(`drink:${collectTarget.order.id}`);
                  try {
                    const { error } = await db.rpc('update_social_drink_order_status', {
                      p_order_id: collectTarget.order.id,
                      p_status: collectTarget.order.status,
                      p_payment_status: 'unpaid',
                    });
                    if (error) {
                      setNotice({ type: 'err', text: error.message });
                      return;
                    }
                    setCollectTarget(null);
                    await reloadSessionData();
                    setNotice({
                      type: 'ok',
                      text: `Đã đặt lại Chưa thu đơn của ${collectTarget.order.customer_name}.`,
                    });
                  } finally {
                    setBusyKey(null);
                  }
                }
              : null
        }
        onConfirm={async ({ paymentMethod, paymentNote }) => {
          if (!collectTarget) return;
          if (collectTarget.kind === 'entry_settle') {
            setBusyKey(`settle:${collectTarget.entry.id}`);
            try {
              const { error } = await db.rpc('settle_social_entry_combined_bill', {
                p_entry_id: collectTarget.entry.id,
                p_mark_entry_paid: true,
                p_mark_drinks_paid: true,
                p_payment_method: paymentMethod,
                p_payment_note: paymentNote || null,
              });
              if (error) {
                setNotice({ type: 'err', text: error.message });
                return;
              }
              setCollectTarget(null);
              await reloadSessionData();
              setNotice({
                type: 'ok',
                text: `Đã thu đủ ${formatVnd(collectTarget.amountVnd)} (${PAYMENT_METHOD_META[paymentMethod].label}) cho ${collectTarget.entry.display_name}!`,
              });
            } finally {
              setBusyKey(null);
            }
          } else if (collectTarget.kind === 'entry_edit') {
            setBusyKey(`edit:${collectTarget.entry.id}`);
            try {
              const { error } = await db.rpc('update_venue_transaction_payment', {
                p_club_id: clubId,
                p_source_type: 'social_ticket',
                p_record_id: collectTarget.entry.id,
                p_payment_method: paymentMethod,
                p_payment_note: paymentNote || null,
              });
              if (error) {
                setNotice({ type: 'err', text: error.message });
                return;
              }
              setCollectTarget(null);
              await reloadSessionData();
              setNotice({
                type: 'ok',
                text: `Đã cập nhật ${collectTarget.entry.display_name} → ${PAYMENT_METHOD_META[paymentMethod].label}!`,
              });
            } finally {
              setBusyKey(null);
            }
          } else if (collectTarget.kind === 'drink_collect') {
            setBusyKey(`drink:${collectTarget.order.id}`);
            try {
              const { error } = await db.rpc('update_social_drink_order_status', {
                p_order_id: collectTarget.order.id,
                p_status: collectTarget.order.status,
                p_payment_status: 'paid',
                p_payment_method: paymentMethod,
                p_payment_note: paymentNote || null,
              });
              if (error) {
                setNotice({ type: 'err', text: error.message });
                return;
              }
              setCollectTarget(null);
              await reloadSessionData();
              setNotice({
                type: 'ok',
                text: `Đã thu ${formatVnd(collectTarget.order.total_amount_vnd)} (${PAYMENT_METHOD_META[paymentMethod].label}) đơn của ${collectTarget.order.customer_name}!`,
              });
            } finally {
              setBusyKey(null);
            }
          } else if (collectTarget.kind === 'drink_edit') {
            setBusyKey(`drink:${collectTarget.order.id}`);
            try {
              const { error } = await db.rpc('update_venue_transaction_payment', {
                p_club_id: clubId,
                p_source_type: 'canteen_order',
                p_record_id: collectTarget.order.id,
                p_payment_method: paymentMethod,
                p_payment_note: paymentNote || null,
              });
              if (error) {
                setNotice({ type: 'err', text: error.message });
                return;
              }
              setCollectTarget(null);
              await reloadSessionData();
              setNotice({
                type: 'ok',
                text: `Đã cập nhật đơn ${collectTarget.order.customer_name} → ${PAYMENT_METHOD_META[paymentMethod].label}!`,
              });
            } finally {
              setBusyKey(null);
            }
          }
        }}
      />

      {/* Combined VietQR Modal */}
      {combinedQrTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/70 flex items-center justify-center p-4"
          onClick={() => setCombinedQrTarget(null)}
          role="dialog"
          aria-modal="true"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm bg-white rounded-3xl p-5 text-center space-y-3 shadow-2xl"
          >
            <h4 className="text-base font-extrabold text-[#0F3D2E]">
              VietQR gộp — {combinedQrTarget.name}
            </h4>
            <p className="text-xs text-slate-600 tabular-nums">
              Vé: {formatVnd(combinedQrTarget.sessionFeeUnpaid)} + Nước:{' '}
              {formatVnd(combinedQrTarget.drinksUnpaid)} ={' '}
              <strong className="text-[#0F3D2E]">
                {formatVnd(combinedQrTarget.totalUnpaid)}
              </strong>
            </p>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={
                buildVietQrUrl(
                  paymentChannel,
                  combinedQrTarget.totalUnpaid,
                  buildCombinedSocialVietQrMemo(
                    combinedQrTarget.name,
                    combinedQrTarget.sessionFeeUnpaid,
                    combinedQrTarget.drinksUnpaid,
                  ),
                ) ?? ''
              }
              alt="VietQR tổng hóa đơn"
              className="w-52 mx-auto rounded-xl border border-slate-200"
            />
            <button
              type="button"
              onClick={() => setCombinedQrTarget(null)}
              className="w-full min-h-[44px] rounded-xl bg-[#0F3D2E] text-white text-xs font-bold"
            >
              Đóng
            </button>
          </div>
        </div>
      )}

      {/* QR Modal */}
      {qrOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/70 flex items-center justify-center p-4"
          onClick={() => setQrOpen(false)}
          role="dialog"
          aria-modal="true"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm bg-white rounded-3xl p-5 text-center space-y-3 shadow-2xl"
          >
            <h4 className="text-base font-extrabold text-[#0F3D2E]">
              QR Check-in &amp; Đóng vé
            </h4>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={`https://api.qrserver.com/v1/create-qr-code/?size=220x220&data=${encodeURIComponent(publicUrl)}`}
              alt="QR Check-in ca xé vé"
              className="w-44 h-44 mx-auto rounded-xl border border-slate-200 p-1"
            />
            <p className="text-[11px] text-slate-500 break-all">{publicUrl}</p>
            {qrImgUrl && (
              <div className="pt-2 border-t border-slate-100">
                <p className="text-xs font-bold text-[#0F3D2E] mb-1.5">
                  VietQR đóng vé ({formatVnd(session.guest_fee)})
                </p>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={qrImgUrl}
                  alt="VietQR đóng vé"
                  className="w-44 mx-auto rounded-xl border border-slate-200"
                />
              </div>
            )}
            <button
              type="button"
              onClick={() => setQrOpen(false)}
              className="w-full min-h-[44px] rounded-xl bg-[#0F3D2E] text-white text-xs font-bold"
            >
              Đóng
            </button>
          </div>
        </div>
      )}
      {ratingEditTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
          onClick={() => setRatingEditTarget(null)}
          role="dialog"
          aria-modal="true"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xs rounded-3xl bg-white p-5 space-y-3.5 shadow-2xl"
          >
            <h4 className="text-sm font-extrabold text-[#0F3D2E]">
              Chỉnh điểm {RATING_SYSTEM_LABELS_VI[sessionRatingSystem]} — {ratingEditTarget.display_name}
            </h4>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  setRatingEditValue((prev) =>
                    String(Math.max(0, Math.round(((Number(prev) || 2.3) - 0.05) * 100) / 100)),
                  )
                }
                className="min-h-[44px] w-12 rounded-xl border border-slate-200 bg-slate-100 text-sm font-extrabold"
              >
                −.05
              </button>
              <input
                type="number"
                step="0.05"
                min="0"
                max="10"
                inputMode="decimal"
                value={ratingEditValue}
                onChange={(e) => setRatingEditValue(e.target.value)}
                className="min-h-[44px] flex-1 rounded-xl border border-slate-300 bg-slate-50 px-2 text-center text-base font-extrabold tabular-nums"
              />
              <button
                type="button"
                onClick={() =>
                  setRatingEditValue((prev) =>
                    String(Math.min(10, Math.round(((Number(prev) || 2.3) + 0.05) * 100) / 100)),
                  )
                }
                className="min-h-[44px] w-12 rounded-xl border border-slate-200 bg-slate-100 text-sm font-extrabold"
              >
                +.05
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {getPresetsForRatingSystem(sessionRatingSystem)
                .filter((p) => p.suggestedValue != null)
                .map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    onClick={() => setRatingEditValue(String(p.suggestedValue))}
                    className="min-h-[32px] rounded-full border border-slate-200 bg-slate-50 px-2.5 text-[11px] font-bold"
                  >
                    {p.suggestedValue}
                  </button>
                ))}
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setRatingEditTarget(null)}
                className="min-h-[42px] flex-1 rounded-xl border border-slate-200 text-xs font-bold text-slate-600"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={async () => {
                  const val = ratingEditValue.trim() === '' ? null : Number(ratingEditValue);
                  await db.rpc('update_social_entry_status', {
                    p_entry_id: ratingEditTarget.id,
                    p_rating_value: val,
                    p_rating_source: val === null ? 'unset' : 'host_assigned',
                  });
                  setRatingEditTarget(null);
                  await reloadSessionData();
                }}
                className="min-h-[42px] flex-1 rounded-xl bg-[#0F3D2E] text-xs font-extrabold text-white"
              >
                Lưu điểm
              </button>
            </div>
          </div>
        </div>
      )}

      {zaloSyncOpen && (
        <ZaloPollSyncSheet
          open={zaloSyncOpen}
          mode="sync"
          clubId={clubId}
          sessionId={session.id}
          sessionTitle={session.title}
          divisionMode={session.division_mode ?? 'paddle_tier'}
          ratingSystem={session.rating_system ?? 'pvna'}
          clubRoster={clubMembers.map((m) => ({
            userId: m.user_id,
            playerId: m.player_id,
            displayName: m.display_name,
            gender: m.gender,
            skillTier: m.skill_tier,
            pvnaRating: m.pvna_rating ?? null,
            pvnaVerified: m.pvna_verified ?? false,
            duprRating: m.dupr_rating ?? null,
          }))}
          existingEntries={entries.map((e) => ({
            id: e.id,
            user_id: e.user_id,
            player_id: e.player_id,
            display_name: e.display_name,
            zalo_display_name: e.zalo_display_name,
            checkin_status: e.checkin_status,
          }))}
          onClose={() => setZaloSyncOpen(false)}
          onSynced={async (res) => {
            setZaloSyncOpen(false);
            await reloadSessionData();
            setNotice({
              type: 'ok',
              text: `✓ Đã đồng bộ Poll Zalo: thêm mới ${res.insertedCount} người, giữ nguyên ${res.updatedExistingCount} người đã có${res.waitlistCount > 0 ? ` (${res.waitlistCount} danh sách chờ)` : ''}!`,
            });
          }}
        />
      )}
    </div>
  );
}
