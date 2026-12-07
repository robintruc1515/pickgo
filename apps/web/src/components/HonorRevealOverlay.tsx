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
import {
  FireworksCanvas,
  type FireworkBurstIntensity,
  type FireworksCanvasHandle,
} from '@/components/FireworksCanvas';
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
  getFireworkSalvoConfig,
  HONOR_REPLAY_EVENT,
  type HonorRevealItem,
} from '@/lib/honor-reveal-logic';

const CONVERGE_MOTES = [
  { fromX: '-145px', fromY: '-160px', delay: '0ms', color: '#FDE047' },
  { fromX: '145px', fromY: '-160px', delay: '40ms', color: '#FFFFFF' },
  { fromX: '-165px', fromY: '20px', delay: '80ms', color: '#C9A227' },
  { fromX: '165px', fromY: '20px', delay: '100ms', color: '#34D399' },
  { fromX: '-120px', fromY: '150px', delay: '60ms', color: '#C81E3A' },
  { fromX: '120px', fromY: '150px', delay: '120ms', color: '#FDE047' },
  { fromX: '-55px', fromY: '-190px', delay: '30ms', color: '#FFFFFF' },
  { fromX: '55px', fromY: '-190px', delay: '90ms', color: '#C9A227' },
  { fromX: '-85px', fromY: '185px', delay: '70ms', color: '#34D399' },
  { fromX: '85px', fromY: '185px', delay: '110ms', color: '#FDE047' },
] as const;

const GOLDEN_EMBERS = [
  { left: '12%', bottom: '8%', delay: '0s', size: 4 },
  { left: '24%', bottom: '12%', delay: '0.6s', size: 3 },
  { left: '38%', bottom: '6%', delay: '1.3s', size: 5 },
  { left: '52%', bottom: '10%', delay: '0.3s', size: 4 },
  { left: '66%', bottom: '7%', delay: '1.7s', size: 3 },
  { left: '78%', bottom: '14%', delay: '0.9s', size: 5 },
  { left: '88%', bottom: '9%', delay: '2.1s', size: 3 },
  { left: '18%', bottom: '16%', delay: '2.4s', size: 4 },
  { left: '72%', bottom: '18%', delay: '1.5s', size: 4 },
] as const;

function createSafeAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  try {
    return new AudioCtx();
  } catch {
    return null;
  }
}

function playVictoryFanfare(
  ctx: AudioContext | null,
  rarity: string,
  isRareCard: boolean,
) {
  if (!ctx || ctx.state === 'suspended') return;
  try {
    const now = ctx.currentTime;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(3200, now);
    filter.connect(ctx.destination);

    const isGrand = isRareCard || rarity === 'mythic' || rarity === 'legendary';
    const notes = isGrand
      ? [523.25, 659.25, 783.99, 1046.5]
      : [440, 554.37, 659.25];

    notes.forEach((freq, idx) => {
      const startAt = now + idx * 0.085;
      const osc = ctx.createOscillator();
      const shimmer = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, startAt);
      shimmer.type = 'sine';
      shimmer.frequency.setValueAtTime(freq * 2, startAt);

      const shimmerGain = ctx.createGain();
      shimmerGain.gain.setValueAtTime(0.025, startAt);
      shimmerGain.gain.exponentialRampToValueAtTime(0.0001, startAt + 0.55);

      gain.gain.setValueAtTime(0.001, startAt);
      gain.gain.exponentialRampToValueAtTime(0.095, startAt + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, startAt + 0.78);

      osc.connect(gain);
      shimmer.connect(shimmerGain);
      shimmerGain.connect(filter);
      gain.connect(filter);

      osc.start(startAt);
      shimmer.start(startAt);
      osc.stop(startAt + 0.82);
      shimmer.stop(startAt + 0.6);
    });
  } catch {
    // AudioContext playback skipped cleanly
  }
}

function playFireworkPop(
  ctx: AudioContext | null,
  intensity: FireworkBurstIntensity,
) {
  if (!ctx || ctx.state === 'suspended') return;
  try {
    const now = ctx.currentTime;
    const duration = intensity === 'primary' ? 0.22 : 0.15;
    const sampleCount = Math.floor(ctx.sampleRate * duration);
    const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < sampleCount; i++) {
      const env = Math.pow(1 - i / sampleCount, 2.2);
      data[i] = (Math.random() * 2 - 1) * env;
    }

    const noise = ctx.createBufferSource();
    noise.buffer = buffer;

    const bandpass = ctx.createBiquadFilter();
    bandpass.type = 'bandpass';
    bandpass.frequency.setValueAtTime(intensity === 'tap' ? 780 : 540, now);
    bandpass.Q.setValueAtTime(1.1, now);

    const noiseGain = ctx.createGain();
    const peak = intensity === 'primary' ? 0.075 : 0.055;
    noiseGain.gain.setValueAtTime(peak, now);
    noiseGain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    noise.connect(bandpass);
    bandpass.connect(noiseGain);
    noiseGain.connect(ctx.destination);
    noise.start(now);

    // Subtle warm sub-thump
    const thump = ctx.createOscillator();
    const thumpGain = ctx.createGain();
    thump.type = 'sine';
    thump.frequency.setValueAtTime(112, now);
    thump.frequency.exponentialRampToValueAtTime(46, now + 0.14);
    thumpGain.gain.setValueAtTime(intensity === 'primary' ? 0.08 : 0.05, now);
    thumpGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.15);
    thump.connect(thumpGain);
    thumpGain.connect(ctx.destination);
    thump.start(now);
    thump.stop(now + 0.16);
  } catch {
    // Soft firework pop skipped cleanly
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
  const [revealBeat, setRevealBeat] = useState<1 | 2 | 3>(1);
  const [showFlash, setShowFlash] = useState(false);
  const [fireworksTriggerKey, setFireworksTriggerKey] = useState<string | null>(null);
  const [replaySerial, setReplaySerial] = useState(0);

  const fireworksRef = useRef<FireworksCanvasHandle | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const lastPlayedKeyRef = useRef<string | null>(null);

  const ensureAudioContext = useCallback((allowResume: boolean): AudioContext | null => {
    if (!audioCtxRef.current) {
      audioCtxRef.current = createSafeAudioContext();
    }
    const ctx = audioCtxRef.current;
    if (ctx && allowResume && ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    return ctx;
  }, []);

  useEffect(() => {
    return () => {
      if (audioCtxRef.current) {
        void audioCtxRef.current.close().catch(() => {});
        audioCtxRef.current = null;
      }
    };
  }, []);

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
      ensureAudioContext(true);
      setFeedbackMsg(null);
      setShareOpen(false);
      setTilt({ rotateX: 0, rotateY: 0, sheenX: 50, sheenY: 50 });
      setReplaySerial((s) => s + 1);
      setQueue((prev) => [detail, ...prev]);
    };
    window.addEventListener(HONOR_REPLAY_EVENT, onReplay);
    return () => window.removeEventListener(HONOR_REPLAY_EVENT, onReplay);
  }, [ensureAudioContext]);

  const current = queue[0] ?? null;

  // 3-Beat Stage Lighting Timeline (Gather Light -> Shockwave Reveal -> Proud Glow)
  useEffect(() => {
    if (!current) {
      setRevealBeat(1);
      setShowFlash(false);
      setFireworksTriggerKey(null);
      return;
    }

    const playKey = `${current.notificationId ?? current.awardId}:${current.isReplay ? 'r' : 'n'}:${replaySerial}`;

    if (reducedMotion) {
      setRevealBeat(3);
      setShowFlash(false);
      setFireworksTriggerKey(null);
      return;
    }

    // Beat 1: Tụ sáng (0–600ms)
    setRevealBeat(1);
    setShowFlash(false);
    setFireworksTriggerKey(null);

    const beat2Timer = window.setTimeout(() => {
      // Beat 2: Bùng nổ lật thẻ (600–1200ms)
      setRevealBeat(2);
      setShowFlash(true);
      setFireworksTriggerKey(playKey);

      if (soundEnabled && lastPlayedKeyRef.current !== playKey) {
        lastPlayedKeyRef.current = playKey;
        const ctx = ensureAudioContext(true);
        playVictoryFanfare(ctx, current.rarity, current.kind === 'rare_card_unlock');
      }

      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        try {
          navigator.vibrate([30, 40, 60]);
        } catch {
          // Vibration unavailable
        }
      }
    }, 600);

    const flashOffTimer = window.setTimeout(() => {
      setShowFlash(false);
    }, 850);

    const beat3Timer = window.setTimeout(() => {
      // Beat 3: Tỏa sáng tự hào (sau 1200ms)
      setRevealBeat(3);
    }, 1200);

    return () => {
      window.clearTimeout(beat2Timer);
      window.clearTimeout(flashOffTimer);
      window.clearTimeout(beat3Timer);
    };
  }, [current, ensureAudioContext, reducedMotion, replaySerial, soundEnabled]);

  const handleFireworkBurstSound = useCallback(
    (intensity: FireworkBurstIntensity) => {
      if (!soundEnabled || reducedMotion) return;
      const ctx = ensureAudioContext(false);
      playFireworkPop(ctx, intensity);
    },
    [ensureAudioContext, reducedMotion, soundEnabled],
  );

  if (!current) return null;

  const rarityMeta = getRarityMeta(current.rarity);
  const salvoConfig = getFireworkSalvoConfig(current.rarity, current.kind, reducedMotion);
  const unlockedKey = current.unlockedFrame?.assetKey ?? null;
  const isAlreadyEquipped = Boolean(unlockedKey && activeFrameKey === unlockedKey);

  const handleReplayFireworks = () => {
    if (reducedMotion) return;
    if (soundEnabled) {
      ensureAudioContext(true);
    }
    fireworksRef.current?.triggerSalvoSequence();
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate(25);
      } catch {
        // Vibration unavailable
      }
    }
  };

  const handleToggleSound = () => {
    setSoundEnabled((prev) => {
      const next = !prev;
      if (next) {
        const ctx = ensureAudioContext(true);
        playVictoryFanfare(ctx, current.rarity, current.kind === 'rare_card_unlock');
      }
      return next;
    });
  };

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
        data-testid="honor-reveal-overlay"
        data-beat={revealBeat}
        onClick={(e) => {
          if (!salvoConfig.allowTapToFire) return;
          if ((e.target as HTMLElement).closest('[data-no-firework-tap]')) return;
          if (soundEnabled) ensureAudioContext(true);
          fireworksRef.current?.launchBurstAt(e.clientX, e.clientY);
        }}
        className="fixed inset-0 z-50 flex flex-col justify-between overflow-hidden px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1.15rem,env(safe-area-inset-bottom))]"
        style={{
          background:
            revealBeat === 1 && !reducedMotion
              ? 'radial-gradient(circle at 50% 42%, #0F3D2E 0%, #071D15 58%, #04110C 100%)'
              : 'radial-gradient(circle at 50% 34%, #165B43 0%, #0F3D2E 52%, #071D15 100%)',
          transition: reducedMotion ? undefined : 'background 0.45s ease-out',
        }}
      >
        {/* Layer z-0: Stage Lighting (Beat 1 Spotlights & Motes, Beat 3 Sunburst & Golden Embers) */}
        {!reducedMotion && (
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-0 overflow-hidden">
            {/* Twin Sweeping Spotlights (Beat 1+) */}
            <div
              className="pickgo-stage-spotlight-left absolute -top-24 -left-16 h-[560px] w-[220px] origin-top"
              style={{
                background:
                  'linear-gradient(180deg, rgba(253,230,138,0.34) 0%, rgba(201,162,39,0.14) 55%, transparent 100%)',
                clipPath: 'polygon(42% 0%, 58% 0%, 100% 100%, 0% 100%)',
              }}
            />
            <div
              className="pickgo-stage-spotlight-right absolute -top-24 -right-16 h-[560px] w-[220px] origin-top"
              style={{
                background:
                  'linear-gradient(180deg, rgba(253,230,138,0.34) 0%, rgba(201,162,39,0.14) 55%, transparent 100%)',
                clipPath: 'polygon(42% 0%, 58% 0%, 100% 100%, 0% 100%)',
              }}
            />

            {/* Beat 1: Converging Light Particles */}
            {revealBeat === 1 && (
              <div className="absolute left-1/2 top-[44%] -translate-x-1/2 -translate-y-1/2">
                {CONVERGE_MOTES.map((mote, idx) => (
                  <span
                    key={idx}
                    className="pickgo-stage-converge-mote absolute h-2 w-2 rounded-full"
                    style={
                      {
                        '--from-x': mote.fromX,
                        '--from-y': mote.fromY,
                        animationDelay: mote.delay,
                        backgroundColor: mote.color,
                        boxShadow: `0 0 10px ${mote.color}`,
                      } as React.CSSProperties
                    }
                  />
                ))}
              </div>
            )}

            {/* Beat 3: Slow-Rotating Sunburst Rays + Golden Embers */}
            {revealBeat === 3 && (
              <>
                <div
                  className="pickgo-stage-sunburst absolute left-1/2 top-[41%] h-[680px] w-[680px] -translate-x-1/2 -translate-y-1/2"
                  style={{
                    background:
                      'repeating-conic-gradient(from 0deg, rgba(201,162,39,0.18) 0deg 10deg, transparent 10deg 24deg)',
                    maskImage:
                      'radial-gradient(circle, rgba(0,0,0,0.95) 0%, rgba(0,0,0,0.38) 46%, transparent 72%)',
                    WebkitMaskImage:
                      'radial-gradient(circle, rgba(0,0,0,0.95) 0%, rgba(0,0,0,0.38) 46%, transparent 72%)',
                  }}
                />
                {GOLDEN_EMBERS.map((ember, idx) => (
                  <span
                    key={idx}
                    className="pickgo-stage-ember absolute rounded-full bg-[#FDE047]"
                    style={{
                      left: ember.left,
                      bottom: ember.bottom,
                      width: ember.size,
                      height: ember.size,
                      animationDelay: ember.delay,
                      boxShadow: '0 0 8px rgba(253, 224, 71, 0.85)',
                    }}
                  />
                ))}
              </>
            )}
          </div>
        )}

        {/* Layer z-10: Beat 2 Shockwave Ring + 250ms White-Gold Flash */}
        {!reducedMotion && revealBeat >= 2 && (
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-10 overflow-hidden">
            <div
              className="pickgo-stage-shockwave absolute left-1/2 top-[43%] h-52 w-52 rounded-full border-2 border-[#FDE047]/80"
              style={{
                boxShadow:
                  '0 0 36px rgba(253, 224, 71, 0.65), inset 0 0 24px rgba(201, 162, 39, 0.35)',
              }}
            />
            {showFlash && (
              <div
                className="pickgo-stage-flash absolute inset-0"
                style={{
                  background:
                    'radial-gradient(circle at 50% 43%, rgba(255,255,255,0.72) 0%, rgba(253,224,71,0.32) 38%, transparent 75%)',
                }}
              />
            )}
          </div>
        )}

        {/* Layer z-20: Multi-Layer Physics Fireworks Canvas */}
        <FireworksCanvas
          ref={fireworksRef}
          rarity={current.rarity}
          kind={current.kind}
          reducedMotion={reducedMotion}
          triggerKey={fireworksTriggerKey}
          onBurst={handleFireworkBurstSound}
        />

        {/* Layer z-30: Safe-Area Top Bar */}
        <div
          data-no-firework-tap="true"
          className="relative z-30 mx-auto flex w-full max-w-md items-center justify-between"
        >
          <div className="inline-flex items-center gap-1.5 rounded-full border border-[#C9A227]/45 bg-black/30 px-3 py-1 backdrop-blur-md">
            <span className="h-2 w-2 rounded-full bg-[#FDE68A]" />
            <span className="text-[11px] font-bold uppercase tracking-wider text-[#FDE68A]">
              {current.isReplay ? 'Xem lại Vinh danh' : 'PickGo Vinh Danh'}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleToggleSound}
              aria-label={soundEnabled ? 'Tắt âm thanh vinh danh' : 'Bật âm thanh vinh danh'}
              className="flex h-10 w-10 items-center justify-center rounded-full border border-white/20 bg-white/10 text-white backdrop-blur-md transition hover:bg-white/20"
            >
              {soundEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
            </button>
            <button
              type="button"
              onClick={() => void handleDismiss()}
              aria-label="Đóng màn hình vinh danh"
              className="flex h-10 items-center gap-1 rounded-full border border-white/20 bg-white/10 px-3 text-xs font-bold text-white backdrop-blur-md transition hover:bg-white/20"
            >
              <span>Tiếp tục</span>
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Layer z-30: Beat 2/3 Interactive 3D Tilt Honor Card + Replay Fireworks */}
        <div className="relative z-30 mx-auto flex min-h-0 flex-1 w-full max-w-md flex-col items-center justify-center gap-2.5 py-2">
          <div
            data-testid="honor-tilt-card"
            data-no-firework-tap="true"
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
            className={
              reducedMotion
                ? 'relative w-full max-w-[350px] rounded-[26px] p-[1.5px] shadow-[0_24px_60px_rgba(0,0,0,0.65)]'
                : revealBeat === 1
                  ? 'relative w-full max-w-[350px] scale-90 rounded-[26px] p-[1.5px] opacity-0 shadow-[0_24px_60px_rgba(0,0,0,0.65)] transition-all duration-300'
                  : 'pickgo-stage-card-reveal relative w-full max-w-[350px] rounded-[26px] p-[1.5px] shadow-[0_24px_60px_rgba(0,0,0,0.65)]'
            }
            style={{
              background:
                'linear-gradient(145deg, #FDE68A 0%, #C9A227 45%, #165B43 80%, #C9A227 100%)',
              transform: reducedMotion
                ? undefined
                : revealBeat >= 2
                  ? `perspective(900px) rotateX(${tilt.rotateX}deg) rotateY(${tilt.rotateY}deg)`
                  : undefined,
              transition: revealBeat >= 3 ? 'transform 0.14s ease-out' : undefined,
            }}
          >
            <div
              className="relative overflow-hidden rounded-[24.5px] px-5 py-4 text-center text-white"
              style={{
                background: rareVisual
                  ? `linear-gradient(155deg, ${rareVisual.bgStops[0]} 0%, ${rareVisual.bgStops[1]} 52%, ${rareVisual.bgStops[2]} 100%)`
                  : 'linear-gradient(180deg, #124937 0%, #0B2E22 50%, #071D15 100%)',
              }}
            >
              {/* Dual-Layer Glare & Holographic Foil Reflection */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 opacity-50"
                style={{
                  background: `radial-gradient(circle at ${tilt.sheenX}% ${tilt.sheenY}%, rgba(255,255,255,0.28) 0%, rgba(253,230,138,0.22) 26%, rgba(201,162,39,0.10) 46%, transparent 70%)`,
                }}
              />
              {!reducedMotion && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 opacity-25 mix-blend-screen"
                  style={{
                    background: `linear-gradient(${115 + tilt.rotateY * 2}deg, transparent 20%, rgba(253,230,138,0.45) 48%, rgba(255,255,255,0.35) 52%, transparent 80%)`,
                  }}
                />
              )}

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

          {salvoConfig.showReplayFireworksButton && revealBeat >= 2 && (
            <button
              type="button"
              data-testid="replay-fireworks-btn"
              data-no-firework-tap="true"
              onClick={handleReplayFireworks}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-[#C9A227]/50 bg-black/35 px-3.5 py-1.5 text-xs font-bold text-[#FDE68A] backdrop-blur-md transition hover:bg-black/50 active:scale-[0.97]"
            >
              <span>🎆 Bắn lại pháo hoa</span>
            </button>
          )}
        </div>

        {/* Layer z-30: One-Tap Bottom Action Buttons (min-h-[48px]) */}
        <div
          data-no-firework-tap="true"
          className="relative z-30 mx-auto w-full max-w-md space-y-2.5"
        >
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
