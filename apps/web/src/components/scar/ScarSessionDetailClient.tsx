'use client';

import { useCallback, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import {
  CalendarClock,
  Check,
  CheckCircle2,
  Copy,
  Loader2,
  MapPin,
  Plus,
  QrCode,
  RefreshCw,
  Share2,
  Shield,
  Swords,
  UserPlus,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import {
  determineWaterMatchWinner,
  isScarRotationPairingMode,
  type PickleballCourtPlayer,
  type PickleballLiveStateJson,
  type WaterSetScore,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { buildPublicAppUrl } from '@/lib/app-url';
import { useRealtimeResync } from '@/hooks/use-realtime-resync';
import { UnifiedPageHeader } from '@/components/ui/unified-page-header';
import { ScarMatchCreateSheet } from './ScarMatchCreateSheet';
import { ScarSettlementSheet } from './ScarSettlementSheet';
import { ScarRotationPanel } from './ScarRotationPanel';

const LandscapeRefereeCourt = dynamic(
  () =>
    import('@/components/court/landscape-referee-court').then(
      (m) => m.LandscapeRefereeCourt,
    ),
  { ssr: false },
);
import { loadScarInviteCandidates } from '@/lib/scar/queries';
import { resolveMediaUrl } from '@/lib/media/storage-adapter';
import type {
  ScarCandidatePlayer,
  ScarMatchView,
  ScarParticipantView,
  ScarSessionRow,
} from '@/lib/scar/types';

export interface ScarSessionDetailClientProps {
  initialSession: ScarSessionRow;
  initialParticipants: ScarParticipantView[];
  initialMatches: ScarMatchView[];
  currentUserId: string;
  currentUserName: string;
  clubName?: string | null;
}

function formatVnd(amount: number): string {
  return `${Math.round(amount).toLocaleString('vi-VN')}đ`;
}

export function ScarSessionDetailClient({
  initialSession,
  initialParticipants,
  initialMatches,
  currentUserId,
  currentUserName,
  clubName = null,
}: ScarSessionDetailClientProps) {
  const supabase = useMemo(() => createClient(), []);

  const [session, setSession] = useState<ScarSessionRow>(initialSession);
  const [participants, setParticipants] = useState<ScarParticipantView[]>(initialParticipants);
  const [matches, setMatches] = useState<ScarMatchView[]>(initialMatches);
  const [activeTab, setActiveTab] = useState<'board' | 'matches'>('board');

  const [createMatchOpen, setCreateMatchOpen] = useState(false);
  const [rematchTarget, setRematchTarget] = useState<ScarMatchView | null>(null);
  const [settlementOpen, setSettlementOpen] = useState(false);
  const [shareModalOpen, setShareModalOpen] = useState(false);
  const [refereeMatchId, setRefereeMatchId] = useState<string | null>(null);
  const [refereeSaving, setRefereeSaving] = useState(false);
  const [refereeError, setRefereeError] = useState<string | null>(null);

  const [confirmingMatchId, setConfirmingMatchId] = useState<string | null>(null);
  const [rsvpBusy, setRsvpBusy] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  // Add-player modal state
  const [candidatesLoaded, setCandidatesLoaded] = useState(false);
  const [friends, setFriends] = useState<ScarCandidatePlayer[]>([]);
  const [clubMembers, setClubMembers] = useState<ScarCandidatePlayer[]>([]);
  const [addGuestInput, setAddGuestInput] = useState('');
  const [addingGuest, setAddingGuest] = useState(false);
  const [invitingUserId, setInvitingUserId] = useState<string | null>(null);

  const isHost = session.created_by === currentUserId;
  const isRotationMode = isScarRotationPairingMode(session.pairing_mode);
  const myParticipant = useMemo(
    () => participants.find((p) => p.user_id === currentUserId) ?? null,
    [currentUserId, participants],
  );

  const reloadSession = useCallback(async () => {
    const [{ data: sesRow }, { data: partRows }, { data: matchRows }] = await Promise.all([
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (supabase as any)
        .from('scar_sessions')
        .select('*')
        .eq('id', session.id)
        .maybeSingle(),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (supabase as any)
        .from('scar_session_participants')
        .select('*, players!inner(id, name, profile_id)')
        .eq('session_id', session.id),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (supabase as any)
        .from('scar_matches')
        .select('*, scar_match_participants(*, players!inner(id, name, profile_id))')
        .eq('session_id', session.id)
        .neq('status', 'cancelled')
        .order('match_number', { ascending: false }),
    ]);

    if (!sesRow) return;

    const rawParts = (partRows ?? []) as Array<{
      id: string;
      session_id: string;
      player_id: string;
      invite_source: ScarParticipantView['invite_source'];
      rsvp_status: ScarParticipantView['rsvp_status'];
      total_scars: number;
      amount_due_vnd: number;
      payment_status: ScarParticipantView['payment_status'];
      paid_at: string | null;
      players?: { id: string; name: string; profile_id: string | null } | null;
    }>;

    const rawMatches = (matchRows ?? []) as Array<{
      id: string;
      session_id: string;
      match_number: number;
      match_format: 'singles' | 'doubles';
      round_number?: number | null;
      court_number?: number | null;
      team_a_slot_labels?: string[] | null;
      team_b_slot_labels?: string[] | null;
      sets: WaterSetScore[];
      winner_side: 'a' | 'b' | null;
      scar_value: number;
      status: ScarMatchView['status'];
      live_state: Record<string, unknown> | null;
      submitted_by: string | null;
      confirmed_by: string | null;
      confirmed_at: string | null;
      version: number;
      played_at: string;
      scar_match_participants?: Array<{
        player_id: string;
        side: 'a' | 'b';
        is_winner: boolean;
        scars_earned: number;
        players?: { id: string; name: string; profile_id: string | null } | null;
      }>;
    }>;

    const profileIds = Array.from(
      new Set(
        rawParts
          .map((r) => r.players?.profile_id)
          .filter((id): id is string => typeof id === 'string' && id.length > 0),
      ),
    );
    const avatarMap = new Map<string, string | null>();
    if (profileIds.length > 0) {
      const { data: profs } = await supabase
        .from('profiles')
        .select('id, avatar_url')
        .in('id', profileIds);
      (profs ?? []).forEach((p) => avatarMap.set(p.id, p.avatar_url ?? null));
    }

    const completedMatches = rawMatches.filter((m) => m.status === 'completed');
    const recordMap = new Map<
      string,
      { played: number; won: number; lost: number; pointsFor: number; pointsAgainst: number }
    >();
    completedMatches.forEach((m) => {
      const setsArr = Array.isArray(m.sets) ? m.sets : [];
      const totalA = setsArr.reduce((sum, st) => sum + Math.max(0, Number(st.score_a) || 0), 0);
      const totalB = setsArr.reduce((sum, st) => sum + Math.max(0, Number(st.score_b) || 0), 0);
      (m.scar_match_participants ?? []).forEach((mp) => {
        const cur = recordMap.get(mp.player_id) ?? {
          played: 0,
          won: 0,
          lost: 0,
          pointsFor: 0,
          pointsAgainst: 0,
        };
        cur.played += 1;
        if (mp.is_winner) cur.won += 1;
        else cur.lost += 1;
        cur.pointsFor += mp.side === 'a' ? totalA : totalB;
        cur.pointsAgainst += mp.side === 'a' ? totalB : totalA;
        recordMap.set(mp.player_id, cur);
      });
    });

    const mappedParts: ScarParticipantView[] = rawParts.map((r) => {
      const uid = r.players?.profile_id ?? null;
      const rec = recordMap.get(r.player_id) ?? {
        played: 0,
        won: 0,
        lost: 0,
        pointsFor: 0,
        pointsAgainst: 0,
      };
      return {
        id: r.id,
        session_id: r.session_id,
        player_id: r.player_id,
        name: r.players?.name ?? 'VĐV',
        avatar_url: uid ? avatarMap.get(uid) ?? null : null,
        user_id: uid,
        is_ghost: uid === null,
        invite_source: r.invite_source,
        rsvp_status: r.rsvp_status,
        total_scars: r.total_scars,
        amount_due_vnd: r.amount_due_vnd,
        payment_status: r.payment_status,
        paid_at: r.paid_at,
        matches_played: rec.played,
        matches_won: rec.won,
        matches_lost: rec.lost,
        points_for: rec.pointsFor,
        points_against: rec.pointsAgainst,
        point_diff: rec.pointsFor - rec.pointsAgainst,
      };
    });

    const mappedMatches: ScarMatchView[] = rawMatches.map((m) => ({
      id: m.id,
      session_id: m.session_id,
      match_number: m.match_number,
      match_format: m.match_format,
      round_number: m.round_number ?? null,
      court_number: m.court_number ?? null,
      team_a_slot_labels: Array.isArray(m.team_a_slot_labels) ? m.team_a_slot_labels : [],
      team_b_slot_labels: Array.isArray(m.team_b_slot_labels) ? m.team_b_slot_labels : [],
      sets: Array.isArray(m.sets) ? m.sets : [],
      winner_side: m.winner_side,
      scar_value: m.scar_value,
      status: m.status,
      live_state: m.live_state ?? null,
      submitted_by: m.submitted_by,
      confirmed_by: m.confirmed_by,
      confirmed_at: m.confirmed_at,
      version: m.version,
      played_at: m.played_at,
      participants: (m.scar_match_participants ?? []).map((mp) => {
        const uid = mp.players?.profile_id ?? null;
        return {
          player_id: mp.player_id,
          name: mp.players?.name ?? 'VĐV',
          avatar_url: uid ? avatarMap.get(uid) ?? null : null,
          user_id: uid,
          side: mp.side,
          is_winner: mp.is_winner,
          scars_earned: mp.scars_earned,
        };
      }),
    }));

    setSession(sesRow as ScarSessionRow);
    setParticipants(mappedParts);
    setMatches(mappedMatches);
  }, [session.id, supabase]);

  useRealtimeResync(`scar-session-${session.id}`, reloadSession, [
    { event: '*', table: 'scar_sessions', filter: `id=eq.${session.id}` },
    { event: '*', table: 'scar_session_participants', filter: `session_id=eq.${session.id}` },
    { event: '*', table: 'scar_matches', filter: `session_id=eq.${session.id}` },
    { event: '*', table: 'scar_match_participants' },
  ]);

  const attendingParticipants = useMemo(
    () => participants.filter((p) => p.rsvp_status === 'checked_in' || p.rsvp_status === 'accepted'),
    [participants],
  );

  const sortedBoard = useMemo(
    () =>
      [...participants]
        .filter((p) => p.rsvp_status !== 'declined')
        .sort((a, b) => {
          if (a.total_scars !== b.total_scars) return a.total_scars - b.total_scars;
          return b.matches_won - a.matches_won;
        }),
    [participants],
  );

  const undefeatedPlayers = useMemo(
    () => sortedBoard.filter((p) => p.total_scars === 0 && (p.matches_played > 0 || p.rsvp_status === 'checked_in')),
    [sortedBoard],
  );
  const scarredPlayers = useMemo(
    () => sortedBoard.filter((p) => p.total_scars > 0),
    [sortedBoard],
  );

  const totalScarsSession = useMemo(
    () => participants.reduce((sum, p) => sum + p.total_scars, 0),
    [participants],
  );

  const completedMatchesCount = useMemo(
    () => matches.filter((m) => m.status === 'completed').length,
    [matches],
  );

  const inviteUrl = buildPublicAppUrl(`/scar-sessions/join/${session.invite_code}`);

  const qrImageUrl = `https://api.qrserver.com/v1/create-qr-code/?size=240x240&data=${encodeURIComponent(inviteUrl)}`;

  const handleRsvp = async (status: 'checked_in' | 'declined') => {
    if (rsvpBusy) return;
    setRsvpBusy(true);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (supabase as any).rpc('respond_scar_invite', {
      p_session_id: session.id,
      p_rsvp_status: status,
      p_invite_code: session.invite_code,
    });
    setRsvpBusy(false);
    await reloadSession();
  };

  const handleConfirmMatch = async (match: ScarMatchView) => {
    if (confirmingMatchId) return;
    setConfirmingMatchId(match.id);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (supabase as any).rpc('confirm_scar_match_score', {
      p_match_id: match.id,
      p_expected_version: match.version,
      p_sets: match.sets,
      p_winner_side: match.winner_side || determineWaterMatchWinner(match.sets) || 'a',
      p_action: 'confirm',
      p_live_state: null,
    });
    setConfirmingMatchId(null);
    await reloadSession();
  };

  const openShareModal = () => {
    setShareModalOpen(true);
    if (!candidatesLoaded) {
      setCandidatesLoaded(true);
      void loadScarInviteCandidates(supabase, currentUserId, session.club_id).then((res) => {
        setFriends(res.friends);
        setClubMembers(res.clubMembers);
      });
    }
  };

  const handleCopyInviteLink = async () => {
    await navigator.clipboard.writeText(
      `⚔️ Mời anh em Giao lưu Kiếm Sẹo — Chia chi phí sân bóng!\n🏟️ ${session.title}${session.location ? ` (${session.location})` : ''}\n👉 Bấm nhận kèo: ${inviteUrl}`,
    );
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2500);
  };

  const handleQuickAddGuest = async () => {
    const clean = addGuestInput.trim();
    if (!clean || addingGuest) return;
    setAddingGuest(true);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (supabase as any).rpc('add_scar_session_participants', {
      p_session_id: session.id,
      p_user_ids: [],
      p_player_ids: [],
      p_guest_names: [clean],
      p_source: 'guest',
    });
    setAddGuestInput('');
    setAddingGuest(false);
    await reloadSession();
  };

  const handleQuickInviteCandidate = async (cand: ScarCandidatePlayer) => {
    if (invitingUserId) return;
    setInvitingUserId(cand.key);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (supabase as any).rpc('add_scar_session_participants', {
      p_session_id: session.id,
      p_user_ids: cand.user_id ? [cand.user_id] : [],
      p_player_ids: !cand.user_id && cand.player_id ? [cand.player_id] : [],
      p_guest_names: [],
      p_source: cand.kind === 'friend_user' ? 'friend' : 'club',
    });
    if (cand.user_id) {
      void fetch(`/api/scar-sessions/${session.id}/notify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ eventKind: 'invited', targetUserIds: [cand.user_id] }),
      }).catch(() => {});
    }
    setInvitingUserId(null);
    await reloadSession();
  };

  const activeRefereeMatch = useMemo(
    () => matches.find((m) => m.id === refereeMatchId) ?? null,
    [matches, refereeMatchId],
  );

  const refereeTeamA: PickleballCourtPlayer[] = useMemo(() => {
    if (!activeRefereeMatch) return [];
    return activeRefereeMatch.participants
      .filter((p) => p.side === 'a')
      .map((p) => ({ id: p.player_id, name: p.name }));
  }, [activeRefereeMatch]);

  const refereeTeamB: PickleballCourtPlayer[] = useMemo(() => {
    if (!activeRefereeMatch) return [];
    return activeRefereeMatch.participants
      .filter((p) => p.side === 'b')
      .map((p) => ({ id: p.player_id, name: p.name }));
  }, [activeRefereeMatch]);

  const existingPlayerKeys = new Set(
    participants.flatMap((p) => [
      ...(p.user_id ? [`user:${p.user_id}`] : []),
      `player:${p.player_id}`,
    ]),
  );

  return (
    <div className="max-w-3xl mx-auto pb-4 space-y-4">
      <UnifiedPageHeader
        title={session.title}
        subtitle={
          [
            clubName ?? 'Liên CLB / Bạn bè',
            session.location,
            `${attendingParticipants.length}/${participants.length} người có mặt`,
          ]
            .filter(Boolean)
            .join(' • ')
        }
        backHref={session.club_id ? `/scar-sessions?clubId=${session.club_id}` : '/scar-sessions'}
        action={
          <button
            type="button"
            onClick={openShareModal}
            className="min-h-[44px] px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-[#0F3D2E] inline-flex items-center gap-1.5 shadow-xs"
          >
            <Share2 className="w-4 h-4" />
            <span>Mời / Zalo</span>
          </button>
        }
      />

      {/* Quick Session Summary Card */}
      <div className="rounded-2xl bg-gradient-to-br from-[#0F3D2E] via-[#134E3A] to-[#0A2B20] p-4 text-white shadow-sm space-y-3">
        <div className="flex items-center justify-between gap-2 text-xs text-emerald-100/90">
          <span className="inline-flex items-center gap-1.5">
            <CalendarClock className="w-3.5 h-3.5 text-[#F4D77B]" />
            {new Date(session.scheduled_at).toLocaleString('vi-VN', {
              weekday: 'short',
              day: '2-digit',
              month: '2-digit',
              hour: '2-digit',
              minute: '2-digit',
            })}
          </span>
          <span className="rounded-full bg-white/15 px-2.5 py-0.5 text-[11px] font-bold text-[#F4D77B]">
            Mã: {session.invite_code}
          </span>
        </div>

        <div className="grid grid-cols-3 gap-2 text-center">
          <div className="rounded-xl bg-white/10 p-2.5">
            <div className="text-[10px] uppercase tracking-wide text-emerald-100/80 font-bold">
              Có mặt
            </div>
            <div className="text-lg font-extrabold tabular-nums">
              {attendingParticipants.length}/{participants.length}
            </div>
          </div>
          <div className="rounded-xl bg-white/10 p-2.5">
            <div className="text-[10px] uppercase tracking-wide text-emerald-100/80 font-bold">
              Đã đấu
            </div>
            <div className="text-lg font-extrabold tabular-nums">
              {completedMatchesCount} trận
            </div>
          </div>
          <div className="rounded-xl bg-white/10 p-2.5">
            <div className="text-[10px] uppercase tracking-wide text-emerald-100/80 font-bold">
              Tổng sẹo
            </div>
            <div className="text-lg font-extrabold text-[#F4D77B] tabular-nums">
              {totalScarsSession} 🩹
            </div>
          </div>
        </div>

        {session.total_cost_vnd > 0 && (
          <div className="rounded-xl bg-white/15 px-3 py-2 flex items-center justify-between text-xs font-semibold">
            <span>Tổng chi phí buổi: <strong>{formatVnd(session.total_cost_vnd)}</strong></span>
            <button
              type="button"
              onClick={() => setSettlementOpen(true)}
              className="text-[#F4D77B] font-extrabold hover:underline"
            >
              Xem bảng chia →
            </button>
          </div>
        )}
      </div>

      {/* Invited RSVP Banner */}
      {myParticipant?.rsvp_status === 'invited' && (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 p-3.5 flex items-center justify-between gap-2">
          <div className="text-xs text-amber-950 font-semibold">
            Bạn đang được mời tham gia buổi này. Bấm xác nhận để vào Sổ Sẹo!
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={rsvpBusy}
              onClick={() => void handleRsvp('checked_in')}
              className="min-h-[40px] px-3 rounded-xl bg-[#0F3D2E] text-white text-xs font-bold"
            >
              ✓ Lên sân
            </button>
            <button
              type="button"
              disabled={rsvpBusy}
              onClick={() => void handleRsvp('declined')}
              className="min-h-[40px] px-2.5 rounded-xl border border-amber-300 bg-white text-xs font-semibold text-amber-900"
            >
              Báo bận
            </button>
          </div>
        </div>
      )}

      {/* Main Content: Rotating 6–10 Partner Mode vs Free Pairing */}
      {isRotationMode ? (
        <ScarRotationPanel
          session={session}
          participants={participants}
          matches={matches}
          isHost={isHost}
          currentUserId={currentUserId}
          onOpenReferee={(matchId) => setRefereeMatchId(matchId)}
          onOpenShare={openShareModal}
          onReload={reloadSession}
        />
      ) : (
        <>
          {/* 2 Tabs: Sổ Sẹo Trực Tiếp vs Trận đã đấu */}
          <div className="grid grid-cols-2 gap-1.5 rounded-2xl border border-slate-200 bg-white p-1 shadow-xs">
        <button
          type="button"
          onClick={() => setActiveTab('board')}
          className={`min-h-[44px] rounded-xl text-xs sm:text-sm font-bold transition ${
            activeTab === 'board'
              ? 'bg-[#0F3D2E] text-white shadow-xs'
              : 'text-slate-600 hover:bg-slate-50'
          }`}
        >
          🩹 Sổ Sẹo Trực Tiếp ({sortedBoard.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('matches')}
          className={`min-h-[44px] rounded-xl text-xs sm:text-sm font-bold transition ${
            activeTab === 'matches'
              ? 'bg-[#0F3D2E] text-white shadow-xs'
              : 'text-slate-600 hover:bg-slate-50'
          }`}
        >
          ⚔️ Trận đã đấu ({matches.length})
        </button>
      </div>

      {/* Tab Content */}
      {activeTab === 'board' ? (
        <div className="space-y-4">
          {/* Undefeated Shield Group */}
          {undefeatedPlayers.length > 0 && (
            <section className="space-y-2">
              <h2 className="px-1 text-xs font-extrabold uppercase tracking-wider text-[#0F3D2E] flex items-center gap-1.5">
                <Shield className="w-4 h-4 text-[#0F3D2E]" />
                <span>🛡️ 0 SẸO (BẤT BẠI • {undefeatedPlayers.length})</span>
              </h2>
              <div className="space-y-2">
                {undefeatedPlayers.map((p) => (
                  <ParticipantScarRow key={p.player_id} participant={p} showCost={session.total_cost_vnd > 0} />
                ))}
              </div>
            </section>
          )}

          {/* Scarred Ranking List */}
          <section className="space-y-2">
            <h2 className="px-1 text-xs font-extrabold uppercase tracking-wider text-[#C81E3A]">
              🩹 DANH SÁCH TÍCH SẸO ({scarredPlayers.length})
            </h2>
            {scarredPlayers.length === 0 ? (
              <div className="rounded-2xl border border-slate-200 bg-white p-5 text-center text-xs text-slate-500">
                Chưa có ai dính sẹo. Bấm <strong>+ Bắt cặp &amp; Tạo trận</strong> bên dưới để bắt đầu!
              </div>
            ) : (
              <div className="space-y-2">
                {scarredPlayers.map((p) => (
                  <ParticipantScarRow key={p.player_id} participant={p} showCost={session.total_cost_vnd > 0} />
                ))}
              </div>
            )}
          </section>
        </div>
      ) : (
        <div className="space-y-2.5">
          {matches.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center space-y-2">
              <Swords className="w-8 h-8 text-slate-400 mx-auto" />
              <p className="text-sm font-bold text-slate-800">Chưa có trận nào được tạo</p>
              <p className="text-xs text-slate-500">
                Bất kỳ ai đang có mặt đều có thể bấm <strong>+ Bắt cặp &amp; Tạo trận</strong> ngay trên sân.
              </p>
            </div>
          ) : (
            matches.map((m) => {
              const sideA = m.participants.filter((p) => p.side === 'a');
              const sideB = m.participants.filter((p) => p.side === 'b');
              const setOne = m.sets[0];
              const scoreText = setOne
                ? m.sets.map((st) => `${st.score_a}–${st.score_b}`).join(' / ')
                : '0–0';

              const loserSide = m.winner_side === 'a' ? 'b' : m.winner_side === 'b' ? 'a' : null;
              const isCurrentUserLoser = Boolean(
                loserSide &&
                  m.participants.some((p) => p.side === loserSide && p.user_id === currentUserId),
              );
              const canConfirm = m.status === 'pending_confirm' && (isCurrentUserLoser || isHost);

              return (
                <div
                  key={m.id}
                  className="rounded-2xl border border-slate-200/80 bg-white p-3.5 shadow-xs space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-extrabold text-slate-500">
                      Trận #{m.match_number} • {m.match_format === 'doubles' ? '2v2' : '1v1'}
                    </span>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                        m.status === 'completed'
                          ? 'bg-emerald-50 text-[#0F3D2E]'
                          : m.status === 'pending_confirm'
                            ? 'bg-amber-50 text-[#B45309]'
                            : 'bg-blue-50 text-blue-700'
                      }`}
                    >
                      {m.status === 'completed'
                        ? `✓ Đã chốt (+${m.scar_value} sẹo)`
                        : m.status === 'pending_confirm'
                          ? '⏳ Chờ đội thua xác nhận'
                          : '🏓 Đang thi đấu'}
                    </span>
                  </div>

                  <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
                    <div
                      className={`rounded-xl p-2 text-xs font-bold ${
                        m.winner_side === 'a'
                          ? 'bg-emerald-50 text-[#0F3D2E] border border-emerald-200'
                          : m.status === 'completed'
                            ? 'bg-red-50/70 text-[#C81E3A] border border-red-200/70'
                            : 'bg-slate-50 text-slate-800'
                      }`}
                    >
                      {sideA.map((p) => p.name).join(' + ')}
                      {m.status === 'completed' && m.winner_side === 'b' && (
                        <span className="block text-[10px] font-extrabold text-[#C81E3A] mt-0.5">
                          +{m.scar_value} 🩹
                        </span>
                      )}
                    </div>

                    <div className="text-center px-2">
                      <span className="text-base font-black text-[#0F172A] tabular-nums">
                        {scoreText}
                      </span>
                    </div>

                    <div
                      className={`rounded-xl p-2 text-xs font-bold text-right ${
                        m.winner_side === 'b'
                          ? 'bg-emerald-50 text-[#0F3D2E] border border-emerald-200'
                          : m.status === 'completed'
                            ? 'bg-red-50/70 text-[#C81E3A] border border-red-200/70'
                            : 'bg-slate-50 text-slate-800'
                      }`}
                    >
                      {sideB.map((p) => p.name).join(' + ')}
                      {m.status === 'completed' && m.winner_side === 'a' && (
                        <span className="block text-[10px] font-extrabold text-[#C81E3A] mt-0.5">
                          +{m.scar_value} 🩹
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-end gap-2 pt-1 border-t border-slate-100">
                    {m.status === 'playing' && (
                      <button
                        type="button"
                        onClick={() => setRefereeMatchId(m.id)}
                        className="min-h-[38px] px-3 rounded-xl bg-[#0F3D2E] text-white text-xs font-bold"
                      >
                        🏓 Mở Bàn Trọng Tài
                      </button>
                    )}

                    {canConfirm && (
                      <button
                        type="button"
                        disabled={confirmingMatchId === m.id}
                        onClick={() => void handleConfirmMatch(m)}
                        className="min-h-[38px] px-3.5 rounded-xl bg-[#0F3D2E] text-white text-xs font-bold inline-flex items-center gap-1"
                      >
                        {confirmingMatchId === m.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <CheckCircle2 className="w-3.5 h-3.5 text-[#F4D77B]" />
                        )}
                        <span>✓ Xác nhận tỷ số</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        setRematchTarget(m);
                        setCreateMatchOpen(true);
                      }}
                      className="min-h-[38px] px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 inline-flex items-center gap-1"
                    >
                      <RefreshCw className="w-3.5 h-3.5 text-[#0F3D2E]" />
                      <span>🔄 Gỡ kèo / Đổi cặp nhanh</span>
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}
        </>
      )}

      {/* Sticky Bottom CTA Bar (clears mobile ZaloBottomNav completely) */}
      <div className="sticky bottom-[calc(4.5rem+env(safe-area-inset-bottom))] lg:bottom-4 z-30 rounded-2xl border border-slate-200/90 bg-white/95 backdrop-blur-md p-2 shadow-lg">
        <div className="grid grid-cols-2 gap-2">
          {isRotationMode ? (
            <button
              type="button"
              onClick={openShareModal}
              className="min-h-[48px] rounded-2xl border border-slate-200 bg-white hover:bg-slate-50 text-[#0F3D2E] font-bold text-xs sm:text-sm flex items-center justify-center gap-1.5 shadow-xs transition"
            >
              <Share2 className="w-4 h-4 text-[#0F3D2E]" />
              <span>Mời / Thêm người</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setRematchTarget(null);
                setCreateMatchOpen(true);
              }}
              className="min-h-[48px] rounded-2xl bg-[#0F3D2E] hover:bg-[#165B43] text-white font-bold text-xs sm:text-sm flex items-center justify-center gap-1.5 shadow-sm transition"
            >
              <Plus className="w-4 h-4 text-[#F4D77B]" />
              <span>+ Bắt cặp &amp; Tạo trận</span>
            </button>
          )}
          <button
            type="button"
            data-testid="scar-settle-open-btn"
            onClick={() => setSettlementOpen(true)}
            className="min-h-[48px] rounded-2xl border border-[#C9A227] bg-[#FFFDF5] hover:bg-amber-50 text-[#0F3D2E] font-bold text-xs sm:text-sm flex items-center justify-center gap-1.5 shadow-xs transition"
          >
            <Wallet className="w-4 h-4 text-[#C9A227]" />
            <span>{isHost ? '💰 Chốt buổi & Chia tiền' : '💰 Xem chia tiền'}</span>
          </button>
        </div>
      </div>

      {/* Create Match Sheet */}
      <ScarMatchCreateSheet
        open={createMatchOpen}
        onClose={() => setCreateMatchOpen(false)}
        sessionId={session.id}
        scoringRules={session.scoring_rules}
        participants={participants}
        rematchFrom={rematchTarget}
        onParticipantsUpdated={reloadSession}
        onMatchCreated={({ matchId, openRefereeCourt }) => {
          void reloadSession().then(() => {
            if (openRefereeCourt) {
              setRefereeMatchId(matchId);
            } else {
              setActiveTab('matches');
            }
          });
        }}
      />

      {/* Settlement Sheet */}
      <ScarSettlementSheet
        open={settlementOpen}
        onClose={() => setSettlementOpen(false)}
        session={session}
        participants={participants}
        totalCompletedMatches={completedMatchesCount}
        isHost={isHost}
        onSettled={reloadSession}
      />

      {/* Invite / Share Zalo Modal */}
      {shareModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/60 backdrop-blur-xs sm:items-center sm:p-4"
          onClick={() => setShareModalOpen(false)}
        >
          <div
            className="flex max-h-[88dvh] w-full max-w-md flex-col rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl pb-[env(safe-area-inset-bottom)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 py-3.5 border-b border-slate-100 shrink-0">
              <h2 className="text-base font-extrabold text-[#0F172A]">
                Mời thêm người &amp; Chia sẻ Zalo
              </h2>
              <button
                type="button"
                onClick={() => setShareModalOpen(false)}
                className="w-9 h-9 rounded-full bg-slate-100 flex items-center justify-center text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              {/* QR + Link */}
              <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5 text-center space-y-2.5">
                <img
                  src={qrImageUrl}
                  alt="QR nhận kèo"
                  className="w-36 h-36 mx-auto rounded-xl border border-slate-200 bg-white p-1"
                />
                <p className="text-[11px] font-mono text-slate-500 break-all">{inviteUrl}</p>
                <button
                  type="button"
                  onClick={() => void handleCopyInviteLink()}
                  className="w-full min-h-[44px] rounded-xl bg-[#0F3D2E] text-white text-xs font-bold flex items-center justify-center gap-1.5"
                >
                  {copiedLink ? <Check className="w-4 h-4 text-[#F4D77B]" /> : <Copy className="w-4 h-4" />}
                  <span>{copiedLink ? 'Đã copy lời mời gửi Zalo!' : 'Copy Link & Lời mời gửi Zalo'}</span>
                </button>
              </div>

              {/* Quick Add Guest */}
              <div className="space-y-2">
                <h3 className="text-xs font-extrabold text-slate-600 uppercase">
                  + Thêm khách nhanh (Ghost Player)
                </h3>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={addGuestInput}
                    onChange={(e) => setAddGuestInput(e.target.value)}
                    placeholder="Nhập tên khách..."
                    className="flex-1 h-11 rounded-xl border border-slate-200 px-3 text-base"
                  />
                  <button
                    type="button"
                    disabled={addingGuest || !addGuestInput.trim()}
                    onClick={() => void handleQuickAddGuest()}
                    className="min-h-[44px] px-3.5 rounded-xl bg-[#0F3D2E] text-white text-xs font-bold inline-flex items-center gap-1 disabled:opacity-45"
                  >
                    <UserPlus className="w-4 h-4" />
                    <span>Thêm</span>
                  </button>
                </div>
              </div>

              {/* Quick invite Friends / Club members */}
              {[
                { label: 'Bạn bè PickGo', list: friends },
                { label: 'Thành viên CLB', list: clubMembers },
              ].map((group) => {
                const uninvited = group.list.filter((c) => !existingPlayerKeys.has(c.key));
                if (uninvited.length === 0) return null;
                return (
                  <div key={group.label} className="space-y-1.5">
                    <h3 className="text-xs font-extrabold text-slate-600 uppercase">
                      {group.label}
                    </h3>
                    <div className="space-y-1.5 max-h-40 overflow-y-auto">
                      {uninvited.slice(0, 20).map((cand) => (
                        <div
                          key={cand.id}
                          className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 px-3 py-2"
                        >
                          <span className="text-xs font-bold text-[#0F172A] truncate">
                            {cand.name}
                          </span>
                          <button
                            type="button"
                            disabled={invitingUserId === cand.key}
                            onClick={() => void handleQuickInviteCandidate(cand)}
                            className="min-h-[34px] px-2.5 rounded-lg bg-emerald-50 text-[#0F3D2E] text-xs font-bold hover:bg-emerald-100 shrink-0"
                          >
                            {invitingUserId === cand.key ? '...' : '+ Mời'}
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Landscape Referee Court Modal */}
      {activeRefereeMatch && (
        <LandscapeRefereeCourt
          open={Boolean(activeRefereeMatch)}
          matchKey={`scar-${activeRefereeMatch.id}`}
          matchTitle={`${session.title} • Trận #${activeRefereeMatch.match_number}`}
          format={activeRefereeMatch.match_format}
          scoringRules={session.scoring_rules}
          sets={
            activeRefereeMatch.sets.length > 0
              ? activeRefereeMatch.sets
              : [{ set_number: 1, score_a: 0, score_b: 0 }]
          }
          initialLiveState={
            (activeRefereeMatch.live_state as Partial<PickleballLiveStateJson> | null) ?? null
          }
          teamA={refereeTeamA}
          teamB={refereeTeamB}
          refereeName={currentUserName}
          drinkSummaryText={`+${activeRefereeMatch.scar_value} sẹo cho đội thua`}
          finalizeLabel="Chốt tỷ số & Cộng sẹo"
          saving={refereeSaving}
          errorMsg={refereeError}
          onPersist={async ({ sets, liveState }) => {
            setRefereeError(null);
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const { data, error } = await (supabase as any).rpc('confirm_scar_match_score', {
              p_match_id: activeRefereeMatch.id,
              p_expected_version: activeRefereeMatch.version,
              p_sets: sets,
              p_winner_side: determineWaterMatchWinner(sets) || 'a',
              p_action: 'update_live',
              p_live_state: liveState,
            });
            if (error) {
              setRefereeError(error.message);
              return;
            }
            if (data?.version) {
              setMatches((prev) =>
                prev.map((m) =>
                  m.id === activeRefereeMatch.id ? { ...m, version: data.version as number, sets } : m,
                ),
              );
            }
          }}
          onFinalize={async ({ sets, liveState }) => {
            const winnerSide = determineWaterMatchWinner(sets) ?? (
              (sets[0]?.score_a ?? 0) >= (sets[0]?.score_b ?? 0) ? 'a' : 'b'
            );
            setRefereeSaving(true);
            setRefereeError(null);
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const { data, error } = await (supabase as any).rpc('confirm_scar_match_score', {
              p_match_id: activeRefereeMatch.id,
              p_expected_version: activeRefereeMatch.version,
              p_sets: sets,
              p_winner_side: winnerSide,
              p_action: 'submit',
              p_live_state: liveState,
            });
            setRefereeSaving(false);
            if (error) {
              setRefereeError(error.message);
              return;
            }
            if (data?.status === 'pending_confirm') {
              void fetch(`/api/scar-sessions/${session.id}/notify`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  eventKind: 'pending_confirm',
                  matchId: activeRefereeMatch.id,
                }),
              }).catch(() => {});
            }
            setRefereeMatchId(null);
            await reloadSession();
          }}
          onClose={() => setRefereeMatchId(null)}
        />
      )}
    </div>
  );
}

function ParticipantScarRow({
  participant,
  showCost,
}: {
  participant: ScarParticipantView;
  showCost: boolean;
}) {
  return (
    <div className="rounded-2xl border border-slate-200/80 bg-white px-3.5 py-3 shadow-xs flex items-center justify-between gap-2.5">
      <div className="flex items-center gap-2.5 min-w-0">
        <div className="w-10 h-10 rounded-full bg-[#ECFDF5] text-[#0F3D2E] font-extrabold text-sm flex items-center justify-center overflow-hidden shrink-0 ring-1 ring-[#0F3D2E]/10">
          {participant.avatar_url ? (
            <img
              src={resolveMediaUrl(participant.avatar_url) ?? participant.avatar_url}
              alt={participant.name}
              className="w-full h-full object-cover"
            />
          ) : (
            participant.name.charAt(0).toUpperCase()
          )}
        </div>
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="text-sm font-bold text-[#0F172A] truncate">
              {participant.name}
            </span>
            {participant.is_ghost && (
              <span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-500 shrink-0">
                Khách
              </span>
            )}
          </div>
          <p className="text-[11px] text-slate-500 tabular-nums mt-0.5">
            {participant.matches_won}T – {participant.matches_lost}B •{' '}
            {participant.rsvp_status === 'checked_in'
              ? 'Có mặt'
              : participant.rsvp_status === 'accepted'
                ? 'Đã nhận kèo'
                : 'Đang chờ'}
          </p>
        </div>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        {showCost && (
          <div className="text-right">
            <div className="text-xs font-extrabold text-[#0F3D2E] tabular-nums">
              {participant.amount_due_vnd === 0 ? '0đ' : formatVnd(participant.amount_due_vnd)}
            </div>
            <div className="text-[10px] font-semibold text-slate-400">
              {participant.payment_status === 'paid' || participant.payment_status === 'waived'
                ? 'Đã xong'
                : 'Chưa đóng'}
            </div>
          </div>
        )}
        <span
          className={`min-w-[60px] text-center rounded-full px-2.5 py-1 text-xs font-extrabold tabular-nums ${
            participant.total_scars === 0
              ? 'bg-[#ECFDF5] text-[#0F3D2E] border border-emerald-200'
              : 'bg-red-50 text-[#C81E3A] border border-red-200'
          }`}
        >
          {participant.total_scars === 0 ? '0 sẹo' : `${participant.total_scars} 🩹`}
        </span>
      </div>
    </div>
  );
}
