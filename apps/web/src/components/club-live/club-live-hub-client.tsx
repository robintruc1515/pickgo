'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, ArrowRight, Eye, Film, Plus, Radio, Tv } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { useRealtimeResync } from '@/hooks/use-realtime-resync';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import {
  CreateClubLiveSheet,
  type ClubLiveMemberOption,
} from '@/components/club-live/create-club-live-sheet';
import {
  formatClubLiveScoreSummary,
  formatWaterScoringRuleBadge,
  normalizeClubLiveScoreboard,
  type ClubLiveRoomItem,
} from '@/lib/club-live';

export function ClubLiveHubClient({
  clubId,
  clubName,
  clubPathSegment,
  currentUserId,
  initialRooms,
  members,
  initialCreateOpen = false,
}: {
  clubId: string;
  clubName: string;
  clubPathSegment: string;
  currentUserId: string;
  initialRooms: ClubLiveRoomItem[];
  members: ClubLiveMemberOption[];
  initialCreateOpen?: boolean;
}) {
  const supabase = useMemo(() => createClient(), []);
  const [rooms, setRooms] = useState<ClubLiveRoomItem[]>(initialRooms);
  const [createOpen, setCreateOpen] = useState(initialCreateOpen);

  useEffect(() => {
    setRooms(initialRooms);
  }, [initialRooms]);

  useEffect(() => {
    if (initialCreateOpen) {
      setCreateOpen(true);
    }
  }, [initialCreateOpen]);

  const memberNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const m of members) {
      map.set(m.userId, m.name);
    }
    return map;
  }, [members]);

  const refetchRooms = useCallback(async () => {
    const { data, error } = await supabase
      .from('club_live_rooms')
      .select('*')
      .eq('club_id', clubId)
      .order('started_at', { ascending: false })
      .limit(30);

    if (error || !data) return;

    setRooms(
      data.map((r) => ({
        ...r,
        stream_source_type: r.stream_source_type as ClubLiveRoomItem['stream_source_type'],
        status: r.status as ClubLiveRoomItem['status'],
        scoreboard_state: normalizeClubLiveScoreboard(r.scoreboard_state),
        host_name: memberNameMap.get(r.host_user_id) ?? 'Thành viên CLB',
        co_scorer_name: r.co_scorer_user_id
          ? (memberNameMap.get(r.co_scorer_user_id) ?? null)
          : null,
      })),
    );
  }, [supabase, clubId, memberNameMap]);

  useRealtimeResync(
    `club-live-hub-${clubId}`,
    refetchRooms,
    [{ event: '*', table: 'club_live_rooms', filter: `club_id=eq.${clubId}` }],
  );

  const liveRooms = rooms.filter((r) => r.status === 'live');
  const endedRooms = rooms.filter((r) => r.status === 'ended');

  return (
    <div className="max-w-3xl mx-auto space-y-5 overflow-x-clip">
      <div className="rounded-2xl bg-gradient-to-br from-[#0F3D2E] to-[#165B43] text-white p-4 sm:p-5 shadow-md">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <Link
              href={`/clubs/${clubPathSegment}/feed`}
              className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-200 hover:text-white mb-1.5"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Quay lại {clubName}</span>
            </Link>
            <h1 className="text-lg sm:text-xl font-extrabold tracking-tight">
              🔴 Phòng Livestream Cổ Vũ CLB
            </h1>
            <p className="text-xs text-emerald-100/85 mt-0.5">
              Phát giải ngoài về nội bộ CLB — bảng điểm Pickleball &amp; chat cổ vũ thời gian thực.
            </p>
          </div>

          <Button
            type="button"
            onClick={() => setCreateOpen(true)}
            data-testid="open-create-club-live-btn"
            className="shrink-0 min-h-[44px] rounded-xl bg-[#C81E3A] hover:bg-[#a91830] text-white text-xs font-black px-3.5 shadow"
          >
            <Plus className="w-4 h-4 mr-1" />
            <span>Mở Phòng Live</span>
          </Button>
        </div>
      </div>

      {/* Section 1: Đang phát Live */}
      <section className="space-y-3" data-testid="club-live-active-section">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-extrabold uppercase tracking-wide text-[#0F3D2E] flex items-center gap-1.5">
            <Radio className="w-4 h-4 text-[#C81E3A]" />
            <span>Đang phát Live ({liveRooms.length})</span>
          </h2>
        </div>

        {liveRooms.length === 0 ? (
          <Card className="border-dashed border-slate-300 bg-white/80">
            <CardContent className="py-8 text-center space-y-3">
              <p className="text-sm font-semibold text-slate-600">
                Hiện chưa có thành viên nào đang phát Live trong {clubName}.
              </p>
              <Button
                type="button"
                onClick={() => setCreateOpen(true)}
                className="min-h-[44px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-xs font-bold"
              >
                <Radio className="w-4 h-4 mr-1.5 text-[#F87171]" />
                <span>Mở phòng cổ vũ ngay</span>
              </Button>
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-3">
            {liveRooms.map((room) => (
              <Card
                key={room.id}
                data-testid={`club-live-card-${room.id}`}
                className="border-2 border-[#C9A227]/70 bg-white shadow-sm overflow-hidden"
              >
                <CardContent className="p-4 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="inline-flex items-center gap-1 rounded-full bg-[#C81E3A] px-2.5 py-0.5 text-[10px] font-black text-white">
                          <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
                          <span>LIVE</span>
                        </span>
                        <span className="text-xs font-bold text-[#0F3D2E]">
                          {room.host_name || 'Thành viên CLB'}
                        </span>
                      </div>
                      <h3 className="text-base font-extrabold text-[#0F172A] leading-snug">
                        {room.title}
                      </h3>
                      {room.external_tournament_name && (
                        <p className="text-xs text-slate-500 flex items-center gap-1">
                          <Tv className="w-3.5 h-3.5 text-[#C9A227] shrink-0" />
                          <span className="truncate">{room.external_tournament_name}</span>
                        </p>
                      )}
                      {room.scoreboard_enabled && (
                        <p className="text-[11px] font-semibold text-emerald-700">
                          {formatWaterScoringRuleBadge(room.scoreboard_state.rules)}
                        </p>
                      )}
                    </div>

                    <Link
                      href={`/clubs/${clubPathSegment}/live/${room.id}`}
                      data-testid={`enter-live-room-${room.id}`}
                      className="shrink-0 min-h-[44px] px-3.5 rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-xs font-extrabold inline-flex items-center gap-1.5"
                    >
                      <span>Vào cổ vũ</span>
                      <ArrowRight className="w-4 h-4" />
                    </Link>
                  </div>

                  {room.scoreboard_enabled && (
                    <div className="rounded-xl bg-[#0F3D2E] text-white px-3.5 py-2.5 flex items-center justify-between gap-3 tabular-nums">
                      <span className="text-xs font-bold truncate flex-1">
                        {room.scoreboard_state.live.team_a_name}
                      </span>
                      <span className="rounded-lg bg-[#071D15] border border-[#C9A227]/60 px-2.5 py-1 text-sm font-black text-[#FDE68A] shrink-0">
                        {formatClubLiveScoreSummary(room.scoreboard_state)}
                      </span>
                      <span className="text-xs font-bold truncate flex-1 text-right">
                        {room.scoreboard_state.live.team_b_name}
                      </span>
                    </div>
                  )}
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </section>

      {/* Section 2: Xem lại gần đây */}
      <section className="space-y-3" data-testid="club-live-replay-section">
        <h2 className="text-sm font-extrabold uppercase tracking-wide text-slate-700 flex items-center gap-1.5">
          <Film className="w-4 h-4 text-[#0F3D2E]" />
          <span>Xem lại gần đây ({endedRooms.length})</span>
        </h2>

        {endedRooms.length === 0 ? (
          <p className="text-xs text-slate-500 py-3">
            Chưa có bản phát lại nào được lưu trong CLB.
          </p>
        ) : (
          <div className="space-y-2.5">
            {endedRooms.map((room) => (
              <Card
                key={room.id}
                data-testid={`club-replay-card-${room.id}`}
                className="border-slate-200 bg-white"
              >
                <CardContent className="p-3.5 flex items-center justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge variant="default">📼 XEM LẠI</Badge>
                      <span className="text-xs font-semibold text-slate-600">
                        {room.host_name || 'Thành viên CLB'}
                      </span>
                      {room.viewer_peak_count > 0 && (
                        <span className="text-[11px] text-slate-500 inline-flex items-center gap-1 tabular-nums">
                          <Eye className="w-3 h-3" />
                          <span>{room.viewer_peak_count}</span>
                        </span>
                      )}
                    </div>
                    <p className="text-sm font-bold text-[#0F172A] truncate">{room.title}</p>
                    {room.scoreboard_enabled && (
                      <p className="text-xs font-semibold text-[#0F3D2E] tabular-nums">
                        {room.scoreboard_state.live.team_a_name} (
                        {formatClubLiveScoreSummary(room.scoreboard_state)}){' '}
                        {room.scoreboard_state.live.team_b_name}
                      </p>
                    )}
                  </div>

                  <Link
                    href={`/clubs/${clubPathSegment}/live/${room.id}`}
                    className="shrink-0 min-h-[40px] px-3 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[#0F3D2E] text-xs font-bold inline-flex items-center gap-1"
                  >
                    <span>Xem lại</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </Link>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </section>

      <CreateClubLiveSheet
        open={createOpen}
        clubId={clubId}
        clubPathSegment={clubPathSegment}
        currentUserId={currentUserId}
        members={members}
        onClose={() => setCreateOpen(false)}
      />
    </div>
  );
}
