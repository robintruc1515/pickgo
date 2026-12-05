'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  ArrowLeftRight,
  Check,
  ExternalLink,
  Eye,
  Loader2,
  Minus,
  Plus,
  RotateCcw,
  SendHorizontal,
  Settings2,
  Share2,
  StopCircle,
  Trophy,
  Tv,
  X,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { useRealtimeResync } from '@/hooks/use-realtime-resync';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { parseLivestreamEmbed } from '@/lib/livestream-embed';
import {
  applyClubLiveScoreAction,
  CHEER_REACTIONS,
  formatClubLiveReplayPost,
  formatClubLiveScoreSummary,
  formatWaterScoringRuleBadge,
  getClubLiveCallout,
  getClubLiveSetStatus,
  normalizeClubLiveScoreboard,
  type CheerReactionEmoji,
  type ClubLiveMessageItem,
  type ClubLiveRoomItem,
  type ClubLiveRules,
  type ClubLiveScoreAction,
  type ClubLiveScoreboardState,
} from '@/lib/club-live';
import { ClubLiveRulesFields } from '@/components/club-live/club-live-rules-fields';

interface FloatingReaction {
  id: string;
  emoji: string;
  rightOffsetPx: number;
}

export function ClubLiveRoomClient({
  clubId,
  clubName,
  clubPathSegment,
  currentUserId,
  currentUserName,
  isClubStaff,
  initialRoom,
  initialMessages,
  memberNames,
}: {
  clubId: string;
  clubName: string;
  clubPathSegment: string;
  currentUserId: string;
  currentUserName: string;
  isClubStaff: boolean;
  initialRoom: ClubLiveRoomItem;
  initialMessages: ClubLiveMessageItem[];
  memberNames: Record<string, string>;
}) {
  const supabase = useMemo(() => createClient(), []);
  const instanceIdRef = useRef<string>(
    `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
  );

  const [room, setRoom] = useState<ClubLiveRoomItem>(initialRoom);
  const [scoreboard, setScoreboard] = useState<ClubLiveScoreboardState>(() =>
    normalizeClubLiveScoreboard(initialRoom.scoreboard_state),
  );
  const scoreboardRef = useRef<ClubLiveScoreboardState>(scoreboard);
  scoreboardRef.current = scoreboard;

  const [messages, setMessages] = useState<ClubLiveMessageItem[]>(initialMessages);
  const [viewerCount, setViewerCount] = useState<number>(1);
  const peakViewerRef = useRef<number>(Math.max(1, initialRoom.viewer_peak_count || 1));

  const [floatingReactions, setFloatingReactions] = useState<FloatingReaction[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [sendingChat, setSendingChat] = useState(false);

  const [savingScore, setSavingScore] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [draftRules, setDraftRules] = useState<ClubLiveRules>(scoreboard.rules);
  const [draftTeamA, setDraftTeamA] = useState(scoreboard.live.team_a_name);
  const [draftTeamB, setDraftTeamB] = useState(scoreboard.live.team_b_name);
  const [draftNote, setDraftNote] = useState(scoreboard.live.note);
  const [draftStreamUrl, setDraftStreamUrl] = useState(initialRoom.stream_url);
  const [scoreErr, setScoreErr] = useState<string | null>(null);

  const [endConfirmOpen, setEndConfirmOpen] = useState(false);
  const [endingRoom, setEndingRoom] = useState(false);
  const [postingWall, setPostingWall] = useState(false);
  const [postedWallSuccess, setPostedWallSuccess] = useState(false);

  const chatEndRef = useRef<HTMLDivElement | null>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const roomRealtimeRef = useRef<any>(null);
  const persistQueueRef = useRef<Promise<void>>(Promise.resolve());
  const pendingSeqRef = useRef(0);
  const flushedSeqRef = useRef(0);

  useEffect(() => {
    setRoom(initialRoom);
    const norm = normalizeClubLiveScoreboard(initialRoom.scoreboard_state);
    scoreboardRef.current = norm;
    setScoreboard(norm);
  }, [initialRoom]);

  useEffect(() => {
    setMessages(initialMessages);
  }, [initialMessages]);

  const canScore =
    currentUserId === room.host_user_id ||
    currentUserId === room.co_scorer_user_id ||
    isClubStaff;
  const canEndRoom = currentUserId === room.host_user_id || isClubStaff;

  const spawnFloatingEmoji = useCallback((emoji: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const rightOffsetPx = 12 + Math.floor(Math.random() * 44);
    setFloatingReactions((prev) => [...prev.slice(-18), { id, emoji, rightOffsetPx }]);
    setTimeout(() => {
      setFloatingReactions((prev) => prev.filter((item) => item.id !== id));
    }, 1850);
  }, []);

  const refetchRoomAndMessages = useCallback(async () => {
    const [{ data: roomRow }, { data: msgRows }] = await Promise.all([
      supabase.from('club_live_rooms').select('*').eq('id', room.id).maybeSingle(),
      supabase
        .from('club_live_room_messages')
        .select('id, room_id, club_id, sender_user_id, content, created_at')
        .eq('room_id', room.id)
        .order('created_at', { ascending: true })
        .limit(150),
    ]);

    if (roomRow) {
      const nextSb = normalizeClubLiveScoreboard(roomRow.scoreboard_state);
      scoreboardRef.current = nextSb;
      setRoom((prev) => ({
        ...prev,
        ...roomRow,
        stream_source_type: roomRow.stream_source_type as ClubLiveRoomItem['stream_source_type'],
        status: roomRow.status as ClubLiveRoomItem['status'],
        scoreboard_state: nextSb,
      }));
      setScoreboard(nextSb);
    }

    if (Array.isArray(msgRows)) {
      setMessages(
        msgRows.map((m) => ({
          ...m,
          sender_name: memberNames[m.sender_user_id] ?? 'Thành viên CLB',
        })),
      );
    }
  }, [supabase, room.id, memberNames]);

  useRealtimeResync(
    `club-live-db-${room.id}`,
    refetchRoomAndMessages,
    [
      { event: 'UPDATE', table: 'club_live_rooms', filter: `id=eq.${room.id}` },
      { event: 'INSERT', table: 'club_live_room_messages', filter: `room_id=eq.${room.id}` },
    ],
  );

  useEffect(() => {
    const sharedTopic = `club-live-room:${room.id}`;
    const presenceKey = `${currentUserId}:${instanceIdRef.current}`;

    const channel = supabase.channel(sharedTopic, {
      config: {
        presence: { key: presenceKey },
        broadcast: { self: false },
      },
    });

    channel
      .on('presence', { event: 'sync' }, () => {
        const state = channel.presenceState();
        const uniqueUsers = new Set<string>();
        for (const key of Object.keys(state)) {
          uniqueUsers.add(key.split(':')[0] || key);
        }
        const count = Math.max(1, uniqueUsers.size);
        setViewerCount(count);
        if (count > peakViewerRef.current) {
          peakViewerRef.current = count;
        }
      })
      .on('broadcast', { event: 'cheer_reaction' }, (payload) => {
        const emoji = (payload?.payload as { emoji?: string } | undefined)?.emoji;
        if (emoji) {
          spawnFloatingEmoji(emoji);
        }
      })
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'club_live_rooms',
          filter: `id=eq.${room.id}`,
        },
        (payload) => {
          const next = payload.new as Record<string, unknown> | undefined;
          if (!next) return;
          const nextSb = normalizeClubLiveScoreboard(next.scoreboard_state);
          const hasPendingLocalWrites = pendingSeqRef.current > flushedSeqRef.current;
          setRoom((prev) => ({
            ...prev,
            status: (next.status as ClubLiveRoomItem['status']) ?? prev.status,
            stream_url: (next.stream_url as string) ?? prev.stream_url,
            scoreboard_enabled:
              typeof next.scoreboard_enabled === 'boolean'
                ? next.scoreboard_enabled
                : prev.scoreboard_enabled,
            scoreboard_state: hasPendingLocalWrites ? prev.scoreboard_state : nextSb,
            ended_at: (next.ended_at as string | null) ?? prev.ended_at,
          }));
          if (!hasPendingLocalWrites) {
            scoreboardRef.current = nextSb;
            setScoreboard(nextSb);
          }
        },
      )
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'club_live_room_messages',
          filter: `room_id=eq.${room.id}`,
        },
        (payload) => {
          const row = payload.new as ClubLiveMessageItem | undefined;
          if (!row?.id) return;
          setMessages((prev) => {
            if (prev.some((m) => m.id === row.id)) return prev;
            return [
              ...prev,
              {
                ...row,
                sender_name: memberNames[row.sender_user_id] ?? 'Thành viên CLB',
              },
            ];
          });
        },
      )
      .subscribe(async (status) => {
        if (status === 'SUBSCRIBED') {
          await channel.track({
            user_id: currentUserId,
            name: currentUserName,
            joined_at: new Date().toISOString(),
          });
        }
      });

    roomRealtimeRef.current = channel;

    return () => {
      roomRealtimeRef.current = null;
      void supabase.removeChannel(channel);
    };
  }, [supabase, room.id, currentUserId, currentUserName, memberNames, spawnFloatingEmoji]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length]);

  const persistScoreboard = (
    nextState: ClubLiveScoreboardState,
    nextUrl?: string | null,
  ): Promise<void> => {
    scoreboardRef.current = nextState;
    setScoreboard(nextState);
    const seq = ++pendingSeqRef.current;
    setSavingScore(true);
    setScoreErr(null);

    const job = persistQueueRef.current.then(async () => {
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { data, error } = await (supabase as any).rpc('update_club_live_scoreboard', {
          p_room_id: room.id,
          p_scoreboard_state: nextState,
          p_stream_url: nextUrl ?? null,
        });

        if (error) {
          setScoreErr('Không thể cập nhật tỷ số. Kiểm tra quyền hoặc kết nối.');
          return;
        }
        if (data && typeof data === 'object' && seq === pendingSeqRef.current) {
          const res = data as {
            scoreboard_state?: unknown;
            stream_url?: string;
          };
          if (res.scoreboard_state) {
            const normalized = normalizeClubLiveScoreboard(res.scoreboard_state);
            scoreboardRef.current = normalized;
            setScoreboard(normalized);
          }
          if (res.stream_url) {
            setRoom((prev) => ({ ...prev, stream_url: res.stream_url! }));
          }
        }
      } finally {
        flushedSeqRef.current = Math.max(flushedSeqRef.current, seq);
        if (seq === pendingSeqRef.current) {
          setSavingScore(false);
        }
      }
    });

    persistQueueRef.current = job;
    return job;
  };

  const dispatchScoreAction = (action: ClubLiveScoreAction) => {
    if (!canScore) return;
    const next = applyClubLiveScoreAction(scoreboardRef.current, action);
    void persistScoreboard(next);
  };

  const openSettingsSheet = () => {
    const cur = scoreboardRef.current;
    setDraftRules(cur.rules);
    setDraftTeamA(cur.live.team_a_name);
    setDraftTeamB(cur.live.team_b_name);
    setDraftNote(cur.live.note);
    setDraftStreamUrl(room.stream_url);
    setScoreErr(null);
    setSettingsOpen(true);
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    let next = applyClubLiveScoreAction(scoreboardRef.current, {
      type: 'UPDATE_RULES',
      rules: draftRules,
    });
    next = applyClubLiveScoreAction(next, {
      type: 'UPDATE_META',
      team_a_name: draftTeamA,
      team_b_name: draftTeamB,
      note: draftNote,
    });
    const trimmedUrl = draftStreamUrl.trim();
    await persistScoreboard(
      next,
      trimmedUrl && trimmedUrl !== room.stream_url ? trimmedUrl : null,
    );
    setSettingsOpen(false);
  };

  const handleCheerReaction = (emoji: CheerReactionEmoji) => {
    spawnFloatingEmoji(emoji);
    if (roomRealtimeRef.current) {
      void roomRealtimeRef.current.send({
        type: 'broadcast',
        event: 'cheer_reaction',
        payload: { emoji, userId: currentUserId },
      });
    }
  };

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = chatInput.trim();
    if (!text || sendingChat) return;

    setSendingChat(true);
    try {
      const { data, error } = await supabase
        .from('club_live_room_messages')
        .insert({
          room_id: room.id,
          club_id: clubId,
          sender_user_id: currentUserId,
          content: text,
        })
        .select('id, room_id, club_id, sender_user_id, content, created_at')
        .single();

      if (!error && data) {
        setChatInput('');
        setMessages((prev) => {
          if (prev.some((m) => m.id === data.id)) return prev;
          return [...prev, { ...data, sender_name: currentUserName }];
        });
      }
    } finally {
      setSendingChat(false);
    }
  };

  const handleEndLiveRoom = async () => {
    if (!canEndRoom || endingRoom) return;
    setEndingRoom(true);
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase as any).rpc('end_club_live_room', {
        p_room_id: room.id,
        p_viewer_peak_count: peakViewerRef.current,
      });
      if (!error) {
        setRoom((prev) => ({
          ...prev,
          status: 'ended',
          ended_at: (data as { ended_at?: string } | null)?.ended_at ?? new Date().toISOString(),
          viewer_peak_count: peakViewerRef.current,
        }));
        setEndConfirmOpen(false);
      }
    } finally {
      setEndingRoom(false);
    }
  };

  const handlePostReplayToClubWall = async () => {
    if (postingWall || postedWallSuccess) return;
    setPostingWall(true);
    try {
      const origin =
        typeof window !== 'undefined' ? window.location.origin : 'https://pickgo.live';
      const replayUrl = `${origin}/clubs/${clubPathSegment}/live/${room.id}`;
      const formatted = formatClubLiveReplayPost({
        title: room.title,
        externalTournamentName: room.external_tournament_name,
        scoreboardEnabled: room.scoreboard_enabled,
        scoreboardState: scoreboard,
        replayUrl,
        streamUrl: room.stream_url,
      });

      const { error } = await supabase.from('club_posts').insert({
        club_id: clubId,
        author_user_id: currentUserId,
        post_type: 'post',
        title: formatted.title,
        content: formatted.content,
        metadata: formatted.metadata as unknown as never,
        visibility: 'club_only',
        is_public: false,
      });

      if (!error) {
        setPostedWallSuccess(true);
      }
    } finally {
      setPostingWall(false);
    }
  };

  const embed = parseLivestreamEmbed(room.stream_url);
  const externalLabel =
    embed.platform === 'youtube'
      ? 'Mở trên YouTube'
      : embed.platform === 'facebook'
        ? 'Mở trên Facebook'
        : 'Mở nguồn phát';

  const { rules, live, undo_stack } = scoreboard;
  const setStatus = getClubLiveSetStatus(scoreboard);
  const callout = getClubLiveCallout(scoreboard);
  const ruleBadge = formatWaterScoringRuleBadge(rules);
  const servingTeamName =
    live.serving_side === 'a' ? live.team_a_name : live.team_b_name;

  return (
    <div
      data-testid="club-live-room-container"
      className="-mx-3 -mt-3 sm:mx-auto sm:mt-0 max-w-3xl min-h-[calc(100dvh-56px)] flex flex-col bg-[#F8F9FA] overflow-x-clip"
    >
      {/* 1. Compact Header Bar */}
      <div className="bg-[#0F3D2E] text-white px-3 py-2.5 flex items-center justify-between gap-2 border-b border-[#C9A227]/40">
        <div className="flex items-center gap-2 min-w-0">
          <Link
            href={`/clubs/${clubPathSegment}/live`}
            aria-label="Về danh sách phòng Live CLB"
            className="w-10 h-10 rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
          </Link>
          <div className="min-w-0">
            <h1 className="text-sm font-extrabold truncate">{room.title}</h1>
            <p className="text-[11px] text-emerald-100/85 truncate">
              {room.external_tournament_name || clubName}
            </p>
          </div>
        </div>

        {canEndRoom && room.status === 'live' && (
          <Button
            type="button"
            size="sm"
            onClick={() => setEndConfirmOpen(true)}
            data-testid="open-end-live-confirm-btn"
            className="shrink-0 min-h-[38px] rounded-xl bg-[#C81E3A] hover:bg-[#a91830] text-white text-xs font-bold px-2.5"
          >
            <StopCircle className="w-3.5 h-3.5 mr-1" />
            <span>Kết thúc</span>
          </Button>
        )}
      </div>

      {/* 2. Pinned 16:9 Video Block + Floating Cheers */}
      <div className="sticky top-[52px] lg:top-0 z-20 bg-black">
        <div className="relative w-full aspect-video bg-black overflow-hidden">
          {embed.valid && !embed.externalOnly && embed.embedUrl ? (
            <iframe
              src={embed.embedUrl}
              title={room.title}
              data-testid="club-live-video-iframe"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
              allowFullScreen
              className="absolute inset-0 w-full h-full border-0"
            />
          ) : (
            <div className="absolute inset-0 flex flex-col items-center justify-center p-4 text-center text-white gap-2.5">
              <Tv className="w-8 h-8 text-[#C9A227]" />
              <p className="text-xs text-emerald-100 max-w-xs">
                Bấm mở liên kết bên dưới để xem luồng phát trực tiếp từ sân ngoài.
              </p>
              <a
                href={room.stream_url}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[40px] px-4 rounded-xl bg-[#C9A227] text-[#071D15] text-xs font-black inline-flex items-center gap-1.5"
              >
                <span>{externalLabel}</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          )}

          {/* Top Overlay Badges */}
          <div className="pointer-events-none absolute top-2.5 inset-x-2.5 flex items-center justify-between gap-2 z-10">
            {room.status === 'live' ? (
              <span
                data-testid="club-live-status-badge"
                className="inline-flex items-center gap-1 rounded-full bg-[#C81E3A]/95 px-2.5 py-1 text-[10px] font-black uppercase tracking-wider text-white shadow"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
                <span>LIVE</span>
              </span>
            ) : (
              <span
                data-testid="club-live-status-badge"
                className="inline-flex items-center gap-1 rounded-full bg-slate-900/90 border border-[#C9A227]/60 px-2.5 py-1 text-[10px] font-black uppercase tracking-wider text-[#FDE68A] shadow"
              >
                <span>📼 XEM LẠI</span>
              </span>
            )}

            <span
              data-testid="club-live-viewer-count"
              className="inline-flex items-center gap-1 rounded-full bg-black/70 px-2.5 py-1 text-[11px] font-bold text-white tabular-nums backdrop-blur-xs"
            >
              <Eye className="w-3.5 h-3.5 text-[#C9A227]" />
              <span>{viewerCount} đang xem</span>
            </span>
          </div>

          {/* Floating Cheer Reactions Layer */}
          <div
            aria-hidden="true"
            data-testid="club-live-floating-reactions"
            className="pointer-events-none absolute inset-0 overflow-hidden z-20"
          >
            {floatingReactions.map((r) => (
              <span
                key={r.id}
                style={{ right: `${r.rightOffsetPx}px`, bottom: '16px' }}
                className="absolute text-2xl sm:text-3xl pickgo-cheer-float drop-shadow-[0_4px_10px_rgba(0,0,0,0.65)]"
              >
                {r.emoji}
              </span>
            ))}
          </div>
        </div>

        {/* External fallback strip */}
        <div className="bg-[#071D15] text-emerald-100/80 px-3 py-1.5 flex items-center justify-between gap-2 text-[11px] border-t border-white/10">
          <span className="truncate">Host: {room.host_name || 'Thành viên CLB'}</span>
          <a
            href={room.stream_url}
            target="_blank"
            rel="noopener noreferrer"
            data-testid="club-live-external-link"
            className="shrink-0 font-bold text-[#FDE68A] hover:underline inline-flex items-center gap-1"
          >
            <span>{externalLabel}</span>
            <ExternalLink className="w-3 h-3" />
          </a>
        </div>
      </div>

      {/* 3. Pickleball Mini Scoreboard Bar */}
      {room.scoreboard_enabled && (
        <div
          data-testid="club-live-mini-scoreboard"
          className="bg-[#0F3D2E] text-white border-y-2 border-[#C9A227] px-3 py-2.5 space-y-2.5"
        >
          {/* Rule Summary + Callout + Settings Button */}
          <div className="flex items-center justify-between gap-2 text-[10px]">
            <div className="flex flex-wrap items-center gap-1.5 min-w-0">
              <span
                data-testid="club-live-rule-badge"
                className="rounded-full bg-[#071D15] border border-[#C9A227]/50 px-2 py-0.5 font-bold text-emerald-100 truncate max-w-[230px]"
              >
                {rules.format === 'singles' ? 'Đơn' : 'Đôi'} · {ruleBadge}
              </span>
              <span
                data-testid="club-live-callout-badge"
                className="rounded-full bg-[#C9A227] text-[#071D15] px-2 py-0.5 font-black tabular-nums"
              >
                🏓 {callout}
              </span>
            </div>

            {canScore && room.status === 'live' && (
              <button
                type="button"
                onClick={openSettingsSheet}
                data-testid="club-live-open-settings-btn"
                className="shrink-0 min-h-[32px] px-2.5 rounded-full bg-white/10 hover:bg-white/20 border border-white/20 text-[#FDE68A] text-[11px] font-bold inline-flex items-center gap-1"
              >
                <Settings2 className="w-3.5 h-3.5" />
                <span>Luật</span>
              </button>
            )}
          </div>

          {/* Scoreboard Main Row */}
          <div className="flex items-center justify-between gap-2">
            {/* Team A */}
            <div
              data-testid="club-live-team-a-col"
              className="min-w-0 flex-1 flex items-center gap-1.5"
            >
              <span
                data-serving={live.serving_side === 'a' ? 'true' : 'false'}
                className={`w-2.5 h-2.5 rounded-full shrink-0 transition-all ${
                  live.serving_side === 'a'
                    ? 'bg-[#C9A227] shadow-[0_0_8px_#C9A227]'
                    : 'bg-white/20'
                }`}
              />
              <span className="text-xs sm:text-sm font-extrabold truncate text-white">
                {live.team_a_name}
              </span>
              {live.serving_side === 'a' &&
                rules.format === 'doubles' &&
                rules.scoring_mode === 'side_out' && (
                  <span
                    data-testid="club-live-server-badge-a"
                    className="shrink-0 rounded bg-[#C9A227] px-1.5 py-0.5 text-[10px] font-black text-[#071D15] tabular-nums leading-none"
                  >
                    {live.server_number}
                  </span>
                )}
            </div>

            {/* Center Score */}
            <div className="shrink-0 flex flex-col items-center">
              <span className="text-[10px] font-bold uppercase tracking-wider text-[#FDE68A]">
                Set {live.current_set}
                {rules.best_of_sets === 3 ? ' / 3' : ''}
              </span>
              <div className="flex items-center gap-1.5 font-mono text-2xl font-black tabular-nums leading-tight">
                <span data-testid="club-live-score-a" className="text-white">
                  {live.score_a}
                </span>
                <span className="text-[#C9A227]">-</span>
                <span data-testid="club-live-score-b" className="text-[#FACC15]">
                  {live.score_b}
                </span>
              </div>
            </div>

            {/* Team B */}
            <div
              data-testid="club-live-team-b-col"
              className="min-w-0 flex-1 flex items-center justify-end gap-1.5"
            >
              {live.serving_side === 'b' &&
                rules.format === 'doubles' &&
                rules.scoring_mode === 'side_out' && (
                  <span
                    data-testid="club-live-server-badge-b"
                    className="shrink-0 rounded bg-[#C9A227] px-1.5 py-0.5 text-[10px] font-black text-[#071D15] tabular-nums leading-none"
                  >
                    {live.server_number}
                  </span>
                )}
              <span className="text-xs sm:text-sm font-extrabold truncate text-amber-100 text-right">
                {live.team_b_name}
              </span>
              <span
                data-serving={live.serving_side === 'b' ? 'true' : 'false'}
                className={`w-2.5 h-2.5 rounded-full shrink-0 transition-all ${
                  live.serving_side === 'b'
                    ? 'bg-[#C9A227] shadow-[0_0_8px_#C9A227]'
                    : 'bg-white/20'
                }`}
              />
            </div>
          </div>

          {/* Completed Set Chips */}
          {live.sets_history.length > 0 && (
            <div className="flex flex-wrap items-center justify-center gap-1.5">
              {live.sets_history.map((s) => (
                <span
                  key={s.set_number}
                  className="rounded-md bg-black/30 border border-white/15 px-2 py-0.5 text-[10px] font-bold text-emerald-100 tabular-nums"
                >
                  Set {s.set_number}: {s.score_a}-{s.score_b}
                </span>
              ))}
            </div>
          )}

          {/* Set Completion / Deuce / Winner Status Strip */}
          {(live.winner_side ||
            (setStatus.canFinish && canScore && room.status === 'live') ||
            setStatus.winByTwoWarning ||
            live.note) && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#071D15]/80 border border-[#C9A227]/40 px-2.5 py-1.5 text-[11px]">
              {live.winner_side ? (
                <span
                  data-testid="club-live-match-winner-banner"
                  className="font-black text-[#FDE68A] flex items-center gap-1"
                >
                  <Trophy className="w-3.5 h-3.5 text-[#C9A227]" />
                  <span>
                    Thắng chung cuộc:{' '}
                    {live.winner_side === 'a' ? live.team_a_name : live.team_b_name} (
                    {formatClubLiveScoreSummary(scoreboard)})
                  </span>
                </span>
              ) : setStatus.winByTwoWarning ? (
                <span className="font-bold text-amber-300">
                  ⚖️ Deuce — Cần hơn 2 điểm
                  {rules.cap_score ? ` (Trần ${rules.cap_score})` : ''}
                </span>
              ) : live.note ? (
                <span className="text-emerald-100/90 truncate">📝 {live.note}</span>
              ) : (
                <span className="font-bold text-emerald-200">
                  ✓ {setStatus.leadingSide === 'a' ? live.team_a_name : live.team_b_name} chạm mốc{' '}
                  {setStatus.cappedFinish ? `trần ${rules.cap_score}` : rules.target_score}!
                </span>
              )}

              {!live.winner_side && setStatus.canFinish && canScore && room.status === 'live' && (
                <button
                  type="button"
                  onClick={() => dispatchScoreAction({ type: 'COMPLETE_SET' })}
                  data-testid="club-live-complete-set-btn"
                  className="shrink-0 min-h-[34px] px-3 rounded-lg bg-[#C9A227] hover:bg-[#D4AF37] text-[#071D15] text-[11px] font-black inline-flex items-center gap-1"
                >
                  <Trophy className="w-3.5 h-3.5" />
                  <span>Chốt Set {live.current_set}</span>
                </button>
              )}
            </div>
          )}

          {/* Host / Co-scorer Controls */}
          {canScore && room.status === 'live' && (
            <div className="pt-2 border-t border-white/15 space-y-2">
              {!live.winner_side && rules.scoring_mode === 'side_out' && (
                <div className="grid grid-cols-[1fr_1fr_auto] gap-1.5">
                  <button
                    type="button"
                    onClick={() => dispatchScoreAction({ type: 'SERVING_POINT' })}
                    data-testid="club-live-serving-plus"
                    className="min-h-[44px] px-2.5 rounded-xl bg-[#165B43] border border-[#C9A227] hover:bg-emerald-700 text-white text-xs font-black truncate active:scale-95"
                  >
                    +1 Giao bóng ({servingTeamName})
                  </button>
                  <button
                    type="button"
                    onClick={() => dispatchScoreAction({ type: 'SERVING_FAULT' })}
                    data-testid="club-live-serving-fault"
                    className="min-h-[44px] px-2.5 rounded-xl bg-[#C9A227] hover:bg-[#D4AF37] text-[#071D15] text-xs font-black inline-flex items-center justify-center gap-1 active:scale-95"
                  >
                    <ArrowLeftRight className="w-3.5 h-3.5 shrink-0" />
                    <span>Đổi giao / Lỗi</span>
                  </button>
                  <button
                    type="button"
                    disabled={undo_stack.length === 0}
                    onClick={() => dispatchScoreAction({ type: 'UNDO' })}
                    data-testid="club-live-undo-btn"
                    aria-label="Hoàn tác"
                    className="min-h-[44px] px-3 rounded-xl bg-white/10 hover:bg-white/20 disabled:opacity-35 text-white text-xs font-bold inline-flex items-center justify-center gap-1"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {!live.winner_side && rules.scoring_mode === 'rally' && (
                <div className="grid grid-cols-[1fr_auto_1fr] gap-1.5">
                  <button
                    type="button"
                    onClick={() => dispatchScoreAction({ type: 'RALLY_POINT', side: 'a' })}
                    data-testid="club-live-rally-a-plus"
                    className="min-h-[44px] px-2.5 rounded-xl bg-[#165B43] border border-[#C9A227] hover:bg-emerald-700 text-white text-xs font-black truncate active:scale-95"
                  >
                    +1 {live.team_a_name}
                  </button>
                  <button
                    type="button"
                    disabled={undo_stack.length === 0}
                    onClick={() => dispatchScoreAction({ type: 'UNDO' })}
                    data-testid="club-live-undo-btn"
                    aria-label="Hoàn tác"
                    className="min-h-[44px] px-3 rounded-xl bg-white/10 hover:bg-white/20 disabled:opacity-35 text-white text-xs font-bold inline-flex items-center justify-center"
                  >
                    <RotateCcw className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => dispatchScoreAction({ type: 'RALLY_POINT', side: 'b' })}
                    data-testid="club-live-rally-b-plus"
                    className="min-h-[44px] px-2.5 rounded-xl bg-[#C9A227] hover:bg-[#D4AF37] text-[#071D15] text-xs font-black truncate active:scale-95"
                  >
                    +1 {live.team_b_name}
                  </button>
                </div>
              )}

              {/* Compact Manual Adjust + Undo Fallback */}
              {!live.winner_side ? (
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() =>
                        dispatchScoreAction({ type: 'MANUAL_ADJUST', side: 'a', delta: -1 })
                      }
                      data-testid="club-live-team-a-minus"
                      className="min-h-[34px] px-2.5 rounded-lg bg-white/10 hover:bg-white/20 text-white font-bold inline-flex items-center gap-0.5"
                    >
                      <Minus className="w-3 h-3" />
                      <span>1</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        dispatchScoreAction({ type: 'MANUAL_ADJUST', side: 'a', delta: 1 })
                      }
                      data-testid="club-live-team-a-plus"
                      className="min-h-[34px] px-2.5 rounded-lg bg-white/10 hover:bg-white/20 text-emerald-200 font-bold inline-flex items-center gap-0.5"
                    >
                      <Plus className="w-3 h-3" />
                      <span>1</span>
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => dispatchScoreAction({ type: 'SWITCH_SERVE' })}
                    className="text-[10px] font-semibold text-emerald-200/80 underline decoration-dotted"
                  >
                    Đảo đội giao
                  </button>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() =>
                        dispatchScoreAction({ type: 'MANUAL_ADJUST', side: 'b', delta: -1 })
                      }
                      data-testid="club-live-team-b-minus"
                      className="min-h-[34px] px-2.5 rounded-lg bg-white/10 hover:bg-white/20 text-white font-bold inline-flex items-center gap-0.5"
                    >
                      <Minus className="w-3 h-3" />
                      <span>1</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        dispatchScoreAction({ type: 'MANUAL_ADJUST', side: 'b', delta: 1 })
                      }
                      data-testid="club-live-team-b-plus"
                      className="min-h-[34px] px-2.5 rounded-lg bg-white/10 hover:bg-white/20 text-amber-200 font-bold inline-flex items-center gap-0.5"
                    >
                      <Plus className="w-3 h-3" />
                      <span>1</span>
                    </button>
                  </div>
                </div>
              ) : (
                undo_stack.length > 0 && (
                  <div className="flex justify-center">
                    <button
                      type="button"
                      onClick={() => dispatchScoreAction({ type: 'UNDO' })}
                      data-testid="club-live-undo-btn"
                      className="min-h-[36px] px-4 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-bold text-white inline-flex items-center gap-1.5"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>↩ Hoàn tác điểm cuối</span>
                    </button>
                  </div>
                )
              )}

              {scoreErr && <p className="text-[11px] text-red-300 font-semibold">{scoreErr}</p>}
            </div>
          )}
        </div>
      )}

      {/* 4. Replay Banner & 1-Tap Wall Share */}
      {room.status === 'ended' && (
        <div
          data-testid="club-live-ended-banner"
          className="bg-amber-50 border-b border-amber-200 px-3.5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
        >
          <div className="min-w-0">
            <p className="text-xs font-extrabold text-[#0F3D2E]">
              📼 Buổi phát Live đã kết thúc — Chế độ Xem lại
            </p>
            <p className="text-[11px] text-slate-600">
              {room.scoreboard_enabled
                ? `Tỷ số cuối: ${live.team_a_name} (${formatClubLiveScoreSummary(scoreboard)}) ${live.team_b_name}`
                : 'Cảm ơn anh em CLB đã cổ vũ hết mình!'}
            </p>
          </div>

          {canEndRoom && (
            <Button
              type="button"
              size="sm"
              disabled={postingWall || postedWallSuccess}
              onClick={() => void handlePostReplayToClubWall()}
              data-testid="post-replay-to-club-wall-btn"
              className="shrink-0 min-h-[42px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-xs font-bold"
            >
              {postingWall ? (
                <Loader2 className="w-4 h-4 animate-spin mr-1.5" />
              ) : postedWallSuccess ? (
                <Check className="w-4 h-4 mr-1.5 text-[#C9A227]" />
              ) : (
                <Share2 className="w-4 h-4 mr-1.5" />
              )}
              <span>
                {postedWallSuccess
                  ? 'Đã đăng lên Tường CLB!'
                  : '📤 Đăng kết quả lên Tường nhà CLB'}
              </span>
            </Button>
          )}
        </div>
      )}

      {/* 5. 1-Tap Cheer Reactions Strip */}
      <div className="bg-white border-b border-slate-200 px-3 py-2 flex items-center justify-between gap-1.5">
        <span className="text-[11px] font-bold text-slate-500 shrink-0 hidden sm:inline">
          Thả cổ vũ:
        </span>
        <div className="flex-1 grid grid-cols-5 gap-1.5">
          {CHEER_REACTIONS.map((emoji) => (
            <button
              key={emoji}
              type="button"
              onClick={() => handleCheerReaction(emoji)}
              data-testid={`cheer-reaction-${emoji}`}
              className="min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 hover:bg-amber-50 hover:border-[#C9A227] active:scale-95 text-xl flex items-center justify-center transition"
              aria-label={`Thả ${emoji}`}
            >
              {emoji}
            </button>
          ))}
        </div>
      </div>

      {/* 6. Realtime Cheer Chat Messages */}
      <div
        data-testid="club-live-chat-messages"
        className="flex-1 overflow-y-auto px-3 py-3 space-y-2.5 min-h-[200px]"
      >
        {messages.length === 0 ? (
          <p className="text-center text-xs text-slate-400 py-8">
            Chưa có bình luận cổ vũ nào — hãy gửi lời động viên đầu tiên! 🏓
          </p>
        ) : (
          messages.map((m) => {
            const isMine = m.sender_user_id === currentUserId;
            return (
              <div
                key={m.id}
                className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
              >
                <span className="text-[10px] font-semibold text-slate-500 px-1 mb-0.5">
                  {m.sender_name || memberNames[m.sender_user_id] || 'Thành viên CLB'}
                </span>
                <div
                  className={`max-w-[85%] rounded-2xl px-3 py-2 text-sm break-words shadow-2xs ${
                    isMine
                      ? 'bg-[#0F3D2E] text-white rounded-br-sm'
                      : 'bg-white border border-slate-200 text-[#0F172A] rounded-bl-sm'
                  }`}
                >
                  {m.content}
                </div>
              </div>
            );
          })
        )}
        <div ref={chatEndRef} />
      </div>

      {/* 7. Sticky Chat Composer */}
      <form
        onSubmit={(e) => void handleSendMessage(e)}
        className="sticky bottom-0 z-20 bg-white border-t border-slate-200 px-3 pt-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] flex items-center gap-2"
      >
        <Input
          data-testid="club-live-chat-input"
          value={chatInput}
          onChange={(e) => setChatInput(e.target.value)}
          placeholder="Nhắn cổ vũ anh em CLB..."
          maxLength={500}
          className="flex-1 min-h-[44px] rounded-full bg-slate-100 border-slate-200 px-4 text-base sm:text-sm"
        />
        <Button
          type="submit"
          disabled={!chatInput.trim() || sendingChat}
          data-testid="club-live-chat-send-btn"
          className="shrink-0 w-11 h-11 rounded-full bg-[#0F3D2E] hover:bg-[#165B43] text-white p-0 flex items-center justify-center"
          aria-label="Gửi cổ vũ"
        >
          {sendingChat ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <SendHorizontal className="w-4 h-4" />
          )}
        </Button>
      </form>

      {/* Pickleball Rules & Scoreboard Settings Bottom Sheet */}
      {settingsOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-[2px] p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          data-testid="club-live-settings-sheet"
        >
          <div
            className="absolute inset-0"
            onClick={() => setSettingsOpen(false)}
            aria-hidden="true"
          />
          <form
            onSubmit={(e) => void handleSaveSettings(e)}
            className="relative z-10 w-full max-w-lg rounded-t-3xl sm:rounded-3xl bg-white p-5 space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto pb-[max(1.25rem,env(safe-area-inset-bottom))]"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-base font-extrabold text-[#0F172A]">
                  ⚙️ Cài đặt Bảng điểm &amp; Luật Pickleball
                </h2>
                <p className="text-xs text-slate-500">
                  Áp dụng ngay lập tức cho cả Host &amp; thành viên đang xem Live
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                className="w-9 h-9 rounded-xl bg-slate-100 flex items-center justify-center text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <ClubLiveRulesFields rules={draftRules} onChange={setDraftRules} />

            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <Label className="text-[11px] font-semibold text-slate-600">Tên đội nhà</Label>
                <Input
                  value={draftTeamA}
                  onChange={(e) => setDraftTeamA(e.target.value)}
                  className="min-h-[40px] rounded-xl text-sm"
                  maxLength={80}
                />
              </div>
              <div className="space-y-1">
                <Label className="text-[11px] font-semibold text-slate-600">Tên đối thủ</Label>
                <Input
                  value={draftTeamB}
                  onChange={(e) => setDraftTeamB(e.target.value)}
                  className="min-h-[40px] rounded-xl text-sm"
                  maxLength={80}
                />
              </div>
            </div>

            <div className="space-y-1">
              <Label className="text-[11px] font-semibold text-slate-600">
                Ghi chú trận đấu (hiển thị dưới bảng điểm)
              </Label>
              <Input
                value={draftNote}
                onChange={(e) => setDraftNote(e.target.value)}
                placeholder="VD: Đang hòa 1-1, chuẩn bị set quyết định"
                className="min-h-[40px] rounded-xl text-sm"
                maxLength={160}
              />
            </div>

            <div className="space-y-1">
              <Label className="text-[11px] font-semibold text-slate-600">
                Đổi link YouTube / Facebook Live (tùy chọn)
              </Label>
              <Input
                type="url"
                value={draftStreamUrl}
                onChange={(e) => setDraftStreamUrl(e.target.value)}
                className="min-h-[40px] rounded-xl text-sm"
              />
            </div>

            <div className="grid grid-cols-2 gap-2 pt-1">
              <Button
                type="button"
                variant="outline"
                onClick={() => setSettingsOpen(false)}
                className="min-h-[44px] rounded-xl text-xs font-bold"
              >
                Hủy
              </Button>
              <Button
                type="submit"
                disabled={savingScore}
                data-testid="save-club-live-settings-btn"
                className="min-h-[44px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-xs font-black"
              >
                {savingScore && <Loader2 className="w-4 h-4 animate-spin mr-1.5" />}
                <span>✓ Áp dụng cài đặt</span>
              </Button>
            </div>
          </form>
        </div>
      )}

      {/* End Live Confirm Modal */}
      {endConfirmOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          data-testid="end-live-confirm-modal"
        >
          <div className="w-full max-w-md rounded-t-3xl sm:rounded-3xl bg-white p-5 space-y-4 shadow-2xl pb-[max(1.25rem,env(safe-area-inset-bottom))]">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-extrabold text-[#0F172A]">
                Kết thúc buổi phát Live?
              </h2>
              <button
                type="button"
                onClick={() => setEndConfirmOpen(false)}
                className="w-8 h-8 rounded-lg bg-slate-100 flex items-center justify-center text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              Phòng sẽ chuyển sang chế độ <strong>📼 Xem lại (Replay)</strong> và giữ nguyên lịch sử chat cổ vũ + tỷ số cuối để bạn đăng lên Tường nhà CLB.
            </p>
            <div className="grid grid-cols-2 gap-2.5">
              <Button
                type="button"
                variant="outline"
                onClick={() => setEndConfirmOpen(false)}
                className="min-h-[44px] rounded-xl font-bold text-xs"
              >
                Tiếp tục phát
              </Button>
              <Button
                type="button"
                disabled={endingRoom}
                onClick={() => void handleEndLiveRoom()}
                data-testid="confirm-end-live-btn"
                className="min-h-[44px] rounded-xl bg-[#C81E3A] hover:bg-[#a91830] text-white font-black text-xs"
              >
                {endingRoom && <Loader2 className="w-4 h-4 animate-spin mr-1.5" />}
                <span>Xác nhận kết thúc</span>
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
