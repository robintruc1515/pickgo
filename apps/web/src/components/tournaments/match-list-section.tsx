'use client';

import { useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  ArrowLeftRight,
  BellRing,
  CalendarClock,
  Check,
  ChevronRight,
  Copy,
  Loader2,
  RotateCcw,
  Search,
  Share2,
  Trophy,
  X,
} from 'lucide-react';
import {
  type PickleballLiveStateJson,
  type ScoringRules,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { getPublicAppUrl } from '@/lib/app-url';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { SectionListErrorBoundary } from '@/components/ui/section-list-error-boundary';
import { cn } from '@/lib/utils';
import { PlayerSelfScoreModal } from '@/components/tournaments/player-self-score-modal';
import { BtcMatchScoreSheet } from '@/components/tournaments/btc-match-score-sheet';
import { TournamentLandscapeRefereeModal } from '@/components/tournaments/tournament-landscape-referee-modal';
import { ShareToClubFeedModal } from '@/components/social/share-to-club-feed-modal';
import { CourtReassignSheet } from '@/components/tournaments/court-reassign-sheet';
import { isCourtOperational, type DynamicCourtItem } from '@/lib/tournaments/dynamic-courts';
import { formatMatchResultClubPost } from '@/lib/social/club-post-share';
import {
  buildCourtFilterOptions,
  filterMatchesSafely,
  formatScheduleZaloHeader,
  type MatchCourtFilter,
  type MatchStatusFilter,
} from '@/lib/tournaments/match-filter';
import {
  buildCourtOrderMap,
  formatVietnamTimeHm,
  getMatchRefereeLabel,
  groupMatchesIntoTimelineSlots,
  isMatchLiveStatus,
  resolveMatchCategoryBadge,
  resolveTeamDisplayLabel,
  sortMatchesChronologically,
} from '@/lib/tournaments/schedule-timeline';
import {
  TournamentPlayerProfileSheet,
  type PlayerMatchSummary,
  type TappedPlayerTarget,
} from '@/components/tournaments/tournament-player-profile-sheet';

export interface MatchTeamMember {
  name: string;
  avatar_url?: string | null;
  gender?: string | null;
  roster_id?: string | null;
  player_id?: string | null;
  profile_id?: string | null;
}

export interface MatchListItem {
  id: string;
  category_id: string;
  round: number;
  match_index: number;
  team1_id: string | null;
  team2_id: string | null;
  winner_id: string | null;
  status: string;
  court_id: string | null;
  court_label?: string | null;
  scheduled_time: string | null;
  walkover?: boolean;
  live_court_state?: unknown;
  bracket_meta?: Record<string, unknown> | null;
  version?: number;
  scores: Array<{
    game_number: number;
    team1_score: number;
    team2_score: number;
  }>;
}

export interface MatchCourtOption extends DynamicCourtItem {
  id: string;
  name: string;
}

interface MatchListSectionProps {
  title?: string;
  matches: MatchListItem[];
  teamMap: Map<string, string>;
  courtMap: Map<string, string>;
  courts?: MatchCourtOption[];
  categoryMap?: Map<string, string>;
  scoringRulesByCategory?: Map<string, Partial<ScoringRules>>;
  rosterByTeam?: Map<string, string[]>;
  teamMembersByTeam?: Map<string, MatchTeamMember[]>;
  tournamentId?: string;
  tournamentName?: string;
  tournamentSlug?: string;
  tournamentClubId?: string | null;
  canShareToClub?: boolean;
  myTeamIds?: Set<string>;
  initialOnlyMine?: boolean;
  isAdmin?: boolean;
  playerScoreMode?: 'director_only' | 'player_submit_confirm';
  emptyText?: string;
  onUpdated?: () => void;
  onRulesUpdated?: (categoryId: string, nextRules: Record<string, unknown>) => void;
}

type StatusFilter = MatchStatusFilter;

export function getMatchStatusMetaVi(status: string): {
  label: string;
  badgeClass: string;
  isFinished: boolean;
} {
  switch (status) {
    case 'calling':
      return {
        label: '🔔 Gọi sân',
        badgeClass: 'bg-amber-100 text-amber-800',
        isFinished: false,
      };
    case 'in_progress':
      return {
        label: '● Đang đấu',
        badgeClass: 'bg-emerald-100 text-emerald-800',
        isFinished: false,
      };
    case 'submitted':
      return {
        label: 'Chờ duyệt điểm',
        badgeClass: 'bg-[#C9A227]/20 text-[#92400E]',
        isFinished: false,
      };
    case 'completed':
    case 'confirmed':
    case 'walkover':
      return {
        label: '✓ Đã xong',
        badgeClass: 'bg-[#ECFDF5] text-[#0F3D2E] font-semibold',
        isFinished: true,
      };
    case 'cancelled':
      return {
        label: 'Đã hủy',
        badgeClass: 'bg-red-50 text-red-700',
        isFinished: false,
      };
    case 'pending':
    case 'scheduled':
    default:
      return {
        label: 'Chờ đấu',
        badgeClass: 'bg-slate-100 text-slate-600',
        isFinished: false,
      };
  }
}

function formatTimeHm(iso: string | null): string {
  return formatVietnamTimeHm(iso);
}

export function MatchListSection({
  title,
  matches,
  teamMap,
  courtMap,
  courts = [],
  categoryMap,
  scoringRulesByCategory,
  rosterByTeam,
  teamMembersByTeam,
  tournamentId,
  tournamentName,
  tournamentSlug,
  tournamentClubId = null,
  canShareToClub = false,
  myTeamIds,
  initialOnlyMine = false,
  isAdmin = false,
  playerScoreMode = 'player_submit_confirm',
  emptyText = 'Chưa có trận đấu nào.',
  onUpdated,
  onRulesUpdated,
}: MatchListSectionProps) {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [roundFilter, setRoundFilter] = useState<number | 'all'>('all');
  const [courtFilter, setCourtFilter] = useState<MatchCourtFilter>('all');
  const [onlyMine, setOnlyMine] = useState(initialOnlyMine);
  const [copiedZalo, setCopiedZalo] = useState(false);
  const filterBoxRef = useRef<HTMLDivElement | null>(null);
  const slotRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  // Detail / Admin Quick Edit Sheet state
  const [activeMatch, setActiveMatch] = useState<MatchListItem | null>(null);
  const [reassignTarget, setReassignTarget] = useState<MatchListItem | null>(null);
  const [editCourtId, setEditCourtId] = useState('');
  const [editTimeHm, setEditTimeHm] = useState('');
  const [saving, setSaving] = useState(false);
  const [sheetMsg, setSheetMsg] = useState('');

  const safeMatches = useMemo(
    () => (Array.isArray(matches) ? matches : []),
    [matches],
  );

  const rounds = useMemo(() => {
    const set = new Set<number>();
    for (const m of safeMatches) {
      if (Number.isFinite(m.round)) set.add(m.round);
    }
    return Array.from(set).sort((a, b) => a - b);
  }, [safeMatches]);

  const courtOrderMap = useMemo(() => buildCourtOrderMap(courts), [courts]);

  const orderedMatches = useMemo(
    () => sortMatchesChronologically(safeMatches, courtOrderMap, courtMap),
    [safeMatches, courtOrderMap, courtMap],
  );

  // Sequential match number map (#01, #02...) + Lượt sân map + per-match back-to-back team IDs
  const { matchNumberMap, slotNumberMap, backToBackTeamsByMatchId } = useMemo(() => {
    const numMap = new Map<string, number>();
    orderedMatches.forEach((m, idx) => numMap.set(m.id, idx + 1));

    const distinctTimes = Array.from(
      new Set(orderedMatches.map((m) => m.scheduled_time).filter((t): t is string => Boolean(t))),
    ).sort((a, b) => new Date(a).getTime() - new Date(b).getTime());

    const sMap = new Map<string, number>();
    const timeToTeams = new Map<string, Set<string>>();
    distinctTimes.forEach((iso, idx) => {
      sMap.set(iso, idx + 1);
      timeToTeams.set(iso, new Set());
    });
    for (const m of orderedMatches) {
      if (!m.scheduled_time) continue;
      const set = timeToTeams.get(m.scheduled_time);
      if (!set) continue;
      if (m.team1_id) set.add(m.team1_id);
      if (m.team2_id) set.add(m.team2_id);
    }

    const b2bMap = new Map<string, string[]>();
    for (let i = 1; i < distinctTimes.length; i++) {
      const prevTeams = timeToTeams.get(distinctTimes[i - 1])!;
      const curTime = distinctTimes[i];
      for (const m of orderedMatches) {
        if (m.scheduled_time !== curTime) continue;
        const b2bIds: string[] = [];
        if (m.team1_id && prevTeams.has(m.team1_id)) b2bIds.push(m.team1_id);
        if (m.team2_id && prevTeams.has(m.team2_id)) b2bIds.push(m.team2_id);
        if (b2bIds.length > 0) {
          b2bMap.set(m.id, b2bIds);
        }
      }
    }

    return { matchNumberMap: numMap, slotNumberMap: sMap, backToBackTeamsByMatchId: b2bMap };
  }, [orderedMatches]);

  const courtOptions = useMemo(
    () => buildCourtFilterOptions(orderedMatches, courts, courtMap),
    [orderedMatches, courts, courtMap],
  );

  const myMatchesCount = useMemo(() => {
    if (!myTeamIds || myTeamIds.size === 0) return 0;
    return orderedMatches.filter(
      (m) => (m.team1_id && myTeamIds.has(m.team1_id)) || (m.team2_id && myTeamIds.has(m.team2_id)),
    ).length;
  }, [orderedMatches, myTeamIds]);

  const filteredMatches = useMemo(() => {
    const filtered = filterMatchesSafely(orderedMatches, {
      search,
      statusFilter,
      roundFilter,
      courtFilter,
      onlyMine,
      myTeamIds,
      teamMap,
      rosterByTeam,
      teamMembersByTeam,
      courtMap,
      categoryMap,
    });
    return sortMatchesChronologically(filtered, courtOrderMap, courtMap);
  }, [
    orderedMatches,
    roundFilter,
    statusFilter,
    courtFilter,
    search,
    onlyMine,
    myTeamIds,
    teamMap,
    rosterByTeam,
    teamMembersByTeam,
    courtMap,
    categoryMap,
    courtOrderMap,
  ]);

  const timelineSlots = useMemo(
    () =>
      groupMatchesIntoTimelineSlots(
        filteredMatches,
        courtOrderMap,
        courtMap,
        slotNumberMap,
      ),
    [filteredMatches, courtOrderMap, courtMap, slotNumberMap],
  );

  const liveSlotKey = useMemo(
    () => timelineSlots.find((s) => s.hasLive)?.key ?? null,
    [timelineSlots],
  );

  const scrollToLiveSlot = () => {
    if (!liveSlotKey) return;
    const node = slotRefs.current.get(liveSlotKey);
    node?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const hasActiveFilters =
    Boolean(search.trim()) ||
    statusFilter !== 'all' ||
    roundFilter !== 'all' ||
    courtFilter !== 'all' ||
    onlyMine;

  const clearAllFilters = () => {
    setSearch('');
    setStatusFilter('all');
    setRoundFilter('all');
    setCourtFilter('all');
    setOnlyMine(false);
  };

  const handleCopyZalo = async () => {
    const activeCourtLabel =
      courtFilter === 'all'
        ? null
        : (courtOptions.find((c) => c.id === courtFilter)?.name ?? null);
    const lines: string[] = [
      formatScheduleZaloHeader({
        tournamentName,
        matchCount: filteredMatches.length,
        courtLabel: activeCourtLabel,
        roundFilter,
        statusFilter,
        search,
        onlyMine,
      }),
    ];

    const hasAnyScheduled = timelineSlots.some((s) => !s.isUnscheduled);
    if (hasAnyScheduled) {
      for (const slot of timelineSlots) {
        const heading = slot.isUnscheduled
          ? `📌 ${slot.timeLabel}`
          : `🕒 ${slot.timeLabel}${slot.turnLabel ? ` • ${slot.turnLabel}` : ''}`;
        lines.push(`\n${heading}`);
        for (const m of slot.matches) {
          const court = m.court_id ? (courtMap.get(m.court_id) ?? '') : (m.court_label ?? '');
          const catBadge = resolveMatchCategoryBadge(m, categoryMap);
          const t1 = resolveTeamDisplayLabel(m, 'a', teamMap, rosterByTeam);
          const t2 = resolveTeamDisplayLabel(m, 'b', teamMap, rosterByTeam);
          const scoresList = Array.isArray(m.scores) ? m.scores : [];
          const scoreStr =
            scoresList.length > 0
              ? ` [${scoresList.map((s) => `${s.team1_score}-${s.team2_score}`).join(', ')}]`
              : '';
          const metaPrefix = [court, catBadge].filter(Boolean).join(' • ');
          lines.push(`${metaPrefix ? `${metaPrefix}: ` : ''}${t1} vs ${t2}${scoreStr}`);
        }
      }
    } else {
      const byRound = new Map<number, MatchListItem[]>();
      for (const m of filteredMatches) {
        const rKey = Number.isFinite(m.round) ? m.round : 0;
        const arr = byRound.get(rKey) ?? [];
        arr.push(m);
        byRound.set(rKey, arr);
      }
      for (const r of Array.from(byRound.keys()).sort((a, b) => a - b)) {
        lines.push(`\n📌 VÒNG ${r}`);
        for (const m of byRound.get(r) ?? []) {
          const num = String(matchNumberMap.get(m.id) ?? 0).padStart(2, '0');
          const t1 = resolveTeamDisplayLabel(m, 'a', teamMap, rosterByTeam);
          const t2 = resolveTeamDisplayLabel(m, 'b', teamMap, rosterByTeam);
          const court = m.court_id ? (courtMap.get(m.court_id) ?? '') : (m.court_label ?? '');
          const loc = court ? ` (${court})` : '';
          const scoresList = Array.isArray(m.scores) ? m.scores : [];
          const scoreStr =
            scoresList.length > 0
              ? ` [${scoresList.map((s) => `${s.team1_score}-${s.team2_score}`).join(', ')}]`
              : '';
          lines.push(`#${num}${loc}: ${t1} vs ${t2}${scoreStr}`);
        }
      }
    }

    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopiedZalo(true);
      setTimeout(() => setCopiedZalo(false), 2000);
    } catch {
      // ignore clipboard failures
    }
  };

  const openMatchSheet = (m: MatchListItem) => {
    setActiveMatch(m);
    setEditCourtId(m.court_id ?? '');
    setEditTimeHm(formatTimeHm(m.scheduled_time) || '08:00');
    setSheetMsg('');
  };

  const refreshData = () => {
    if (onUpdated) onUpdated();
    router.refresh();
  };

  const handleSaveCourtTime = async () => {
    if (!activeMatch || saving) return;
    setSaving(true);
    setSheetMsg('');
    try {
      let nextIso: string | null = activeMatch.scheduled_time;
      if (editTimeHm) {
        const baseDate = activeMatch.scheduled_time
          ? new Date(activeMatch.scheduled_time)
          : new Date();
        const [hh, mm] = editTimeHm.split(':').map(Number);
        if (!Number.isNaN(hh) && !Number.isNaN(mm)) {
          baseDate.setHours(hh, mm, 0, 0);
          nextIso = baseDate.toISOString();
        }
      }
      const { error } = await supabase
        .from('matches')
        .update({
          court_id: editCourtId || null,
          scheduled_time: nextIso,
          status:
            activeMatch.status === 'pending' && (editCourtId || nextIso)
              ? 'scheduled'
              : (activeMatch.status as 'pending' | 'scheduled' | 'in_progress' | 'completed' | 'walkover' | 'cancelled'),
        })
        .eq('id', activeMatch.id);

      if (error) {
        setSheetMsg(`Lỗi: ${error.message}`);
        return;
      }
      setSheetMsg('Đã cập nhật sân & giờ thi đấu.');
      refreshData();
    } finally {
      setSaving(false);
    }
  };

  const handleCallToCourt = async () => {
    if (!activeMatch || saving) return;
    setSaving(true);
    setSheetMsg('');
    try {
      const { error } = await supabase
        .from('matches')
        .update({
          status: 'in_progress',
          started_at: new Date().toISOString(),
        })
        .eq('id', activeMatch.id);

      if (error) {
        setSheetMsg(`Lỗi: ${error.message}`);
        return;
      }
      setSheetMsg('Đã gọi trận vào sân (Đang đấu).');
      refreshData();
    } finally {
      setSaving(false);
    }
  };

  const h2hMatches = useMemo(() => {
    if (!activeMatch?.team1_id || !activeMatch?.team2_id) return [];
    return safeMatches.filter(
      (m) =>
        m.id !== activeMatch.id &&
        ((m.team1_id === activeMatch.team1_id && m.team2_id === activeMatch.team2_id) ||
          (m.team1_id === activeMatch.team2_id && m.team2_id === activeMatch.team1_id)) &&
        ['completed', 'confirmed', 'walkover'].includes(m.status),
    );
  }, [activeMatch, safeMatches]);

  const [selfScoreOpen, setSelfScoreOpen] = useState(false);
  const [landscapeRefOpen, setLandscapeRefOpen] = useState(false);
  const [tappedPlayer, setTappedPlayer] = useState<TappedPlayerTarget | null>(null);
  const [shareMatchPayload, setShareMatchPayload] = useState<{
    title: string;
    content: string;
    metadata: Record<string, unknown>;
  } | null>(null);

  const handleSelfScoreSuccess = () => {
    onUpdated?.();
    router.refresh();
  };

  return (
    <>
      <Card className="border-slate-200 shadow-xs overflow-hidden">
        <CardHeader className="pb-2.5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="text-base font-bold text-[#0F172A]">
              {title ?? `Danh sách trận đấu (${safeMatches.length} trận)`}
            </CardTitle>
            {safeMatches.length > 0 && (
              <button
                type="button"
                onClick={() => void handleCopyZalo()}
                data-testid="copy-zalo-schedule-btn"
                className="inline-flex items-center gap-1.5 min-h-[44px] px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-[#0F3D2E] shrink-0 transition-colors"
              >
                {copiedZalo ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>{copiedZalo ? 'Đã chép' : 'Copy lịch Zalo'}</span>
              </button>
            )}
          </div>

          {safeMatches.length > 0 && (
            <div ref={filterBoxRef} className="space-y-2 scroll-mt-20">
              {/* Search by player or pair name */}
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  inputMode="search"
                  enterKeyHint="search"
                  autoComplete="off"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  onFocus={() => {
                    if (typeof window !== 'undefined' && window.innerWidth < 640) {
                      window.setTimeout(() => {
                        filterBoxRef.current?.scrollIntoView({
                          block: 'start',
                          behavior: 'smooth',
                        });
                      }, 120);
                    }
                  }}
                  placeholder="Lọc trận theo tên VĐV hoặc cặp đấu..."
                  data-testid="match-search-input"
                  className="w-full min-h-[40px] pl-9 pr-10 rounded-xl border border-slate-200 bg-slate-50/70 focus:bg-white text-base text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#0F3D2E]/20 focus:border-[#0F3D2E]"
                />
                {search.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSearch('')}
                    aria-label="Xóa từ khóa tìm kiếm"
                    data-testid="clear-match-search-btn"
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 transition"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>

              {/* Status filter pills + My matches chip */}
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar whitespace-nowrap -mx-1 px-1">
                {(
                  [
                    { key: 'all', label: 'Tất cả' },
                    { key: 'pending', label: 'Chờ đấu' },
                    { key: 'in_progress', label: 'Đang đấu' },
                    { key: 'completed', label: 'Đã xong' },
                  ] as const
                ).map((st) => (
                  <button
                    key={st.key}
                    type="button"
                    onClick={() => setStatusFilter(st.key)}
                    data-testid={`match-status-filter-${st.key}`}
                    className={cn(
                      'min-h-[32px] px-3 rounded-full text-xs font-semibold transition-colors shrink-0',
                      statusFilter === st.key
                        ? 'bg-[#0F3D2E] text-white'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200',
                    )}
                  >
                    {st.label}
                  </button>
                ))}
                {liveSlotKey && (
                  <button
                    type="button"
                    onClick={scrollToLiveSlot}
                    data-testid="jump-to-live-slot-btn"
                    className="min-h-[32px] px-3 rounded-full text-xs font-bold transition-colors shrink-0 inline-flex items-center gap-1.5 bg-emerald-50 text-[#0F3D2E] border border-emerald-300 hover:bg-emerald-100"
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse shrink-0" />
                    <span>⏱ Đang diễn ra</span>
                  </button>
                )}
                {myTeamIds && myTeamIds.size > 0 && (
                  <button
                    type="button"
                    onClick={() => setOnlyMine((v) => !v)}
                    data-testid="my-matches-filter-btn"
                    className={cn(
                      'min-h-[32px] px-3 rounded-full text-xs font-bold tabular-nums transition-colors shrink-0 border',
                      onlyMine
                        ? 'bg-[#C9A227] text-[#0F3D2E] border-[#C9A227]'
                        : 'bg-amber-50 text-[#92400E] border-amber-300 hover:bg-amber-100',
                    )}
                  >
                    ⭐ Trận của tôi ({myMatchesCount})
                  </button>
                )}
              </div>

              {/* Round filter pills */}
              {rounds.length > 1 && (
                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar whitespace-nowrap -mx-1 px-1">
                  <span className="text-[11px] font-bold text-slate-500 shrink-0 pr-0.5">
                    Vòng:
                  </span>
                  <button
                    type="button"
                    onClick={() => setRoundFilter('all')}
                    data-testid="match-round-filter-all"
                    className={cn(
                      'min-h-[30px] px-2.5 py-1 rounded-full text-xs font-semibold transition-colors shrink-0',
                      roundFilter === 'all'
                        ? 'bg-[#0F3D2E] text-white'
                        : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50',
                    )}
                  >
                    Tất cả
                  </button>
                  {rounds.map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setRoundFilter(r)}
                      data-testid={`match-round-filter-V${r}`}
                      className={cn(
                        'min-h-[30px] px-2.5 py-1 rounded-full text-xs font-semibold tabular-nums transition-colors shrink-0',
                        roundFilter === r
                          ? 'bg-[#0F3D2E] text-white'
                          : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50',
                      )}
                    >
                      V{r}
                    </button>
                  ))}
                </div>
              )}

              {/* Court filter pills */}
              {courtOptions.length > 0 && (
                <div
                  data-testid="match-court-filter-bar"
                  className="flex items-center gap-1.5 overflow-x-auto no-scrollbar whitespace-nowrap -mx-1 px-1"
                >
                  <span className="text-[11px] font-bold text-slate-500 shrink-0 pr-0.5">
                    Sân:
                  </span>
                  <button
                    type="button"
                    onClick={() => setCourtFilter('all')}
                    data-testid="match-court-filter-all"
                    className={cn(
                      'min-h-[30px] px-3 py-1 rounded-full text-xs font-semibold border transition-colors shrink-0',
                      courtFilter === 'all'
                        ? 'bg-[#0F3D2E] border-[#0F3D2E] text-white'
                        : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50',
                    )}
                  >
                    Tất cả sân
                  </button>
                  {courtOptions.map((opt) => {
                    const active = courtFilter === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setCourtFilter(opt.id)}
                        data-testid={`match-court-filter-${opt.id}`}
                        className={cn(
                          'min-h-[30px] px-3 py-1 rounded-full text-xs font-semibold tabular-nums border inline-flex items-center gap-1.5 transition-colors shrink-0',
                          active
                            ? 'bg-[#0F3D2E] border-[#0F3D2E] text-white'
                            : opt.isUnassigned
                              ? 'bg-slate-50 border-dashed border-slate-300 text-slate-600 hover:bg-slate-100'
                              : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50',
                        )}
                      >
                        {opt.hasLive && (
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse shrink-0" />
                        )}
                        <span>{opt.name}</span>
                        <span
                          className={cn(
                            'text-[10px] font-bold',
                            active ? 'text-emerald-200' : 'text-slate-400',
                          )}
                        >
                          ({opt.matchCount})
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {hasActiveFilters && filteredMatches.length > 0 && (
                <div className="flex items-center justify-between gap-2 text-xs text-slate-500 pt-0.5">
                  <span data-testid="match-filter-summary" className="tabular-nums">
                    Hiển thị <strong className="text-[#0F3D2E]">{filteredMatches.length}</strong> /{' '}
                    {safeMatches.length} trận
                  </span>
                  <button
                    type="button"
                    onClick={clearAllFilters}
                    data-testid="clear-match-filters-inline-btn"
                    className="inline-flex items-center gap-1 font-semibold text-[#0F3D2E] hover:underline"
                  >
                    <X className="w-3 h-3" />
                    Xóa bộ lọc
                  </button>
                </div>
              )}
            </div>
          )}
        </CardHeader>

        <CardContent className="pt-0 pb-6 sm:pb-4">
          <SectionListErrorBoundary
            resetKey={`${search}|${statusFilter}|${String(roundFilter)}|${String(courtFilter)}|${String(onlyMine)}`}
            message="Không thể hiển thị danh sách trận với bộ lọc hiện tại."
            onResetFilters={clearAllFilters}
          >
            {filteredMatches.length === 0 ? (
              <div
                data-testid="match-filter-empty-state"
                className="py-8 px-4 text-center space-y-3 rounded-2xl border border-dashed border-slate-200 bg-slate-50/50"
              >
                <p className="text-sm font-medium text-slate-600">
                  {safeMatches.length === 0
                    ? emptyText
                    : 'Không tìm thấy trận nào khớp bộ lọc'}
                </p>
                {safeMatches.length > 0 && hasActiveFilters && (
                  <button
                    type="button"
                    onClick={clearAllFilters}
                    data-testid="clear-match-filters-btn"
                    className="inline-flex items-center gap-1.5 min-h-[38px] px-4 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-bold text-[#0F3D2E] shadow-2xs transition"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Xóa bộ lọc</span>
                  </button>
                )}
              </div>
            ) : (
              <div
                data-testid="schedule-timeline"
                className="relative pl-1"
              >
                {timelineSlots.map((slot, slotIdx) => {
                  const isLastSlot = slotIdx === timelineSlots.length - 1;
                  return (
                    <div
                      key={slot.key}
                      ref={(el) => {
                        if (el) slotRefs.current.set(slot.key, el);
                        else slotRefs.current.delete(slot.key);
                      }}
                      data-testid={`timeline-slot-${slot.key}`}
                      className={cn(
                        'relative border-l-2 border-slate-200 pl-3.5 ml-1.5 scroll-mt-24',
                        isLastSlot ? 'pb-1 border-l-transparent' : 'pb-4',
                      )}
                    >
                      {/* Vertical rail extender for final slot header alignment */}
                      {isLastSlot && (
                        <span
                          aria-hidden="true"
                          className="pointer-events-none absolute -left-[2px] top-0 h-2.5 w-[2px] bg-slate-200"
                        />
                      )}

                      {/* Axis dot */}
                      <span
                        aria-hidden="true"
                        className={cn(
                          'absolute -left-[7px] top-1 w-3 h-3 rounded-full ring-2 ring-white',
                          slot.hasLive
                            ? 'bg-emerald-500 animate-pulse'
                            : slot.isUnscheduled
                              ? 'bg-slate-400'
                              : 'bg-[#0F3D2E]',
                        )}
                      />

                      {/* Slot Header */}
                      <div className="flex items-center justify-between gap-2 pb-2">
                        <div className="flex items-baseline gap-1.5 min-w-0">
                          <span
                            className={cn(
                              'tabular-nums text-[15px] font-bold leading-none',
                              slot.isUnscheduled ? 'text-slate-600' : 'text-[#0F3D2E]',
                            )}
                          >
                            {slot.timeLabel}
                          </span>
                          {slot.turnLabel && (
                            <span className="text-xs font-semibold text-slate-500 whitespace-nowrap">
                              • {slot.turnLabel}
                            </span>
                          )}
                        </div>
                        <span className="inline-flex items-center rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-[#0F3D2E] tabular-nums whitespace-nowrap shrink-0">
                          {slot.badgeText}
                        </span>
                      </div>

                      {/* Slot Match Cards (compact horizontal rows) */}
                      <div className="space-y-2">
                        {slot.matches.map((m) => {
                          const b2bTeamIds = backToBackTeamsByMatchId.get(m.id) ?? [];
                          const b2bTeamNames = b2bTeamIds
                            .map((tid) => teamMap.get(tid))
                            .filter((nm): nm is string => Boolean(nm));
                          const isConsec = b2bTeamNames.length > 0;
                          const meta = getMatchStatusMetaVi(m.status);
                          const isLiveMatch = isMatchLiveStatus(m.status);
                          const courtName = m.court_id
                            ? (courtMap.get(m.court_id) ?? m.court_label ?? '')
                            : (m.court_label ?? '');
                          const t1Name = resolveTeamDisplayLabel(m, 'a', teamMap, rosterByTeam);
                          const t2Name = resolveTeamDisplayLabel(m, 'b', teamMap, rosterByTeam);
                          const catBadge = resolveMatchCategoryBadge(m, categoryMap);
                          const refereeLabel = getMatchRefereeLabel(m);

                          const t1Won = meta.isFinished && m.winner_id === m.team1_id;
                          const t2Won = meta.isFinished && m.winner_id === m.team2_id;
                          const t1Lost = meta.isFinished && Boolean(m.winner_id) && !t1Won;
                          const t2Lost = meta.isFinished && Boolean(m.winner_id) && !t2Won;

                          const safeScores = Array.isArray(m.scores) ? m.scores : [];
                          const t1ScoreText =
                            safeScores.length > 0
                              ? safeScores.map((s) => s.team1_score).join(' · ')
                              : '–';
                          const t2ScoreText =
                            safeScores.length > 0
                              ? safeScores.map((s) => s.team2_score).join(' · ')
                              : '–';

                          const isMyMatch = Boolean(
                            myTeamIds &&
                              myTeamIds.size > 0 &&
                              ((m.team1_id && myTeamIds.has(m.team1_id)) ||
                                (m.team2_id && myTeamIds.has(m.team2_id))),
                          );

                          return (
                            <div
                              key={m.id}
                              role="button"
                              tabIndex={0}
                              onClick={() => openMatchSheet(m)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  openMatchSheet(m);
                                }
                              }}
                              data-testid={`match-card-${m.id}`}
                              className={cn(
                                'w-full text-left bg-white border border-slate-200/90 rounded-xl px-3 py-2.5 shadow-2xs active:scale-[0.99] transition cursor-pointer hover:border-[#0F3D2E]/35',
                                meta.isFinished && 'border-l-[3px] border-l-[#0F3D2E]',
                                isLiveMatch && 'border-emerald-300 bg-emerald-50/25',
                                isMyMatch && 'border-[#C9A227] ring-1 ring-[#C9A227]/35',
                              )}
                            >
                              {/* Compact Row 1: Court badge + Category/Stage | Status */}
                              <div className="flex items-center justify-between gap-2 mb-1.5 text-[12px]">
                                <div className="flex items-center gap-1.5 min-w-0">
                                  {courtName ? (
                                    <span className="inline-flex items-center rounded-md bg-emerald-50 px-1.5 py-0.5 text-[11px] font-semibold text-[#0F3D2E] whitespace-nowrap shrink-0">
                                      {courtName}
                                    </span>
                                  ) : (
                                    <span className="inline-flex items-center rounded-md bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-500 whitespace-nowrap shrink-0">
                                      Chưa xếp sân
                                    </span>
                                  )}
                                  {catBadge && (
                                    <span className="text-[12px] font-medium text-slate-600 truncate">
                                      {catBadge}
                                    </span>
                                  )}
                                </div>

                                <div className="flex items-center gap-1.5 shrink-0">
                                  {isAdmin && !meta.isFinished && courts.length > 0 && (
                                    <button
                                      type="button"
                                      data-testid={`match-reassign-btn-${m.id}`}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setReassignTarget(m);
                                      }}
                                      className="min-h-[24px] px-2 py-0.5 rounded-full border border-[#0F3D2E]/25 bg-[#ECFDF5] hover:bg-emerald-100 text-[10.5px] font-bold text-[#0F3D2E] inline-flex items-center gap-1 whitespace-nowrap"
                                    >
                                      <ArrowLeftRight className="w-2.5 h-2.5" />
                                      <span>Đổi sân</span>
                                    </button>
                                  )}
                                  <span
                                    data-testid={`match-status-badge-${m.id}`}
                                    className={cn(
                                      'text-[11px] font-semibold px-2 py-0.5 rounded-full whitespace-nowrap',
                                      meta.badgeClass,
                                    )}
                                  >
                                    {meta.label}
                                  </span>
                                </div>
                              </div>

                              {/* Compact Rows 2 & 3: 1 pair = 1 horizontal line */}
                              <div className="flex items-center gap-2">
                                <div className="flex-1 min-w-0 space-y-1">
                                  <div className="flex items-center justify-between gap-2 min-w-0">
                                    <div className="flex items-center gap-1.5 min-w-0 flex-1">
                                      <span
                                        className={cn(
                                          'w-1.5 h-1.5 rounded-full shrink-0',
                                          t1Won ? 'bg-[#0F3D2E]' : 'bg-[#0F3D2E]/40',
                                        )}
                                      />
                                      <span
                                        className={cn(
                                          'text-[14px] leading-snug truncate',
                                          t1Won
                                            ? 'font-bold text-[#0F3D2E]'
                                            : t1Lost
                                              ? 'font-medium text-slate-400'
                                              : !m.team1_id
                                                ? 'font-medium text-slate-500 italic'
                                                : 'font-semibold text-slate-900',
                                        )}
                                      >
                                        {t1Name}
                                      </span>
                                    </div>
                                    <span
                                      className={cn(
                                        'tabular-nums text-[15px] font-bold shrink-0 leading-snug',
                                        t1Won
                                          ? 'text-[#0F3D2E]'
                                          : t1Lost
                                            ? 'text-slate-400'
                                            : 'text-slate-700',
                                      )}
                                    >
                                      {t1ScoreText}
                                    </span>
                                  </div>

                                  <div className="flex items-center justify-between gap-2 min-w-0">
                                    <div className="flex items-center gap-1.5 min-w-0 flex-1">
                                      <span
                                        className={cn(
                                          'w-1.5 h-1.5 rounded-full shrink-0',
                                          t2Won ? 'bg-[#0F3D2E]' : 'bg-[#C9A227]/80',
                                        )}
                                      />
                                      <span
                                        className={cn(
                                          'text-[14px] leading-snug truncate',
                                          t2Won
                                            ? 'font-bold text-[#0F3D2E]'
                                            : t2Lost
                                              ? 'font-medium text-slate-400'
                                              : !m.team2_id
                                                ? 'font-medium text-slate-500 italic'
                                                : 'font-semibold text-slate-900',
                                        )}
                                      >
                                        {t2Name}
                                      </span>
                                    </div>
                                    <span
                                      className={cn(
                                        'tabular-nums text-[15px] font-bold shrink-0 leading-snug',
                                        t2Won
                                          ? 'text-[#0F3D2E]'
                                          : t2Lost
                                            ? 'text-slate-400'
                                            : 'text-slate-700',
                                      )}
                                    >
                                      {t2ScoreText}
                                    </span>
                                  </div>
                                </div>

                                <ChevronRight className="w-4 h-4 text-slate-300 shrink-0" />
                              </div>

                              {(refereeLabel || isConsec) && (
                                <div className="mt-1.5 pt-1 border-t border-slate-100 flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[11px] text-slate-500">
                                  {refereeLabel && (
                                    <span className="truncate">{refereeLabel}</span>
                                  )}
                                  {isConsec && (
                                    <span
                                      data-testid={`match-consec-badge-${m.id}`}
                                      className="font-semibold text-amber-800"
                                    >
                                      ⚠️ Đánh liền lượt: {b2bTeamNames.join(' & ')}
                                    </span>
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </SectionListErrorBoundary>
        </CardContent>
      </Card>

      {/* Match Detail / BTC Quick Action Bottom Sheet */}
      {activeMatch && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/45 backdrop-blur-[1px]"
          onClick={() => setActiveMatch(null)}
        >
          <div
            role="dialog"
            aria-label="Chi tiết trận đấu"
            data-testid="match-detail-sheet"
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-md max-h-[90dvh] bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl flex flex-col overflow-hidden"
          >
            <div className="flex items-center justify-between gap-2 px-4 py-3.5 border-b border-slate-100">
              <div>
                <p className="text-xs font-semibold text-slate-500">
                  V{activeMatch.round} • Trận #
                  {String(matchNumberMap.get(activeMatch.id) ?? 1).padStart(2, '0')}
                </p>
                <h3 className="text-base font-bold text-[#0F172A]">Chi tiết trận đấu</h3>
              </div>
              <button
                type="button"
                onClick={() => setActiveMatch(null)}
                aria-label="Đóng"
                className="min-w-[44px] min-h-[44px] rounded-full hover:bg-slate-100 flex items-center justify-center text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 space-y-4 overflow-y-auto pb-[max(1.25rem,env(safe-area-inset-bottom))]">
              {/* Matchup Summary */}
              <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-2">
                <div>
                  <p className="text-[11px] font-semibold uppercase text-slate-400">Đội 1</p>
                  <p className="text-sm font-bold text-[#0F172A]">
                    {resolveTeamDisplayLabel(activeMatch, 'a', teamMap, rosterByTeam)}
                  </p>
                  {activeMatch.team1_id && rosterByTeam?.get(activeMatch.team1_id)?.length ? (
                    <p className="text-xs text-slate-500">
                      {rosterByTeam.get(activeMatch.team1_id)!.join(' • ')}
                    </p>
                  ) : null}
                </div>
                <div className="border-t border-slate-200/70 pt-2">
                  <p className="text-[11px] font-semibold uppercase text-slate-400">Đội 2</p>
                  <p className="text-sm font-bold text-[#0F172A]">
                    {resolveTeamDisplayLabel(activeMatch, 'b', teamMap, rosterByTeam)}
                  </p>
                  {activeMatch.team2_id && rosterByTeam?.get(activeMatch.team2_id)?.length ? (
                    <p className="text-xs text-slate-500">
                      {rosterByTeam.get(activeMatch.team2_id)!.join(' • ')}
                    </p>
                  ) : null}
                </div>
                <div className="border-t border-slate-200/70 pt-2 flex items-center justify-between text-xs text-slate-600">
                  <span>
                    {activeMatch.court_id
                      ? courtMap.get(activeMatch.court_id) ?? 'Sân'
                      : (activeMatch.court_label ?? 'Chưa xếp sân')}
                    {activeMatch.scheduled_time
                      ? ` • ${formatTimeHm(activeMatch.scheduled_time)}`
                      : ''}
                    {getMatchRefereeLabel(activeMatch)
                      ? ` • ${getMatchRefereeLabel(activeMatch)}`
                      : ''}
                  </span>
                  <span className={cn('px-2 py-0.5 rounded-full', getMatchStatusMetaVi(activeMatch.status).badgeClass)}>
                    {getMatchStatusMetaVi(activeMatch.status).label}
                  </span>
                </div>
              </div>

              {/* Set scores */}
              {Array.isArray(activeMatch.scores) && activeMatch.scores.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-xs font-bold text-slate-700 uppercase">Tỷ số từng set</p>
                  <div className="flex flex-wrap gap-2">
                    {activeMatch.scores.map((s) => (
                      <span
                        key={s.game_number}
                        className="px-3 py-1.5 rounded-xl bg-[#ECFDF5] border border-emerald-200 text-xs font-bold text-[#0F3D2E] tabular-nums"
                      >
                        Set {s.game_number}: {s.team1_score} - {s.team2_score}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* Share Match Result to Club Feed */}
              {canShareToClub &&
                activeMatch.team1_id &&
                activeMatch.team2_id &&
                (getMatchStatusMetaVi(activeMatch.status).isFinished ||
                  (Array.isArray(activeMatch.scores) && activeMatch.scores.length > 0)) && (
                  <button
                    type="button"
                    data-testid="share-match-club-feed-btn"
                    onClick={() => {
                      const origin = getPublicAppUrl();
                      const winnerSide =
                        activeMatch.winner_id && activeMatch.winner_id === activeMatch.team1_id
                          ? 'team1'
                          : activeMatch.winner_id &&
                              activeMatch.winner_id === activeMatch.team2_id
                            ? 'team2'
                            : null;
                      const formatted = formatMatchResultClubPost({
                        tournamentName,
                        tournamentSlug,
                        categoryName: categoryMap?.get(activeMatch.category_id) ?? null,
                        round: activeMatch.round,
                        matchNumber: matchNumberMap.get(activeMatch.id) ?? null,
                        team1Name: activeMatch.team1_id
                          ? (teamMap.get(activeMatch.team1_id) ?? 'Đội 1')
                          : 'Đội 1',
                        team2Name: activeMatch.team2_id
                          ? (teamMap.get(activeMatch.team2_id) ?? 'Đội 2')
                          : 'Đội 2',
                        scores: Array.isArray(activeMatch.scores) ? activeMatch.scores : [],
                        winnerSide,
                        status: activeMatch.status,
                        courtName: activeMatch.court_id
                          ? (courtMap.get(activeMatch.court_id) ?? null)
                          : null,
                        origin,
                      });
                      setShareMatchPayload(formatted);
                    }}
                    className="w-full min-h-[44px] rounded-xl border border-[#0F3D2E]/25 bg-white hover:bg-[#ECFDF5] px-3 py-2 text-xs font-bold text-[#0F3D2E] flex items-center justify-center gap-1.5 transition"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    <span>Chia sẻ kết quả lên Tường CLB</span>
                  </button>
                )}

              {/* Player Self-Scoring & Draft Confirmation */}
              {activeMatch.team1_id &&
                activeMatch.team2_id &&
                !getMatchStatusMetaVi(activeMatch.status).isFinished &&
                (activeMatch.status === 'submitted' ||
                  playerScoreMode === 'player_submit_confirm') && (
                  <button
                    type="button"
                    onClick={() => setSelfScoreOpen(true)}
                    className="w-full min-h-[44px] rounded-xl border border-[#0F3D2E]/30 bg-[#ECFDF5] px-3 py-2 text-xs font-bold text-[#0F3D2E] hover:bg-emerald-100 transition"
                  >
                    {activeMatch.status === 'submitted'
                      ? '✓ Xem & Xác nhận tỷ số nháp'
                      : '✏️ VĐV tự nhập điểm nháp'}
                  </button>
                )}

              {/* H2H in tournament */}
              {!isAdmin && (
                <div className="space-y-1.5">
                  <p className="text-xs font-bold text-slate-700 uppercase flex items-center gap-1.5">
                    <Trophy className="w-3.5 h-3.5 text-[#C9A227]" />
                    <span>Đối đầu trong giải</span>
                  </p>
                  {h2hMatches.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      Chưa có trận đối đầu nào trước đó giữa 2 cặp này trong giải.
                    </p>
                  ) : (
                    <div className="space-y-1">
                      {h2hMatches.map((hm) => (
                        <p key={hm.id} className="text-xs text-slate-700">
                          V{hm.round}:{' '}
                          {(Array.isArray(hm.scores) ? hm.scores : [])
                            .map((s) => `${s.team1_score}-${s.team2_score}`)
                            .join(', ')}
                        </p>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* BTC Quick Controls */}
              {isAdmin && (
                <div className="space-y-3 border-t border-slate-100 pt-3">
                  {!getMatchStatusMetaVi(activeMatch.status).isFinished && courts.length > 0 && (
                    <Button
                      type="button"
                      variant="outline"
                      data-testid="sheet-reassign-court-btn"
                      onClick={() => setReassignTarget(activeMatch)}
                      className="w-full min-h-[44px] rounded-xl border-[#0F3D2E]/35 bg-[#ECFDF5] hover:bg-emerald-100 text-xs font-extrabold text-[#0F3D2E]"
                    >
                      <ArrowLeftRight className="w-3.5 h-3.5 mr-1.5" />
                      ⇄ Đổi sân nhanh / Hoán đổi 2 sân
                    </Button>
                  )}
                  <div className="space-y-2">
                    <p className="text-xs font-bold text-slate-700 uppercase flex items-center gap-1.5">
                      <CalendarClock className="w-3.5 h-3.5 text-[#0F3D2E]" />
                      <span>Đổi sân / Giờ thi đấu</span>
                    </p>
                    <div className="grid grid-cols-2 gap-2">
                      <select
                        value={editCourtId}
                        onChange={(e) => setEditCourtId(e.target.value)}
                        className="min-h-[44px] rounded-xl border border-slate-200 bg-white px-2.5 text-base"
                      >
                        <option value="">Chưa xếp sân</option>
                        {courts.filter(isCourtOperational).map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                      <input
                        type="time"
                        value={editTimeHm}
                        onChange={(e) => setEditTimeHm(e.target.value)}
                        className="min-h-[44px] rounded-xl border border-slate-200 bg-white px-2.5 text-base tabular-nums"
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        disabled={saving}
                        onClick={() => void handleSaveCourtTime()}
                        className="min-h-[44px] rounded-xl text-xs font-semibold"
                      >
                        Lưu sân & giờ
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        disabled={saving}
                        onClick={() => void handleCallToCourt()}
                        className="min-h-[44px] rounded-xl border-amber-300 text-amber-800 hover:bg-amber-50 text-xs font-semibold"
                      >
                        <BellRing className="w-3.5 h-3.5 mr-1" />
                        Gọi trận vào sân
                      </Button>
                    </div>
                  </div>

                  {activeMatch.team1_id &&
                    activeMatch.team2_id &&
                    !getMatchStatusMetaVi(activeMatch.status).isFinished && (
                      <Button
                        type="button"
                        onClick={() => setLandscapeRefOpen(true)}
                        className="w-full min-h-[46px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] border border-[#C9A227]/70 text-white font-bold text-xs"
                      >
                        🏓 Mở Bàn Trọng Tài Sân Ngang
                      </Button>
                    )}

                  <BtcMatchScoreSheet
                    match={activeMatch}
                    team1Name={
                      activeMatch.team1_id
                        ? (teamMap.get(activeMatch.team1_id) ?? 'Đội 1')
                        : 'Chờ kết quả'
                    }
                    team2Name={
                      activeMatch.team2_id
                        ? (teamMap.get(activeMatch.team2_id) ?? 'Đội 2')
                        : 'Chờ kết quả'
                    }
                    scoringRules={scoringRulesByCategory?.get(activeMatch.category_id)}
                    onSuccess={(msg) => {
                      setSheetMsg(msg);
                      setActiveMatch(null);
                      refreshData();
                    }}
                  />
                </div>
              )}

              {sheetMsg && (
                <p className="text-xs font-medium text-[#0F3D2E] bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2">
                  {sheetMsg}
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      <PlayerSelfScoreModal
        key={activeMatch?.id ?? 'none'}
        open={selfScoreOpen}
        onClose={() => setSelfScoreOpen(false)}
        match={
          activeMatch && activeMatch.team1_id && activeMatch.team2_id
            ? {
                id: activeMatch.id,
                team1Id: activeMatch.team1_id,
                team2Id: activeMatch.team2_id,
                team1Name: teamMap.get(activeMatch.team1_id) ?? 'Đội 1',
                team2Name: teamMap.get(activeMatch.team2_id) ?? 'Đội 2',
                status: activeMatch.status,
                score1: activeMatch.scores?.[0]?.team1_score,
                score2: activeMatch.scores?.[0]?.team2_score,
              }
            : null
        }
        canReviewDraft={Boolean(isAdmin) || activeMatch?.status === 'submitted'}
        onSuccess={handleSelfScoreSuccess}
      />

      <TournamentLandscapeRefereeModal
        open={landscapeRefOpen}
        match={
          activeMatch && activeMatch.team1_id && activeMatch.team2_id
            ? {
                id: activeMatch.id,
                category_id: activeMatch.category_id,
                round: activeMatch.round,
                match_index: activeMatch.match_index,
                team1_id: activeMatch.team1_id,
                team2_id: activeMatch.team2_id,
                team1_name: teamMap.get(activeMatch.team1_id) ?? 'Đội 1',
                team2_name: teamMap.get(activeMatch.team2_id) ?? 'Đội 2',
                team1_players: (rosterByTeam?.get(activeMatch.team1_id) ?? []).map((name, idx) => ({
                  id: `${activeMatch.team1_id}-p${idx + 1}`,
                  name,
                })),
                team2_players: (rosterByTeam?.get(activeMatch.team2_id) ?? []).map((name, idx) => ({
                  id: `${activeMatch.team2_id}-p${idx + 1}`,
                  name,
                })),
                court_name: activeMatch.court_id ? courtMap.get(activeMatch.court_id) : undefined,
                version: activeMatch.version,
                scoring_rules:
                  (scoringRulesByCategory?.get(activeMatch.category_id) as Record<
                    string,
                    unknown
                  > | null) ?? null,
                live_court_state:
                  (activeMatch.live_court_state as Partial<PickleballLiveStateJson> | null) ??
                  null,
                scores: Array.isArray(activeMatch.scores) ? activeMatch.scores : [],
              }
            : null
        }
        canEditRules={Boolean(isAdmin)}
        onClose={() => setLandscapeRefOpen(false)}
        onUpdated={() => refreshData()}
        onRulesUpdated={(catId, nextRules) => {
          onRulesUpdated?.(catId, nextRules);
          refreshData();
        }}
        onFinalized={(res) => {
          setLandscapeRefOpen(false);
          setActiveMatch(null);
          setSheetMsg(`Đã chốt trận (${res.summaryText}) — Thắng: ${res.winnerName}`);
          refreshData();
        }}
      />

      <TournamentPlayerProfileSheet
        target={tappedPlayer}
        isAdmin={isAdmin}
        matches={
          tappedPlayer
            ? safeMatches
                .filter(
                  (m) =>
                    m.team1_id === tappedPlayer.teamId || m.team2_id === tappedPlayer.teamId,
                )
                .map((m): PlayerMatchSummary => {
                  const isTeam1 = m.team1_id === tappedPlayer.teamId;
                  const oppId = isTeam1 ? m.team2_id : m.team1_id;
                  const oppName = oppId ? (teamMap.get(oppId) ?? 'TBD') : 'Chờ KQ';
                  const mScores = Array.isArray(m.scores) ? m.scores : [];
                  const scoreText =
                    mScores.length > 0
                      ? mScores
                          .map((s) =>
                            isTeam1
                              ? `${s.team1_score}-${s.team2_score}`
                              : `${s.team2_score}-${s.team1_score}`,
                          )
                          .join(', ')
                      : m.status === 'in_progress'
                        ? 'Đang đấu'
                        : 'Chờ đấu';
                  return {
                    id: m.id,
                    round: m.round,
                    status: m.status,
                    opponentName: oppName,
                    isWinner: m.winner_id === tappedPlayer.teamId,
                    scoreText,
                  };
                })
            : []
        }
        onClose={() => setTappedPlayer(null)}
      />

      <ShareToClubFeedModal
        open={Boolean(shareMatchPayload)}
        onClose={() => setShareMatchPayload(null)}
        modalTitle="Chia sẻ kết quả trận đấu lên Tường CLB"
        preferredClubId={tournamentClubId}
        tournamentId={tournamentId ?? null}
        postType="tournament_recap"
        initialContent={shareMatchPayload?.content ?? ''}
        title={shareMatchPayload?.title ?? null}
        metadata={shareMatchPayload?.metadata}
      />

      {reassignTarget && tournamentId && (
        <CourtReassignSheet
          open={Boolean(reassignTarget)}
          tournamentId={tournamentId}
          tournamentSlug={tournamentSlug}
          targetType="match"
          targetId={reassignTarget.id}
          matchLabel={`${reassignTarget.team1_id ? (teamMap.get(reassignTarget.team1_id) ?? 'TBD') : 'TBD'} vs ${reassignTarget.team2_id ? (teamMap.get(reassignTarget.team2_id) ?? 'TBD') : 'TBD'}`}
          currentCourtId={reassignTarget.court_id}
          courts={courts}
          matches={safeMatches}
          teamMap={teamMap}
          onClose={() => setReassignTarget(null)}
          onSuccess={({ newCourtId, newCourtName, swapped }) => {
            setSheetMsg(
              swapped
                ? `Đã hoán đổi sang ${newCourtName ?? 'sân mới'} (giữ nguyên tỷ số).`
                : newCourtId
                  ? `Đã chuyển trận sang ${newCourtName ?? 'sân mới'}.`
                  : 'Đã đưa trận về hàng chờ.',
            );
            setActiveMatch((prev) =>
              prev && prev.id === reassignTarget.id ? { ...prev, court_id: newCourtId } : prev,
            );
            refreshData();
          }}
        />
      )}
    </>
  );
}
