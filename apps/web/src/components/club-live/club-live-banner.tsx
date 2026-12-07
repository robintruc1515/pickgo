'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, Radio, Tv } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { useRealtimeResync } from '@/hooks/use-realtime-resync';
import {
  formatClubLiveScoreSummary,
  normalizeClubLiveScoreboard,
  type ClubLiveScoreboardState,
} from '@/lib/club-live';

interface BannerLiveRoom {
  id: string;
  title: string;
  external_tournament_name: string | null;
  host_user_id: string;
  host_name: string;
  scoreboard_enabled: boolean;
  scoreboard_state: ClubLiveScoreboardState;
}

export function ClubLiveBanner({
  clubId,
  clubPathSegment,
}: {
  clubId: string;
  clubPathSegment?: string;
}) {
  const supabase = useMemo(() => createClient(), []);
  const [rooms, setRooms] = useState<BannerLiveRoom[]>([]);

  const loadLiveRooms = useCallback(async () => {
    const { data, error } = await supabase
      .from('club_live_rooms')
      .select('id, title, external_tournament_name, host_user_id, scoreboard_enabled, scoreboard_state')
      .eq('club_id', clubId)
      .eq('status', 'live')
      .order('started_at', { ascending: false })
      .limit(3);

    if (error || !data || data.length === 0) {
      setRooms([]);
      return;
    }

    const hostIds = Array.from(new Set(data.map((r) => r.host_user_id)));
    const { data: profiles } = await supabase
      .from('profiles')
      .select('id, display_name, full_name, name')
      .in('id', hostIds);

    const nameMap = new Map<string, string>();
    for (const p of profiles ?? []) {
      nameMap.set(p.id, p.display_name || p.full_name || p.name || 'Thành viên CLB');
    }

    setRooms(
      data.map((r) => ({
        id: r.id,
        title: r.title,
        external_tournament_name: r.external_tournament_name,
        host_user_id: r.host_user_id,
        host_name: nameMap.get(r.host_user_id) ?? 'Thành viên CLB',
        scoreboard_enabled: r.scoreboard_enabled,
        scoreboard_state: normalizeClubLiveScoreboard(r.scoreboard_state),
      })),
    );
  }, [supabase, clubId]);

  useEffect(() => {
    void loadLiveRooms();
  }, [loadLiveRooms]);

  useRealtimeResync(
    `club-live-banner-${clubId}`,
    loadLiveRooms,
    [{ event: '*', table: 'club_live_rooms', filter: `club_id=eq.${clubId}` }],
  );

  if (rooms.length === 0) return null;

  const primary = rooms[0];
  const segment = clubPathSegment || clubId;
  const href = `/clubs/${segment}/live/${primary.id}`;

  return (
    <div
      data-testid="club-live-active-banner"
      className="w-full rounded-none border-y-2 border-x-0 border-[#C9A227] bg-gradient-to-r from-[#0F3D2E] via-[#165B43] to-[#0F3D2E] text-white px-3.5 py-3 md:rounded-2xl md:border-2 md:px-4 md:shadow-md"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 rounded-full bg-[#C81E3A] px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider text-white">
              <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
              <span>ĐANG PHÁT LIVE</span>
            </span>
            <span className="text-[11px] font-bold text-[#FDE68A] truncate">
              {primary.host_name}
            </span>
            {rooms.length > 1 && (
              <Link
                href={`/clubs/${segment}/live`}
                className="text-[10px] font-bold underline decoration-dotted text-emerald-100"
              >
                +{rooms.length - 1} phòng khác
              </Link>
            )}
          </div>

          <p className="text-sm font-extrabold text-white leading-snug truncate">
            {primary.title}
          </p>

          <div className="flex flex-wrap items-center gap-2 text-[11px] text-emerald-100/90">
            {primary.external_tournament_name && (
              <span className="inline-flex items-center gap-1 truncate max-w-full">
                <Tv className="w-3 h-3 text-[#C9A227] shrink-0" />
                <span className="truncate">{primary.external_tournament_name}</span>
              </span>
            )}
            {primary.scoreboard_enabled && (
              <span
                data-testid="club-live-banner-score"
                className="inline-flex items-center gap-1 rounded-md bg-black/30 border border-[#C9A227]/45 px-2 py-0.5 font-mono font-bold text-[#FDE68A] tabular-nums"
              >
                <span>{primary.scoreboard_state.live.team_a_name}</span>
                <span className="text-white">
                  {formatClubLiveScoreSummary(primary.scoreboard_state)}
                </span>
                <span>{primary.scoreboard_state.live.team_b_name}</span>
              </span>
            )}
          </div>
        </div>

        <Link
          href={href}
          data-testid="club-live-banner-cta"
          className="shrink-0 min-h-[44px] px-4 rounded-xl bg-[#C9A227] hover:bg-[#D4AF37] text-[#071D15] text-xs font-black inline-flex items-center justify-center gap-1.5 shadow-sm transition active:scale-95"
        >
          <Radio className="w-4 h-4" />
          <span>Vào cổ vũ</span>
          <ArrowRight className="w-4 h-4" />
        </Link>
      </div>
    </div>
  );
}
