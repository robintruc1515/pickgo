'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  CalendarClock,
  Check,
  Loader2,
  MapPin,
  Search,
  Swords,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  DEFAULT_ROTATING_RANKING_MODE,
  getScarRotationPreviewMeta,
  type RotatingRankingMode,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { UnifiedPageHeader } from '@/components/ui/unified-page-header';
import { RankingModeSelector } from '@/components/tournaments/ranking-mode-selector';
import { loadScarInviteCandidates } from '@/lib/scar/queries';
import type { ScarCandidatePlayer } from '@/lib/scar/types';
import { resolveMediaUrl } from '@/lib/media/storage-adapter';

interface ClubOption {
  id: string;
  name: string;
}

function defaultLocalDatetimeValue(): string {
  const now = new Date();
  now.setMinutes(now.getMinutes() - now.getTimezoneOffset());
  return now.toISOString().slice(0, 16);
}

export function ScarSessionCreateClient({
  currentUserId,
  currentUserName,
  clubs,
  initialClubId = null,
}: {
  currentUserId: string;
  currentUserName: string;
  clubs: ClubOption[];
  initialClubId?: string | null;
}) {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);

  const [title, setTitle] = useState('Kèo Giao Lưu Kiếm Sẹo');
  const [location, setLocation] = useState('');
  const [scheduledAt, setScheduledAt] = useState(defaultLocalDatetimeValue);
  const [clubId, setClubId] = useState<string>(initialClubId ?? '');
  const [targetScore, setTargetScore] = useState<11 | 15>(11);
  const [winByTwo, setWinByTwo] = useState(false);
  const [scoringMode, setScoringMode] = useState<'side_out' | 'rally'>('side_out');
  const [pairingMode, setPairingMode] = useState<'free_pairing' | 'random_partner_rotation'>(
    'free_pairing',
  );
  const [shortCycleFor10, setShortCycleFor10] = useState(false);
  const [court1Name, setCourt1Name] = useState('Sân 1');
  const [court2Name, setCourt2Name] = useState('Sân 2');
  const [rankingMode, setRankingMode] = useState<RotatingRankingMode>(
    DEFAULT_ROTATING_RANKING_MODE,
  );
  const [customTieBreakNote, setCustomTieBreakNote] = useState('');

  const [inviteTab, setInviteTab] = useState<'friends' | 'club' | 'guest'>(
    initialClubId ? 'club' : 'friends',
  );
  const [query, setQuery] = useState('');
  const [loadingCandidates, setLoadingCandidates] = useState(true);
  const [friends, setFriends] = useState<ScarCandidatePlayer[]>([]);
  const [clubMembers, setClubMembers] = useState<ScarCandidatePlayer[]>([]);

  const [selectedMap, setSelectedMap] = useState<Record<string, ScarCandidatePlayer>>({});
  const [guestNameInput, setGuestNameInput] = useState('');
  const [guestNames, setGuestNames] = useState<string[]>([]);

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoadingCandidates(true);
    void loadScarInviteCandidates(supabase, currentUserId, clubId || null)
      .then((res) => {
        if (!active) return;
        setFriends(res.friends);
        setClubMembers(res.clubMembers);
      })
      .finally(() => {
        if (active) setLoadingCandidates(false);
      });
    return () => {
      active = false;
    };
  }, [clubId, currentUserId, supabase]);

  const selectedList = useMemo(() => Object.values(selectedMap), [selectedMap]);
  const totalSelectedCount = 1 + selectedList.length + guestNames.length; // +1 for Host
  const isUnderRecommended = totalSelectedCount < 6;
  const rotationPreview = useMemo(
    () => getScarRotationPreviewMeta(totalSelectedCount, shortCycleFor10),
    [totalSelectedCount, shortCycleFor10],
  );

  const visibleCandidates = useMemo(() => {
    const source = inviteTab === 'friends' ? friends : clubMembers;
    const q = query.trim().toLowerCase();
    if (!q) return source;
    return source.filter((c) => c.name.toLowerCase().includes(q));
  }, [clubMembers, friends, inviteTab, query]);

  const toggleCandidate = (candidate: ScarCandidatePlayer) => {
    setSelectedMap((prev) => {
      const next = { ...prev };
      if (next[candidate.key]) {
        delete next[candidate.key];
      } else {
        next[candidate.key] = candidate;
      }
      return next;
    });
  };

  const handleAddGuest = () => {
    const trimmed = guestNameInput.trim();
    if (!trimmed) return;
    if (guestNames.some((g) => g.toLowerCase() === trimmed.toLowerCase())) {
      setGuestNameInput('');
      return;
    }
    setGuestNames((prev) => [...prev, trimmed]);
    setGuestNameInput('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || submitting) return;

    setSubmitting(true);
    setErrorMsg(null);

    const invitedPlayerIds: string[] = [];
    const invitedUserIds: string[] = [];
    const inviteSources: Record<string, string> = {};

    selectedList.forEach((c) => {
      if (c.user_id) {
        invitedUserIds.push(c.user_id);
        inviteSources[c.user_id] = c.kind === 'friend_user' ? 'friend' : 'club';
      } else if (c.player_id) {
        invitedPlayerIds.push(c.player_id);
        inviteSources[c.player_id] = 'club';
      }
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error } = await (supabase as any).rpc('create_scar_session', {
      p_title: title.trim(),
      p_club_id: clubId || null,
      p_location: location.trim() || null,
      p_scheduled_at: scheduledAt ? new Date(scheduledAt).toISOString() : new Date().toISOString(),
      p_min_players: 6,
      p_scoring_rules: {
        best_of_sets: 1,
        target_score: targetScore,
        win_by_two: winByTwo,
        rally_scoring: scoringMode === 'rally',
        scoring_mode: scoringMode,
      },
      p_invited_player_ids: invitedPlayerIds,
      p_invited_user_ids: invitedUserIds,
      p_invite_sources: inviteSources,
      p_guest_names: guestNames,
      p_pairing_mode: pairingMode,
      p_short_cycle: shortCycleFor10,
      p_court_names: [court1Name.trim() || 'Sân 1', court2Name.trim() || 'Sân 2'],
      p_ranking_mode: rankingMode,
      p_custom_tiebreak_note: customTieBreakNote.trim() || null,
    });

    if (error || !data?.session_id) {
      setErrorMsg(error?.message || 'Không thể tạo buổi Kiếm Sẹo. Vui lòng thử lại.');
      setSubmitting(false);
      return;
    }

    const sessionId = data.session_id as string;

    if (invitedUserIds.length > 0) {
      void fetch(`/api/scar-sessions/${sessionId}/notify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventKind: 'invited',
          targetUserIds: invitedUserIds,
        }),
      }).catch(() => {});
    }

    router.push(`/scar-sessions/${sessionId}`);
  };

  return (
    <div className="max-w-2xl mx-auto pb-[calc(6rem+env(safe-area-inset-bottom))] space-y-4">
      <UnifiedPageHeader
        title="Gạ Kèo Kiếm Sẹo"
        subtitle="Giao lưu từ 6 người • Chia chi phí sân bóng theo sẹo"
        backHref={clubId ? `/scar-sessions?clubId=${clubId}` : '/scar-sessions'}
      />

      <form onSubmit={handleSubmit} className="space-y-4">
        {/* 1. Session Info Card */}
        <section className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-xs space-y-3">
          <div>
            <label className="block text-xs font-bold text-slate-600 mb-1">
              Tên buổi giao lưu *
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="VD: Kèo Thứ 5 Sân 123 Cầu Giấy"
              data-testid="scar-title-input"
              required
              className="w-full h-11 rounded-xl border border-slate-200 px-3.5 text-base text-[#0F172A] focus:outline-none focus:border-[#0F3D2E] focus:ring-2 focus:ring-[#0F3D2E]/20"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label className="block text-xs font-bold text-slate-600 mb-1">
                Sân đấu / Địa điểm
              </label>
              <div className="relative">
                <MapPin className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                <input
                  type="text"
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  placeholder="VD: Sân 1-2 Mỹ Đình"
                  className="w-full h-11 pl-9 pr-3 rounded-xl border border-slate-200 text-base text-[#0F172A] focus:outline-none focus:border-[#0F3D2E] focus:ring-2 focus:ring-[#0F3D2E]/20"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-600 mb-1">
                Thời gian lên sân
              </label>
              <div className="relative">
                <CalendarClock className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                <input
                  type="datetime-local"
                  value={scheduledAt}
                  onChange={(e) => setScheduledAt(e.target.value)}
                  className="w-full max-w-full min-w-0 box-border min-h-[44px] pl-9 pr-3 rounded-xl border border-slate-200 text-base text-[#0F172A] focus:outline-none focus:border-[#0F3D2E] focus:ring-2 focus:ring-[#0F3D2E]/20"
                />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label className="block text-xs font-bold text-slate-600 mb-1">
                Phạm vi nhóm / CLB
              </label>
              <select
                value={clubId}
                onChange={(e) => setClubId(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-white px-3 text-base font-semibold text-[#0F172A] focus:outline-none focus:border-[#0F3D2E]"
              >
                <option value="">🌐 Giao lưu liên CLB / Bạn bè</option>
                {clubs.map((c) => (
                  <option key={c.id} value={c.id}>
                    🏟️ {c.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-600 mb-1">
                Luật điểm mặc định
              </label>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setTargetScore(11)}
                  className={`flex-1 min-h-[44px] rounded-xl text-xs font-bold border transition ${
                    targetScore === 11
                      ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                      : 'bg-white text-slate-700 border-slate-200'
                  }`}
                >
                  1 Set chạm 11
                </button>
                <button
                  type="button"
                  onClick={() => setTargetScore(15)}
                  className={`flex-1 min-h-[44px] rounded-xl text-xs font-bold border transition ${
                    targetScore === 15
                      ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                      : 'bg-white text-slate-700 border-slate-200'
                  }`}
                >
                  1 Set chạm 15
                </button>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            <label className="flex items-center gap-2 text-xs font-semibold text-slate-600 cursor-pointer">
              <input
                type="checkbox"
                checked={winByTwo}
                onChange={(e) => setWinByTwo(e.target.checked)}
                className="h-4 w-4 rounded accent-[#0F3D2E]"
              />
              <span>Cách biệt 2 điểm</span>
            </label>

            <div className="flex items-center gap-1 rounded-xl bg-slate-100 p-1">
              <button
                type="button"
                data-testid="scar-scoring-sideout"
                onClick={() => setScoringMode('side_out')}
                className={`min-h-[34px] rounded-lg px-2.5 text-[11px] font-bold transition ${
                  scoringMode === 'side_out'
                    ? 'bg-[#0F3D2E] text-white shadow-xs'
                    : 'text-slate-600'
                }`}
              >
                Quốc tế (Side-out)
              </button>
              <button
                type="button"
                data-testid="scar-scoring-rally"
                onClick={() => setScoringMode('rally')}
                className={`min-h-[34px] rounded-lg px-2.5 text-[11px] font-bold transition ${
                  scoringMode === 'rally'
                    ? 'bg-[#0F3D2E] text-white shadow-xs'
                    : 'text-slate-600'
                }`}
              >
                Rally
              </button>
            </div>
          </div>

          {/* Pairing mode selection: Free vs Flexible 6-10 Rotating Partner */}
          <div className="pt-2 border-t border-slate-100 space-y-2">
            <label className="block text-xs font-bold text-slate-600">
              Chế độ bắt cặp
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                data-testid="scar-mode-free"
                onClick={() => setPairingMode('free_pairing')}
                className={`min-h-[48px] rounded-xl border px-3 py-2.5 text-left transition ${
                  pairingMode === 'free_pairing'
                    ? 'border-[#0F3D2E] bg-[#ECFDF5] ring-1 ring-[#0F3D2E]'
                    : 'border-slate-200 bg-white hover:bg-slate-50'
                }`}
              >
                <div className="text-xs font-extrabold text-[#0F172A]">⚔️ Tự bắt cặp tự do</div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  Lên sân tự chọn 1v1 hoặc 2v2 từng trận
                </div>
              </button>

              <button
                type="button"
                data-testid="scar-mode-rotation"
                onClick={() => setPairingMode('random_partner_rotation')}
                className={`min-h-[48px] rounded-xl border px-3 py-2.5 text-left transition ${
                  pairingMode === 'random_partner_rotation'
                    ? 'border-[#0F3D2E] bg-[#ECFDF5] ring-1 ring-[#0F3D2E]'
                    : 'border-slate-200 bg-white hover:bg-slate-50'
                }`}
              >
                <div className="text-xs font-extrabold text-[#0F172A]">
                  🔄 Xoay vòng Đồng đội (6–10 người)
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  0% trùng đồng đội • Cân bằng trận &amp; lượt nghỉ
                </div>
              </button>
            </div>

            {pairingMode === 'random_partner_rotation' && (
              <div
                data-testid="scar-rotation-preview"
                className={`rounded-xl border px-3 py-2.5 space-y-2 ${
                  rotationPreview.valid
                    ? 'border-[#0F3D2E]/25 bg-[#ECFDF5]/80 text-[#0F3D2E]'
                    : 'border-amber-200 bg-amber-50/80 text-amber-900'
                }`}
              >
                <p className="text-xs font-extrabold tabular-nums">
                  {totalSelectedCount === 10
                    ? '10 người • 2 sân • Chọn chu kỳ đấu:'
                    : rotationPreview.summaryText}
                </p>

                {totalSelectedCount === 10 && (
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      data-testid="scar-10p-full-btn"
                      onClick={() => setShortCycleFor10(false)}
                      className={`min-h-[40px] rounded-lg px-2 text-xs font-extrabold border transition ${
                        !shortCycleFor10
                          ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                          : 'bg-white text-slate-700 border-slate-200'
                      }`}
                    >
                      10 vòng (20 trận)
                    </button>
                    <button
                      type="button"
                      data-testid="scar-10p-short-btn"
                      onClick={() => setShortCycleFor10(true)}
                      className={`min-h-[40px] rounded-lg px-2 text-xs font-extrabold border transition ${
                        shortCycleFor10
                          ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                          : 'bg-white text-slate-700 border-slate-200'
                      }`}
                    >
                      5 vòng nhanh (10 trận)
                    </button>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2 pt-1">
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-500 mb-0.5">
                      Tên sân 1
                    </label>
                    <input
                      type="text"
                      value={court1Name}
                      onChange={(e) => setCourt1Name(e.target.value)}
                      data-testid="scar-court1-input"
                      placeholder="Sân 1"
                      className="h-10 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-sm font-semibold text-[#0F172A]"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-500 mb-0.5">
                      Tên sân 2 (nếu ≥ 8 người)
                    </label>
                    <input
                      type="text"
                      value={court2Name}
                      onChange={(e) => setCourt2Name(e.target.value)}
                      data-testid="scar-court2-input"
                      placeholder="Sân 2"
                      className="h-10 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-sm font-semibold text-[#0F172A]"
                    />
                  </div>
                </div>

                <div className="pt-2 border-t border-[#0F3D2E]/15">
                  <RankingModeSelector
                    testIdPrefix="scar-create-ranking-mode"
                    value={rankingMode}
                    onChange={setRankingMode}
                    tieBreakNote={customTieBreakNote}
                    onTieBreakNoteChange={setCustomTieBreakNote}
                    showTieBreakNoteInput={false}
                  />
                </div>
              </div>
            )}
          </div>
        </section>

        {/* 2. Invite & Roster Picker */}
        <section className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-xs space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-extrabold text-[#0F172A] flex items-center gap-1.5">
                <Users className="w-4 h-4 text-[#0F3D2E]" />
                <span>Mời anh em lên sân</span>
              </h2>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Bao gồm bạn ({currentUserName}) là Host + người được mời / khách vãng lai
              </p>
            </div>
            <span
              className={`shrink-0 rounded-full px-3 py-1 text-xs font-extrabold ${
                isUnderRecommended
                  ? 'bg-amber-50 text-[#B45309] border border-amber-200'
                  : 'bg-[#ECFDF5] text-[#0F3D2E] border border-emerald-200'
              }`}
            >
              Đã chọn{' '}
              {pairingMode === 'random_partner_rotation'
                ? `${totalSelectedCount}/${totalSelectedCount <= 8 ? 8 : 10}`
                : `${totalSelectedCount}/6+`}{' '}
              người
            </span>
          </div>

          {isUnderRecommended && (
            <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs font-medium text-amber-900">
              💡 Gợi ý: Kèo Kiếm Sẹo vui nhất khi đủ <strong>từ 6 người trở lên</strong>. Bạn vẫn có thể tạo ngay và gửi link/QR vào nhóm Zalo để anh em bấm nhận kèo.
            </div>
          )}

          {/* 3 Compact Tabs */}
          <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-slate-100 p-1">
            <button
              type="button"
              data-testid="scar-invite-tab-friends"
              onClick={() => setInviteTab('friends')}
              className={`min-h-[44px] rounded-lg text-xs font-bold transition ${
                inviteTab === 'friends'
                  ? 'bg-white text-[#0F3D2E] shadow-xs'
                  : 'text-slate-600'
              }`}
            >
              Bạn bè ({friends.length})
            </button>
            <button
              type="button"
              data-testid="scar-invite-tab-club"
              onClick={() => setInviteTab('club')}
              className={`min-h-[44px] rounded-lg text-xs font-bold transition ${
                inviteTab === 'club'
                  ? 'bg-white text-[#0F3D2E] shadow-xs'
                  : 'text-slate-600'
              }`}
            >
              CLB ({clubMembers.length})
            </button>
            <button
              type="button"
              data-testid="scar-invite-tab-guest"
              onClick={() => setInviteTab('guest')}
              className={`min-h-[44px] rounded-lg text-xs font-bold transition ${
                inviteTab === 'guest'
                  ? 'bg-white text-[#0F3D2E] shadow-xs'
                  : 'text-slate-600'
              }`}
            >
              + Thêm khách
            </button>
          </div>

          {inviteTab === 'guest' ? (
            <div className="space-y-2.5">
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={guestNameInput}
                  onChange={(e) => setGuestNameInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddGuest();
                    }
                  }}
                  data-testid="scar-guest-input"
                  placeholder="Nhập tên khách vãng lai (Ghost Player)"
                  className="flex-1 h-11 rounded-xl border border-slate-200 px-3 text-base focus:outline-none focus:border-[#0F3D2E]"
                />
                <button
                  type="button"
                  data-testid="scar-guest-add-btn"
                  onClick={handleAddGuest}
                  className="min-h-[44px] px-4 rounded-xl bg-[#0F3D2E] text-white text-xs font-bold flex items-center gap-1.5 hover:bg-[#165B43]"
                >
                  <UserPlus className="w-4 h-4" />
                  <span>Thêm</span>
                </button>
              </div>
              <p className="text-[11px] text-slate-500">
                Khách chưa có tài khoản PickGo sẽ được tự động check-in có mặt và ghi nhận đúng trong Sổ Sẹo.
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Tìm nhanh theo tên..."
                  className="w-full h-11 pl-9 pr-3 rounded-xl border border-slate-200 text-base focus:outline-none focus:border-[#0F3D2E]"
                />
              </div>

              {loadingCandidates ? (
                <div className="py-6 flex justify-center text-slate-400">
                  <Loader2 className="w-5 h-5 animate-spin" />
                </div>
              ) : inviteTab === 'club' && !clubId ? (
                <p className="py-4 text-center text-xs text-slate-500">
                  Hãy chọn một CLB ở mục <strong>Phạm vi nhóm / CLB</strong> phía trên để hiện danh sách thành viên CLB.
                </p>
              ) : visibleCandidates.length === 0 ? (
                <p className="py-4 text-center text-xs text-slate-500">
                  Chưa có người phù hợp trong danh sách này. Bạn có thể chuyển sang tab <strong>+ Thêm khách</strong> hoặc gửi Link/QR Zalo sau khi tạo!
                </p>
              ) : (
                <div className="max-h-64 overflow-y-auto space-y-1.5 pr-1">
                  {visibleCandidates.map((cand) => {
                    const checked = Boolean(selectedMap[cand.key]);
                    return (
                      <button
                        key={cand.id}
                        type="button"
                        onClick={() => toggleCandidate(cand)}
                        className={`w-full min-h-[48px] flex items-center justify-between gap-2.5 rounded-xl border px-3 py-2 text-left transition ${
                          checked
                            ? 'border-[#0F3D2E] bg-[#ECFDF5]'
                            : 'border-slate-200/80 bg-white hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="w-9 h-9 rounded-full bg-slate-100 text-[#0F3D2E] font-bold text-xs flex items-center justify-center overflow-hidden shrink-0">
                            {cand.avatar_url ? (
                              <img
                                src={resolveMediaUrl(cand.avatar_url) ?? cand.avatar_url}
                                alt={cand.name}
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              cand.name.charAt(0).toUpperCase()
                            )}
                          </div>
                          <div className="min-w-0">
                            <p className="text-sm font-bold text-[#0F172A] truncate">
                              {cand.name}
                            </p>
                            {cand.subtitle && (
                              <p className="text-[11px] text-slate-500 truncate">
                                {cand.subtitle}
                              </p>
                            )}
                          </div>
                        </div>
                        <span
                          className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 ${
                            checked
                              ? 'bg-[#0F3D2E] text-white'
                              : 'border border-slate-300 bg-white'
                          }`}
                        >
                          {checked && <Check className="w-3.5 h-3.5" />}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Selected summary chips */}
          {(selectedList.length > 0 || guestNames.length > 0) && (
            <div className="flex flex-wrap gap-1.5 pt-2 border-t border-slate-100">
              <span className="inline-flex items-center gap-1 rounded-full bg-[#0F3D2E] px-2.5 py-1 text-[11px] font-bold text-white">
                👑 {currentUserName} (Host)
              </span>
              {selectedList.map((c) => (
                <button
                  key={c.key}
                  type="button"
                  onClick={() => toggleCandidate(c)}
                  className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-1 text-[11px] font-semibold text-[#0F3D2E]"
                >
                  <span>{c.name}</span>
                  <X className="w-3 h-3" />
                </button>
              ))}
              {guestNames.map((gName) => (
                <button
                  key={gName}
                  type="button"
                  onClick={() => setGuestNames((prev) => prev.filter((g) => g !== gName))}
                  className="inline-flex items-center gap-1 rounded-full bg-amber-50 border border-amber-200 px-2.5 py-1 text-[11px] font-semibold text-[#B45309]"
                >
                  <span>Khách: {gName}</span>
                  <X className="w-3 h-3" />
                </button>
              ))}
            </div>
          )}
        </section>

        {errorMsg && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-semibold text-[#C81E3A]">
            {errorMsg}
          </div>
        )}

        <div className="sticky bottom-[calc(4.5rem+env(safe-area-inset-bottom))] lg:bottom-3 z-30 pt-1">
          <button
            type="submit"
            disabled={submitting || !title.trim()}
            data-testid="scar-submit-btn"
            className="w-full min-h-[52px] rounded-2xl bg-[#0F3D2E] hover:bg-[#165B43] active:scale-[0.99] text-white font-bold text-[15px] shadow-lg flex items-center justify-center gap-2 transition disabled:opacity-50"
          >
            {submitting ? (
              <Loader2 className="w-5 h-5 animate-spin" />
            ) : (
              <Swords className="w-5 h-5 text-[#F4D77B]" />
            )}
            <span>Tạo Kèo Kiếm Sẹo &amp; Lấy Link Zalo</span>
          </button>
        </div>
      </form>
    </div>
  );
}
