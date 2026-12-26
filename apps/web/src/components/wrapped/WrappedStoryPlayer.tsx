'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Camera,
  Check,
  Copy,
  Download,
  Heart,
  Share2,
  Sparkles,
  Trophy,
  Users,
  X,
} from 'lucide-react';
import {
  computeWrappedPersona,
  formatWrappedShareCaption,
  formatWrappedTimeSlotVi,
  formatWrappedWeekdayVi,
  type PickGoWrappedStats,
} from '@tournament-os/engine';
import { renderWrappedPosterPng } from '@/lib/wrapped/render-wrapped-png';

const AUTO_ADVANCE_MS = 6000;

type SlideId = 'intro' | 'matches' | 'podiums' | 'rhythm_water' | 'h2h' | 'photos' | 'finale';

export function WrappedStoryPlayer({
  stats,
  avatarDisplayUrl,
  heroPhotoDisplayUrl,
}: {
  stats: PickGoWrappedStats;
  avatarDisplayUrl: string | null;
  heroPhotoDisplayUrl: string | null;
}) {
  const router = useRouter();
  const persona = useMemo(() => computeWrappedPersona(stats), [stats]);

  const slides = useMemo<SlideId[]>(() => {
    const list: SlideId[] = ['intro', 'matches'];
    if (
      stats.tournaments_played > 0 ||
      stats.podium_gold + stats.podium_silver + stats.podium_bronze > 0 ||
      stats.titles_count > 0
    ) {
      list.push('podiums');
    }
    if (
      stats.social_sessions_count > 0 ||
      stats.water_matches_played > 0 ||
      stats.most_active_month !== null
    ) {
      list.push('rhythm_water');
    }
    if (stats.top_partner || stats.top_rival) {
      list.push('h2h');
    }
    if (stats.tagged_photos_count > 0 && heroPhotoDisplayUrl) {
      list.push('photos');
    }
    list.push('finale');
    return list;
  }, [stats, heroPhotoDisplayUrl]);

  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [progress, setProgress] = useState(0);
  const [exporting, setExporting] = useState(false);
  const [copied, setCopied] = useState(false);
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);
  const holdTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setPrefersReducedMotion(mq.matches);
    const onChange = () => setPrefersReducedMotion(mq.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  const currentSlide = slides[index] ?? 'finale';
  const isLast = index >= slides.length - 1;

  const goNext = useCallback(() => {
    setProgress(0);
    setIndex((prev) => (prev < slides.length - 1 ? prev + 1 : prev));
  }, [slides.length]);

  const goPrev = useCallback(() => {
    setProgress(0);
    setIndex((prev) => (prev > 0 ? prev - 1 : 0));
  }, []);

  // 6s auto-advance (disabled on finale or when paused or reduced motion)
  useEffect(() => {
    if (paused || isLast || prefersReducedMotion) return;
    const startedAt = performance.now();
    const tick = window.setInterval(() => {
      const elapsed = performance.now() - startedAt;
      const pct = Math.min(100, (elapsed / AUTO_ADVANCE_MS) * 100);
      setProgress(pct);
      if (elapsed >= AUTO_ADVANCE_MS) {
        window.clearInterval(tick);
        goNext();
      }
    }, 60);
    return () => window.clearInterval(tick);
  }, [index, paused, isLast, prefersReducedMotion, goNext]);

  const handleClose = useCallback(() => {
    if (window.history.length > 1) {
      router.back();
    } else {
      router.push('/profile');
    }
  }, [router]);

  const handlePointerDown = () => {
    if (holdTimerRef.current) window.clearTimeout(holdTimerRef.current);
    holdTimerRef.current = window.setTimeout(() => {
      setPaused(true);
    }, 180);
  };

  const handlePointerUp = () => {
    if (holdTimerRef.current) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    setPaused(false);
  };

  const handleDownloadPng = async () => {
    setExporting(true);
    setExportNotice(null);
    try {
      const blob = await renderWrappedPosterPng(stats, persona, avatarDisplayUrl);
      const file = new File([blob], `pickgo-wrapped-${stats.year}.png`, { type: 'image/png' });

      const nav = navigator as Navigator & {
        canShare?: (data: ShareData) => boolean;
      };
      if (nav.share && nav.canShare?.({ files: [file] })) {
        await nav.share({
          title: `PickGo Wrapped ${stats.year} — ${stats.display_name}`,
          text: `${persona.badgeEmoji} ${persona.title}`,
          files: [file],
        });
        setExportNotice('Đã mở menu chia sẻ ảnh 9:16.');
      } else {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `pickgo-wrapped-${stats.year}.png`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 4000);
        setExportNotice('Đã tải xuống ảnh PNG 9:16 (1080×1920).');
      }
    } catch (err) {
      if ((err as { name?: string })?.name !== 'AbortError') {
        setExportNotice('Không xuất được ảnh lúc này. Bạn hãy thử chụp màn hình nhé!');
      }
    } finally {
      setExporting(false);
    }
  };

  const handleCopyCaption = async () => {
    const caption = formatWrappedShareCaption(
      stats,
      persona,
      typeof window !== 'undefined' ? window.location.origin : 'https://pickgo.live',
    );
    try {
      await navigator.clipboard.writeText(caption);
      setCopied(true);
      setExportNotice('Đã sao chép lời chúc gửi Zalo!');
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      setExportNotice('Không thể tự sao chép. Vui lòng chọn chia sẻ ảnh.');
    }
  };

  const totalPodiums = stats.podium_gold + stats.podium_silver + stats.podium_bronze;
  const isZeroData =
    stats.matches_played === 0 &&
    stats.social_sessions_count === 0 &&
    stats.water_matches_played === 0 &&
    stats.tournaments_played === 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#061A13] text-white">
      <div
        className="relative flex h-full w-full max-w-[440px] flex-col overflow-hidden bg-gradient-to-b from-[#072219] via-[#0F3D2E] to-[#165B43] shadow-2xl md:h-[92vh] md:max-h-[860px] md:rounded-3xl md:border md:border-[#C9A227]/35"
        onPointerDown={handlePointerDown}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onPointerLeave={handlePointerUp}
      >
        {/* Background festive accents */}
        <div className="pointer-events-none absolute -right-20 -top-20 h-64 w-64 rounded-full bg-[#C9A227]/20 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-24 -left-16 h-72 w-72 rounded-full bg-[#C81E3A]/20 blur-3xl" />

        {/* Progress Bars + Close Button (safe-area aware) */}
        <div
          className="relative z-30 flex flex-col gap-3 px-4 pb-2"
          style={{ paddingTop: 'max(14px, env(safe-area-inset-top))' }}
        >
          <div className="flex gap-1.5">
            {slides.map((s, i) => (
              <div key={s} className="h-1 flex-1 overflow-hidden rounded-full bg-white/25">
                <div
                  className="h-full rounded-full bg-[#FDE68A] transition-[width] duration-75"
                  style={{
                    width:
                      i < index
                        ? '100%'
                        : i === index
                          ? `${isLast || prefersReducedMotion ? 100 : progress}%`
                          : '0%',
                  }}
                />
              </div>
            ))}
          </div>

          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="inline-flex h-8 items-center gap-1 rounded-full border border-[#C9A227]/50 bg-[#C9A227]/15 px-3 text-xs font-extrabold tracking-wide text-[#FDE68A]">
                <Sparkles className="h-3.5 w-3.5" />
                PickGo {stats.year}
              </span>
              {paused && (
                <span className="rounded-full bg-black/40 px-2.5 py-0.5 text-[11px] font-semibold text-white/90">
                  Tạm dừng
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={handleClose}
              aria-label="Đóng tổng kết năm"
              className="flex h-11 w-11 items-center justify-center rounded-full bg-black/30 text-white backdrop-blur-sm transition hover:bg-black/50"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Tap Zones for Previous / Next */}
        <button
          type="button"
          aria-label="Trang trước"
          onClick={goPrev}
          className="absolute inset-y-24 left-0 z-10 w-[30%] cursor-pointer bg-transparent"
        />
        <button
          type="button"
          aria-label="Trang tiếp theo"
          onClick={goNext}
          className="absolute inset-y-24 right-0 z-10 w-[70%] cursor-pointer bg-transparent"
        />

        {/* Slide Content */}
        <div
          className="relative z-20 pointer-events-none flex flex-1 flex-col justify-center px-6 py-4"
          style={{ paddingBottom: 'max(24px, env(safe-area-inset-bottom))' }}
        >
          {currentSlide === 'intro' && (
            <div className="flex flex-col items-center text-center">
              <div className="mb-5 flex h-28 w-28 items-center justify-center overflow-hidden rounded-full border-4 border-[#C9A227] bg-[#165B43] shadow-xl">
                {avatarDisplayUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={avatarDisplayUrl}
                    alt={stats.display_name}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <span className="text-4xl font-black text-white">
                    {(stats.display_name.trim().charAt(0) || 'P').toUpperCase()}
                  </span>
                )}
              </div>
              <p className="text-xs font-bold uppercase tracking-[0.2em] text-[#FDE68A]">
                Hành trình trên sân của bạn
              </p>
              <h1 className="mt-2 text-3xl font-black leading-tight text-white">
                {stats.display_name}
              </h1>
              {(stats.primary_club_name || stats.skill_tier_name) && (
                <p className="mt-2 rounded-full bg-white/10 px-4 py-1 text-sm font-semibold text-emerald-100">
                  {[stats.primary_club_name, stats.skill_tier_name].filter(Boolean).join(' • ')}
                </p>
              )}

              <div className="mt-8 w-full rounded-3xl border border-[#C9A227]/45 bg-white/10 p-5 backdrop-blur-sm">
                <p className="text-xs font-bold uppercase tracking-widest text-[#FDE68A]">
                  Danh hiệu năm {stats.year}
                </p>
                <p className="mt-2 text-2xl font-black text-white">
                  {persona.badgeEmoji} {persona.title}
                </p>
                <p className="mt-2 text-sm leading-relaxed text-emerald-50/90">
                  {persona.subtitle}
                </p>
              </div>
              <p className="mt-6 text-xs text-white/65">Chạm bên phải để tiếp tục • Giữ để tạm dừng</p>
            </div>
          )}

          {currentSlide === 'matches' && (
            <div className="flex flex-col items-center text-center">
              <p className="text-xs font-bold uppercase tracking-[0.2em] text-[#FDE68A]">
                Những pha bóng rực lửa
              </p>
              {isZeroData ? (
                <>
                  <p className="mt-6 text-6xl">🏓</p>
                  <h2 className="mt-4 text-3xl font-black text-white">
                    Sẵn sàng mở màn 2027!
                  </h2>
                  <p className="mt-3 text-sm leading-relaxed text-emerald-100/90">
                    Năm {stats.year} bạn chưa ghi nhận trận đấu chính thức nào trên PickGo.
                    Ghé mục Khám phá để tìm ngay ca xé vé gần bạn!
                  </p>
                </>
              ) : (
                <>
                  <div className="mt-4 tabular-nums">
                    <span className="text-7xl font-black tracking-tight text-white">
                      {stats.matches_played}
                    </span>
                    <p className="mt-1 text-base font-bold text-[#FDE68A]">
                      trận đấu chính thức trong năm
                    </p>
                  </div>

                  <div className="mt-7 grid w-full grid-cols-2 gap-3">
                    <div className="rounded-2xl border border-white/15 bg-white/10 p-4">
                      <p className="text-[11px] font-bold uppercase text-emerald-200">Số trận thắng</p>
                      <p className="mt-1 text-3xl font-black tabular-nums">{stats.matches_won}</p>
                    </div>
                    <div className="rounded-2xl border border-white/15 bg-white/10 p-4">
                      <p className="text-[11px] font-bold uppercase text-emerald-200">Tỷ lệ thắng</p>
                      <p className="mt-1 text-3xl font-black tabular-nums text-[#FDE68A]">
                        {Math.round(stats.win_rate)}%
                      </p>
                    </div>
                    <div className="rounded-2xl border border-white/15 bg-white/10 p-4">
                      <p className="text-[11px] font-bold uppercase text-emerald-200">Chuỗi thắng dài nhất</p>
                      <p className="mt-1 text-3xl font-black tabular-nums">
                        {stats.longest_win_streak}
                      </p>
                    </div>
                    <div className="rounded-2xl border border-white/15 bg-white/10 p-4">
                      <p className="text-[11px] font-bold uppercase text-emerald-200">Điểm ghi được</p>
                      <p className="mt-1 text-3xl font-black tabular-nums">{stats.points_for}</p>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}

          {currentSlide === 'podiums' && (
            <div className="flex flex-col items-center text-center">
              <div className="flex h-16 w-16 items-center justify-center rounded-2xl border border-[#C9A227]/60 bg-[#C9A227]/20">
                <Trophy className="h-9 w-9 text-[#FDE68A]" />
              </div>
              <p className="mt-4 text-xs font-bold uppercase tracking-[0.2em] text-[#FDE68A]">
                Giải đấu &amp; Bục vinh quang
              </p>
              <h2 className="mt-2 text-5xl font-black tabular-nums text-white">
                {stats.tournaments_played} giải
              </h2>
              {totalPodiums > 0 ? (
                <div className="mt-6 grid w-full grid-cols-3 gap-2.5">
                  <div className="rounded-2xl border border-[#C9A227]/60 bg-[#C9A227]/20 p-3.5">
                    <p className="text-2xl">🥇</p>
                    <p className="mt-1 text-2xl font-black tabular-nums">{stats.podium_gold}</p>
                    <p className="text-[11px] font-bold text-[#FDE68A]">Vô địch</p>
                  </div>
                  <div className="rounded-2xl border border-white/25 bg-white/10 p-3.5">
                    <p className="text-2xl">🥈</p>
                    <p className="mt-1 text-2xl font-black tabular-nums">{stats.podium_silver}</p>
                    <p className="text-[11px] font-bold text-slate-200">Á quân</p>
                  </div>
                  <div className="rounded-2xl border border-amber-700/60 bg-amber-900/25 p-3.5">
                    <p className="text-2xl">🥉</p>
                    <p className="mt-1 text-2xl font-black tabular-nums">{stats.podium_bronze}</p>
                    <p className="text-[11px] font-bold text-amber-200">Hạng ba</p>
                  </div>
                </div>
              ) : (
                <p className="mt-4 text-sm text-emerald-100/90">
                  Mỗi giải đấu đều là một bước tiến đáng nhớ. Huy chương đầu tiên đang chờ bạn!
                </p>
              )}

              {stats.top_tournament_name && (
                <div className="mt-5 w-full rounded-2xl border border-white/15 bg-white/10 p-4">
                  <p className="text-[11px] font-bold uppercase text-emerald-200">Giải ấn tượng nhất</p>
                  <p className="mt-1 text-base font-extrabold text-white">
                    {stats.top_tournament_name}
                  </p>
                </div>
              )}
              {stats.titles_count > 0 && (
                <p className="mt-4 text-sm font-semibold text-[#FDE68A]">
                  + {stats.titles_count} danh hiệu được vinh danh trong năm
                </p>
              )}
            </div>
          )}

          {currentSlide === 'rhythm_water' && (
            <div className="flex flex-col items-center text-center">
              <p className="text-xs font-bold uppercase tracking-[0.2em] text-[#FDE68A]">
                Nhịp sinh hoạt &amp; Kèo nước
              </p>
              <h2 className="mt-2 text-2xl font-black text-white">
                Không khí CLB không thể thiếu bạn
              </h2>

              <div className="mt-6 w-full space-y-3 text-left">
                <div className="flex items-center justify-between rounded-2xl border border-white/15 bg-white/10 p-4">
                  <div>
                    <p className="text-xs font-semibold text-emerald-200">Ca xé vé giao lưu</p>
                    <p className="text-2xl font-black tabular-nums">
                      {stats.social_sessions_count} ca
                    </p>
                  </div>
                  <span className="text-3xl">🔥</span>
                </div>

                <div className="flex items-center justify-between rounded-2xl border border-white/15 bg-white/10 p-4">
                  <div>
                    <p className="text-xs font-semibold text-emerald-200">Kèo nước &amp; ly thưởng</p>
                    <p className="text-2xl font-black tabular-nums">
                      {stats.water_matches_played} trận • {stats.water_drinks_earned} ly
                    </p>
                  </div>
                  <span className="text-3xl">🥤</span>
                </div>

                {stats.most_active_month && (
                  <div className="rounded-2xl border border-[#C9A227]/45 bg-[#C9A227]/15 p-4">
                    <p className="text-xs font-bold text-[#FDE68A]">Tháng sung sức nhất</p>
                    <p className="mt-1 text-xl font-black">
                      Tháng {stats.most_active_month} ({stats.most_active_month_matches} trận/ca)
                    </p>
                    <p className="mt-1 text-xs text-emerald-100">
                      Khung quen thuộc: {formatWrappedWeekdayVi(stats.most_active_weekday)} •{' '}
                      {formatWrappedTimeSlotVi(stats.most_active_slot)}
                    </p>
                  </div>
                )}
              </div>
            </div>
          )}

          {currentSlide === 'h2h' && (
            <div className="flex flex-col items-center text-center">
              <div className="flex h-16 w-16 items-center justify-center rounded-2xl border border-white/25 bg-white/10">
                <Users className="h-9 w-9 text-[#FDE68A]" />
              </div>
              <p className="mt-4 text-xs font-bold uppercase tracking-[0.2em] text-[#FDE68A]">
                Đồng đội &amp; Đối thủ duyên nợ
              </p>

              <div className="mt-6 w-full space-y-4">
                {stats.top_partner && (
                  <div className="rounded-3xl border border-[#C9A227]/50 bg-white/10 p-5">
                    <p className="text-xs font-bold uppercase tracking-wider text-[#FDE68A]">
                      🤝 Cạ cứng ăn ý nhất
                    </p>
                    <p className="mt-2 text-2xl font-black text-white">
                      {stats.top_partner.name}
                    </p>
                    <p className="mt-1 text-sm font-semibold tabular-nums text-emerald-200">
                      {stats.top_partner.matches} trận chung • {stats.top_partner.wins} thắng (
                      {Math.round(stats.top_partner.win_rate)}%)
                    </p>
                  </div>
                )}

                {stats.top_rival && (
                  <div className="rounded-3xl border border-[#C81E3A]/50 bg-[#C81E3A]/15 p-5">
                    <p className="text-xs font-bold uppercase tracking-wider text-rose-200">
                      ⚔️ Kỳ phùng địch thủ
                    </p>
                    <p className="mt-2 text-2xl font-black text-white">
                      {stats.top_rival.name}
                    </p>
                    <p className="mt-1 text-sm font-semibold tabular-nums text-rose-100">
                      Chạm trán {stats.top_rival.matches} lần • Tỷ số {stats.top_rival.my_wins} –{' '}
                      {stats.top_rival.rival_wins}
                    </p>
                  </div>
                )}
              </div>
            </div>
          )}

          {currentSlide === 'photos' && heroPhotoDisplayUrl && (
            <div className="flex flex-col items-center text-center">
              <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-[0.2em] text-[#FDE68A]">
                <Camera className="h-4 w-4" />
                Khoảnh khắc đáng nhớ
              </p>
              <div className="mt-4 w-full overflow-hidden rounded-3xl border-4 border-white/90 bg-white p-2 shadow-2xl">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={heroPhotoDisplayUrl}
                  alt="Khoảnh khắc nổi bật trên sân"
                  className="aspect-[4/3] w-full rounded-2xl object-cover"
                />
                <div className="flex items-center justify-between px-2 py-2.5 text-[#0F3D2E]">
                  <span className="text-xs font-extrabold">
                    {stats.tagged_photos_count} ảnh được gắn thẻ
                  </span>
                  <span className="inline-flex items-center gap-1 text-xs font-extrabold text-[#C81E3A]">
                    <Heart className="h-3.5 w-3.5 fill-current" />
                    {stats.photo_likes_received} tim
                  </span>
                </div>
              </div>
            </div>
          )}

          {currentSlide === 'finale' && (
            <div className="pointer-events-auto flex flex-col items-center text-center">
              <div className="w-full rounded-3xl border border-[#C9A227]/60 bg-white/10 p-5 backdrop-blur-sm">
                <p className="text-xs font-bold uppercase tracking-[0.2em] text-[#FDE68A]">
                  Thẻ tổng kết {stats.year}
                </p>
                <p className="mt-2 text-2xl font-black text-white">
                  {persona.badgeEmoji} {persona.title}
                </p>
                <p className="mt-1 text-sm font-semibold text-emerald-100">
                  {stats.display_name}
                </p>

                <div className="mt-4 grid grid-cols-3 gap-2 border-t border-white/15 pt-4 tabular-nums">
                  <div>
                    <p className="text-2xl font-black">{stats.matches_played}</p>
                    <p className="text-[10px] font-bold uppercase text-emerald-200">Trận đấu</p>
                  </div>
                  <div>
                    <p className="text-2xl font-black">{stats.social_sessions_count}</p>
                    <p className="text-[10px] font-bold uppercase text-emerald-200">Ca xé vé</p>
                  </div>
                  <div>
                    <p className="text-2xl font-black">{totalPodiums}</p>
                    <p className="text-[10px] font-bold uppercase text-emerald-200">Cúp / HC</p>
                  </div>
                </div>
              </div>

              <div className="mt-5 flex w-full flex-col gap-2.5">
                <button
                  type="button"
                  onClick={handleDownloadPng}
                  disabled={exporting}
                  className="inline-flex min-h-[50px] w-full items-center justify-center gap-2 rounded-2xl bg-[#C9A227] px-5 text-sm font-black text-[#0F3D2E] shadow-lg transition hover:bg-[#dfb93a] disabled:opacity-70"
                >
                  {exporting ? (
                    'Đang tạo ảnh PNG 9:16...'
                  ) : (
                    <>
                      <Download className="h-4 w-4" />
                      Lưu ảnh khoe Zalo / Facebook (9:16)
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={handleCopyCaption}
                  className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-2xl border border-white/30 bg-white/10 px-5 text-sm font-bold text-white transition hover:bg-white/20"
                >
                  {copied ? (
                    <>
                      <Check className="h-4 w-4 text-emerald-300" />
                      Đã sao chép lời chúc!
                    </>
                  ) : (
                    <>
                      <Copy className="h-4 w-4" />
                      Sao chép lời chúc gửi Zalo
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setIndex(0);
                    setProgress(0);
                  }}
                  className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-2xl text-xs font-bold text-emerald-100/90 hover:text-white"
                >
                  <Share2 className="h-3.5 w-3.5" />
                  Xem lại từ đầu
                </button>
              </div>

              {exportNotice && (
                <p className="mt-3 rounded-xl bg-black/35 px-3 py-2 text-xs font-medium text-[#FDE68A]">
                  {exportNotice}
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
