'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, Radio, Tv, Users, X } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { parseLivestreamEmbed } from '@/lib/livestream-embed';
import {
  createDefaultClubLiveScoreboard,
  type ClubLiveRules,
} from '@/lib/club-live';
import { ClubLiveRulesFields } from '@/components/club-live/club-live-rules-fields';

export interface ClubLiveMemberOption {
  userId: string;
  name: string;
}

export function CreateClubLiveSheet({
  open,
  clubId,
  clubPathSegment,
  currentUserId,
  members,
  onClose,
  onCreated,
}: {
  open: boolean;
  clubId: string;
  clubPathSegment: string;
  currentUserId: string;
  members: ClubLiveMemberOption[];
  onClose: () => void;
  onCreated?: (roomId: string) => void;
}) {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);

  const [title, setTitle] = useState('');
  const [externalTournament, setExternalTournament] = useState('');
  const [streamUrl, setStreamUrl] = useState('');
  const [scoreboardEnabled, setScoreboardEnabled] = useState(true);
  const [teamAName, setTeamAName] = useState('Đội nhà');
  const [teamBName, setTeamBName] = useState('Đối thủ');
  const [rules, setRules] = useState<ClubLiveRules>(() => createDefaultClubLiveScoreboard().rules);
  const [coScorerUserId, setCoScorerUserId] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
  }, [open]);

  if (!open) return null;

  const parsedEmbed = parseLivestreamEmbed(streamUrl);
  const otherMembers = members.filter((m) => m.userId !== currentUserId);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = title.trim();
    const cleanUrl = streamUrl.trim();

    if (!cleanTitle) {
      setErrorMsg('Vui lòng nhập tiêu đề trận đấu đang phát.');
      return;
    }
    if (!parsedEmbed.valid) {
      setErrorMsg('Vui lòng dán link YouTube Live hoặc Facebook Live hợp lệ (https://...).');
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);
    try {
      const initialScoreboard = createDefaultClubLiveScoreboard({
        team_a_name: teamAName,
        team_b_name: teamBName,
        rules,
      });

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase as any).rpc('create_club_live_room', {
        p_club_id: clubId,
        p_title: cleanTitle,
        p_external_tournament_name: externalTournament.trim() || null,
        p_stream_url: cleanUrl,
        p_stream_source_type: parsedEmbed.platform,
        p_scoreboard_enabled: scoreboardEnabled,
        p_scoreboard_state: initialScoreboard,
        p_co_scorer_user_id: coScorerUserId || null,
      });

      if (error) {
        const msg = error.message?.includes('FORBIDDEN_CLUB_MEMBER_ONLY')
          ? 'Chỉ thành viên đang hoạt động trong CLB mới được mở phòng Livestream.'
          : error.message?.includes('INVALID_STREAM_URL')
            ? 'Link phát Live phải bắt đầu bằng https:// hoặc http://'
            : `Không thể mở phòng Live: ${error.message}`;
        setErrorMsg(msg);
        return;
      }

      const createdRoomId = (data as { room_id?: string } | null)?.room_id;
      if (!createdRoomId) {
        setErrorMsg('Không nhận được mã phòng từ hệ thống.');
        return;
      }

      void fetch(`/api/clubs/${clubId}/live/notify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ roomId: createdRoomId }),
      }).catch(() => {});

      onCreated?.(createdRoomId);
      onClose();
      router.push(`/clubs/${clubPathSegment}/live/${createdRoomId}`);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-[2px] p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="create-club-live-title"
      data-testid="create-club-live-sheet"
    >
      <div className="absolute inset-0" onClick={onClose} aria-hidden="true" />
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="relative z-10 w-full max-w-lg rounded-t-3xl sm:rounded-3xl bg-white shadow-2xl border border-slate-200 max-h-[92vh] overflow-y-auto pb-[max(1.25rem,env(safe-area-inset-bottom))]"
      >
        <div className="sm:hidden flex justify-center pt-2.5 pb-1">
          <div className="w-10 h-1 rounded-full bg-slate-300" />
        </div>

        <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-slate-100">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-9 h-9 rounded-xl bg-[#C81E3A] text-white flex items-center justify-center shrink-0">
              <Radio className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <h2
                id="create-club-live-title"
                className="text-base font-extrabold text-[#0F172A] truncate"
              >
                Mở Phòng Livestream Cổ Vũ CLB
              </h2>
              <p className="text-xs text-slate-500">
                Chỉ thành viên CLB mới xem được &amp; cổ vũ trực tiếp
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="w-9 h-9 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 flex items-center justify-center text-slate-600 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="club-live-title" className="text-xs font-bold text-slate-700">
              Tiêu đề trận đấu *
            </Label>
            <Input
              id="club-live-title"
              data-testid="club-live-title-input"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="VD: Tứ kết Đôi Nam — Anh em Gáy Sớm"
              className="min-h-[44px] rounded-xl text-base sm:text-sm"
              maxLength={160}
              required
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="club-live-ext-tour" className="text-xs font-bold text-slate-700">
              Tên giải đấu bên ngoài (tùy chọn)
            </Label>
            <Input
              id="club-live-ext-tour"
              data-testid="club-live-ext-tour-input"
              value={externalTournament}
              onChange={(e) => setExternalTournament(e.target.value)}
              placeholder="VD: Giải Mở Rộng Đà Nẵng"
              className="min-h-[44px] rounded-xl text-base sm:text-sm"
              maxLength={140}
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="club-live-url" className="text-xs font-bold text-slate-700">
                Link YouTube Live / Facebook Live *
              </Label>
              {streamUrl.trim() && parsedEmbed.valid && (
                <span
                  data-testid="club-live-detected-platform"
                  className="rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-[11px] font-bold text-[#0F3D2E]"
                >
                  <Tv className="w-3 h-3 inline mr-1" />
                  {parsedEmbed.platformLabel}
                </span>
              )}
            </div>
            <Input
              id="club-live-url"
              data-testid="club-live-url-input"
              type="url"
              inputMode="url"
              value={streamUrl}
              onChange={(e) => setStreamUrl(e.target.value)}
              placeholder="https://youtube.com/live/... hoặc https://facebook.com/.../videos/..."
              className="min-h-[44px] rounded-xl text-base sm:text-sm"
              required
            />
          </div>

          {/* Mini Scoreboard Switch + Pickleball Rules Setup */}
          <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="text-xs font-extrabold text-[#0F3D2E]">
                  Bảng tỷ số mini &amp; Luật Pickleball
                </p>
                <p className="text-[11px] text-slate-500">
                  Side-out / Rally, chạm 11/15/21, cách 2, Bo3 — đồng bộ mọi máy
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={scoreboardEnabled}
                onClick={() => setScoreboardEnabled((v) => !v)}
                className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors ${
                  scoreboardEnabled ? 'bg-[#0F3D2E]' : 'bg-slate-300'
                }`}
              >
                <span
                  className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                    scoreboardEnabled ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>

            {scoreboardEnabled && (
              <div className="space-y-3 pt-2 border-t border-slate-200">
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <Label className="text-[11px] font-semibold text-slate-600">Đội nhà</Label>
                    <Input
                      data-testid="club-live-team-a-input"
                      value={teamAName}
                      onChange={(e) => setTeamAName(e.target.value)}
                      placeholder="Đội nhà"
                      className="min-h-[40px] rounded-xl bg-white text-sm"
                      maxLength={80}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[11px] font-semibold text-slate-600">Đối thủ</Label>
                    <Input
                      data-testid="club-live-team-b-input"
                      value={teamBName}
                      onChange={(e) => setTeamBName(e.target.value)}
                      placeholder="Đối thủ"
                      className="min-h-[40px] rounded-xl bg-white text-sm"
                      maxLength={80}
                    />
                  </div>
                </div>

                <ClubLiveRulesFields rules={rules} onChange={setRules} />

                {otherMembers.length > 0 && (
                  <div className="space-y-1">
                    <Label
                      htmlFor="club-live-coscorer"
                      className="text-[11px] font-semibold text-slate-600 flex items-center gap-1"
                    >
                      <Users className="w-3.5 h-3.5 text-[#0F3D2E]" />
                      <span>Người phụ cập nhật điểm đi cùng (tùy chọn)</span>
                    </Label>
                    <select
                      id="club-live-coscorer"
                      value={coScorerUserId}
                      onChange={(e) => setCoScorerUserId(e.target.value)}
                      className="w-full min-h-[42px] rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900"
                    >
                      <option value="">Không chọn (chỉ mình tôi &amp; Admin CLB)</option>
                      {otherMembers.map((m) => (
                        <option key={m.userId} value={m.userId}>
                          {m.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
            )}
          </div>

          {errorMsg && (
            <div
              data-testid="create-club-live-error"
              className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700"
            >
              {errorMsg}
            </div>
          )}

          <Button
            type="submit"
            disabled={submitting}
            data-testid="submit-create-club-live-btn"
            className="w-full min-h-[48px] rounded-2xl bg-[#C81E3A] hover:bg-[#a91830] text-white font-black text-sm shadow-md"
          >
            {submitting ? (
              <Loader2 className="w-4 h-4 animate-spin mr-2" />
            ) : (
              <Radio className="w-4 h-4 mr-2" />
            )}
            <span>🔴 Mở Phòng &amp; Gọi CLB vào cổ vũ</span>
          </Button>
        </div>
      </form>
    </div>
  );
}
