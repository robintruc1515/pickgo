'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Megaphone,
  ShieldCheck,
  Sparkles,
  Trophy,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { AvatarWithFrame } from '@/components/AvatarWithFrame';
import { HonorShare916Sheet } from '@/components/HonorShare916Sheet';
import { getRarityMeta } from '@/lib/prestige-labels';
import {
  CARD_THEME_METADATA,
  formatClubRarityLabel,
  isRareCardKey,
  resolveCardVisualSpec,
  type RareCardKey,
  type RareCardStatusPayload,
} from '@/lib/player-card/rare-card-themes';
import {
  computeTiltAngles,
  enqueueHonorsDeduplicated,
  getConfettiCountForRarity,
  HONOR_REPLAY_EVENT,
  type HonorRevealItem,
} from '@/lib/honor-reveal-logic';

function playVictoryChime(rarity: string) {
  if (typeof window === 'undefined') return;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return;
  try {
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const notes =
      rarity === 'mythic' || rarity === 'legendary'
        ? [523.25, 659.25, 783.99, 1046.5]
        : [440, 554.37, 659.25];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + idx * 0.08);
      gain.gain.setValueAtTime(0.001, now + idx * 0.08);
      gain.gain.exponentialRampToValueAtTime(0.11, now + idx * 0.08 + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.08 + 0.75);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.08);
      osc.stop(now + idx * 0.08 + 0.8);
    });
    setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 1400);
  } catch {
    // Autoplay blocked or AudioContext unavailable
  }
}

export function HonorRevealOverlay({ currentUserId }: { currentUserId: string }) {
  const supabase = createClient();
  const router = useRouter();
  const [queue, setQueue] = useState<HonorRevealItem[]>([]);
  const [playerName, setPlayerName] = useState('VĐV PickGo');
  const [playerAvatar, setPlayerAvatar] = useState<string | null>(null);
  const [activeFrameKey, setActiveFrameKey] = useState<string | null>(null);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [equipping, setEquipping] = useState(false);
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);
  const [shareOpen, setShareOpen] = useState(false);

  const [tilt, setTilt] = useState({ rotateX: 0, rotateY: 0, sheenX: 50, sheenY: 50 });
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const lastPlayedKeyRef = useRef<string | null>(null);

  // Detect prefers-reduced-motion
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReducedMotion(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  // Load player identity, preferences, uncelebrated honors & newly unlocked rare cards
  const fetchUncelebrated = useCallback(async () => {
    const [
      { data: prof },
      { data: activeRow },
      { data: prefRow },
      { data: rawHonors },
      { data: memberClubRow },
    ] = await Promise.all([
      supabase
        .from('profiles')
        .select('display_name, full_name, name, avatar_url')
        .eq('id', currentUserId)
        .maybeSingle(),
      supabase
        .from('player_active_frame')
        .select('asset_key')
        .eq('user_id', currentUserId)
        .maybeSingle(),
      supabase
        .from('user_celebration_preferences')
        .select('muted, reduced_motion')
        .eq('user_id', currentUserId)
        .maybeSingle(),
      supabase.rpc('get_uncelebrated_honors'),
      supabase
        .from('club_members')
        .select('club_id, clubs(name)')
        .eq('user_id', currentUserId)
        .eq('status', 'active')
        .limit(1)
        .maybeSingle(),
    ]);

    const primaryClubId = memberClubRow?.club_id ?? null;
    const primaryClubName =
      (memberClubRow as { clubs?: { name?: string | null } | null } | null)?.clubs?.name ||
      'PickGo Pickleball';

    const { data: rawRareStatus } = await supabase.rpc('get_player_rare_card_status', {
      p_player_id: currentUserId,
      p_club_id: primaryClubId,
    });

    if (prof) {
      setPlayerName(prof.display_name || prof.full_name || prof.name || 'VĐV PickGo');
      setPlayerAvatar(prof.avatar_url ?? null);
    }
    setActiveFrameKey(activeRow?.asset_key ?? null);
    if (prefRow) {
      setSoundEnabled(!prefRow.muted);
      if (prefRow.reduced_motion) setReducedMotion(true);
    }

    const list = Array.isArray(rawHonors) ? rawHonors : [];
    const mapped: HonorRevealItem[] = list.map((raw) => {
      const r = raw as Record<string, unknown>;
      const uf = r.unlocked_frame as Record<string, unknown> | null;
      return {
        notificationId: String(r.notification_id ?? ''),
        kind: r.kind === 'club_award_grant' ? 'club_award_grant' : 'title_award',
        awardId: String(r.award_id ?? ''),
        titleName: String(r.title_name ?? 'Danh hiệu PickGo'),
        rarity: String(r.rarity ?? 'common'),
        awardType: typeof r.award_type === 'string' ? r.award_type : 'title',
        clubId: typeof r.club_id === 'string' ? r.club_id : null,
        clubName: String(r.club_name ?? 'PickGo Pickleball'),
        reason: typeof r.reason === 'string' ? r.reason : null,
        awardedAt: typeof r.awarded_at === 'string' ? r.awarded_at : null,
        activeFrameKey: typeof r.active_frame_key === 'string' ? r.active_frame_key : null,
        unlockedFrame: uf
          ? {
              assetKey: String(uf.asset_key ?? ''),
              name: String(uf.name ?? 'Khung Avatar Prestige'),
              rarity: String(uf.rarity ?? 'uncommon'),
              assetUrl: typeof uf.asset_url === 'string' ? uf.asset_url : null,
            }
          : null,
        isReplay: false,
      };
    });

    const rarePayload = rawRareStatus as unknown as RareCardStatusPayload | null;
    const rareItems: HonorRevealItem[] = (rarePayload?.newly_unlocked ?? [])
      .filter((n) => isRareCardKey(n.card_key))
      .map((n) => {
        const key = n.card_key as RareCardKey;
        const meta = CARD_THEME_METADATA[key];
        return {
          notificationId: `rare:${key}`,
          kind: 'rare_card_unlock',
          awardId: key,
          titleName: `${meta.badgeEmoji} ${meta.title}`,
          rarity: meta.rarityTier,
          awardType: 'rare_card',
          clubId: primaryClubId,
          clubName: primaryClubName,
          reason: meta.unlockRequirement,
          awardedAt: n.unlocked_at,
          rareCardKey: key,
          clubRarityPct: n.club_rarity_pct ?? null,
          isReplay: false,
        };
      });

    const combined = [...mapped, ...rareItems];
    if (combined.length > 0) {
      setQueue((prev) => enqueueHonorsDeduplicated(prev, combined, 7));
    }
  }, [currentUserId, supabase]);

  useEffect(() => {
    void fetchUncelebrated();
  }, [fetchUncelebrated]);

  // Listen for Realtime inserts on title_notifications
  useEffect(() => {
    const channel = supabase
      .channel(`honor-reveal-${currentUserId}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'title_notifications' },
        () => {
          void fetchUncelebrated();
        },
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [currentUserId, fetchUncelebrated, supabase]);

  // Listen for manual replay from Trophy Cabinet / Certificate detail sheet
  useEffect(() => {
    const onReplay = (e: Event) => {
      const detail = (e as CustomEvent<HonorRevealItem>).detail;
      if (!detail) return;
      setFeedbackMsg(null);
      setShareOpen(false);
      setTilt({ rotateX: 0, rotateY: 0, sheenX: 50, sheenY: 50 });
      setQueue((prev) => [detail, ...prev]);
    };
    window.addEventListener(HONOR_REPLAY_EVENT, onReplay);
    return () => window.removeEventListener(HONOR_REPLAY_EVENT, onReplay);
  }, []);

  const current = queue[0] ?? null;

  // Beat 1: Web Audio Chime + Canvas Metallic Confetti
  useEffect(() => {
    if (!current) return;
    const playKey = `${current.notificationId ?? current.awardId}:${current.isReplay ? 'r' : 'n'}`;
    if (soundEnabled && lastPlayedKeyRef.current !== playKey) {
      lastPlayedKeyRef.current = playKey;
      playVictoryChime(current.rarity);
    }

    const canvas = canvasRef.current;
    if (!canvas) return;
    const count = getConfettiCountForRarity(current.rarity, reducedMotion);
    if (count === 0) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = window.innerWidth;
    const h = window.innerHeight;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    ctx.scale(dpr, dpr);

    const palette = ['#C9A227', '#FDE68A', '#22C55E', '#C81E3A', '#FFFFFF'];
    const particles = Array.from({ length: count }, () => ({
      x: w * 0.5 + (Math.random() - 0.5) * 140,
      y: h * 0.34 + (Math.random() - 0.5) * 80,
      vx: (Math.random() - 0.5) * 9,
      vy: -3 - Math.random() * 7,
      size: 4 + Math.random() * 6,
      rot: Math.random() * Math.PI * 2,
      vrot: (Math.random() - 0.5) * 0.2,
      color: palette[Math.floor(Math.random() * palette.length)]!,
      alpha: 1,
    }));

    let rafId = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const elapsed = now - start;
      ctx.clearRect(0, 0, w, h);
      for (const p of particles) {
        p.x += p.vx;
        p.y += p.vy;
        p.vy += 0.16;
        p.vx *= 0.99;
        p.rot += p.vrot;
        if (elapsed > 1400) p.alpha = Math.max(0, p.alpha - 0.025);
        ctx.save();
        ctx.globalAlpha = p.alpha;
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.65);
        ctx.restore();
      }
      if (elapsed < 2600) {
        rafId = requestAnimationFrame(tick);
      } else {
        ctx.clearRect(0, 0, w, h);
      }
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [current, reducedMotion, soundEnabled]);

  if (!current) return null;

  const rarityMeta = getRarityMeta(current.rarity);
  const unlockedKey = current.unlockedFrame?.assetKey ?? null;
  const isAlreadyEquipped = Boolean(unlockedKey && activeFrameKey === unlockedKey);

  const handleCardPointerMove = (clientX: number, clientY: number, rect: DOMRect) => {
    const normX = ((clientX - rect.left) / rect.width) * 2 - 1;
    const normY = ((clientY - rect.top) / rect.height) * 2 - 1;
    setTilt(computeTiltAngles(normX, normY, reducedMotion, 12));
  };

  const resetTilt = () => setTilt({ rotateX: 0, rotateY: 0, sheenX: 50, sheenY: 50 });

  const handleDismiss = async () => {
    if (!current.isReplay) {
      if (current.kind === 'rare_card_unlock' && current.rareCardKey) {
        await supabase.rpc('mark_rare_card_celebrated', {
          p_card_key: current.rareCardKey,
        });
      } else if (current.notificationId) {
        await supabase.rpc('mark_honor_celebrated', {
          p_notification_id: current.notificationId,
        });
      }
    }
    setFeedbackMsg(null);
    setShareOpen(false);
    setTilt({ rotateX: 0, rotateY: 0, sheenX: 50, sheenY: 50 });
    setQueue((prev) => prev.slice(1));
  };

  const handleOpenRareCardNow = async () => {
    const key = current.rareCardKey;
    if (!key) return;
    await handleDismiss();
    router.push(`/profile?openCard=${encodeURIComponent(key)}`);
  };

  const handleEquipFrameNow = async () => {
    if (!unlockedKey || isAlreadyEquipped || equipping) return;
    setEquipping(true);
    setFeedbackMsg(null);
    try {
      const { error } = await supabase.rpc('equip_prestige_frame', {
        p_asset_key: unlockedKey,
      });
      if (error) {
        setFeedbackMsg(`Không thể đeo khung: ${error.message}`);
      } else {
        setActiveFrameKey(unlockedKey);
        setFeedbackMsg('Đã đeo khung Avatar Prestige thành công!');
        router.refresh();
      }
    } finally {
      setEquipping(false);
    }
  };

  const rareVisual =
    current.kind === 'rare_card_unlock' && current.rareCardKey
      ? resolveCardVisualSpec(current.rareCardKey, 'tier_3')
      : null;

  const previewFrame = current.unlockedFrame
    ? {
        key: current.unlockedFrame.assetKey,
        name: current.unlockedFrame.name,
        rarity: current.unlockedFrame.rarity,
        asset_url: current.unlockedFrame.assetUrl ?? null,
      }
    : null;

  return (
    <>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Màn hình Vinh danh PickGo"
        className="fixed inset-0 z-50 flex flex-col justify-between overflow-hidden px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1.25rem,env(safe-area-inset-bottom))]"
        style={{
          background:
            'radial-gradient(circle at 50% 32%, #165B43 0%, #0F3D2E 52%, #071D15 100%)',
        }}
      >
        {/* Beat 1: Atmospheric Sunburst Rays & Court Watermark */}
        {!reducedMotion && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute left-1/2 top-[38%] h-[680px] w-[680px] -translate-x-1/2 -translate-y-1/2 animate-[spin_36s_linear_infinite]"
            style={{
              background:
                'repeating-conic-gradient(from 0deg, rgba(201,162,39,0.16) 0deg 10deg, transparent 10deg 24deg)',
              maskImage:
                'radial-gradient(circle, rgba(0,0,0,0.95) 0%, rgba(0,0,0,0.35) 45%, transparent 72%)',
              WebkitMaskImage:
                'radial-gradient(circle, rgba(0,0,0,0.95) 0%, rgba(0,0,0,0.35) 45%, transparent 72%)',
            }}
          />
        )}

        <canvas
          ref={canvasRef}
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-10 h-full w-full"
        />

        {/* Top Bar (Safe-area aware) */}
        <div className="relative z-20 mx-auto flex w-full max-w-md items-center justify-between">
          <div className="inline-flex items-center gap-1.5 rounded-full border border-[#C9A227]/40 bg-black/25 px-3 py-1 backdrop-blur-md">
            <span className="h-2 w-2 rounded-full bg-[#FDE68A]" />
            <span className="text-[11px] font-bold uppercase tracking-wider text-[#FDE68A]">
              {current.isReplay ? 'Xem lại Vinh danh' : 'PickGo Vinh Danh'}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSoundEnabled((v) => !v)}
              aria-label={soundEnabled ? 'Tắt âm thanh vinh danh' : 'Bật âm thanh vinh danh'}
              className="flex h-10 w-10 items-center justify-center rounded-full border border-white/15 bg-white/10 text-white backdrop-blur-md transition hover:bg-white/20"
            >
              {soundEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
            </button>
            <button
              type="button"
              onClick={() => void handleDismiss()}
              aria-label="Đóng màn hình vinh danh"
              className="flex h-10 items-center gap-1 rounded-full border border-white/15 bg-white/10 px-3 text-xs font-bold text-white backdrop-blur-md transition hover:bg-white/20"
            >
              <span>Tiếp tục</span>
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Beat 2: Interactive 3D Tilt Honor Card */}
        <div className="relative z-20 mx-auto flex min-h-0 flex-1 w-full max-w-md items-center justify-center py-3">
          <div
            data-testid="honor-tilt-card"
            onMouseMove={(e) =>
              handleCardPointerMove(e.clientX, e.clientY, e.currentTarget.getBoundingClientRect())
            }
            onMouseLeave={resetTilt}
            onTouchMove={(e) => {
              const t = e.touches[0];
              if (t) {
                handleCardPointerMove(t.clientX, t.clientY, e.currentTarget.getBoundingClientRect());
              }
            }}
            onTouchEnd={resetTilt}
            className="relative w-full max-w-[350px] rounded-[26px] p-[1.5px] shadow-[0_24px_60px_rgba(0,0,0,0.65)]"
            style={{
              background:
                'linear-gradient(145deg, #FDE68A 0%, #C9A227 45%, #165B43 80%, #C9A227 100%)',
              transform: reducedMotion
                ? undefined
                : `perspective(900px) rotateX(${tilt.rotateX}deg) rotateY(${tilt.rotateY}deg)`,
              transition: 'transform 0.14s ease-out',
            }}
          >
            <div
              className="relative overflow-hidden rounded-[24.5px] px-5 py-5 text-center text-white"
              style={{
                background: rareVisual
                  ? `linear-gradient(155deg, ${rareVisual.bgStops[0]} 0%, ${rareVisual.bgStops[1]} 52%, ${rareVisual.bgStops[2]} 100%)`
                  : 'linear-gradient(180deg, #124937 0%, #0B2E22 50%, #071D15 100%)',
              }}
            >
              {/* Holographic Diagonal Light Sheen */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 opacity-45"
                style={{
                  background: `radial-gradient(circle at ${tilt.sheenX}% ${tilt.sheenY}%, rgba(253,230,138,0.34) 0%, rgba(201,162,39,0.12) 32%, transparent 65%)`,
                }}
              />

              {/* Rarity Pill (Vietnamese) */}
              <div className="relative z-10 flex justify-center">
                <span
                  style={
                    rareVisual
                      ? {
                          borderColor: rareVisual.outerBorder,
                          background: rareVisual.pillBg,
                          color: rareVisual.pillText,
                        }
                      : undefined
                  }
                  className="inline-flex items-center gap-1 rounded-full border border-[#C9A227]/60 bg-[#C9A227]/20 px-3 py-1 text-[11px] font-extrabold uppercase tracking-wider text-[#FDE68A]"
                >
                  {rareVisual ? `✨ MỞ KHÓA THẺ HIẾM • ${rareVisual.meta.rarityLabel}` : `★ ${rarityMeta.label}`}
                </span>
              </div>

              {/* Live AvatarWithFrame Preview (96px) or Rare Card Mini Emblem or Trophy Emblem */}
              <div className="relative z-10 mt-4 flex justify-center overflow-visible">
                {rareVisual ? (
                  <div
                    style={{
                      borderColor: rareVisual.outerBorder,
                      background: `linear-gradient(155deg, ${rareVisual.bgStops[0]}, ${rareVisual.bgStops[1]})`,
                      boxShadow: `0 0 36px ${rareVisual.meta.glowColor}80`,
                    }}
                    className="flex h-36 w-24 flex-col items-center justify-between rounded-2xl border-2 p-2.5 text-center"
                  >
                    <span className="text-[10px] font-black uppercase tracking-wider text-white/80">
                      9:16
                    </span>
                    <span className="text-3xl leading-none">{rareVisual.meta.badgeEmoji}</span>
                    <span
                      style={{ color: rareVisual.pillText }}
                      className="text-[9px] font-extrabold uppercase leading-tight"
                    >
                      {rareVisual.meta.shortName}
                    </span>
                  </div>
                ) : previewFrame ? (
                  <div className="p-2 overflow-visible">
                    <AvatarWithFrame
                      src={playerAvatar}
                      name={playerName}
                      size="xl"
                      frame={previewFrame}
                      className="h-24 w-24"
                    />
                  </div>
                ) : (
                  <div className="flex h-24 w-24 items-center justify-center rounded-full border-2 border-[#C9A227] bg-gradient-to-b from-[#C9A227]/30 to-[#0F3D2E] shadow-[0_0_32px_rgba(201,162,39,0.5)]">
                    <Trophy className="h-11 w-11 text-[#FDE68A]" />
                  </div>
                )}
              </div>

              {/* Title Name & Source */}
              <div className="relative z-10 mt-3.5">
                <h2 className="text-[22px] font-extrabold leading-tight tracking-tight text-white">
                  {current.titleName}
                </h2>
                <p className="mt-1 text-xs font-semibold text-[#FDE68A]/90">
                  {current.clubName}
                  {current.awardedAt
                    ? ` • ${new Date(current.awardedAt).toLocaleDateString('vi-VN')}`
                    : ''}
                </p>
                {current.reason && (
                  <p className="mt-1.5 text-xs text-emerald-100/80 line-clamp-2">
                    {current.reason}
                  </p>
                )}
              </div>

              {/* Unlocked Frame Box */}
              {current.unlockedFrame && (
                <div className="relative z-10 mt-3.5 flex items-center gap-2.5 rounded-2xl border border-[#C9A227]/35 bg-black/30 px-3 py-2.5 text-left">
                  <Sparkles className="h-4 w-4 shrink-0 text-[#FDE68A]" />
                  <div className="min-w-0 flex-1">
                    <p className="text-[10px] font-extrabold uppercase tracking-wider text-[#FDE68A]">
                      Khung Avatar đi kèm
                    </p>
                    <p className="truncate text-xs font-bold text-white">
                      {current.unlockedFrame.name}
                    </p>
                  </div>
                </div>
              )}

              {/* Verified Footer */}
              <div className="relative z-10 mt-4 border-t border-white/10 pt-2.5 text-[11px] font-semibold text-emerald-200 flex items-center justify-center gap-1.5">
                <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[#FDE68A]" />
                <span>
                  {rareVisual
                    ? formatClubRarityLabel(current.clubRarityPct)
                    : 'Sở hữu vĩnh viễn • Đã xác minh bởi PickGo'}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Beat 3: One-Tap Bottom Action Buttons (min-h-[48px]) */}
        <div className="relative z-20 mx-auto w-full max-w-md space-y-2.5">
          {feedbackMsg && (
            <p className="rounded-xl border border-emerald-400/40 bg-emerald-950/80 px-3 py-2 text-center text-xs font-semibold text-emerald-200">
              {feedbackMsg}
            </p>
          )}

          {current.kind === 'rare_card_unlock' && current.rareCardKey ? (
            <>
              <button
                type="button"
                onClick={() => void handleOpenRareCardNow()}
                className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-[#FDE68A] via-[#C9A227] to-[#B48811] px-4 text-[15px] font-extrabold text-[#0F3D2E] shadow-[0_8px_24px_rgba(201,162,39,0.4)] transition active:scale-[0.98]"
              >
                <Sparkles className="h-4 w-4" />
                <span>✨ Xem &amp; Chia sẻ thẻ ngay</span>
              </button>
              <button
                type="button"
                onClick={() => void handleDismiss()}
                className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl border border-white/20 bg-white/10 px-4 text-[14px] font-bold text-white backdrop-blur-md transition hover:bg-white/20 active:scale-[0.98]"
              >
                <span>Để sau</span>
              </button>
            </>
          ) : (
            <>
              {unlockedKey && (
                <button
                  type="button"
                  disabled={equipping || isAlreadyEquipped}
                  onClick={() => void handleEquipFrameNow()}
                  className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-[#FDE68A] via-[#C9A227] to-[#B48811] px-4 text-[15px] font-extrabold text-[#0F3D2E] shadow-[0_8px_24px_rgba(201,162,39,0.4)] transition active:scale-[0.98] disabled:opacity-80"
                >
                  {isAlreadyEquipped ? (
                    <>
                      <CheckCircle2 className="h-4 w-4" />
                      <span>✓ Đang đeo khung này</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="h-4 w-4" />
                      <span>{equipping ? 'Đang đeo khung...' : '✨ Đeo khung Avatar ngay'}</span>
                    </>
                  )}
                </button>
              )}

              <button
                type="button"
                onClick={() => setShareOpen(true)}
                className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl border border-[#C9A227]/55 bg-white/12 px-4 text-[14px] font-bold text-white backdrop-blur-md transition hover:bg-white/20 active:scale-[0.98]"
              >
                <Megaphone className="h-4 w-4 text-[#FDE68A]" />
                <span>📣 Khoe lên Tường nhà / Zalo</span>
              </button>
            </>
          )}
        </div>
      </div>

      <HonorShare916Sheet
        open={shareOpen}
        honor={current}
        playerName={playerName}
        playerAvatar={playerAvatar}
        frame={previewFrame}
        currentUserId={currentUserId}
        onClose={() => setShareOpen(false)}
      />
    </>
  );
}
