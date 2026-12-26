'use client';

import { useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import {
  ArrowLeft,
  Ban,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Dices,
  Loader2,
  MapPin,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Trophy,
  Upload,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  checkSinglePairBlacklist,
  evaluatePartnerEligibility,
  getPartnerBlacklistStatusMap,
  getRequiredPartnerGender,
  isCategoryEligibleForPartnerFinder,
  normalizeVietnameseForMatch,
  parseDrawRules,
  type BlacklistPairEntry,
  type DrawRules,
  type PartnerEligibilityResult,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { resolveMediaUrl } from '@/lib/media/storage-adapter';
import {
  CATEGORY_TYPE_LABELS,
  FORMAT_LABELS,
  isClubVsClubBattleCategory,
  isTeamBattle4Category,
} from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { RegistrationPaymentCard } from '@/components/register/registration-payment-card';
import { VenueChangeBanner } from '@/components/tournaments/venue-change-banner';
import { TeamBattleSquadRegistrationForm } from '@/components/register/team-battle-squad-form';
import { ClubBattleLineupBuilder } from '@/components/tournaments/club-battle-lineup-builder';
const TournamentPartnerFinderSheet = dynamic(
  () =>
    import('@/components/tournaments/TournamentPartnerFinderSheet').then(
      (m) => m.TournamentPartnerFinderSheet,
    ),
  { ssr: false },
);
import {
  formatVietnameseDate,
  type TournamentPaymentConfig,
} from '@/lib/tournaments/payment-qr';
import {
  GUEST_PARTNER_SKILL_OPTIONS,
  findFuzzyClubDirectoryMatches,
  isFuzzyVietnameseNameMatch,
  resolveAutoGuestPartnerGender,
  validateGuestPartnerGender,
  type GuestPartnerSkillLevel,
  type PartnerGenderBinary,
} from '@/lib/tournaments/guest-partner';

interface RegisterTournament {
  id: string;
  name: string;
  slug: string;
  status: string;
  startDate: string;
  endDate: string | null;
  location: string;
  venueName?: string | null;
  venueMapsUrl?: string | null;
  venueChangedAt?: string | null;
  previousLocation?: string | null;
  venueChangeNote?: string | null;
  clubName: string;
  logoUrl?: string | null;
  clubLogoUrl?: string | null;
  canManageTournament?: boolean;
  paymentConfig?: TournamentPaymentConfig | null;
}

interface CategoryOption {
  id: string;
  name: string;
  type: string;
  format: string;
  draw_rules?: unknown;
  team_size?: number;
  team_battle_config?: unknown;
  club_battle_config?: unknown;
  pvna_rules?: unknown;
}

interface PublicClubPlayer {
  id: string;
  profile_id: string | null;
  name: string;
  gender: 'male' | 'female' | 'other' | null;
  avatar_url: string | null;
}

interface PublicActiveReg {
  id: string;
  player_id: string | null;
  player_name: string;
  partner_player_id: string | null;
  partner_name: string | null;
  pair_mode: 'pair' | 'solo_looking';
  fee_payment_scope: 'pair_combined' | 'individual';
  status: string;
}

interface PublicBlacklistRpcResponse {
  category_id: string;
  club_id: string | null;
  draw_rules: Record<string, unknown>;
  blacklist: Array<{
    id: string;
    player_a_id: string;
    player_a_name: string;
    player_b_id: string;
    player_b_name: string;
    source_season_label: string;
    source_season_order: number;
    source_rank: number;
    status: 'active' | 'waived' | 'expired';
  }>;
  players: PublicClubPlayer[];
  active_registrations?: PublicActiveReg[];
}

function rankLabel(rank: number): string {
  if (rank === 1) return 'Vô địch';
  if (rank === 2) return 'Á quân';
  if (rank === 3) return 'Hạng Ba';
  return `Top ${rank}`;
}

export function RegistrationForm({
  tournament,
  categories,
  initialLoggedIn = false,
}: {
  tournament: RegisterTournament;
  categories: CategoryOption[];
  initialLoggedIn?: boolean;
}) {
  const router = useRouter();
  const supabase = createClient();

  const [userId, setUserId] = useState<string | null>(null);
  const [categoryId, setCategoryId] = useState(categories[0]?.id ?? '');
  const [selectedPlayerId, setSelectedPlayerId] = useState<string>('');
  const [playerName, setPlayerName] = useState('');
  const [phone, setPhone] = useState('');
  const [gender, setGender] = useState<'' | 'male' | 'female' | 'other'>('');

  // Partner picker state (Club Directory tab + Guest Without PickGo App tab)
  const [partnerEntryMode, setPartnerEntryMode] = useState<'directory' | 'guest'>('directory');
  const [feePaymentScope, setFeePaymentScope] = useState<'pair_combined' | 'individual'>(
    'pair_combined',
  );
  const [partnerSearch, setPartnerSearch] = useState('');
  const [selectedPartnerId, setSelectedPartnerId] = useState<string>('');
  const [blockedAttempt, setBlockedAttempt] = useState<{
    partnerName: string;
    entry: BlacklistPairEntry;
  } | null>(null);
  const [partnerName, setPartnerName] = useState('');
  const [partnerFinderOpen, setPartnerFinderOpen] = useState(false);

  // Prefill partner from URL query params (?partnerName=...&partnerPlayerId=...)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const qName = params.get('partnerName')?.trim();
    const qId = params.get('partnerPlayerId')?.trim();
    if (qName) {
      setPartnerName((prev) => prev || qName);
      if (qId) {
        setSelectedPartnerId((prev) => prev || qId);
      } else {
        setPartnerEntryMode('guest');
        setGuestPartnerName((prev) => prev || qName);
      }
    }
  }, []);

  // Guest partner (without PickGo app) fields
  const [guestPartnerName, setGuestPartnerName] = useState('');
  const [guestPartnerGender, setGuestPartnerGender] = useState<'' | PartnerGenderBinary>('');
  const [guestPartnerPhone, setGuestPartnerPhone] = useState('');
  const [guestPartnerSkill, setGuestPartnerSkill] = useState<'' | GuestPartnerSkillLevel>('');

  const [notes, setNotes] = useState('');
  const [billFile, setBillFile] = useState<File | null>(null);

  // Blacklist, club roster & active registrations state
  const [blacklistExpanded, setBlacklistExpanded] = useState(false);
  const [blacklistEntries, setBlacklistEntries] = useState<BlacklistPairEntry[]>([]);
  const [clubPlayers, setClubPlayers] = useState<PublicClubPlayer[]>([]);
  const [activeRegs, setActiveRegs] = useState<PublicActiveReg[]>([]);
  const [rpcDrawRules, setRpcDrawRules] = useState<DrawRules | null>(null);
  const [refreshingDirectory, setRefreshingDirectory] = useState(false);
  const [disputing, setDisputing] = useState(false);
  const [disputeNotice, setDisputeNotice] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState('');
  const [failedLogoUrls, setFailedLogoUrls] = useState<string[]>([]);
  const [liveLocation, setLiveLocation] = useState<string>(
    (tournament.venueName?.trim() || tournament.location || '').trim(),
  );
  const [liveVenueMapsUrl, setLiveVenueMapsUrl] = useState<string | null>(
    tournament.venueMapsUrl ?? null,
  );
  const [liveVenueChangedAt, setLiveVenueChangedAt] = useState<string | null>(
    tournament.venueChangedAt ?? null,
  );
  const [livePreviousLocation, setLivePreviousLocation] = useState<string | null>(
    tournament.previousLocation ?? null,
  );
  const [liveVenueChangeNote, setLiveVenueChangeNote] = useState<string | null>(
    tournament.venueChangeNote ?? null,
  );

  useEffect(() => {
    const channel = supabase
      .channel(`register_tournament_venue_${tournament.id}`)
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'tournaments',
          filter: `id=eq.${tournament.id}`,
        },
        (payload) => {
          const row = payload.new as {
            location?: string | null;
            venue_name?: string | null;
            venue_maps_url?: string | null;
            venue_changed_at?: string | null;
            previous_location?: string | null;
            venue_change_note?: string | null;
          } | null;
          if (!row) return;
          const nextName = (row.venue_name?.trim() || row.location?.trim() || '').trim();
          if (nextName) setLiveLocation(nextName);
          if ('venue_maps_url' in row) setLiveVenueMapsUrl(row.venue_maps_url ?? null);
          if ('venue_changed_at' in row) setLiveVenueChangedAt(row.venue_changed_at ?? null);
          if ('previous_location' in row) setLivePreviousLocation(row.previous_location ?? null);
          if ('venue_change_note' in row) setLiveVenueChangeNote(row.venue_change_note ?? null);
        },
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [supabase, tournament.id]);

  const activeBannerLogoUrl = useMemo(() => {
    const candidates = [
      resolveMediaUrl(tournament.logoUrl),
      resolveMediaUrl(tournament.clubLogoUrl),
    ].filter((u): u is string => Boolean(u));
    return candidates.find((u) => !failedLogoUrls.includes(u)) ?? null;
  }, [failedLogoUrls, tournament.clubLogoUrl, tournament.logoUrl]);

  useEffect(() => {
    const prefillLoggedInUser = async () => {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) return;
      setUserId(user.id);

      const [{ data: prof }, { data: contact }] = await Promise.all([
        supabase
          .from('profiles')
          .select('display_name, name, gender')
          .eq('id', user.id)
          .maybeSingle(),
        supabase
          .from('profile_private_contacts')
          .select('phone_number')
          .eq('user_id', user.id)
          .maybeSingle(),
      ]);

      if (prof) {
        const defaultName = prof.display_name || prof.name;
        if (defaultName) setPlayerName((prev) => prev || defaultName);
        if (prof.gender === 'male' || prof.gender === 'female' || prof.gender === 'other') {
          setGender(prof.gender);
        }
      }
      if (contact?.phone_number) {
        setPhone((prev) => prev || contact.phone_number || '');
      }
    };
    void prefillLoggedInUser();
  }, [supabase]);

  // Fetch public zero-PII blacklist + club player list whenever category changes
  useEffect(() => {
    if (!categoryId) return;
    let active = true;
    const loadBlacklist = async () => {
      const { data } = await supabase.rpc('get_event_blacklist_public', {
        p_category_id: categoryId,
      });
      if (!active || !data) return;
      const payload = data as unknown as PublicBlacklistRpcResponse;
      setRpcDrawRules(parseDrawRules(payload.draw_rules));
      setClubPlayers(payload.players ?? []);
      setActiveRegs(payload.active_registrations ?? []);
      setBlacklistEntries(
        (payload.blacklist ?? []).map((b) => ({
          id: b.id,
          playerAId: b.player_a_id,
          playerAName: b.player_a_name,
          playerBId: b.player_b_id,
          playerBName: b.player_b_name,
          seasonLabel: b.source_season_label,
          seasonOrder: b.source_season_order,
          rank: b.source_rank,
          status: b.status,
        })),
      );
    };
    void loadBlacklist();
    return () => {
      active = false;
    };
  }, [categoryId, supabase]);

  const handleRefreshDirectory = async () => {
    if (!categoryId) return;
    setRefreshingDirectory(true);
    const { data } = await supabase.rpc('get_event_blacklist_public', {
      p_category_id: categoryId,
    });
    if (data) {
      const payload = data as unknown as PublicBlacklistRpcResponse;
      setRpcDrawRules(parseDrawRules(payload.draw_rules));
      setClubPlayers(payload.players ?? []);
      setActiveRegs(payload.active_registrations ?? []);
      setBlacklistEntries(
        (payload.blacklist ?? []).map((b) => ({
          id: b.id,
          playerAId: b.player_a_id,
          playerAName: b.player_a_name,
          playerBId: b.player_b_id,
          playerBName: b.player_b_name,
          seasonLabel: b.source_season_label,
          seasonOrder: b.source_season_order,
          rank: b.source_rank,
          status: b.status,
        })),
      );
    }
    setRefreshingDirectory(false);
  };

  // Auto-link logged-in user to club player_id when roster loads
  useEffect(() => {
    if (!userId || selectedPlayerId || clubPlayers.length === 0) return;
    const matched = clubPlayers.find((p) => p.profile_id === userId);
    if (matched) {
      setSelectedPlayerId(matched.id);
      setPlayerName((prev) => prev || matched.name);
      if (matched.gender === 'male' || matched.gender === 'female' || matched.gender === 'other') {
        setGender(matched.gender);
      }
    }
  }, [userId, clubPlayers, selectedPlayerId]);

  const selectedCategory = categories.find((c) => c.id === categoryId);
  const drawRules = useMemo(
    () =>
      rpcDrawRules ??
      parseDrawRules(
        selectedCategory?.draw_rules && typeof selectedCategory.draw_rules === 'object'
          ? (selectedCategory.draw_rules as Record<string, unknown>)
          : null,
      ),
    [rpcDrawRules, selectedCategory],
  );

  const isDoubles = selectedCategory
    ? ['mens_doubles', 'womens_doubles', 'mixed_doubles'].includes(selectedCategory.type)
    : false;

  const isRoundRobin = selectedCategory?.format === 'round_robin';
  const hasExplicitVariant = Boolean(
    rpcDrawRules ||
      (selectedCategory?.draw_rules &&
        typeof selectedCategory.draw_rules === 'object' &&
        'rr_variant' in (selectedCategory.draw_rules as Record<string, unknown>)),
  );

  const isRandomDrawOnly =
    isDoubles &&
    ((isRoundRobin && hasExplicitVariant && drawRules.rr_variant === 'random_partner') ||
      (drawRules.enforce_blacklist && drawRules.team_formation_mode === 'random_draw'));

  const showPartnerPicker = isDoubles && !isRandomDrawOnly;
  const showPartnerFinder =
    !isRandomDrawOnly &&
    isCategoryEligibleForPartnerFinder(
      selectedCategory
        ? {
            type: selectedCategory.type,
            format: selectedCategory.format,
            draw_rules: rpcDrawRules ?? selectedCategory.draw_rules,
          }
        : null,
    );
  const showBlacklistUI =
    drawRules.rr_variant === 'choose_partner_blacklist' || drawRules.enforce_blacklist;
  const activeBlacklistCount = useMemo(
    () => blacklistEntries.filter((e) => e.status === 'active').length,
    [blacklistEntries],
  );

  const scopeConfig = useMemo(
    () => ({
      mode: drawRules.blacklist_scope,
      lastN: drawRules.blacklist_last_n_seasons ?? undefined,
    }),
    [drawRules.blacklist_scope, drawRules.blacklist_last_n_seasons],
  );

  // Map of partnerId -> BlacklistPairEntry (active or waived) for current player
  const partnerStatusMap = useMemo(() => {
    if (!drawRules.enforce_blacklist || !selectedPlayerId) {
      return new Map<string, BlacklistPairEntry>();
    }
    return getPartnerBlacklistStatusMap(selectedPlayerId, blacklistEntries, scopeConfig);
  }, [drawRules.enforce_blacklist, selectedPlayerId, blacklistEntries, scopeConfig]);

  // Direct pair check for currently selected partner
  const selectedPairCheck = useMemo(() => {
    if (!drawRules.enforce_blacklist || !selectedPlayerId || !selectedPartnerId) {
      return { blocked: false, status: 'clear' as const };
    }
    return checkSinglePairBlacklist(
      selectedPlayerId,
      selectedPartnerId,
      blacklistEntries,
      scopeConfig,
    );
  }, [
    drawRules.enforce_blacklist,
    selectedPlayerId,
    selectedPartnerId,
    blacklistEntries,
    scopeConfig,
  ]);

  // Group blacklist by season (newest -> oldest) for collapsible drawer
  const blacklistBySeason = useMemo(() => {
    const groups = new Map<
      string,
      { label: string; order: number; items: BlacklistPairEntry[] }
    >();
    for (const entry of blacklistEntries) {
      const existing = groups.get(entry.seasonLabel);
      if (existing) {
        existing.items.push(entry);
      } else {
        groups.set(entry.seasonLabel, {
          label: entry.seasonLabel,
          order: entry.seasonOrder,
          items: [entry],
        });
      }
    }
    return Array.from(groups.values()).sort((a, b) => b.order - a.order);
  }, [blacklistEntries]);

  const isRegistrationOpen =
    tournament.status === 'registration' || tournament.status === 'draft';

  const isSubmitBlocked =
    partnerEntryMode === 'directory' &&
    Boolean(blockedAttempt || selectedPairCheck.blocked);

  const handleSelectSelfFromRoster = (pid: string) => {
    setSelectedPlayerId(pid);
    setBlockedAttempt(null);
    if (pid === selectedPartnerId) {
      setSelectedPartnerId('');
      setPartnerName('');
    }
    const found = clubPlayers.find((p) => p.id === pid);
    if (found) {
      setPlayerName(found.name);
      if (found.gender === 'male' || found.gender === 'female' || found.gender === 'other') {
        setGender(found.gender);
      } else {
        setGender('');
      }
    }
  };

  // Maps of active registrations for Partner Picker locking
  const { takenPartnerMap, myActivePairReg } = useMemo(() => {
    const taken = new Map<string, { regId: string; pairedWithName: string }>();
    let myPair: PublicActiveReg | null = null;

    for (const r of activeRegs) {
      if (r.player_id) {
        taken.set(r.player_id, {
          regId: r.id,
          pairedWithName: r.partner_name || 'đồng đội',
        });
      }
      if (r.partner_player_id) {
        taken.set(r.partner_player_id, {
          regId: r.id,
          pairedWithName: r.player_name,
        });
      }
      if (
        selectedPlayerId &&
        (r.player_id === selectedPlayerId || r.partner_player_id === selectedPlayerId)
      ) {
        myPair = r;
      }
    }
    return { takenPartnerMap: taken, myActivePairReg: myPair };
  }, [activeRegs, selectedPlayerId]);

  const categoryType = selectedCategory?.type ?? '';
  const requiresGenderedCategory = ['mixed_doubles', 'mens_doubles', 'womens_doubles'].includes(
    categoryType,
  );
  const effectiveSelfGender: 'male' | 'female' | null =
    gender === 'male' || gender === 'female' ? gender : null;
  const requiredPartnerGender = getRequiredPartnerGender(categoryType, effectiveSelfGender);
  const missingSelfGender = requiresGenderedCategory && !effectiveSelfGender;

  // Auto-sync guest partner gender when category or primary player's gender changes
  useEffect(() => {
    const autoGender = resolveAutoGuestPartnerGender(categoryType, effectiveSelfGender);
    if (autoGender) {
      setGuestPartnerGender(autoGender);
    } else if (categoryType === 'mixed_doubles' && !effectiveSelfGender) {
      setGuestPartnerGender('');
    }
  }, [categoryType, effectiveSelfGender]);

  const guestGenderValidation = useMemo(
    () => validateGuestPartnerGender(categoryType, effectiveSelfGender, guestPartnerGender),
    [categoryType, effectiveSelfGender, guestPartnerGender],
  );

  // Smart client-side duplicate suggestions from existing Club Directory
  const guestDuplicateSuggestions = useMemo(() => {
    if (partnerEntryMode !== 'guest' || guestPartnerName.trim().length < 2) {
      return [];
    }
    const matches = findFuzzyClubDirectoryMatches(guestPartnerName, clubPlayers, {
      excludePlayerId: selectedPlayerId || null,
      limit: 3,
    });
    return matches.map((partner) => ({
      partner,
      eligibility: evaluatePartnerEligibility(
        { id: selectedPlayerId || null, gender: effectiveSelfGender },
        { id: partner.id, gender: partner.gender },
        {
          categoryType,
          enforceBlacklist: showBlacklistUI,
          blacklist: blacklistEntries,
          scope: scopeConfig,
          takenPartnerMap,
        },
      ),
    }));
  }, [
    partnerEntryMode,
    guestPartnerName,
    clubPlayers,
    selectedPlayerId,
    effectiveSelfGender,
    categoryType,
    showBlacklistUI,
    blacklistEntries,
    scopeConfig,
    takenPartnerMap,
  ]);

  // Client-side preview of Blacklist Top 3 fuzzy match for guest partner
  const guestFuzzyBlacklistMatch = useMemo(() => {
    if (
      partnerEntryMode !== 'guest' ||
      !showBlacklistUI ||
      guestPartnerName.trim().length < 2
    ) {
      return null;
    }
    for (const entry of blacklistEntries) {
      if (entry.status !== 'active') continue;
      const selfMatchesA = selectedPlayerId
        ? entry.playerAId === selectedPlayerId
        : Boolean(playerName.trim()) &&
          isFuzzyVietnameseNameMatch(playerName, entry.playerAName);
      const selfMatchesB = selectedPlayerId
        ? entry.playerBId === selectedPlayerId
        : Boolean(playerName.trim()) &&
          isFuzzyVietnameseNameMatch(playerName, entry.playerBName);

      if (selfMatchesA && isFuzzyVietnameseNameMatch(guestPartnerName, entry.playerBName)) {
        return { matchedName: entry.playerBName, entry };
      }
      if (selfMatchesB && isFuzzyVietnameseNameMatch(guestPartnerName, entry.playerAName)) {
        return { matchedName: entry.playerAName, entry };
      }
    }
    return null;
  }, [
    partnerEntryMode,
    showBlacklistUI,
    guestPartnerName,
    blacklistEntries,
    selectedPlayerId,
    playerName,
  ]);

  const sortedPartners = useMemo(() => {
    const normQuery = normalizeVietnameseForMatch(partnerSearch);
    const evaluated: Array<{
      partner: PublicClubPlayer;
      eligibility: PartnerEligibilityResult;
    }> = [];

    for (const p of clubPlayers) {
      if (p.id === selectedPlayerId) continue;
      if (normQuery && !normalizeVietnameseForMatch(p.name).includes(normQuery)) {
        continue;
      }
      const eligibility = evaluatePartnerEligibility(
        { id: selectedPlayerId || null, gender: effectiveSelfGender },
        { id: p.id, gender: p.gender },
        {
          categoryType,
          enforceBlacklist: showBlacklistUI,
          blacklist: blacklistEntries,
          scope: scopeConfig,
          takenPartnerMap,
        },
      );
      if (eligibility.status === 'hidden_gender_mismatch') continue;
      evaluated.push({ partner: p, eligibility });
    }

    return evaluated.sort((a, b) => {
      const diff = a.eligibility.priority - b.eligibility.priority;
      return diff !== 0 ? diff : a.partner.name.localeCompare(b.partner.name, 'vi');
    });
  }, [
    clubPlayers,
    selectedPlayerId,
    partnerSearch,
    effectiveSelfGender,
    categoryType,
    showBlacklistUI,
    blacklistEntries,
    scopeConfig,
    takenPartnerMap,
  ]);

  const handleDisputeMyPair = async () => {
    if (!myActivePairReg) return;
    setDisputing(true);
    setDisputeNotice('');
    setError('');
    const { error: dispErr } = await supabase.rpc('partner_dispute_registration', {
      p_registration_id: myActivePairReg.id,
      p_reason: 'Partner báo không đúng / Tách cặp',
    });
    setDisputing(false);
    if (dispErr) {
      setError(`Không thể tách cặp: ${dispErr.message}`);
      return;
    }
    setDisputeNotice('Đã tách cặp thành công — cả 2 VĐV đã được mở khóa để đăng ký lại.');
    const { data } = await supabase.rpc('get_event_blacklist_public', {
      p_category_id: categoryId,
    });
    if (data) {
      const payload = data as unknown as PublicBlacklistRpcResponse;
      setActiveRegs(payload.active_registrations ?? []);
    }
  };

  const handlePickPartner = (partner: PublicClubPlayer) => {
    if (takenPartnerMap.has(partner.id)) {
      return;
    }
    const statusEntry = partnerStatusMap.get(partner.id);
    if (statusEntry && statusEntry.status === 'active') {
      setBlockedAttempt({ partnerName: partner.name, entry: statusEntry });
      setSelectedPartnerId('');
      setPartnerName('');
      return;
    }
    setBlockedAttempt(null);
    setSelectedPartnerId(partner.id);
    setPartnerName(partner.name);
  };

  const formatServerError = (rawMessage: string): string => {
    if (rawMessage.includes('PAIR_BLACKLISTED:')) {
      const parts = rawMessage.split('PAIR_BLACKLISTED:')[1]?.split(':') ?? [];
      const season = parts[0] || 'Mùa trước';
      const rk = Number(parts[1] || 3);
      return `Không thể đăng ký cặp này vì đã đạt ${rankLabel(rk)} (${season}) và đang nằm trong danh sách Blacklist Top 3. Vui lòng chọn đồng đội khác hoặc liên hệ BTC để miễn trừ.`;
    }
    if (rawMessage.includes('PARTNER_REQUIRED')) {
      return 'Nội dung này bắt buộc đăng ký đủ cặp. Vui lòng chọn đồng đội trước khi nộp đơn.';
    }
    if (rawMessage.includes('PARTNER_NOT_IN_CLUB_DIRECTORY')) {
      return 'Đồng đội được chọn không nằm trong danh bạ CLB tổ chức giải.';
    }
    if (rawMessage.includes('SELF_PARTNER_NOT_ALLOWED')) {
      return 'Bạn không thể chọn chính mình làm đồng đội.';
    }
    if (rawMessage.includes('GENDER_REQUIRED_SELF')) {
      return 'Vui lòng chọn giới tính (Nam hoặc Nữ) của bạn trước khi đăng ký nội dung này.';
    }
    if (
      rawMessage.includes('GENDER_MISMATCH_MIXED') ||
      rawMessage.includes('MIXED_DOUBLES_GENDER_MISMATCH')
    ) {
      return 'Nội dung Đôi Hỗn Hợp yêu cầu 1 Nam và 1 Nữ. Vui lòng chọn lại đồng đội khác giới.';
    }
    if (rawMessage.includes('GENDER_MISMATCH_MENS')) {
      return 'Nội dung Đôi Nam yêu cầu cả 2 VĐV là Nam.';
    }
    if (rawMessage.includes('GENDER_MISMATCH_WOMENS')) {
      return 'Nội dung Đôi Nữ yêu cầu cả 2 VĐV là Nữ.';
    }
    if (rawMessage.includes('PARTNER_ALREADY_TAKEN:')) {
      const parts = rawMessage.split('PARTNER_ALREADY_TAKEN:')[1]?.split(':') ?? [];
      return `${parts[0] || 'Đồng đội này'} đã được ghép cặp cùng ${parts[1] || 'người chơi khác'} trong nội dung này. Vui lòng chọn đồng đội khác.`;
    }
    if (rawMessage.includes('PLAYER_ALREADY_REGISTERED:')) {
      const pName = rawMessage.split('PLAYER_ALREADY_REGISTERED:')[1] || 'Bạn';
      return `${pName} đã có đơn đăng ký đang hoạt động trong nội dung này.`;
    }
    if (rawMessage.includes('TOURNAMENT_REGISTRATION_CLOSED')) {
      return 'Ban Tổ Chức đã khóa đăng ký thi đấu cho giải này.';
    }
    return `Đăng ký thất bại: ${rawMessage}`;
  };

  const hasValidGuestPartner =
    guestPartnerName.trim().length >= 2 &&
    !missingSelfGender &&
    guestGenderValidation.valid;

  const hasValidPartner =
    !showPartnerPicker ||
    (partnerEntryMode === 'guest'
      ? hasValidGuestPartner
      : Boolean(selectedPartnerId) && !selectedPairCheck.blocked);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (!playerName.trim()) {
      setError('Vui lòng nhập họ tên VĐV.');
      return;
    }
    if (isSubmitBlocked) {
      setError('Cặp VĐV đang nằm trong danh sách Blacklist Top 3, vui lòng chọn đồng đội khác.');
      return;
    }
    if (showPartnerPicker && partnerEntryMode === 'guest') {
      if (missingSelfGender) {
        setError('Vui lòng chọn giới tính của bạn ở phía trên trước khi đăng ký.');
        return;
      }
      if (guestPartnerName.trim().length < 2) {
        setError('Vui lòng nhập họ tên đồng đội.');
        return;
      }
      if (!guestGenderValidation.valid) {
        setError(
          guestGenderValidation.errorMessage ||
            'Vui lòng chọn giới tính đồng đội phù hợp với nội dung thi đấu.',
        );
        return;
      }
    } else if (showPartnerPicker && !hasValidPartner) {
      setError('Nội dung này bắt buộc đăng ký đủ cặp. Vui lòng chọn đồng đội trước khi nộp đơn.');
      return;
    }

    setSubmitting(true);
    let billImageUrl: string | null = null;

    if (billFile) {
      const ext = billFile.name.split('.').pop()?.toLowerCase() || 'jpg';
      const filePath = `${tournament.id}/${crypto.randomUUID()}.${ext}`;
      const { error: uploadErr } = await supabase.storage
        .from('registration-bills')
        .upload(filePath, billFile, { cacheControl: '31536000', upsert: false });

      if (uploadErr) {
        setError(`Lỗi tải ảnh bill: ${uploadErr.message}`);
        setSubmitting(false);
        return;
      }
      billImageUrl = filePath;
    }

    const isGuestSubmission = showPartnerPicker && partnerEntryMode === 'guest';
    const reviewFlag = isGuestSubmission
      ? guestFuzzyBlacklistMatch
        ? 'fuzzy_warning'
        : 'clear'
      : selectedPairCheck.status === 'waived'
        ? 'waived'
        : 'clear';

    const { error: insertErr } = await supabase.rpc(
      'register_event_entry_with_blacklist_check',
      {
        p_tournament_id: tournament.id,
        p_category_id: categoryId,
        p_player_id: selectedPlayerId || null,
        p_player_name: playerName.trim(),
        p_self_gender: effectiveSelfGender,
        p_phone: phone.trim() || null,
        p_pair_mode: 'pair',
        p_fee_payment_scope: showPartnerPicker ? feePaymentScope : 'individual',
        p_partner_player_id:
          showPartnerPicker && !isGuestSubmission && selectedPartnerId
            ? selectedPartnerId
            : null,
        p_partner_name: showPartnerPicker
          ? isGuestSubmission
            ? guestPartnerName.trim()
            : partnerName.trim() || null
          : null,
        p_partner_phone:
          isGuestSubmission && guestPartnerPhone.trim() ? guestPartnerPhone.trim() : null,
        p_partner_is_guest: isGuestSubmission,
        p_preferred_partner_name: isGuestSubmission ? guestPartnerName.trim() : null,
        p_preferred_partner_gender:
          isGuestSubmission && guestPartnerGender ? guestPartnerGender : null,
        p_preferred_partner_phone:
          isGuestSubmission && guestPartnerPhone.trim() ? guestPartnerPhone.trim() : null,
        p_preferred_partner_skill_level:
          isGuestSubmission && guestPartnerSkill ? guestPartnerSkill : null,
        p_blacklist_review_flag: reviewFlag,
        p_bill_image_url: billImageUrl,
        p_notes: notes.trim() || null,
      },
    );

    setSubmitting(false);
    if (insertErr) {
      setError(formatServerError(insertErr.message));
      return;
    }

    // Non-blocking background PVNA check (never delays registration confirmation)
    void fetch('/api/registrations/pvna-auto-check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        tournamentId: tournament.id,
        categoryId,
        playerName: playerName.trim(),
      }),
      keepalive: true,
    }).catch(() => {});

    setSubmitted(true);
  };

  const isLoggedIn = Boolean(userId) || initialLoggedIn;
  const exitHref = isLoggedIn ? '/tournaments' : `/live/${tournament.slug}`;

  const handleBack = () => {
    if (typeof window !== 'undefined' && window.history.length > 1) {
      router.back();
      return;
    }
    router.push(exitHref);
  };

  const handleClose = () => {
    router.push(exitHref);
  };

  const stickyHeader = (
    <header
      data-testid="register-sticky-header"
      className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-slate-100 pt-[max(0.5rem,env(safe-area-inset-top))] px-3"
    >
      <div className="max-w-xl mx-auto h-[52px] flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={handleBack}
          aria-label="Quay lại"
          data-testid="register-back-btn"
          className="min-w-[44px] min-h-[44px] rounded-full hover:bg-slate-100 flex items-center justify-center text-slate-700 transition-colors shrink-0"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>

        <h1 className="text-[16px] font-bold text-[#0F172A] truncate text-center">
          Đăng ký thi đấu
        </h1>

        <button
          type="button"
          onClick={handleClose}
          aria-label="Đóng phiếu đăng ký"
          data-testid="register-close-btn"
          className="min-w-[44px] min-h-[44px] rounded-full hover:bg-slate-100 flex items-center justify-center text-slate-700 transition-colors shrink-0"
        >
          <X className="w-5 h-5" />
        </button>
      </div>
    </header>
  );

  if (submitted) {
    return (
      <div className="min-h-screen bg-[#F8F9FA] pb-[calc(6rem+env(safe-area-inset-bottom))]">
        {stickyHeader}
        <div className="flex items-center justify-center p-4 pt-8">
          <Card
            data-testid="register-success-card"
            className="max-w-md w-full text-center border-slate-200 shadow-sm"
          >
            <CardContent className="py-10 space-y-4">
              <CheckCircle2 className="w-14 h-14 text-[#0F3D2E] mx-auto" />
              <h2 className="text-xl font-bold text-gray-900">Đăng ký thành công!</h2>
              <p className="text-sm text-gray-600">
                Đơn đăng ký của bạn cho giải <strong>{tournament.name}</strong> đã được gửi tới Ban Tổ Chức.
                BTC sẽ kiểm tra và duyệt danh sách thi đấu sớm nhất.
              </p>
              <Button
                variant="outline"
                onClick={() => {
                  setSubmitted(false);
                  setSelectedPartnerId('');
                  setPartnerName('');
                  setPartnerSearch('');
                  setGuestPartnerName('');
                  setGuestPartnerPhone('');
                  setGuestPartnerSkill('');
                  setBlockedAttempt(null);
                  setBillFile(null);
                  setNotes('');
                }}
              >
                Đăng ký thêm VĐV / nội dung khác
              </Button>
            </CardContent>
          </Card>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F8F9FA] pb-[calc(9.5rem+env(safe-area-inset-bottom))]">
      {stickyHeader}
      <div className="max-w-xl mx-auto space-y-4 pt-4 px-3 sm:px-4">
        {/* Banner giải đấu — Nordic Sporty Christmas */}
        <Card className="border-slate-200 shadow-xs overflow-hidden">
          <CardHeader className="bg-gradient-to-r from-[#0F3D2E] to-[#165B43] text-white">
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-2xl overflow-hidden bg-white/10 border border-[#C9A227]/40 text-[#C9A227] flex items-center justify-center shrink-0">
                {activeBannerLogoUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={activeBannerLogoUrl}
                    alt={tournament.name}
                    data-testid="register-tournament-logo"
                    onError={() =>
                      setFailedLogoUrls((prev) =>
                        prev.includes(activeBannerLogoUrl)
                          ? prev
                          : [...prev, activeBannerLogoUrl],
                      )
                    }
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <Trophy className="w-6 h-6" data-testid="register-tournament-logo-fallback" />
                )}
              </div>
              <div className="min-w-0">
                <p className="text-xs font-semibold text-[#C9A227] uppercase tracking-wider truncate">
                  {tournament.clubName}
                </p>
                <CardTitle className="text-lg sm:text-xl text-white leading-snug">
                  {tournament.name}
                </CardTitle>
              </div>
            </div>
            <CardDescription className="pt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs sm:text-sm text-emerald-100">
              <span className="inline-flex items-center gap-1.5">
                <Calendar className="w-4 h-4 text-[#C9A227]" />
                {formatVietnameseDate(tournament.startDate)}
                {tournament.endDate ? ` → ${formatVietnameseDate(tournament.endDate)}` : ''}
              </span>
              {liveLocation && (
                <span className="inline-flex items-center gap-1.5">
                  <MapPin className="w-4 h-4 text-[#C9A227]" />
                  {liveLocation}
                </span>
              )}
            </CardDescription>
          </CardHeader>
        </Card>

        <VenueChangeBanner
          venueName={liveLocation}
          previousLocation={livePreviousLocation}
          venueMapsUrl={liveVenueMapsUrl}
          venueChangeNote={liveVenueChangeNote}
          venueChangedAt={liveVenueChangedAt}
        />

        {!isRegistrationOpen ? (
          <Card className="border-amber-200 bg-amber-50/40">
            <CardContent className="py-8 text-center space-y-1.5">
              <p className="text-base font-bold text-slate-900">
                {tournament.status === 'registration_closed'
                  ? '🔒 Đã khóa đăng ký thi đấu'
                  : 'Cổng đăng ký đã đóng'}
              </p>
              <p className="text-sm text-slate-600">
                {tournament.status === 'registration_closed'
                  ? 'Ban Tổ Chức đã khóa danh sách đăng ký cho giải đấu này. Vui lòng liên hệ BTC nếu cần hỗ trợ.'
                  : 'Cổng đăng ký cho giải đấu này hiện đã đóng. Vui lòng liên hệ Ban Tổ Chức nếu cần hỗ trợ.'}
              </p>
            </CardContent>
          </Card>
        ) : isClubVsClubBattleCategory(selectedCategory) && selectedCategory ? (
          <Card className="border-slate-200 shadow-xs">
            <CardHeader className="pb-3">
              <CardTitle className="text-base sm:text-lg text-[#0F3D2E]">
                ⚔️ Đăng ký Đội hình Giao lưu 2 CLB + Team Battle
              </CardTitle>
              <CardDescription className="text-xs sm:text-sm">
                Đội trưởng CLB thêm danh sách VĐV và gán đủ 11 suất Phần 1 (mỗi VĐV tối đa 2 nội dung).
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {categories.length > 1 && (
                <div className="space-y-2">
                  <Label htmlFor="reg-category-cb">Nội dung thi đấu *</Label>
                  <select
                    id="reg-category-cb"
                    value={categoryId}
                    onChange={(e) => setCategoryId(e.target.value)}
                    className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3.5 text-base font-medium text-slate-900"
                  >
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <ClubBattleLineupBuilder
                eventId={selectedCategory.id}
                clubBattleConfig={
                  selectedCategory.club_battle_config ??
                  selectedCategory.team_battle_config
                }
              />
            </CardContent>
          </Card>
        ) : isTeamBattle4Category(selectedCategory) && selectedCategory ? (
          <Card className="border-slate-200 shadow-xs">
            <CardHeader className="pb-3">
              <CardTitle className="text-base sm:text-lg text-[#0F3D2E]">
                ⚔️ Phiếu đăng ký Đội hình Team Battle 4 VĐV
              </CardTitle>
              <CardDescription className="text-xs sm:text-sm">
                Đội trưởng điền tên đội, đủ 4 VĐV (2 Nam – 2 Nữ) và đính kèm 1 ảnh chuyển khoản lệ phí chung.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {categories.length > 1 && (
                <div className="space-y-2">
                  <Label htmlFor="reg-category-tb">Nội dung thi đấu *</Label>
                  <select
                    id="reg-category-tb"
                    value={categoryId}
                    onChange={(e) => setCategoryId(e.target.value)}
                    className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3.5 text-base font-medium text-slate-900"
                  >
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({CATEGORY_TYPE_LABELS[c.type] ?? c.type} –{' '}
                        {FORMAT_LABELS[c.format] ?? c.format})
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <TeamBattleSquadRegistrationForm
                tournament={tournament}
                category={{
                  id: selectedCategory.id,
                  name: selectedCategory.name,
                  team_battle_config: selectedCategory.team_battle_config,
                }}
              />
            </CardContent>
          </Card>
        ) : (
          <Card className="border-slate-200 shadow-xs">
            <CardHeader className="pb-3">
              <CardTitle className="text-base sm:text-lg text-[#0F3D2E]">
                Phiếu đăng ký thi đấu
              </CardTitle>
              <CardDescription className="text-xs sm:text-sm">
                Điền đầy đủ thông tin VĐV và đính kèm ảnh chuyển khoản lệ phí (nếu có).
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleSubmit} className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="reg-category">Nội dung thi đấu *</Label>
                  <select
                    id="reg-category"
                    value={categoryId}
                    onChange={(e) => {
                      setCategoryId(e.target.value);
                      setSelectedPartnerId('');
                      setPartnerName('');
                      setBlockedAttempt(null);
                    }}
                    className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-base"
                    disabled={submitting}
                  >
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({CATEGORY_TYPE_LABELS[c.type] ?? c.type} –{' '}
                        {FORMAT_LABELS[c.format] ?? c.format})
                      </option>
                    ))}
                  </select>
                </div>

                {/* Thanh xem luật Blacklist thu gọn mặc định */}
                {showBlacklistUI && (
                  <div className="rounded-xl border border-amber-200 bg-white overflow-hidden">
                    <button
                      type="button"
                      onClick={() => setBlacklistExpanded((prev) => !prev)}
                      className="w-full min-h-[52px] px-3 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-amber-50/50 transition-colors"
                    >
                      <span className="text-xs sm:text-sm font-semibold text-[#0F3D2E] flex items-center gap-1.5 min-w-0">
                        <span className="shrink-0">🚫</span>
                        <span className="truncate">
                          Blacklist Top {drawRules.blacklist_top_n} ({activeBlacklistCount} cặp)
                        </span>
                      </span>
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#C9A227] shrink-0">
                        {blacklistExpanded ? 'Thu gọn' : 'Xem'}
                        {blacklistExpanded ? (
                          <ChevronUp className="w-4 h-4" />
                        ) : (
                          <ChevronDown className="w-4 h-4" />
                        )}
                      </span>
                    </button>

                    {blacklistExpanded && (
                      <div className="border-t border-amber-100 px-3.5 py-3 bg-[#FFFDF7] space-y-3 max-h-72 overflow-y-auto">
                        {blacklistBySeason.length === 0 ? (
                          <p className="text-xs text-slate-500">
                            Chưa có cặp nào trong danh sách Blacklist của chuỗi giải này.
                          </p>
                        ) : (
                          blacklistBySeason.map((group) => (
                            <div key={group.label} className="space-y-1.5">
                              <p className="text-[11px] font-bold uppercase tracking-wider text-[#0F3D2E]">
                                {group.label}
                              </p>
                              <div className="flex flex-wrap gap-1.5">
                                {group.items.map((item) => (
                                  <span
                                    key={item.id ?? `${item.playerAId}-${item.playerBId}`}
                                    className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium border ${
                                      item.status === 'waived'
                                        ? 'bg-emerald-50 border-emerald-200 text-emerald-800 line-through'
                                        : 'bg-red-50 border-red-200 text-red-800'
                                    }`}
                                  >
                                    <span>
                                      {item.playerAName} – {item.playerBName}
                                    </span>
                                    <span className="text-[10px] opacity-75">
                                      ({item.status === 'waived' ? 'Miễn trừ' : rankLabel(item.rank)})
                                    </span>
                                  </span>
                                ))}
                              </div>
                            </div>
                          ))
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* Chọn hồ sơ VĐV CLB (nếu CLB có danh bạ) */}
                {clubPlayers.length > 0 && (showBlacklistUI || showPartnerPicker) && (
                  <div className="space-y-1.5">
                    <Label htmlFor="self-roster-select" className="text-xs font-semibold text-[#0F3D2E]">
                      Chọn tên bạn trong danh bạ CLB {showBlacklistUI ? '(đối chiếu Blacklist tự động)' : ''}
                    </Label>
                    <select
                      id="self-roster-select"
                      value={selectedPlayerId}
                      onChange={(e) => handleSelectSelfFromRoster(e.target.value)}
                      className="min-h-[44px] w-full rounded-xl border border-emerald-200 bg-emerald-50/40 px-3 text-base"
                      disabled={submitting}
                    >
                      <option value="">-- Chọn VĐV CLB (hoặc nhập tay bên dưới) --</option>
                      {clubPlayers.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                          {p.gender === 'male' ? ' (Nam)' : p.gender === 'female' ? ' (Nữ)' : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="player-name">Họ tên VĐV *</Label>
                    <Input
                      id="player-name"
                      value={playerName}
                      onChange={(e) => setPlayerName(e.target.value)}
                      placeholder="Nguyễn Văn A"
                      required
                      disabled={submitting}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="player-phone">Số điện thoại</Label>
                    <Input
                      id="player-phone"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="0901234567"
                      disabled={submitting}
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="player-gender">Giới tính *</Label>
                  {missingSelfGender ? (
                    <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 space-y-2">
                      <p className="text-xs font-semibold text-amber-950">
                        Giới tính của bạn (chọn nhanh để lọc đồng đội phù hợp):
                      </p>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setGender('male');
                            setSelectedPartnerId('');
                            setPartnerName('');
                            setBlockedAttempt(null);
                          }}
                          className="min-h-[44px] rounded-xl border-2 border-emerald-200 bg-white hover:border-[#0F3D2E] text-sm font-bold text-[#0F3D2E] transition-colors"
                        >
                          👨 Nam
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setGender('female');
                            setSelectedPartnerId('');
                            setPartnerName('');
                            setBlockedAttempt(null);
                          }}
                          className="min-h-[44px] rounded-xl border-2 border-emerald-200 bg-white hover:border-[#0F3D2E] text-sm font-bold text-[#0F3D2E] transition-colors"
                        >
                          👩 Nữ
                        </button>
                      </div>
                    </div>
                  ) : (
                      <select
                        id="player-gender"
                        value={gender}
                        onChange={(e) => {
                          setGender(e.target.value as '' | 'male' | 'female');
                          setSelectedPartnerId('');
                          setPartnerName('');
                          setBlockedAttempt(null);
                        }}
                        className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-base"
                        disabled={submitting}
                      >
                      <option value="">-- Chọn giới tính --</option>
                      <option value="male">Nam</option>
                      <option value="female">Nữ</option>
                    </select>
                  )}
                </div>

                {/* Chế độ Random Partner: Ẩn ô chọn đồng đội */}
                {isRandomDrawOnly && (
                  <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs sm:text-sm text-[#0F3D2E] flex items-start gap-2.5">
                    <Dices className="w-5 h-5 text-[#0F3D2E] shrink-0 mt-0.5" />
                    <p>
                      <strong>Hình thức Random Partner:</strong> Bạn chỉ cần đăng ký cá nhân, BTC sẽ quay ghép cặp trước giờ đấu
                      {drawRules.enforce_blacklist
                        ? ` (có áp dụng Blacklist Top ${drawRules.blacklist_top_n} xuyên mùa).`
                        : '.'}
                    </p>
                  </div>
                )}

                {/* Thông báo nếu VĐV hiện tại đã được ghép cặp trong nội dung ghép cặp cố định (kèm nút Tách cặp) */}
                {!isRandomDrawOnly &&
                  showPartnerPicker &&
                  myActivePairReg &&
                  (myActivePairReg.partner_player_id || myActivePairReg.partner_name) && (
                    <div
                      data-testid="existing-pair-banner"
                      className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 text-xs sm:text-sm text-amber-950 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                    >
                      <p>
                        <strong>
                          {myActivePairReg.player_id === selectedPlayerId
                            ? myActivePairReg.partner_name || 'Thành viên CLB'
                            : myActivePairReg.player_name || 'Thành viên CLB'}
                        </strong>{' '}
                        đã đăng ký ghép cặp cùng bạn ở giải này.
                      </p>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={disputing}
                        onClick={handleDisputeMyPair}
                        className="min-h-[44px] text-xs border-[#C81E3A]/30 text-[#C81E3A] hover:bg-[#C81E3A]/10 shrink-0"
                      >
                        {disputing && <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" />}
                        Không phải cặp của tôi / Hủy ghép
                      </Button>
                    </div>
                  )}

                {disputeNotice && (
                  <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs">
                    {disputeNotice}
                  </div>
                )}

                {/* Chế độ Self-Register / Hybrid: Partner Picker (Trong danh bạ CLB | Chưa có app PickGo) */}
                {showPartnerFinder && selectedCategory && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#C9A227]/45 bg-[#FEF3C7]/45 px-3.5 py-2.5">
                    <div className="min-w-0">
                      <p className="text-xs font-extrabold text-[#0F3D2E]">
                        🤝 Chưa có đồng đội đánh cùng?
                      </p>
                      <p className="text-[11px] text-slate-700">
                        Mở bảng tìm Partner cùng trình &amp; tự điền vào phiếu khi chốt cặp.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setPartnerFinderOpen(true)}
                      className="inline-flex min-h-[42px] shrink-0 items-center justify-center rounded-xl bg-[#0F3D2E] px-3.5 text-xs font-extrabold text-white hover:bg-[#165B43]"
                    >
                      Tìm Partner ngay
                    </button>
                  </div>
                )}

                {showPartnerPicker && (
                  <div
                    data-testid="partner-picker-section"
                    className="p-3.5 sm:p-4 rounded-xl bg-white border border-emerald-200 space-y-3.5 shadow-2xs"
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="text-xs font-bold text-[#0F3D2E] uppercase tracking-wide">
                          Chọn đồng đội *
                        </p>
                        {requiredPartnerGender && (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-emerald-100 text-[#0F3D2E] text-[11px] font-bold">
                            {partnerEntryMode === 'guest'
                              ? `Yêu cầu: ${requiredPartnerGender === 'female' ? 'Nữ' : 'Nam'}`
                              : `Đang lọc: VĐV ${requiredPartnerGender === 'female' ? 'Nữ' : 'Nam'}`}
                          </span>
                        )}
                      </div>
                      {partnerEntryMode === 'directory' && (
                        <button
                          type="button"
                          onClick={handleRefreshDirectory}
                          disabled={refreshingDirectory || submitting}
                          className="inline-flex min-h-[40px] items-center gap-1.5 px-3 py-1.5 rounded-xl border border-emerald-200 bg-emerald-50/60 hover:bg-emerald-100 text-xs font-semibold text-[#0F3D2E] transition-colors shrink-0"
                        >
                          <RefreshCw
                            className={`w-3.5 h-3.5 ${refreshingDirectory ? 'animate-spin' : ''}`}
                          />
                          Tải lại ({sortedPartners.length})
                        </button>
                      )}
                    </div>

                    {/* Segmented Tabs: Trong danh bạ CLB | Chưa có app PickGo */}
                    <div
                      role="tablist"
                      aria-label="Chế độ chọn đồng đội"
                      className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-100 border border-slate-200"
                    >
                      <button
                        type="button"
                        role="tab"
                        aria-selected={partnerEntryMode === 'directory'}
                        data-testid="partner-mode-tab-directory"
                        onClick={() => {
                          setPartnerEntryMode('directory');
                          setError('');
                        }}
                        disabled={submitting}
                        className={`min-h-[44px] px-2.5 py-2 rounded-lg text-xs sm:text-sm font-bold flex items-center justify-center gap-1.5 transition-all ${
                          partnerEntryMode === 'directory'
                            ? 'bg-[#0F3D2E] text-white shadow-xs'
                            : 'text-slate-700 hover:bg-white/70'
                        }`}
                      >
                        <Users className="w-4 h-4 shrink-0" />
                        <span className="truncate">
                          Trong danh bạ CLB ({clubPlayers.length})
                        </span>
                      </button>

                      <button
                        type="button"
                        role="tab"
                        aria-selected={partnerEntryMode === 'guest'}
                        data-testid="partner-mode-tab-guest"
                        onClick={() => {
                          setPartnerEntryMode('guest');
                          setSelectedPartnerId('');
                          setPartnerName('');
                          setBlockedAttempt(null);
                          setError('');
                        }}
                        disabled={submitting}
                        className={`min-h-[44px] px-2.5 py-2 rounded-lg text-xs sm:text-sm font-bold flex items-center justify-center gap-1.5 transition-all ${
                          partnerEntryMode === 'guest'
                            ? 'bg-[#0F3D2E] text-white shadow-xs'
                            : 'text-slate-700 hover:bg-white/70'
                        }`}
                      >
                        <UserPlus className="w-4 h-4 shrink-0 text-[#C9A227]" />
                        <span className="truncate">Chưa có app PickGo</span>
                      </button>
                    </div>

                    {partnerEntryMode === 'directory' ? (
                      <>
                        {/* Tìm kiếm nhanh không dấu tiếng Việt */}
                        <div className="relative">
                          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <Input
                            value={partnerSearch}
                            onChange={(e) => setPartnerSearch(e.target.value)}
                            placeholder="Tìm nhanh tên đồng đội (hỗ trợ gõ không dấu)..."
                            className="pl-9 min-h-[44px] text-base bg-slate-50/70"
                            disabled={submitting}
                          />
                        </div>

                        <div className="space-y-2">
                          <div className="max-h-56 overflow-y-auto divide-y divide-slate-100 rounded-lg border border-slate-200 bg-slate-50/40">
                            {sortedPartners.length === 0 ? (
                              <div className="p-4 text-center space-y-2.5">
                                <p className="text-xs text-slate-600">
                                  {clubPlayers.length === 0
                                    ? 'Danh bạ CLB hiện đang trống (0 VĐV).'
                                    : 'Không tìm thấy VĐV phù hợp trong danh bạ CLB.'}
                                </p>
                                <button
                                  type="button"
                                  data-testid="switch-to-guest-partner-cta"
                                  onClick={() => {
                                    setPartnerEntryMode('guest');
                                    if (partnerSearch.trim() && !guestPartnerName.trim()) {
                                      setGuestPartnerName(partnerSearch.trim());
                                    }
                                    setSelectedPartnerId('');
                                    setPartnerName('');
                                    setBlockedAttempt(null);
                                  }}
                                  className="inline-flex min-h-[44px] items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-xs font-bold shadow-2xs transition-colors"
                                >
                                  <UserPlus className="w-4 h-4 text-[#C9A227]" />
                                  <span>Nhập đồng đội chưa có app PickGo</span>
                                </button>
                              </div>
                            ) : (
                              sortedPartners.map(({ partner, eligibility }) => {
                                const isTaken = eligibility.status === 'blocked_already_paired';
                                const isBlocked = eligibility.status === 'blocked_blacklist';
                                const isNeedsVerify = eligibility.status === 'needs_gender_verify';
                                const isWaived = Boolean(eligibility.wasWaived);
                                const isSelected = selectedPartnerId === partner.id;
                                const blEntry = eligibility.blacklistEntry;

                                return (
                                  <button
                                    key={partner.id}
                                    type="button"
                                    disabled={isTaken}
                                    aria-disabled={isTaken || isBlocked}
                                    data-disabled={isTaken || isBlocked ? 'true' : undefined}
                                    onClick={() => handlePickPartner(partner)}
                                    className={`w-full min-h-[44px] px-3 py-2 flex items-center justify-between gap-2 text-left text-sm transition-colors ${
                                      isTaken
                                        ? 'bg-slate-100/80 text-slate-400 cursor-not-allowed'
                                        : isBlocked
                                          ? 'bg-red-50/40 text-slate-400 cursor-not-allowed'
                                          : isNeedsVerify
                                            ? 'bg-slate-50/70 text-slate-500 hover:bg-slate-100'
                                            : isSelected
                                              ? 'bg-emerald-50 text-[#0F3D2E] font-semibold'
                                              : 'bg-white hover:bg-slate-50 text-slate-800'
                                    }`}
                                  >
                                    <span className="truncate">
                                      {partner.name}
                                      {partner.gender === 'male'
                                        ? ' · Nam'
                                        : partner.gender === 'female'
                                          ? ' · Nữ'
                                          : ''}
                                    </span>
                                    {isTaken && (
                                      <span className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-200 text-slate-600 text-[11px] font-semibold">
                                        🔒 Đã ghép với {eligibility.pairedWithName}
                                      </span>
                                    )}
                                    {isBlocked && blEntry && (
                                      <span className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-100 text-red-700 text-[11px] font-semibold">
                                        🚫 {rankLabel(blEntry.rank)} {blEntry.seasonLabel}
                                      </span>
                                    )}
                                    {isNeedsVerify && !isSelected && (
                                      <span className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[11px] font-semibold">
                                        ⚠️ Chưa rõ giới tính
                                      </span>
                                    )}
                                    {isWaived && !isSelected && !isTaken && !isBlocked && (
                                      <span className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[11px] font-semibold">
                                        <ShieldCheck className="w-3 h-3" />
                                        Đã được BTC miễn trừ
                                      </span>
                                    )}
                                    {!isBlocked && !isTaken && isSelected && (
                                      <span className="shrink-0 text-xs font-bold text-[#0F3D2E]">
                                        ✓ Đã chọn
                                      </span>
                                    )}
                                  </button>
                                );
                              })
                            )}
                          </div>

                          <p className="text-[11px] text-slate-500 leading-relaxed">
                            Không thấy đồng đội trong danh bạ? Chuyển sang tab{' '}
                            <button
                              type="button"
                              onClick={() => {
                                setPartnerEntryMode('guest');
                                setSelectedPartnerId('');
                                setPartnerName('');
                                setBlockedAttempt(null);
                              }}
                              className="font-bold text-[#0F3D2E] underline underline-offset-2"
                            >
                              Chưa có app PickGo
                            </button>{' '}
                            để nhập tên đăng ký ngay.
                          </p>

                          {blockedAttempt && (
                            <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-800 text-xs sm:text-sm space-y-1">
                              <p className="font-bold flex items-center gap-1.5">
                                <Ban className="w-4 h-4 shrink-0" />
                                Không thể đăng ký cùng {blockedAttempt.partnerName}
                              </p>
                              <p>
                                Cặp đôi của bạn đã đạt{' '}
                                <strong>
                                  {rankLabel(blockedAttempt.entry.rank)}{' '}
                                  {blockedAttempt.entry.seasonLabel}
                                </strong>{' '}
                                và nằm trong Blacklist Top {drawRules.blacklist_top_n}. Vui lòng
                                chọn đồng đội khác hoặc liên hệ BTC nếu cần miễn trừ.
                              </p>
                            </div>
                          )}
                        </div>
                      </>
                    ) : (
                      /* Form mini: Đồng đội chưa có app PickGo */
                      <div
                        data-testid="guest-partner-mini-form"
                        className="space-y-3.5 rounded-xl border border-emerald-200/90 bg-emerald-50/35 p-3 sm:p-3.5"
                      >
                        <div className="space-y-1.5">
                          <Label
                            htmlFor="guest-partner-name"
                            className="text-xs font-bold text-[#0F3D2E]"
                          >
                            Họ tên đồng đội *
                          </Label>
                          <Input
                            id="guest-partner-name"
                            data-testid="guest-partner-name-input"
                            value={guestPartnerName}
                            onChange={(e) => setGuestPartnerName(e.target.value)}
                            placeholder="VD: Trần Thị Minh Anh"
                            className="min-h-[44px] text-base bg-white"
                            disabled={submitting}
                          />

                          {/* Cảnh báo gợi ý chống trùng thông minh với danh bạ CLB */}
                          {guestDuplicateSuggestions.length > 0 && (
                            <div
                              data-testid="guest-partner-duplicate-suggestions"
                              className="space-y-1.5 pt-1"
                            >
                              {guestDuplicateSuggestions.map(({ partner, eligibility }) => {
                                const isBlocked = eligibility.status === 'blocked_blacklist';
                                const isTaken = eligibility.status === 'blocked_already_paired';
                                const isGenderMismatch =
                                  eligibility.status === 'hidden_gender_mismatch';

                                if (isBlocked || isTaken || isGenderMismatch) {
                                  return (
                                    <div
                                      key={partner.id}
                                      className="px-3 py-2 rounded-xl border border-amber-300 bg-amber-50 text-xs text-amber-950"
                                    >
                                      CLB đã có hồ sơ <strong>{partner.name}</strong>
                                      {isBlocked
                                        ? ' (đang thuộc cặp Blacklist Top 3 cùng bạn — BTC sẽ đối chiếu khi duyệt).'
                                        : isTaken
                                          ? ` (đã ghép cặp cùng ${eligibility.pairedWithName}).`
                                          : ' (khác giới tính yêu cầu của nội dung này).'}
                                    </div>
                                  );
                                }

                                return (
                                  <button
                                    key={partner.id}
                                    type="button"
                                    data-testid={`guest-duplicate-pick-${partner.id}`}
                                    onClick={() => {
                                      setPartnerEntryMode('directory');
                                      handlePickPartner(partner);
                                      setGuestPartnerName('');
                                    }}
                                    className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-[#C9A227] bg-[#FFFDF5] hover:bg-amber-50 text-left text-xs text-slate-800 flex items-center justify-between gap-2 transition-colors"
                                  >
                                    <span>
                                      CLB đã có{' '}
                                      <strong className="text-[#0F3D2E]">{partner.name}</strong> —
                                      Bấm để chọn hồ sơ này thay vì tạo mới
                                    </span>
                                    <UserCheck className="w-4 h-4 text-[#0F3D2E] shrink-0" />
                                  </button>
                                );
                              })}
                            </div>
                          )}

                          {guestFuzzyBlacklistMatch && guestDuplicateSuggestions.length === 0 && (
                            <div
                              data-testid="guest-partner-blacklist-fuzzy-warning"
                              className="px-3 py-2 rounded-xl border border-[#C81E3A]/30 bg-red-50 text-xs text-[#C81E3A]"
                            >
                              Lưu ý: Tên đồng đội gần giống{' '}
                              <strong>{guestFuzzyBlacklistMatch.matchedName}</strong> trong
                              Blacklist Top {drawRules.blacklist_top_n} (
                              {guestFuzzyBlacklistMatch.entry.seasonLabel}). Đơn sẽ được gắn cờ để
                              BTC kiểm tra khi duyệt.
                            </div>
                          )}
                        </div>

                        {/* Giới tính đồng đội * */}
                        <div className="space-y-1.5" data-testid="guest-partner-gender-group">
                          <div className="flex items-center justify-between gap-2 flex-wrap">
                            <Label className="text-xs font-bold text-[#0F3D2E]">
                              Giới tính đồng đội *
                            </Label>
                            {guestGenderValidation.lockedGender && (
                              <span
                                data-testid="guest-partner-gender-auto-badge"
                                className="text-[11px] font-semibold text-[#165B43]"
                              >
                                {categoryType === 'mixed_doubles'
                                  ? `Tự động khớp Đôi Nam Nữ: ${guestGenderValidation.lockedGender === 'female' ? 'Nữ' : 'Nam'}`
                                  : `Theo nội dung: bắt buộc ${guestGenderValidation.lockedGender === 'female' ? 'Nữ' : 'Nam'}`}
                              </span>
                            )}
                          </div>

                          <div className="grid grid-cols-2 gap-2">
                            {(
                              [
                                { value: 'male' as const, label: '👨 Nam' },
                                { value: 'female' as const, label: '👩 Nữ' },
                              ] as const
                            ).map((opt) => {
                              const isActive = guestPartnerGender === opt.value;
                              const isLockedOut =
                                guestGenderValidation.lockedGender !== null &&
                                guestGenderValidation.lockedGender !== opt.value;

                              return (
                                <button
                                  key={opt.value}
                                  type="button"
                                  data-testid={`guest-partner-gender-${opt.value}`}
                                  disabled={submitting || isLockedOut}
                                  aria-pressed={isActive}
                                  onClick={() => setGuestPartnerGender(opt.value)}
                                  className={`min-h-[44px] rounded-xl border text-sm font-bold transition-all ${
                                    isActive
                                      ? 'bg-[#0F3D2E] border-[#0F3D2E] text-white shadow-2xs'
                                      : isLockedOut
                                        ? 'bg-slate-100 border-slate-200 text-slate-400 cursor-not-allowed'
                                        : 'bg-white border-slate-300 text-slate-800 hover:border-[#0F3D2E]'
                                  }`}
                                >
                                  {opt.label}
                                </button>
                              );
                            })}
                          </div>

                          {guestGenderValidation.errorMessage && (
                            <p className="text-xs font-medium text-[#C81E3A]">
                              {guestGenderValidation.errorMessage}
                            </p>
                          )}
                        </div>

                        {/* Số điện thoại đồng đội (tùy chọn, zero public PII) */}
                        <div className="space-y-1.5">
                          <Label
                            htmlFor="guest-partner-phone"
                            className="text-xs font-bold text-[#0F3D2E]"
                          >
                            Số điện thoại đồng đội (tùy chọn)
                          </Label>
                          <Input
                            id="guest-partner-phone"
                            data-testid="guest-partner-phone-input"
                            type="tel"
                            inputMode="tel"
                            value={guestPartnerPhone}
                            onChange={(e) => setGuestPartnerPhone(e.target.value)}
                            placeholder="0905123456"
                            className="min-h-[44px] text-base bg-white"
                            disabled={submitting}
                          />
                          <p className="text-[11px] text-slate-500">
                            🔒 Chỉ BTC thấy để liên hệ & hỗ trợ nhận hồ sơ sau giải.
                          </p>
                        </div>

                        {/* Trình độ dự kiến (3 chip 1 chạm) */}
                        <div className="space-y-1.5" data-testid="guest-partner-skill-group">
                          <Label className="text-xs font-bold text-[#0F3D2E]">
                            Trình độ dự kiến (tùy chọn)
                          </Label>
                          <div className="grid grid-cols-3 gap-2">
                            {GUEST_PARTNER_SKILL_OPTIONS.map((opt) => {
                              const isSelected = guestPartnerSkill === opt.value;
                              return (
                                <button
                                  key={opt.value}
                                  type="button"
                                  data-testid={`guest-partner-skill-${opt.value}`}
                                  aria-pressed={isSelected}
                                  disabled={submitting}
                                  onClick={() =>
                                    setGuestPartnerSkill((prev) =>
                                      prev === opt.value ? '' : opt.value,
                                    )
                                  }
                                  className={`min-h-[44px] px-2 rounded-xl border text-xs sm:text-sm font-semibold transition-all ${
                                    isSelected
                                      ? 'bg-[#165B43] border-[#165B43] text-white shadow-2xs'
                                      : 'bg-white border-slate-300 text-slate-700 hover:border-[#0F3D2E]'
                                  }`}
                                >
                                  {opt.label}
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        {/* Dòng thông tin thân thiện về Ghost Player */}
                        <div className="p-2.5 rounded-xl bg-white/90 border border-emerald-200/80 text-[11px] sm:text-xs text-slate-700 flex items-start gap-2 leading-relaxed">
                          <Sparkles className="w-4 h-4 text-[#C9A227] shrink-0 mt-0.5" />
                          <span>
                            BTC sẽ tạo hồ sơ tạm (<strong>Ghost Player</strong>) để xếp lịch ngay.
                            Sau này đồng đội tải PickGo có thể nhận lại toàn bộ lịch sử & cúp.
                          </span>
                        </div>
                      </div>
                    )}

                    {/* Tùy chọn Lệ phí */}
                    <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-slate-700">Lệ phí tham dự:</span>
                      <div className="inline-flex rounded-lg border border-slate-200 p-0.5 bg-slate-50">
                        <button
                          type="button"
                          onClick={() => setFeePaymentScope('pair_combined')}
                          className={`min-h-[44px] px-3 py-1.5 rounded-lg font-medium ${
                            feePaymentScope === 'pair_combined'
                              ? 'bg-[#0F3D2E] text-white'
                              : 'text-slate-600'
                          }`}
                        >
                          Đóng chung cả cặp (×2)
                        </button>
                        <button
                          type="button"
                          onClick={() => setFeePaymentScope('individual')}
                          className={`min-h-[44px] px-3 py-1.5 rounded-lg font-medium ${
                            feePaymentScope === 'individual'
                              ? 'bg-[#0F3D2E] text-white'
                              : 'text-slate-600'
                          }`}
                        >
                          Mỗi người đóng riêng
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {/* Thẻ Thông tin đóng lệ phí & Mã QR của giải đấu (nếu BTC bật) */}
                <RegistrationPaymentCard
                  paymentConfig={tournament.paymentConfig}
                  playerName={playerName}
                  categoryName={selectedCategory?.name ?? null}
                  tournamentName={tournament.name}
                  isDoublesPairCombined={showPartnerPicker && feePaymentScope === 'pair_combined'}
                />

                <div className="space-y-2">
                  <Label htmlFor="bill-upload">Ảnh chuyển khoản lệ phí (Bill)</Label>
                  <label
                    htmlFor="bill-upload"
                    data-testid="register-bill-upload-label"
                    className="min-h-[52px] flex items-center justify-center gap-2 border-2 border-dashed border-gray-300 rounded-xl p-4 cursor-pointer hover:border-[#0F3D2E] transition-colors text-sm text-gray-600"
                  >
                    <Upload className="w-4 h-4 text-gray-400" />
                    {billFile ? billFile.name : 'Chọn ảnh bill (JPG, PNG...)'}
                    <input
                      id="bill-upload"
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => setBillFile(e.target.files?.[0] ?? null)}
                      disabled={submitting}
                    />
                  </label>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="reg-notes">Ghi chú cho BTC (trình độ, khung giờ...)</Label>
                  <Textarea
                    id="reg-notes"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="VD: Trình 3.0, xin đánh ca sáng..."
                    disabled={submitting}
                  />
                </div>

                {error && (
                  <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-sm">
                    {error}
                  </div>
                )}

                {showPartnerPicker && !hasValidPartner && (
                  <p className="text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 text-center">
                    Vui lòng chọn đủ đồng đội hợp lệ để hoàn tất đăng ký cặp.
                  </p>
                )}

                <Button
                  type="submit"
                  data-testid="register-submit-btn"
                  className="w-full bg-[#0F3D2E] hover:bg-[#165B43] text-white"
                  size="lg"
                  disabled={
                    submitting ||
                    isSubmitBlocked ||
                    (showPartnerPicker && !hasValidPartner)
                  }
                >
                  {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                  Gửi đăng ký thi đấu
                </Button>
              </form>
            </CardContent>
          </Card>
        )}
      </div>
      {partnerFinderOpen && selectedCategory && (
        <TournamentPartnerFinderSheet
          open={partnerFinderOpen}
          onClose={() => setPartnerFinderOpen(false)}
          tournamentId={tournament.id}
          tournamentSlug={tournament.slug}
          categoryId={selectedCategory.id}
          categoryName={selectedCategory.name}
          categoryType={selectedCategory.type}
          pvnaRulesRaw={selectedCategory.pvna_rules}
          isLoggedIn={Boolean(userId)}
          onPrefillPartner={({ displayName, playerId }) => {
            if (playerId && clubPlayers.some((p) => p.id === playerId)) {
              setPartnerEntryMode('directory');
              setSelectedPartnerId(playerId);
              setPartnerName(displayName);
            } else {
              setPartnerEntryMode('guest');
              setGuestPartnerName(displayName);
              setPartnerName(displayName);
            }
          }}
        />
      )}
    </div>
  );
}
