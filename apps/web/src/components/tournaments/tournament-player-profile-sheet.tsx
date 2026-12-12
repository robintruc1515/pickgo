'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Check,
  Copy,
  ExternalLink,
  Link2,
  Loader2,
  Trophy,
  UserCheck,
  UserX,
  X,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { buildPublicAppUrl } from '@/lib/app-url';
import { Button } from '@/components/ui/button';
import { AvatarWithFrame } from '@/components/ui/avatar-with-frame';
import { cn } from '@/lib/utils';

export interface TappedPlayerTarget {
  tournamentId: string;
  teamId: string;
  teamName: string;
  name: string;
  avatarUrl?: string | null;
  gender?: string | null;
  rosterId?: string | null;
  playerId?: string | null;
  profileId?: string | null;
}

export interface PlayerMatchSummary {
  id: string;
  round: number;
  status: string;
  opponentName: string;
  isWinner: boolean;
  scoreText: string;
}

interface TournamentPlayerProfileSheetProps {
  target: TappedPlayerTarget | null;
  matches?: PlayerMatchSummary[];
  isAdmin?: boolean;
  isPlatformAdmin?: boolean;
  onRequestLinkGhost?: (target: TappedPlayerTarget) => void;
  onClose: () => void;
}

export function TournamentPlayerProfileSheet({
  target,
  matches = [],
  isAdmin = false,
  isPlatformAdmin = false,
  onRequestLinkGhost,
  onClose,
}: TournamentPlayerProfileSheetProps) {
  const supabase = useMemo(() => createClient(), []);
  const [loading, setLoading] = useState(false);
  const [careerStats, setCareerStats] = useState<{
    tournaments_played: number;
    matches_played: number;
    matches_won: number;
    win_rate: number;
  } | null>(null);
  const [profileInfo, setProfileInfo] = useState<{
    display_name: string | null;
    avatar_url: string | null;
  } | null>(null);
  const [busyAction, setBusyAction] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    if (!target) return;
    setFeedback(null);
    setCopiedLink(false);
    setCareerStats(null);
    setProfileInfo(null);

    let active = true;
    async function load() {
      if (!target) return;
      if (!target.profileId && !target.playerId) return;
      setLoading(true);
      try {
        if (target.profileId) {
          const { data: prof } = await supabase
            .from('profiles')
            .select('display_name, full_name, name, avatar_url')
            .eq('id', target.profileId)
            .maybeSingle();
          if (active && prof) {
            setProfileInfo({
              display_name: prof.display_name || prof.full_name || prof.name || target.name,
              avatar_url: prof.avatar_url,
            });
          }
        }

        if (target.playerId) {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const { data: stats } = await (supabase as any)
            .from('v_player_career_stats')
            .select('tournaments_played, matches_played, matches_won, win_rate')
            .eq('player_id', target.playerId)
            .maybeSingle();
          if (active && stats) {
            setCareerStats(stats);
          }
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [supabase, target]);

  if (!target) return null;

  const isLinked = Boolean(target.profileId);
  const displayName = profileInfo?.display_name ?? target.name;
  const displayAvatar = profileInfo?.avatar_url ?? target.avatarUrl ?? null;

  const handleCopyClaimLink = async () => {
    if (busyAction || !target.rosterId) return;
    setBusyAction(true);
    setFeedback(null);
    try {
      const { data, error } = await supabase.rpc('create_tournament_player_claim_link', {
        p_tournament_id: target.tournamentId,
        p_team_id: target.teamId,
        p_roster_id: target.rosterId,
        p_player_id: target.playerId ?? undefined,
      });
      if (error) {
        setFeedback({ type: 'err', text: `Lỗi: ${error.message}` });
        return;
      }
      const token = (data as unknown as { token?: string })?.token;
      if (token) {
        const url = buildPublicAppUrl(`/claim-player/${token}`);
        await navigator.clipboard.writeText(url).catch(() => {});
        setCopiedLink(true);
        setFeedback({ type: 'ok', text: 'Đã tạo & sao chép link nhận tên VĐV!' });
        setTimeout(() => setCopiedLink(false), 2500);
      }
    } finally {
      setBusyAction(false);
    }
  };

  const handleSelfClaim = async () => {
    if (busyAction) return;
    setBusyAction(true);
    setFeedback(null);
    try {
      const { error } = await supabase.rpc('request_tournament_player_claim', {
        p_tournament_id: target.tournamentId,
        p_team_id: target.teamId,
        p_target_roster_id: target.rosterId ?? undefined,
        p_target_player_id: target.playerId ?? undefined,
      });
      if (error) {
        setFeedback({
          type: 'err',
          text: error.message.includes('UNAUTHORIZED')
            ? 'Vui lòng đăng nhập PickGo để xác nhận tên.'
            : `Lỗi: ${error.message}`,
        });
        return;
      }
      setFeedback({ type: 'ok', text: 'Đã gửi yêu cầu xác nhận tên cho BTC!' });
    } finally {
      setBusyAction(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Hồ sơ VĐV ${displayName}`}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/55 p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-t-3xl sm:rounded-2xl bg-white p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] space-y-4 shadow-2xl max-h-[88vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-3 min-w-0">
            {isLinked || displayAvatar ? (
              <AvatarWithFrame src={displayAvatar} name={displayName} size="md" />
            ) : (
              <div className="flex h-12 w-12 items-center justify-center rounded-full bg-slate-100 text-slate-500 shrink-0">
                <UserX className="h-5 w-5" />
              </div>
            )}
            <div className="min-w-0">
              <h3 className="text-base font-extrabold text-[#0F172A] truncate">{displayName}</h3>
              <p className="text-xs text-slate-500 truncate">Đội: {target.teamName}</p>
              <div className="mt-1 flex flex-wrap items-center gap-1.5">
                {isLinked ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-[11px] font-bold text-[#0F3D2E]">
                    <UserCheck className="w-3 h-3" />
                    Đã liên kết PickGo
                  </span>
                ) : (
                  <span className="inline-block rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800">
                    Chưa liên kết tài khoản
                  </span>
                )}
                {target.gender && (
                  <span
                    className={cn(
                      'rounded-full px-2 py-0.5 text-[11px] font-semibold',
                      target.gender === 'male'
                        ? 'bg-sky-100 text-sky-800'
                        : 'bg-pink-100 text-pink-800',
                    )}
                  >
                    {target.gender === 'male' ? 'Nam' : 'Nữ'}
                  </span>
                )}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full text-slate-500 hover:bg-slate-100 shrink-0"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Career stats (if available) */}
        {loading ? (
          <div className="py-4 flex items-center justify-center gap-2 text-xs text-slate-500">
            <Loader2 className="w-4 h-4 animate-spin" />
            Đang tải thống kê VĐV...
          </div>
        ) : (
          careerStats && (
            <div className="grid grid-cols-3 gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-center tabular-nums">
              <div>
                <p className="text-sm font-bold text-[#0F172A]">{careerStats.tournaments_played}</p>
                <p className="text-[11px] text-slate-500">Giải đã đấu</p>
              </div>
              <div>
                <p className="text-sm font-bold text-[#0F172A]">
                  {careerStats.matches_won}/{careerStats.matches_played}
                </p>
                <p className="text-[11px] text-slate-500">Thắng / Trận</p>
              </div>
              <div>
                <p className="text-sm font-bold text-[#0F3D2E]">{careerStats.win_rate}%</p>
                <p className="text-[11px] text-slate-500">Tỷ lệ thắng</p>
              </div>
            </div>
          )
        )}

        {/* Matches in current tournament */}
        <div className="space-y-2">
          <p className="text-xs font-bold uppercase tracking-wide text-slate-600 flex items-center gap-1.5">
            <Trophy className="w-3.5 h-3.5 text-[#C9A227]" />
            <span>Trận đấu trong giải ({matches.length})</span>
          </p>
          {matches.length === 0 ? (
            <p className="rounded-xl border border-slate-100 bg-slate-50 px-3 py-2.5 text-xs text-slate-500">
              Chưa có lịch trận đấu cho VĐV này.
            </p>
          ) : (
            <div className="space-y-1.5 max-h-44 overflow-y-auto">
              {matches.map((m) => (
                <div
                  key={m.id}
                  className="rounded-xl border border-slate-200 bg-white px-3 py-2 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <span className="font-bold text-slate-500 mr-1.5">V{m.round}</span>
                    <span className="font-semibold text-slate-900 truncate">
                      vs {m.opponentName}
                    </span>
                  </div>
                  <span
                    className={cn(
                      'font-bold tabular-nums shrink-0',
                      m.isWinner ? 'text-[#0F3D2E]' : 'text-slate-600',
                    )}
                  >
                    {m.scoreText}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        {feedback && (
          <p
            className={cn(
              'rounded-xl px-3 py-2 text-xs font-medium border',
              feedback.type === 'ok'
                ? 'bg-emerald-50 border-emerald-200 text-[#0F3D2E]'
                : 'bg-rose-50 border-rose-200 text-rose-700',
            )}
          >
            {feedback.text}
          </p>
        )}

        {/* Actions */}
        <div className="space-y-2 pt-1">
          {isLinked && target.profileId && (
            <Link href={`/members/${target.profileId}`} className="block">
              <Button className="w-full min-h-[44px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-sm font-bold">
                Xem hồ sơ đầy đủ
                <ExternalLink className="w-4 h-4 ml-1.5" />
              </Button>
            </Link>
          )}

          {!isLinked && isPlatformAdmin && target.playerId && onRequestLinkGhost && (
            <Button
              type="button"
              onClick={() => {
                const currentTarget = target;
                onClose();
                onRequestLinkGhost(currentTarget);
              }}
              data-testid="sheet-link-ghost-btn"
              className="w-full min-h-[44px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-sm font-bold"
            >
              <Link2 className="w-4 h-4 mr-1.5" />
              Liên kết tài khoản PickGo
            </Button>
          )}

          {!isLinked && isAdmin && target.rosterId && (
            <Button
              type="button"
              disabled={busyAction}
              onClick={() => void handleCopyClaimLink()}
              className="w-full min-h-[44px] rounded-xl bg-[#C9A227] hover:bg-[#D4AF37] text-[#0F3D2E] text-sm font-extrabold"
            >
              {busyAction ? (
                <Loader2 className="w-4 h-4 animate-spin mr-1.5" />
              ) : copiedLink ? (
                <Check className="w-4 h-4 mr-1.5" />
              ) : (
                <Copy className="w-4 h-4 mr-1.5" />
              )}
              {copiedLink ? 'Đã chép link nhận tên!' : 'Tạo & Chép link nhận tên'}
            </Button>
          )}

          {!isLinked && !isAdmin && (target.rosterId || target.playerId) && (
            <Button
              type="button"
              disabled={busyAction}
              onClick={() => void handleSelfClaim()}
              className="w-full min-h-[44px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-sm font-bold"
            >
              {busyAction && <Loader2 className="w-4 h-4 animate-spin mr-1.5" />}
              🙋 Xác nhận đây là tôi
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
