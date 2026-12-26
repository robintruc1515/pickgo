'use client';

import { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Bell,
  BellOff,
  Bug,
  CheckCircle2,
  Edit,
  Hand,
  IdCard,
  Loader2,
  LogOut,
  ShieldCheck,
  Settings,
  Smartphone,
  Snowflake,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { useIsAndroidPlayApp } from '@/lib/platform/app-shell-mode';
import { Button } from '@/components/ui/button';
import { HEADER_SNOW_STORAGE_KEY } from '@/components/layout/header-snowfall';
import {
  ChristmasFairyLights,
  ChristmasHollyCorner,
  FestiveWarmGlow,
} from '@/components/festive/christmas-decorations';
import { PwaInstallGuide } from '@/components/pwa/pwa-install-guide';
import { getClientBrowserEnvironment } from '@/lib/in-app-browser';
import { resolveMediaUrl } from '@/lib/media/storage-adapter';
import { usePushNotifications } from '@/hooks/use-push-notifications';
import type { CardPrivacy } from '@/components/profile/player-card-panel';

const PlayerCardPanel = dynamic(
  () => import('@/components/profile/player-card-panel').then((m) => m.PlayerCardPanel),
  { ssr: false },
);
import type { PlayerCardBadgeItem } from '@/lib/player-card-export';
import { AvatarWithFrame, type AvatarFrameInfo } from '@/components/ui/avatar-with-frame';
import { SmartImage } from '@/components/ui/smart-image';
import {
  ClubTopBadge,
  SkillTierBadge,
  type ClubTopHonorData,
  type PublicSkillTierCode,
} from '@/components/skill/skill-badges';

interface ProfileHeaderActionsProps {
  profileId: string;
  displayName: string;
  fullName: string | null;
  bio: string | null;
  avatarUrl: string | null;
  coverUrl: string | null;
  gender: 'male' | 'female' | 'other' | null;
  dominantHand: string | null;
  playStyle: string | null;
  skillTierLabel: string | null;
  skillTierCode?: PublicSkillTierCode | null;
  clubTopHonors?: ClubTopHonorData[];
  tournamentsPlayed: number;
  totalMatches: number;
  winRate: number;
  clubName: string;
  clubSlug?: string | null;
  primaryClubId?: string | null;
  primaryPlayerId?: string | null;
  initialOpenCard?: string | null;
  friendsCount?: number;
  pendingFriendRequestsCount?: number;
  careerXp: number;
  matchesWon: number;
  badges: PlayerCardBadgeItem[];
  isVerified: boolean;
  initialVariant: string;
  initialPrivacy: CardPrivacy;
  featuredTitle?: string | null;
  equippedFrame?: AvatarFrameInfo | null;
}

const GENDER_LABEL: Record<'male' | 'female' | 'other', string> = {
  male: 'Nam',
  female: 'Nữ',
  other: 'Khác',
};

export function ProfileHeaderActions({
  profileId,
  displayName,
  fullName,
  bio,
  avatarUrl,
  coverUrl,
  gender,
  dominantHand,
  playStyle,
  skillTierLabel,
  skillTierCode = null,
  clubTopHonors = [],
  tournamentsPlayed,
  totalMatches,
  winRate,
  clubName,
  clubSlug = null,
  primaryClubId = null,
  primaryPlayerId = null,
  initialOpenCard = null,
  friendsCount = 0,
  pendingFriendRequestsCount = 0,
  careerXp,
  matchesWon,
  badges,
  isVerified,
  initialVariant,
  initialPrivacy,
  featuredTitle,
  equippedFrame,
}: ProfileHeaderActionsProps) {
  const router = useRouter();
  const supabase = createClient();

  const [showCardModal, setShowCardModal] = useState(() => Boolean(initialOpenCard));
  const [showCoverLightbox, setShowCoverLightbox] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const isAndroidApp = useIsAndroidPlayApp();
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  // Settings: Snowfall & PWA
  const [snowEnabled, setSnowEnabled] = useState(true);
  const [canShowPwaInstall, setCanShowPwaInstall] = useState(false);
  const [pwaSignal, setPwaSignal] = useState(0);

  // Settings: Web Push
  const {
    isSupported: pushSupported,
    isSubscribed: pushSubscribed,
    permission: pushPermission,
    isLoading: pushLoading,
    error: pushError,
    subscribe: subscribePush,
    unsubscribe: unsubscribePush,
  } = usePushNotifications();

  useEffect(() => {
    const val = localStorage.getItem(HEADER_SNOW_STORAGE_KEY) ?? 'on';
    setSnowEnabled(val !== 'off');

    const env = getClientBrowserEnvironment();
    setCanShowPwaInstall(!env.isStandalonePwa && !env.isInAppBrowser);
  }, []);

  const toggleSnow = () => {
    const next = !snowEnabled;
    setSnowEnabled(next);
    localStorage.setItem(HEADER_SNOW_STORAGE_KEY, next ? 'on' : 'off');
    document.documentElement.setAttribute('data-snow', next ? 'on' : 'off');
    window.dispatchEvent(new CustomEvent('pickgo:snow-toggle'));
  };

  const handleSignOut = async () => {
    setSigningOut(true);
    await supabase.auth.signOut();
    router.push('/login');
  };

  return (
    <>
      {/* Profile Card: Independent 16:9 Clean Cover + Crisp White Info Body */}
      <section className="w-full mx-0 mt-0 overflow-hidden rounded-none border-x-0 border-t-0 border-b-[6px] border-slate-100 md:rounded-3xl md:border md:border-slate-200/80 bg-white md:shadow-[0_2px_10px_rgba(15,23,42,0.05)]">
        {/* 1. Independent Cover Banner (16:9 / pure unobstructed image) */}
        <div className="relative aspect-[16/9] max-h-52 w-full overflow-hidden bg-gradient-to-br from-[#0F3D2E] to-[#165B43]">
          <ChristmasFairyLights compact />
          {!coverUrl && (
            <>
              <FestiveWarmGlow />
              <ChristmasHollyCorner position="bottom-right" className="w-18 h-14" />
            </>
          )}
          {coverUrl ? (
            <button
              type="button"
              onClick={() => setShowCoverLightbox(true)}
              aria-label="Xem ảnh bìa phóng to"
              className="block h-full w-full cursor-zoom-in focus:outline-none"
            >
              <SmartImage
                src={coverUrl}
                alt="Ảnh bìa"
                priority
                aspectRatio="16/9"
                className="h-full w-full"
              />
            </button>
          ) : (
            <svg
              aria-hidden
              viewBox="0 0 320 180"
              className="pointer-events-none h-full w-full opacity-20"
              fill="none"
            >
              <rect x="24" y="20" width="272" height="140" stroke="#C9A227" strokeWidth="1.5" />
              <line x1="160" y1="20" x2="160" y2="160" stroke="#C9A227" strokeWidth="1.5" />
              <line x1="104" y1="20" x2="104" y2="160" stroke="#C9A227" strokeWidth="1.2" />
              <line x1="216" y1="20" x2="216" y2="160" stroke="#C9A227" strokeWidth="1.2" />
              <line x1="24" y1="90" x2="104" y2="90" stroke="#C9A227" strokeWidth="1" />
              <line x1="216" y1="90" x2="296" y2="90" stroke="#C9A227" strokeWidth="1" />
            </svg>
          )}

          {/* Settings Gear Button */}
          <button
            type="button"
            onClick={() => {
              setConfirmSignOut(false);
              setShowSettings(true);
            }}
            aria-label="Cài đặt tài khoản"
            className="absolute right-3 top-3 z-10 inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full border border-white/20 bg-black/35 text-white backdrop-blur-sm transition hover:bg-black/50"
          >
            <Settings className="h-5 w-5" />
          </button>
        </div>

        {/* 2. Clean White Info Body */}
        <div className="bg-white px-4 pb-4">
          {/* Overlapping Avatar */}
          <div className="relative z-10 -mt-10 mb-2.5 flex items-end justify-between overflow-visible">
            <AvatarWithFrame
              src={avatarUrl}
              name={displayName}
              size="xl"
              frame={equippedFrame}
              className={
                equippedFrame?.key && equippedFrame.key !== 'frame_default'
                  ? 'drop-shadow-[0_6px_14px_rgba(15,23,42,0.24)]'
                  : 'ring-4 ring-white rounded-full shadow-md'
              }
            />
            <span className="pb-1 text-[11px] font-bold uppercase tracking-[0.12em] text-[#C9A227]">
              {featuredTitle || 'VĐV PickGo'}
            </span>
          </div>

          {/* Name & Full Name */}
          <h1 className="text-xl font-extrabold tracking-tight text-[#0F172A]">
            {displayName}
          </h1>
          {fullName && fullName !== displayName && (
            <p className="text-[13px] font-medium text-slate-500">{fullName}</p>
          )}

          {/* Concise Badges */}
          <div className="mt-2 flex flex-wrap gap-1.5">
            {skillTierCode ? (
              <SkillTierBadge tierCode={skillTierCode} tierName={skillTierLabel} size="xs" />
            ) : (
              skillTierLabel && (
                <span className="rounded-full bg-[#C9A227]/20 border border-[#C9A227]/50 px-2.5 py-0.5 text-[12px] font-bold text-[#0F3D2E]">
                  {skillTierLabel}
                </span>
              )
            )}
            {clubTopHonors.map((h) => (
              <ClubTopBadge
                key={`${h.club_id ?? 'club'}-${h.top_rank}`}
                topRank={h.top_rank}
                titleLabel={h.title_label}
                size="xs"
              />
            ))}
            {gender && (
              <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[12px] font-semibold text-slate-700">
                {GENDER_LABEL[gender]}
              </span>
            )}
            {dominantHand && (
              <span className="inline-flex items-center gap-1 rounded-full bg-[#ECFDF5] px-2.5 py-0.5 text-[12px] font-semibold text-[#0F3D2E]">
                <Hand className="h-3 w-3 text-[#C9A227]" />
                {dominantHand === 'left' ? 'Tay trái' : 'Tay phải'}
              </span>
            )}
            {playStyle && (
              <span className="rounded-full bg-[#ECFDF5] px-2.5 py-0.5 text-[12px] font-semibold text-[#0F3D2E]">
                {playStyle}
              </span>
            )}
          </div>

          {bio && (
            <p className="mt-2.5 text-[13.5px] leading-relaxed text-slate-600">{bio}</p>
          )}

          {/* Compact Friends Shortcut Row */}
          <div className="mt-2.5 flex items-center justify-between">
            <Link
              href="/chat/dm?tab=friends"
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-slate-200 bg-[#F8FAFC] px-3.5 py-2 text-[13px] font-semibold text-[#0F172A] transition-colors hover:border-[#0F3D2E]/35 hover:bg-[#ECFDF5]"
            >
              <Users className="h-3.5 w-3.5 text-[#0F3D2E]" />
              <span>Bạn bè ({friendsCount})</span>
              {pendingFriendRequestsCount > 0 && (
                <span className="ml-0.5 rounded-full bg-[#C81E3A] px-2 py-0.5 text-[11px] font-bold text-white">
                  +{pendingFriendRequestsCount} lời mời
                </span>
              )}
            </Link>
          </div>

          {/* 3 Compact Career Stats */}
          <div className="mt-3.5 grid grid-cols-3 divide-x divide-slate-200/80 rounded-2xl border border-slate-200/80 bg-[#F8FAFC] py-2.5 text-center tabular-nums">
            <div>
              <p className="text-lg font-extrabold text-[#0F3D2E]">{tournamentsPlayed}</p>
              <p className="text-[12px] font-medium text-slate-500">Số giải</p>
            </div>
            <div>
              <p className="text-lg font-extrabold text-[#0F3D2E]">{totalMatches}</p>
              <p className="text-[12px] font-medium text-slate-500">Số trận</p>
            </div>
            <div>
              <p className="text-lg font-extrabold text-[#C9A227]">{winRate}%</p>
              <p className="text-[12px] font-medium text-slate-500">Tỷ lệ thắng</p>
            </div>
          </div>

          {/* Single Row: 2 Primary Buttons */}
          <div className="mt-3.5 grid grid-cols-2 gap-2.5">
            <Link
              href="/onboarding/profile"
              className="inline-flex h-[46px] items-center justify-center gap-1.5 rounded-xl bg-[#0F3D2E] px-3 text-[14px] font-semibold text-white transition-colors hover:bg-[#165B43]"
            >
              <Edit className="h-4 w-4 shrink-0" />
              <span>Chỉnh sửa hồ sơ</span>
            </Link>
            <button
              type="button"
              onClick={() => setShowCardModal(true)}
              className="inline-flex h-[46px] items-center justify-center gap-1.5 rounded-xl bg-[#C9A227] px-3 text-[14px] font-bold text-[#0F172A] transition-colors hover:bg-[#D4AF37]"
            >
              <IdCard className="h-4 w-4 shrink-0" />
              <span>Thẻ VĐV 9:16</span>
            </button>
          </div>
        </div>
      </section>

      {/* Fullscreen Cover Lightbox */}
      {showCoverLightbox && coverUrl && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4"
          onClick={() => setShowCoverLightbox(false)}
        >
          <button
            type="button"
            onClick={() => setShowCoverLightbox(false)}
            aria-label="Đóng ảnh bìa"
            className="absolute right-4 top-[max(1rem,env(safe-area-inset-top))] flex h-11 w-11 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25"
          >
            <X className="h-5 w-5" />
          </button>
          <img
            src={resolveMediaUrl(coverUrl) ?? undefined}
            alt="Ảnh bìa phóng to"
            className="max-h-[85vh] max-w-full rounded-2xl object-contain shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}

      {/* Modal / Bottom Sheet: Thẻ VĐV 9:16 */}
      {showCardModal && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-0 sm:items-center sm:p-4"
          onClick={() => setShowCardModal(false)}
        >
          <div
            className="max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-[#F8F9FA] p-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl sm:rounded-3xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between border-b border-slate-200 pb-2.5">
              <div className="flex items-center gap-2">
                <IdCard className="h-4 w-4 text-[#0F3D2E]" />
                <h2 className="text-sm font-extrabold text-[#0F172A]">Thẻ Vận động viên 9:16</h2>
              </div>
              <button
                type="button"
                onClick={() => setShowCardModal(false)}
                aria-label="Đóng thẻ VĐV"
                className="flex h-11 w-11 items-center justify-center rounded-full bg-slate-200/70 text-slate-600 hover:bg-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <PlayerCardPanel
              profileId={profileId}
              primaryPlayerId={primaryPlayerId}
              displayName={displayName}
              avatarUrl={avatarUrl}
              clubName={clubName}
              clubSlug={clubSlug}
              primaryClubId={primaryClubId}
              initialOpenCard={initialOpenCard}
              careerXp={careerXp}
              tournamentsPlayed={tournamentsPlayed}
              matchesWon={matchesWon}
              matchesPlayed={totalMatches}
              winRate={winRate}
              badges={badges}
              skillTierCode={skillTierCode}
              skillTierLabel={skillTierLabel}
              clubTopHonors={clubTopHonors}
              equippedFrame={equippedFrame}
              dominantHand={dominantHand}
              playStyle={playStyle}
              isVerified={isVerified}
              initialVariant={initialVariant}
              initialPrivacy={initialPrivacy}
              featuredTitle={featuredTitle}
            />
          </div>
        </div>
      )}

      {/* Drawer / Bottom Sheet: Cài đặt tài khoản (⚙️) */}
      {showSettings && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 p-0 sm:items-center sm:p-4"
          onClick={() => setShowSettings(false)}
        >
          <div
            className="max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl sm:rounded-3xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <Settings className="h-4 w-4 text-[#0F3D2E]" />
                <h2 className="text-base font-extrabold text-[#0F172A]">Cài đặt tài khoản</h2>
              </div>
              <button
                type="button"
                onClick={() => setShowSettings(false)}
                aria-label="Đóng cài đặt"
                className="flex h-11 w-11 items-center justify-center rounded-full bg-slate-100 text-slate-600 hover:bg-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-4">
              {/* Group 1: Web Push */}
              <div className="rounded-2xl border border-slate-200 bg-[#F8F9FA] p-3.5 space-y-2.5">
                <p className="text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
                  Thông báo đẩy (Web Push)
                </p>
                {!pushSupported ? (
                  <p className="text-xs text-slate-500">
                    Trình duyệt này chưa hỗ trợ thông báo đẩy Web Push.
                  </p>
                ) : (
                  <>
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div
                          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                            pushSubscribed
                              ? 'bg-[#ECFDF5] text-[#0F3D2E]'
                              : 'bg-white text-slate-500 border border-slate-200'
                          }`}
                        >
                          {pushSubscribed ? (
                            <CheckCircle2 className="h-4 w-4" />
                          ) : (
                            <BellOff className="h-4 w-4" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-[#0F172A]">
                            {pushSubscribed ? 'Đang bật thông báo' : 'Chưa bật thông báo'}
                          </p>
                          <p className="text-[11px] text-[#64748B] truncate">
                            Nhận lịch gọi sân, lời mời giải đấu &amp; CLB
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={pushSubscribed ? unsubscribePush : subscribePush}
                        disabled={pushLoading || (!pushSubscribed && pushPermission === 'denied')}
                        className={`inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl px-3.5 text-xs font-bold transition disabled:opacity-50 ${
                          pushSubscribed
                            ? 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                            : 'bg-[#0F3D2E] text-white hover:bg-[#165B43]'
                        }`}
                      >
                        {pushLoading ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : pushSubscribed ? (
                          'Tắt'
                        ) : (
                          <>
                            <Bell className="h-3.5 w-3.5 text-[#C9A227]" />
                            Bật
                          </>
                        )}
                      </button>
                    </div>

                    {pushPermission === 'denied' && (
                      <p className="rounded-xl border border-amber-200/80 bg-amber-50/70 px-3 py-2 text-[11px] leading-relaxed text-slate-700">
                        Quyền thông báo đang bị tắt trên trình duyệt. Hãy mở biểu tượng ổ khóa cạnh thanh địa chỉ để cho phép Thông báo lại khi cần.
                      </p>
                    )}
                    {pushError && pushPermission !== 'denied' && (
                      <p className="text-[11px] text-slate-600">{pushError}</p>
                    )}
                  </>
                )}
              </div>

              {/* Group 2: Giao diện & Ứng dụng */}
              <div className="rounded-2xl border border-slate-200 bg-[#F8F9FA] p-3.5 space-y-2.5">
                <p className="text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
                  Giao diện &amp; Ứng dụng
                </p>

                <button
                  type="button"
                  data-testid="toggle-festive-snow-btn"
                  onClick={toggleSnow}
                  className="flex min-h-[44px] w-full items-center justify-between rounded-xl bg-white px-3 py-2 border border-slate-200/80 text-left"
                >
                  <span className="flex items-center gap-2.5 text-xs font-semibold text-[#0F172A]">
                    <Snowflake className="h-4 w-4 text-[#0F3D2E]" />
                    Hiệu ứng tuyết rơi Giáng sinh
                  </span>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                      snowEnabled
                        ? 'bg-[#ECFDF5] text-[#0F3D2E]'
                        : 'bg-slate-100 text-slate-500'
                    }`}
                  >
                    {snowEnabled ? 'Đang bật' : 'Đã tắt'}
                  </span>
                </button>

                {canShowPwaInstall && !isAndroidApp && (
                  <button
                    type="button"
                    onClick={() => setPwaSignal((n) => n + 1)}
                    className="flex min-h-[44px] w-full items-center justify-between rounded-xl bg-white px-3 py-2 border border-slate-200/80 text-left hover:bg-emerald-50/40 transition"
                  >
                    <span className="flex items-center gap-2.5 text-xs font-semibold text-[#0F172A]">
                      <Smartphone className="h-4 w-4 text-[#0F3D2E]" />
                      Cài App ra Màn hình chính
                    </span>
                    <span className="text-[11px] font-bold text-[#0F3D2E]">Hướng dẫn →</span>
                  </button>
                )}

                <Link
                  href="/feedback?from=%2Fprofile"
                  onClick={() => setShowSettings(false)}
                  data-testid="profile-settings-feedback-link"
                  className="flex min-h-[44px] w-full items-center justify-between rounded-xl bg-white px-3 py-2 border border-[#C81E3A]/20 text-left hover:bg-rose-50/40 transition"
                >
                  <span className="flex items-center gap-2.5 text-xs font-semibold text-[#0F172A]">
                    <Bug className="h-4 w-4 text-[#C81E3A]" />
                    Báo lỗi &amp; Góp ý tính năng
                  </span>
                  <span className="text-[11px] font-bold text-[#0F3D2E]">Mở →</span>
                </Link>
              </div>

              {/* Group 3: Tài khoản & Pháp lý */}
              <div className="pt-2 border-t border-slate-100 space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  <Link
                    href="/privacy"
                    onClick={() => setShowSettings(false)}
                    className="flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <ShieldCheck className="h-3.5 w-3.5 text-[#0F3D2E]" />
                    Chính sách bảo mật
                  </Link>
                  <Link
                    href="/terms"
                    onClick={() => setShowSettings(false)}
                    className="flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Điều khoản sử dụng
                  </Link>
                </div>

                {!confirmSignOut ? (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setConfirmSignOut(true)}
                    className="min-h-[48px] w-full rounded-xl border-[#C81E3A]/30 text-sm font-semibold text-[#C81E3A] hover:bg-[#C81E3A]/10"
                  >
                    <LogOut className="h-4 w-4" />
                    Đăng xuất tài khoản
                  </Button>
                ) : (
                  <div className="rounded-2xl border border-[#C81E3A]/25 bg-[#C81E3A]/[0.06] p-3 space-y-2.5">
                    <p className="text-xs font-semibold text-slate-800 text-center">
                      Bạn có chắc chắn muốn đăng xuất khỏi PickGo?
                    </p>
                    <div className="grid grid-cols-2 gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => setConfirmSignOut(false)}
                        disabled={signingOut}
                        className="min-h-[44px] bg-white text-xs font-semibold"
                      >
                        Hủy
                      </Button>
                      <Button
                        type="button"
                        onClick={() => void handleSignOut()}
                        disabled={signingOut}
                        className="min-h-[44px] bg-[#C81E3A] text-xs font-bold text-white hover:bg-[#9F1239]"
                      >
                        {signingOut ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          'Xác nhận đăng xuất'
                        )}
                      </Button>
                    </div>
                  </div>
                )}

                <Link
                  href="/delete-account"
                  onClick={() => setShowSettings(false)}
                  data-testid="profile-settings-delete-account-link"
                  className="flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl border border-slate-200/80 bg-white px-3 text-xs font-semibold text-slate-500 hover:border-rose-200 hover:bg-rose-50 hover:text-[#C81E3A] transition"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Xóa tài khoản &amp; dữ liệu cá nhân
                </Link>
              </div>
            </div>
          </div>
        </div>
      )}

      <PwaInstallGuide forceOpenSignal={pwaSignal} hideFloatingBanner />
    </>
  );
}
