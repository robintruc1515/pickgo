'use client';

import { useCallback, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, CheckCircle2, Clock, Loader2, MapPin, Sparkles, Users, X } from 'lucide-react';
import {
  formatCourtTierRangeVi,
  formatRatingBandLabel,
  formatRatingValue,
  getPresetsForRatingSystem,
  normalizeZaloVoterName,
  RATING_SYSTEM_LABELS_VI,
  SKILL_TIER_META,
  type SkillTierNumber,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { useRealtimeResync } from '@/hooks/use-realtime-resync';
import type { PublicSocialBoardPayload } from './SocialTvBoardClient';
import { buildVietQrUrl, formatVnd } from './venue-types';
import { cn } from '@/lib/utils';

const CourtDrinkOrderSheet = dynamic(
  () => import('./CourtDrinkOrderSheet').then((m) => m.CourtDrinkOrderSheet),
  { ssr: false },
);

interface PublicSocialDropinClientProps {
  initialBoard: PublicSocialBoardPayload;
  publicSlug: string;
  currentUserId: string | null;
  currentUserDisplayName?: string | null;
  initialOrderOpen?: boolean;
  initialCourtId?: string | null;
}

export function PublicSocialDropinClient({
  initialBoard,
  publicSlug,
  currentUserId,
  currentUserDisplayName = null,
  initialOrderOpen = false,
  initialCourtId = null,
}: PublicSocialDropinClientProps) {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = supabase as any;

  const [board, setBoard] = useState<PublicSocialBoardPayload>(initialBoard);
  const [guestName, setGuestName] = useState('');
  const [guestGender, setGuestGender] = useState<'male' | 'female'>('male');
  const [guestTier, setGuestTier] = useState<SkillTierNumber>(2);
  const [guestRating, setGuestRating] = useState('');
  const [joining, setJoining] = useState(false);
  const [joinedEntryId, setJoinedEntryId] = useState<string | null>(null);
  const [orderSheetOpen, setOrderSheetOpen] = useState(initialOrderOpen);
  const [showAllClaims, setShowAllClaims] = useState(false);
  const [claimingId, setClaimingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const sessionId = board.session?.id ?? '';

  const refresh = useCallback(async () => {
    const { data } = await db.rpc('get_public_social_session_board', {
      p_public_slug: publicSlug,
    });
    if (data?.found) {
      setBoard(data as PublicSocialBoardPayload);
    }
  }, [db, publicSlug]);

  useRealtimeResync(
    `social-dropin-${publicSlug}`,
    refresh,
    sessionId
      ? [
          { event: '*', table: 'social_session_entries', filter: `session_id=eq.${sessionId}` },
          { event: '*', table: 'social_court_matches', filter: `session_id=eq.${sessionId}` },
        ]
      : [],
  );

  const exitHref = currentUserId
    ? board.club?.slug
      ? `/clubs/${board.club.slug}`
      : board.club?.id
        ? `/clubs/${board.club.id}`
        : '/clubs'
    : '/';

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
      data-testid="social-sticky-header"
      className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-slate-100 pt-[max(0.5rem,env(safe-area-inset-top))] px-3"
    >
      <div className="max-w-lg mx-auto h-[52px] flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={handleBack}
          aria-label="Quay lại"
          data-testid="social-back-btn"
          className="min-w-[44px] min-h-[44px] rounded-full hover:bg-slate-100 flex items-center justify-center text-slate-700 transition-colors shrink-0"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>

        <span className="text-[16px] font-bold text-[#0F172A] truncate text-center">
          Xé vé Social
        </span>

        <button
          type="button"
          onClick={handleClose}
          aria-label="Đóng"
          data-testid="social-close-btn"
          className="min-w-[44px] min-h-[44px] rounded-full hover:bg-slate-100 flex items-center justify-center text-slate-700 transition-colors shrink-0"
        >
          <X className="w-5 h-5" />
        </button>
      </div>
    </header>
  );

  if (!board.found || !board.session || !board.club) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] pb-[calc(6rem+env(safe-area-inset-bottom))]">
        {stickyHeader}
        <div className="flex items-center justify-center p-6 pt-12">
          <div className="max-w-sm rounded-3xl bg-white border border-slate-200 p-6 text-center space-y-3">
            <h1 className="text-base font-extrabold text-[#0F3D2E]">
              Không tìm thấy ca Xé Vé
            </h1>
            <p className="text-xs text-slate-500">
              Ca chơi này có thể đã đóng hoặc không mở đăng ký công khai.
            </p>
            <Link
              href={exitHref}
              className="inline-flex min-h-[44px] px-5 rounded-xl bg-[#0F3D2E] text-white text-xs font-bold items-center justify-center"
            >
              {currentUserId ? 'Khám phá CLB PickGo' : 'Về trang chủ PickGo'}
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const session = board.session;
  const club = board.club;
  const courts = board.courts ?? [];
  const entries = board.entries ?? [];
  const isRatingMode = session.division_mode === 'rating_scale';
  const ratingSystem = session.rating_system ?? 'pvna';
  const ratingPresets = getPresetsForRatingSystem(ratingSystem);
  const activeCount = entries.filter(
    (e) => e.checkin_status !== 'cancelled' && e.checkin_status !== 'left' && e.checkin_status !== 'waitlist',
  ).length;
  const remainingSlots = Math.max(0, session.max_players - activeCount);

  const myEntry = entries.find(
    (e) =>
      (joinedEntryId && e.id === joinedEntryId) ||
      (currentUserId && e.user_id === currentUserId),
  );

  const myQueuePosition = useMemo(() => {
    if (!myEntry || myEntry.checkin_status !== 'checked_in') return null;
    const sameTierWaiting = entries
      .filter((e) => e.checkin_status === 'checked_in' && e.skill_tier === myEntry.skill_tier)
      .sort((a, b) => {
        if (a.games_played !== b.games_played) return a.games_played - b.games_played;
        return Date.parse(a.queue_joined_at) - Date.parse(b.queue_joined_at);
      });
    const idx = sameTierWaiting.findIndex((e) => e.id === myEntry.id);
    return idx >= 0 ? idx + 1 : null;
  }, [entries, myEntry]);

  const unclaimedZaloEntries = entries.filter(
    (e) =>
      !e.user_id &&
      e.source_channel === 'zalo_poll' &&
      e.checkin_status !== 'cancelled' &&
      e.checkin_status !== 'left',
  );

  const suggestedClaimEntry = (() => {
    if (!currentUserDisplayName || unclaimedZaloEntries.length === 0) return null;
    const myNorm = normalizeZaloVoterName(currentUserDisplayName);
    if (!myNorm) return null;
    const myTokens = myNorm.split(' ').filter((t) => t.length >= 2);
    let best: (typeof unclaimedZaloEntries)[number] | null = null;
    let bestScore = 0;
    for (const e of unclaimedZaloEntries) {
      const eNorm = normalizeZaloVoterName(e.zalo_display_name || e.display_name);
      if (!eNorm) continue;
      if (eNorm === myNorm) return e;
      let score = 0;
      if (eNorm.includes(myNorm) || myNorm.includes(eNorm)) score += 3;
      for (const t of myTokens) {
        if (eNorm.includes(t)) score += 1;
      }
      if (score > bestScore) {
        bestScore = score;
        best = e;
      }
    }
    return bestScore >= 1 ? best : null;
  })();

  const handleClaimZaloEntry = async (entryId: string, name: string) => {
    if (claimingId) return;
    setClaimingId(entryId);
    setNotice(null);
    try {
      const { data, error } = await db.rpc('claim_social_session_zalo_entry', {
        p_entry_id: entryId,
      });
      if (error) {
        const msg = String(error.message || '');
        if (msg.includes('ENTRY_ALREADY_CLAIMED')) {
          setNotice({ type: 'err', text: 'Suất này vừa có người khác xác nhận.' });
        } else if (msg.includes('ALREADY_IN_SESSION')) {
          setNotice({ type: 'err', text: 'Tài khoản của bạn đã có tên trong ca này.' });
        } else {
          setNotice({ type: 'err', text: msg || 'Không thể nhận suất.' });
        }
        return;
      }
      if (data?.id) setJoinedEntryId(String(data.id));
      await refresh();
      setNotice({
        type: 'ok',
        text: `🙋 Đã nhận suất "${name}" thành công! Bạn đã có thể theo dõi hàng chờ & gọi nước.`,
      });
    } finally {
      setClaimingId(null);
    }
  };

  const handleMemberOneTapJoin = async () => {
    if (joining) return;
    setJoining(true);
    setNotice(null);
    try {
      const parsedRating = guestRating.trim() === '' ? null : Number(guestRating);
      const { data, error } = await db.rpc('join_or_add_social_entry', {
        p_session_id: session.id,
        p_rating_value: parsedRating !== null && Number.isFinite(parsedRating) ? parsedRating : null,
      });
      if (error) {
        setNotice({ type: 'err', text: error.message });
        return;
      }
      if (data?.id) setJoinedEntryId(String(data.id));
      await refresh();
      setNotice({
        type: 'ok',
        text: 'Đăng ký thành công! Vui lòng quét QR bên dưới hoặc đóng vé tại quầy.',
      });
    } finally {
      setJoining(false);
    }
  };

  const handleGuestDropinJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (joining || !guestName.trim()) return;
    setJoining(true);
    setNotice(null);
    try {
      const parsedRating = guestRating.trim() === '' ? null : Number(guestRating);
      const { data, error } = await db.rpc('public_dropin_join_social_session', {
        p_public_slug: publicSlug,
        p_display_name: guestName.trim(),
        p_gender: guestGender,
        p_skill_tier: guestTier,
        p_rating_value: parsedRating !== null && Number.isFinite(parsedRating) ? parsedRating : null,
      });
      if (error) {
        setNotice({ type: 'err', text: error.message });
        return;
      }
      if (data?.entry_id) setJoinedEntryId(String(data.entry_id));
      setGuestName('');
      await refresh();
      setNotice({
        type: 'ok',
        text: 'Đã ghi danh thành công! Hẹn gặp bạn trên sân.',
      });
    } finally {
      setJoining(false);
    }
  };

  const qrAmount = currentUserId ? session.member_fee : session.guest_fee;
  const isVenueFeatureLocked = board.venue_feature_enabled === false;
  const vietQrUrl = buildVietQrUrl(
    board.payment_channel,
    qrAmount,
    `Xe ve ${myEntry?.display_name || session.public_slug}`,
  );

  return (
    <div className="min-h-screen bg-[#F8FAFC] pb-[calc(6rem+env(safe-area-inset-bottom))]">
      {stickyHeader}
      <div className="max-w-lg mx-auto px-4 mt-3 space-y-3.5">
        {/* Hero Card */}
        <section className="rounded-3xl bg-gradient-to-br from-[#0F3D2E] to-[#165B43] text-white p-5 shadow-md space-y-3">
          <div className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-[11px] font-bold text-[#FDE68A]">
            <Sparkles className="w-3.5 h-3.5" />
            <span>{club.name} • XÉ VÉ SOCIAL</span>
          </div>

          <div className="space-y-1">
            <h1 className="text-xl font-extrabold tracking-tight">{session.title}</h1>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-emerald-100/90">
              <span className="inline-flex items-center gap-1">
                <Clock className="w-3.5 h-3.5" />
                {session.session_date} · {session.start_time.slice(0, 5)}–{session.end_time.slice(0, 5)}
              </span>
              {club.location_label && (
                <span className="inline-flex items-center gap-1">
                  <MapPin className="w-3.5 h-3.5" />
                  {club.location_label}
                </span>
              )}
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2 pt-1">
            <div className="rounded-2xl bg-white/10 p-2.5 text-center">
              <div className="text-[10px] text-emerald-100">Còn lại</div>
              <div className="text-base font-extrabold tabular-nums">
                {remainingSlots}/{session.max_players}
              </div>
            </div>
            <div className="rounded-2xl bg-white/10 p-2.5 text-center">
              <div className="text-[10px] text-emerald-100">Thành viên</div>
              <div className="text-sm font-extrabold tabular-nums">
                {formatVnd(session.member_fee)}
              </div>
            </div>
            <div className="rounded-2xl bg-white/10 p-2.5 text-center">
              <div className="text-[10px] text-emerald-100">Khách lẻ</div>
              <div className="text-sm font-extrabold tabular-nums text-[#FDE68A]">
                {formatVnd(session.guest_fee)}
              </div>
            </div>
          </div>
        </section>

        {notice && (
          <div
            className={cn(
              'rounded-2xl border px-3.5 py-2.5 text-xs font-semibold',
              notice.type === 'ok'
                ? 'border-emerald-200 bg-[#ECFDF5] text-[#0F3D2E]'
                : 'border-rose-200 bg-rose-50 text-[#C81E3A]',
            )}
          >
            {notice.text}
          </div>
        )}

        {isVenueFeatureLocked ? (
          <div
            data-testid="public-social-pro-locked-card"
            className="rounded-3xl border border-[#C9A227]/45 bg-amber-50/90 p-5 text-center space-y-2.5 shadow-xs"
          >
            <div className="text-3xl">🔒</div>
            <h2 className="text-base font-extrabold text-[#0F3D2E]">
              Tính năng Xé vé Social của CLB này hiện đang tạm khóa
            </h2>
            <p className="text-xs text-amber-950/90 leading-relaxed">
              Chức năng mở ca Xé vé Social, đăng ký trực tuyến và gọi nước ra sân chỉ dành cho CLB
              Trả phí (Pro). Dữ liệu các ca trước vẫn được bảo toàn an toàn.
            </p>
          </div>
        ) : (
        <>
        {/* Active Courts Tier / Rating Badges */}
        {courts.length > 0 && (
          <div className="rounded-2xl bg-white border border-slate-200 p-3.5 space-y-2">
            <div className="text-xs font-extrabold text-[#0F3D2E]">
              {isRatingMode
                ? `Cụm sân & Khung điểm ${RATING_SYSTEM_LABELS_VI[ratingSystem]} hôm nay`
                : 'Cụm sân & Phân bậc vợt hôm nay'}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {courts.map((c) => (
                <span
                  key={c.id}
                  className="px-2.5 py-1 rounded-full bg-[#ECFDF5] border border-[#0F3D2E]/20 text-[11px] font-bold text-[#0F3D2E] tabular-nums"
                >
                  {c.name}:{' '}
                  {isRatingMode
                    ? `🎯 ${formatRatingBandLabel(c.min_rating, c.max_rating, c.rating_band_label)}`
                    : formatCourtTierRangeVi(c.min_skill_tier, c.max_skill_tier, c.override_label)}
                </span>
              ))}
            </div>
          </div>
        )}

        {/* Self-Claim Banner for Zalo Poll entries */}
        {currentUserId && !myEntry && unclaimedZaloEntries.length > 0 && (
          <div
            data-testid="zalo-self-claim-card"
            className="rounded-2xl border-2 border-[#C9A227] bg-[#FEF3C7]/75 p-4 space-y-2.5"
          >
            <div className="space-y-0.5">
              <h2 className="text-sm font-extrabold text-[#0F3D2E]">
                🙋 Bạn đã bấm bình chọn trên Zalo?
              </h2>
              <p className="text-[11.5px] text-amber-950">
                Chọn đúng tên của bạn để xem hàng chờ, nhận báo gọi sân &amp; gọi nước tại sân.
              </p>
            </div>

            {suggestedClaimEntry && (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-[#C9A227]/60 bg-white px-3 py-2.5">
                <div className="min-w-0">
                  <div className="truncate text-sm font-extrabold text-[#0F3D2E]">
                    {suggestedClaimEntry.display_name}
                  </div>
                  <div className="text-[10.5px] text-slate-500">
                    Gợi ý khớp tên • {SKILL_TIER_META[suggestedClaimEntry.skill_tier].emoji}{' '}
                    {SKILL_TIER_META[suggestedClaimEntry.skill_tier].shortName}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={claimingId === suggestedClaimEntry.id}
                  onClick={() =>
                    void handleClaimZaloEntry(
                      suggestedClaimEntry.id,
                      suggestedClaimEntry.display_name,
                    )
                  }
                  className="min-h-[42px] shrink-0 rounded-xl bg-[#0F3D2E] px-3 text-xs font-extrabold text-white"
                >
                  {claimingId === suggestedClaimEntry.id ? 'Đang nhận...' : '🙋 Đây là tôi'}
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowAllClaims((v) => !v)}
              className="text-xs font-bold text-[#0F3D2E] underline"
            >
              {showAllClaims
                ? 'Ẩn danh sách tên chưa nhận'
                : `Xem tất cả ${unclaimedZaloEntries.length} tên từ Zalo`}
            </button>

            {showAllClaims && (
              <div className="max-h-60 space-y-1.5 overflow-y-auto pt-1">
                {unclaimedZaloEntries.map((e) => (
                  <div
                    key={e.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-amber-200 bg-white px-3 py-2"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-xs font-bold text-slate-900">
                        {e.display_name}
                      </div>
                      <div className="text-[10px] text-slate-500">
                        {SKILL_TIER_META[e.skill_tier].emoji}{' '}
                        {SKILL_TIER_META[e.skill_tier].shortName}
                        {e.is_flexible_tier ? ' • 🔀 Linh hoạt' : ''}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={claimingId === e.id}
                      onClick={() => void handleClaimZaloEntry(e.id, e.display_name)}
                      className="min-h-[38px] shrink-0 rounded-xl border border-[#0F3D2E] bg-[#ECFDF5] px-3 text-[11px] font-extrabold text-[#0F3D2E]"
                    >
                      {claimingId === e.id ? '...' : '🙋 Đây là tôi'}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Live Joined Status OR Registration Form */}
        {myEntry ? (
          <div className="rounded-2xl bg-white border-2 border-[#0F3D2E]/25 p-4 space-y-2.5">
            <div className="flex items-center gap-2 text-[#0F3D2E]">
              <CheckCircle2 className="w-5 h-5 text-[#165B43]" />
              <span className="text-sm font-extrabold">
                Bạn đã có tên: {myEntry.display_name} ({SKILL_TIER_META[myEntry.skill_tier].emoji}{' '}
                {SKILL_TIER_META[myEntry.skill_tier].name})
              </span>
            </div>
            <p className="text-xs text-slate-600">
              {myEntry.checkin_status === 'playing'
                ? '🏓 Bạn đang có lượt thi đấu trên sân!'
                : myQueuePosition !== null
                  ? `Bạn đang đứng #${myQueuePosition} hàng chờ sân ${SKILL_TIER_META[myEntry.skill_tier].name}.`
                  : myEntry.checkin_status === 'waitlist'
                    ? 'Ca hiện đã đủ suất — bạn đang nằm trong danh sách chờ.'
                    : 'Hãy báo Host tại quầy check-in khi bạn tới sân nhé!'}
            </p>
          </div>
        ) : currentUserId ? (
          <div className="space-y-2">
            {isRatingMode && (
              <div className="rounded-2xl border border-slate-200 bg-white p-3 space-y-2">
                <label className="text-xs font-bold text-[#0F3D2E]">
                  Điểm {RATING_SYSTEM_LABELS_VI[ratingSystem]} của bạn (tùy chọn, tự lấy nếu đã có trên hồ sơ)
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {ratingPresets
                    .filter((p) => p.suggestedValue != null)
                    .map((p) => (
                      <button
                        key={p.label}
                        type="button"
                        onClick={() => setGuestRating(String(p.suggestedValue))}
                        className="min-h-[34px] rounded-full border border-slate-200 bg-slate-50 px-2.5 text-[11px] font-bold text-slate-700"
                      >
                        {p.label} ({p.suggestedValue})
                      </button>
                    ))}
                </div>
                <input
                  type="number"
                  step="0.05"
                  min="0"
                  max="10"
                  inputMode="decimal"
                  placeholder="vd 2.35 hoặc 2.80..."
                  value={guestRating}
                  onChange={(e) => setGuestRating(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-base font-bold tabular-nums"
                />
              </div>
            )}
            <button
              type="button"
              disabled={joining}
              onClick={() => void handleMemberOneTapJoin()}
              className="w-full min-h-[50px] rounded-2xl bg-[#C9A227] hover:bg-[#b8921f] text-[#0F172A] text-sm font-extrabold flex items-center justify-center gap-2 shadow-sm"
            >
              {joining && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>Đăng ký 1 chạm ngay</span>
            </button>
          </div>
        ) : (
          <form
            onSubmit={handleGuestDropinJoin}
            className="rounded-2xl bg-white border border-slate-200 p-4 space-y-3"
          >
            <h2 className="text-sm font-extrabold text-[#0F3D2E]">
              Đăng ký khách vãng lai (Drop-in)
            </h2>
            <input
              type="text"
              required
              placeholder="Tên hiển thị của bạn..."
              value={guestName}
              onChange={(e) => setGuestName(e.target.value)}
              className="w-full min-h-[46px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-base"
            />
            <div className="grid grid-cols-2 gap-2">
              <select
                value={guestGender}
                onChange={(e) => setGuestGender(e.target.value as 'male' | 'female')}
                className="min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-sm font-semibold"
              >
                <option value="male">Nam</option>
                <option value="female">Nữ</option>
              </select>
              <select
                value={guestTier}
                onChange={(e) => setGuestTier(Number(e.target.value) as SkillTierNumber)}
                className="min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-sm font-semibold"
              >
                {([1, 2, 3, 4] as SkillTierNumber[]).map((t) => (
                  <option key={t} value={t}>
                    {SKILL_TIER_META[t].emoji} {SKILL_TIER_META[t].name}
                  </option>
                ))}
              </select>
            </div>
            {isRatingMode && (
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-[#0F3D2E]">
                  Điểm {RATING_SYSTEM_LABELS_VI[ratingSystem]} tự khai
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {ratingPresets
                    .filter((p) => p.suggestedValue != null)
                    .map((p) => (
                      <button
                        key={p.label}
                        type="button"
                        onClick={() => setGuestRating(String(p.suggestedValue))}
                        className="min-h-[32px] rounded-full border border-slate-200 bg-slate-50 px-2.5 text-[11px] font-bold text-slate-700"
                      >
                        {p.label}
                      </button>
                    ))}
                </div>
                <input
                  type="number"
                  step="0.05"
                  min="0"
                  max="10"
                  inputMode="decimal"
                  placeholder="vd 2.35 hoặc 2.80..."
                  value={guestRating}
                  onChange={(e) => setGuestRating(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-base font-bold tabular-nums"
                />
              </div>
            )}
            <button
              type="submit"
              disabled={joining}
              className="w-full min-h-[48px] rounded-2xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-sm font-bold flex items-center justify-center gap-2"
            >
              {joining && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>Đăng ký tham gia ({formatVnd(session.guest_fee)})</span>
            </button>
          </form>
        )}

        {/* Order Drinks CTA (only when venue owner has active canteen menu) */}
        {club.is_venue_owner && (board.canteen_items?.length ?? 0) > 0 && (
          <button
            type="button"
            data-testid="open-drink-order-sheet-btn"
            onClick={() => setOrderSheetOpen(true)}
            className="w-full min-h-[50px] rounded-2xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-sm font-extrabold flex items-center justify-center gap-2 shadow-sm"
          >
            <span>🥤 Gọi nước ra sân</span>
          </button>
        )}

        {/* My Live Drink Orders Status Tracker */}
        {(() => {
          const myOrders = (board.recent_orders ?? []).filter(
            (o) =>
              (myEntry && o.entry_id === myEntry.id) ||
              (currentUserId && o.ordered_by_user_id === currentUserId),
          );
          if (myOrders.length === 0) return null;
          return (
            <div className="rounded-2xl bg-white border border-slate-200 p-3.5 space-y-2">
              <div className="text-xs font-extrabold text-[#0F3D2E]">
                Đơn nước của bạn ({myOrders.length})
              </div>
              {myOrders.map((o) => (
                <div
                  key={o.id}
                  className="rounded-xl bg-slate-50 border border-slate-200/80 p-2.5 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-slate-900 truncate">
                      {o.status === 'pending'
                        ? '⏳ Quầy đã nhận'
                        : o.status === 'delivering'
                          ? `🏃 Đang mang ra ${o.delivery_location_label}`
                          : o.status === 'delivered'
                            ? '✓ Đã giao'
                            : '✕ Đã hủy'}
                      {' • '}
                      {o.items.map((i) => `${i.quantity} ${i.item_name_snapshot}`).join(', ')}
                    </div>
                    <div className="text-[11px] text-slate-500 tabular-nums">
                      {formatVnd(o.total_amount_vnd)} •{' '}
                      {o.payment_status === 'paid'
                        ? 'Đã thanh toán'
                        : o.payment_status === 'waived'
                          ? 'Đã hủy'
                          : 'Gộp bill cuối ca'}
                    </div>
                  </div>
                  {o.status === 'pending' && (
                    <button
                      type="button"
                      onClick={async () => {
                        await db.rpc('update_social_drink_order_status', {
                          p_order_id: o.id,
                          p_status: 'cancelled',
                          p_entry_id: myEntry?.id ?? null,
                        });
                        await refresh();
                      }}
                      className="min-h-[34px] px-2.5 rounded-lg border border-rose-200 bg-rose-50 text-[#C81E3A] text-[11px] font-bold shrink-0"
                    >
                      Hủy
                    </button>
                  )}
                </div>
              ))}
            </div>
          );
        })()}

        {/* VietQR Payment Card */}
        {vietQrUrl && (
          <div className="rounded-2xl bg-white border border-slate-200 p-4 text-center space-y-2">
            <h3 className="text-xs font-extrabold text-[#0F3D2E]">
              Quét mã VietQR / MoMo đóng vé ({formatVnd(qrAmount)})
            </h3>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={vietQrUrl}
              alt="VietQR đóng vé Xé Vé"
              className="w-48 mx-auto rounded-xl border border-slate-200"
            />
            {board.payment_channel?.account_name && (
              <p className="text-[11px] font-semibold text-slate-600">
                {board.payment_channel.bank_name} • {board.payment_channel.account_name}
              </p>
            )}
          </div>
        )}

        {/* Live Participants Summary */}
        <div className="rounded-2xl bg-white border border-slate-200 p-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-extrabold text-[#0F3D2E] flex items-center gap-1.5">
              <Users className="w-4 h-4" /> Danh sách đã đăng ký ({entries.length})
            </h3>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {entries.map((e) => {
              const tm = SKILL_TIER_META[e.skill_tier];
              return (
                <span
                  key={e.id}
                  className="px-2.5 py-1 rounded-full border text-[11px] font-bold tabular-nums"
                  style={{
                    backgroundColor: tm.badgeBg,
                    color: tm.badgeText,
                    borderColor: tm.border,
                  }}
                >
                  {isRatingMode && e.rating_value != null
                    ? `${formatRatingValue(e.rating_value)} · `
                    : `${tm.emoji} `}
                  {e.display_name}
                  {e.is_flexible_tier ? ' 🔀' : ''}
                </span>
              );
            })}
          </div>
        </div>
        </>
        )}
      </div>

      {!isVenueFeatureLocked && orderSheetOpen && (board.canteen_items?.length ?? 0) > 0 && (
        <CourtDrinkOrderSheet
          clubId={club.id}
          sessionId={session.id}
          entryId={myEntry?.id ?? null}
          customerName={myEntry?.display_name ?? null}
          courts={courts.map((c) => ({ id: c.id, name: c.name }))}
          activeMatches={board.matches ?? []}
          menuItems={board.canteen_items ?? []}
          initialCourtId={initialCourtId}
          onClose={() => setOrderSheetOpen(false)}
          onOrdered={async (res) => {
            setOrderSheetOpen(false);
            await refresh();
            setNotice({
              type: 'ok',
              text: `Đã gửi đơn nước (${formatVnd(res.totalAmountVnd)}) giao ra ${res.deliveryLabel}!`,
            });
          }}
        />
      )}
    </div>
  );
}
