'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { CheckCircle2, Eye, FastForward, Share2, Sparkles, Volume2, VolumeX } from 'lucide-react';
import {
  CelebrationQueue,
  DEFAULT_CELEBRATION_CONFIG,
  resolveCelebrationReward,
  type CelebrationConfigSpec,
  type CelebrationEventRecord,
  type ResolvedCelebrationReward,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { celebrationAudio } from '@/lib/celebration/audio-controller';
import { ParticleController } from '@/lib/celebration/particle-controller';
import { RARITY_THEMES, resolveParticleMode } from '@/lib/celebration/animation-controller';
import { Button } from '@/components/ui/button';
import { ApprovalStage, ChampionStage, FrameStage, TitleStage, TrophyStage } from './CelebrationStages';

export function CelebrationOverlay({
  currentUserId,
  previewEvent,
  onPreviewClose,
}: {
  currentUserId: string;
  previewEvent?: CelebrationEventRecord | null;
  onPreviewClose?: () => void;
}) {
  const supabase = createClient();
  const router = useRouter();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const particlesRef = useRef(new ParticleController());
  const queueRef = useRef(new CelebrationQueue(DEFAULT_CELEBRATION_CONFIG));

  const [currentEvent, setCurrentEvent] = useState<CelebrationEventRecord | null>(null);
  const [resolved, setResolved] = useState<ResolvedCelebrationReward | null>(null);
  const [muted, setMuted] = useState(false);
  const [audioBlocked, setAudioBlocked] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [busyEquip, setBusyEquip] = useState(false);

  const playActiveEvent = useCallback(
    async (ev: CelebrationEventRecord | null, cfg: CelebrationConfigSpec, prefReduced: boolean) => {
      if (!ev) {
        setCurrentEvent(null);
        setResolved(null);
        particlesRef.current.stop(canvasRef.current);
        celebrationAudio.stop();
        return;
      }

      const r = resolveCelebrationReward(ev, cfg, prefReduced);
      setCurrentEvent(ev);
      setResolved(r);

      if (!ev.payload?.isPreview) {
        void supabase.rpc('acknowledge_celebration_event', {
          p_event_id: ev.id,
          p_status: 'delivered',
        });
      }

      if (canvasRef.current) {
        particlesRef.current.start(
          canvasRef.current,
          resolveParticleMode(r.eventType, r.rarity),
          r.rarity,
          prefReduced,
        );
      }

      const audioRes = await celebrationAudio.play(r.rarity, r.eventType);
      setAudioBlocked(audioRes.blocked);
    },
    [supabase],
  );

  // Preview mode from Admin Control Center (never writes DB rewards)
  useEffect(() => {
    if (!previewEvent) return;
    const osReduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    setReducedMotion(osReduced);
    void playActiveEvent(previewEvent, DEFAULT_CELEBRATION_CONFIG, osReduced);
    return () => {
      particlesRef.current.stop(canvasRef.current);
      celebrationAudio.stop();
    };
  }, [playActiveEvent, previewEvent]);

  // Live queue loader for authenticated user
  useEffect(() => {
    if (previewEvent) return;
    let mounted = true;
    const osReduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

    const loadQueue = async () => {
      const [{ data: cfgRow }, { data: prefRow }, { data: events }] = await Promise.all([
        supabase.from('celebration_config').select('enabled, rarity_durations, event_priorities').eq('id', 'default').maybeSingle(),
        supabase.from('user_celebration_preferences').select('muted, volume, reduced_motion').eq('user_id', currentUserId).maybeSingle(),
        supabase
          .from('celebration_events')
          .select('*')
          .eq('user_id', currentUserId)
          .in('status', ['pending', 'delivered'])
          .order('created_at', { ascending: true })
          .limit(10),
      ]);

      if (!mounted) return;
      if (cfgRow && cfgRow.enabled === false) return;

      const effectiveReduced = osReduced || Boolean(prefRow?.reduced_motion);
      setReducedMotion(effectiveReduced);
      const isMuted = Boolean(prefRow?.muted);
      setMuted(isMuted);
      celebrationAudio.setMuted(isMuted);
      if (prefRow?.volume !== undefined) {
        celebrationAudio.setVolume(Number(prefRow.volume));
      }

      const cfg: CelebrationConfigSpec = cfgRow
        ? {
            enabled: cfgRow.enabled,
            rarity_durations: cfgRow.rarity_durations as CelebrationConfigSpec['rarity_durations'],
            event_priorities: cfgRow.event_priorities as CelebrationConfigSpec['event_priorities'],
          }
        : DEFAULT_CELEBRATION_CONFIG;

      queueRef.current = new CelebrationQueue(cfg);
      queueRef.current.enqueue((events ?? []) as unknown as CelebrationEventRecord[]);
      const first = queueRef.current.peek();
      if (first) {
        await playActiveEvent(first, cfg, effectiveReduced);
      }
    };

    void loadQueue();
    return () => {
      mounted = false;
      particlesRef.current.stop(canvasRef.current);
      celebrationAudio.stop();
    };
  }, [currentUserId, playActiveEvent, previewEvent, supabase]);

  const finishCurrent = async (status: 'acknowledged' | 'skipped') => {
    particlesRef.current.stop(canvasRef.current);
    celebrationAudio.stop();

    if (previewEvent) {
      setCurrentEvent(null);
      setResolved(null);
      onPreviewClose?.();
      return;
    }

    const done = queueRef.current.completeCurrent(status);
    if (done) {
      await supabase.rpc('acknowledge_celebration_event', {
        p_event_id: done.id,
        p_status: status,
      });
    }

    const next = queueRef.current.peek();
    await playActiveEvent(next, DEFAULT_CELEBRATION_CONFIG, reducedMotion);
  };

  const handleEquipFrame = async () => {
    if (!resolved?.assetKey || resolved.isPreview) {
      await finishCurrent('acknowledged');
      return;
    }
    setBusyEquip(true);
    await supabase.rpc('equip_prestige_frame', { p_asset_key: resolved.assetKey });
    setBusyEquip(false);
    await finishCurrent('acknowledged');
    router.refresh();
  };

  const handleToggleMute = async () => {
    const nextMuted = !muted;
    setMuted(nextMuted);
    celebrationAudio.setMuted(nextMuted);
    if (!nextMuted && resolved) {
      const res = await celebrationAudio.play(resolved.rarity, resolved.eventType);
      setAudioBlocked(res.blocked);
    }
    if (!previewEvent) {
      void supabase.rpc('update_user_celebration_preferences', { p_muted: nextMuted });
    }
  };

  if (!currentEvent || !resolved) return null;

  const theme = RARITY_THEMES[resolved.rarity];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Vinh danh thành tích PickGo"
      className={`fixed inset-0 z-[70] flex items-center justify-center bg-gradient-to-br ${theme.bgGradient} p-4 text-white`}
    >
      <canvas ref={canvasRef} className="pointer-events-none fixed inset-0 z-0 h-full w-full" />

      {/* Top Controls: Audio Toggle + Skip */}
      <div className="fixed inset-x-0 top-4 z-20 mx-auto flex max-w-md items-center justify-between px-4">
        <button
          type="button"
          onClick={() => void handleToggleMute()}
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-white/20 bg-black/35 px-3 text-xs font-semibold text-white backdrop-blur-sm hover:bg-black/50"
        >
          {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
          <span>{audioBlocked && !muted ? 'Bật âm thanh' : muted ? 'Đang tắt tiếng' : 'Âm thanh'}</span>
        </button>

        <button
          type="button"
          onClick={() => void finishCurrent('skipped')}
          className="inline-flex min-h-[40px] items-center gap-1 rounded-full border border-white/20 bg-black/35 px-3.5 text-xs font-bold text-white backdrop-blur-sm hover:bg-black/50"
        >
          <FastForward className="h-3.5 w-3.5" />
          Skip
        </button>
      </div>

      {/* Central AAA Stage Card */}
      <div className={`relative z-10 w-full max-w-md rounded-3xl border bg-black/40 p-6 text-center backdrop-blur-md ${theme.borderGlow}`}>
        <span className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-extrabold uppercase tracking-widest ${theme.badgeClass}`}>
          <Sparkles className="h-3.5 w-3.5" />
          {resolved.badgeLabel}
        </span>

        <div className="my-5">
          {resolved.eventType === 'CHAMPION_MOMENT' && <ChampionStage reward={resolved} reducedMotion={reducedMotion} />}
          {resolved.eventType === 'TROPHY_AWARDED' && <TrophyStage reward={resolved} reducedMotion={reducedMotion} />}
          {resolved.eventType === 'TITLE_UNLOCKED' && <TitleStage reward={resolved} reducedMotion={reducedMotion} />}
          {resolved.eventType === 'FRAME_UNLOCKED' && <FrameStage reward={resolved} reducedMotion={reducedMotion} />}
          {resolved.eventType === 'ACHIEVEMENT_APPROVED' && <ApprovalStage reducedMotion={reducedMotion} />}
        </div>

        <h2 className="text-2xl font-black tracking-tight text-white">{resolved.headline}</h2>
        <p className="mt-1.5 text-sm text-white/80">{resolved.subtitle}</p>

        <div className="mt-6 flex flex-col gap-2.5">
          {resolved.eventType === 'FRAME_UNLOCKED' && resolved.assetKey && (
            <Button
              type="button"
              disabled={busyEquip}
              onClick={() => void handleEquipFrame()}
              className="min-h-[46px] w-full rounded-xl bg-[#C9A227] font-extrabold text-[#0F172A] hover:bg-[#b5901f]"
            >
              <CheckCircle2 className="mr-2 h-4 w-4" />
              {busyEquip ? 'Đang đeo khung...' : 'Đeo khung ngay'}
            </Button>
          )}

          <div className="grid grid-cols-2 gap-2">
            <Button
              type="button"
              onClick={() => {
                void finishCurrent('acknowledged').then(() => {
                  if (!resolved.isPreview) router.push('/profile?tab=awards');
                });
              }}
              className="min-h-[44px] rounded-xl bg-[#0F3D2E] font-bold text-white hover:bg-[#165B43]"
            >
              <Eye className="mr-1.5 h-4 w-4" />
              Xem chi tiết
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                void finishCurrent('acknowledged').then(() => {
                  if (!resolved.isPreview) router.push('/profile?tab=awards');
                });
              }}
              className="min-h-[44px] rounded-xl border-white/30 bg-white/10 font-bold text-white hover:bg-white/20"
            >
              <Share2 className="mr-1.5 h-4 w-4 text-[#C9A227]" />
              Chia sẻ
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
