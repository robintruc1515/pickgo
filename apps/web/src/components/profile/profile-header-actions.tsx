'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Bell,
  BellOff,
  CheckCircle2,
  Edit,
  Hand,
  IdCard,
  Loader2,
  LogOut,
  Settings,
  Smartphone,
  Snowflake,
  X,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';
import { HEADER_SNOW_STORAGE_KEY } from '@/components/layout/header-snowfall';
import { PwaInstallGuide } from '@/components/pwa/pwa-install-guide';
import { getClientBrowserEnvironment } from '@/lib/in-app-browser';
import { usePushNotifications } from '@/hooks/use-push-notifications';
import {
  PlayerCardPanel,
  type CardPrivacy,
} from '@/components/profile/player-card-panel';
import type { PlayerCardBadgeItem } from '@/lib/player-card-export';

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
  tournamentsPlayed: number;
  totalMatches: number;
  winRate: number;
  clubName: string;
  careerXp: number;
  matchesWon: number;
  badges: PlayerCardBadgeItem[];
  isVerified: boolean;
  initialVariant: string;
  initialPrivacy: CardPrivacy;
  featuredTitle?: string | null;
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
  tournamentsPlayed,
  totalMatches,
  winRate,
  clubName,
  careerXp,
  matchesWon,
  badges,
  isVerified,
  initialVariant,
  initialPrivacy,
  featuredTitle,
}: ProfileHeaderActionsProps) {
  const router = useRouter();
  const supabase = createClient();

  const [showCardModal, setShowCardModal] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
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
      {/* Clean Nordic Pine Header Card */}
      <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#0F3D2E] to-[#165B43] text-white shadow-lg">
        {coverUrl && (
          <>
            <img
              src={coverUrl}
              alt="Ảnh bìa"
              className="absolute inset-0 h-full w-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[#09241B]/95 via-[#0F3D2E]/85 to-[#0F3D2E]/65" />
          </>
        )}

        {/* Top Bar with Settings Gear */}
        <div className="relative z-10 flex items-center justify-between px-4 pt-3.5">
          <span className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#C9A227]">
            Hồ sơ VĐV PickGo
          </span>
          <button
            type="button"
            onClick={() => {
              setConfirmSignOut(false);
              setShowSettings(true);
            }}
            aria-label="Cài đặt tài khoản"
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full border border-white/15 bg-white/10 text-white backdrop-blur transition hover:bg-white/20"
          >
            <Settings className="h-5 w-5" />
          </button>
        </div>

        {/* Identity Block */}
        <div className="relative z-10 px-4 pb-4 pt-2">
          <div className="flex items-center gap-3.5">
            <div className="flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-full border-2 border-[#C9A227] bg-[#09241B] text-2xl font-black text-[#C9A227] shadow-md">
              {avatarUrl ? (
                <img src={avatarUrl} alt={displayName} className="h-full w-full object-cover" />
              ) : (
                <span>{displayName.charAt(0).toUpperCase()}</span>
              )}
            </div>

            <div className="min-w-0 flex-1">
              <h1 className="truncate text-xl font-extrabold tracking-tight text-white">
                {displayName}
              </h1>
              {fullName && fullName !== displayName && (
                <p className="truncate text-xs text-emerald-100/80">{fullName}</p>
              )}

              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {skillTierLabel && (
                  <span className="rounded-full bg-[#C9A227] px-2.5 py-0.5 text-[10px] font-extrabold text-[#0F172A]">
                    {skillTierLabel}
                  </span>
                )}
                {gender && (
                  <span className="rounded-full bg-white/15 px-2.5 py-0.5 text-[10px] font-semibold text-white">
                    {GENDER_LABEL[gender]}
                  </span>
                )}
                {dominantHand && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2.5 py-0.5 text-[10px] font-semibold text-white">
                    <Hand className="h-3 w-3 text-[#C9A227]" />
                    {dominantHand === 'left' ? 'Tay trái' : 'Tay phải'}
                  </span>
                )}
                {playStyle && (
                  <span className="rounded-full bg-white/10 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-100">
                    {playStyle}
                  </span>
                )}
              </div>
            </div>
          </div>

          {bio && (
            <p className="mt-3 text-xs leading-relaxed text-emerald-50/90">{bio}</p>
          )}

          {/* 3 Compact Career Stats */}
          <div className="mt-3.5 grid grid-cols-3 divide-x divide-white/15 rounded-2xl border border-white/15 bg-black/20 py-2.5 text-center backdrop-blur-sm">
            <div>
              <p className="text-lg font-extrabold text-white">{tournamentsPlayed}</p>
              <p className="text-[11px] text-emerald-100/75">Số giải</p>
            </div>
            <div>
              <p className="text-lg font-extrabold text-white">{totalMatches}</p>
              <p className="text-[11px] text-emerald-100/75">Số trận</p>
            </div>
            <div>
              <p className="text-lg font-extrabold text-[#C9A227]">{winRate}%</p>
              <p className="text-[11px] text-emerald-100/75">Tỷ lệ thắng</p>
            </div>
          </div>

          {/* Single Row: 2 Primary Buttons */}
          <div className="mt-3.5 grid grid-cols-2 gap-2.5">
            <Link
              href="/onboarding/profile"
              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-white px-3 text-xs font-bold text-[#0F3D2E] shadow-sm transition hover:bg-emerald-50"
            >
              <Edit className="h-3.5 w-3.5" />
              Chỉnh sửa hồ sơ
            </Link>
            <button
              type="button"
              onClick={() => setShowCardModal(true)}
              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[#C9A227] bg-[#C9A227]/15 px-3 text-xs font-bold text-[#FEF3C7] transition hover:bg-[#C9A227]/25"
            >
              <IdCard className="h-4 w-4 text-[#C9A227]" />
              Thẻ VĐV 9:16
            </button>
          </div>
        </div>
      </section>

      {/* Modal / Bottom Sheet: Thẻ VĐV 9:16 */}
      {showCardModal && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-0 sm:items-center sm:p-4"
          onClick={() => setShowCardModal(false)}
        >
          <div
            className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-[#F8F9FA] p-4 shadow-2xl sm:rounded-3xl"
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
                className="flex h-9 w-9 items-center justify-center rounded-full bg-slate-200/70 text-slate-600 hover:bg-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <PlayerCardPanel
              profileId={profileId}
              displayName={displayName}
              avatarUrl={avatarUrl}
              clubName={clubName}
              careerXp={careerXp}
              tournamentsPlayed={tournamentsPlayed}
              matchesWon={matchesWon}
              matchesPlayed={totalMatches}
              winRate={winRate}
              badges={badges}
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
            className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-white p-5 shadow-2xl sm:rounded-3xl"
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
                className="flex h-9 w-9 items-center justify-center rounded-full bg-slate-100 text-slate-600 hover:bg-slate-200"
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
                        className={`inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-xl px-3.5 text-xs font-bold transition disabled:opacity-50 ${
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
                  onClick={toggleSnow}
                  className="flex min-h-[44px] w-full items-center justify-between rounded-xl bg-white px-3 py-2 border border-slate-200/80 text-left"
                >
                  <span className="flex items-center gap-2.5 text-xs font-semibold text-[#0F172A]">
                    <Snowflake className="h-4 w-4 text-[#0F3D2E]" />
                    Hiệu ứng tuyết rơi Header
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

                {canShowPwaInstall && (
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
              </div>

              {/* Group 3: Tài khoản */}
              <div className="pt-2 border-t border-slate-100">
                {!confirmSignOut ? (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setConfirmSignOut(true)}
                    className="min-h-[48px] w-full rounded-xl border-red-200 text-sm font-semibold text-red-600 hover:bg-red-50"
                  >
                    <LogOut className="h-4 w-4" />
                    Đăng xuất tài khoản
                  </Button>
                ) : (
                  <div className="rounded-2xl border border-red-200 bg-red-50/70 p-3 space-y-2.5">
                    <p className="text-xs font-semibold text-slate-800 text-center">
                      Bạn có chắc chắn muốn đăng xuất khỏi PickGo?
                    </p>
                    <div className="grid grid-cols-2 gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => setConfirmSignOut(false)}
                        disabled={signingOut}
                        className="min-h-[42px] bg-white text-xs font-semibold"
                      >
                        Hủy
                      </Button>
                      <Button
                        type="button"
                        onClick={() => void handleSignOut()}
                        disabled={signingOut}
                        className="min-h-[42px] bg-red-600 text-xs font-bold text-white hover:bg-red-700"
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
              </div>
            </div>
          </div>
        </div>
      )}

      <PwaInstallGuide forceOpenSignal={pwaSignal} hideFloatingBanner />
    </>
  );
}
