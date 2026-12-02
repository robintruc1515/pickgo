'use client';

import { useEffect, useState } from 'react';
import { Award, CheckCircle2, Share2, Sparkles, X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';

interface UncelebratedHonor {
  notificationId: string;
  awardId: string;
  titleName: string;
  rarity: string;
  iconAsset: string | null;
  reason: string | null;
  clubName: string | null;
  rewardFrameId: string | null;
  rewardFrameName: string | null;
}

const RARITY_STYLES: Record<string, { badge: string; glow: string; label: string }> = {
  common: { badge: 'bg-emerald-100 text-[#0F3D2E]', glow: 'from-[#0F3D2E] to-[#165B43]', label: 'Phổ thông' },
  uncommon: { badge: 'bg-emerald-200 text-[#0F3D2E]', glow: 'from-[#0F3D2E] to-emerald-700', label: 'Nổi bật' },
  rare: { badge: 'bg-[#FEF3C7] text-[#92400E]', glow: 'from-[#0F3D2E] via-[#165B43] to-[#C9A227]/60', label: 'Hiếm' },
  epic: { badge: 'bg-red-100 text-[#C81E3A]', glow: 'from-[#0F3D2E] via-[#7F1D1D] to-[#C81E3A]', label: 'Đẳng cấp' },
  legendary: { badge: 'bg-[#FEF3C7] text-[#78350F]', glow: 'from-[#0F3D2E] via-[#92400E] to-[#C9A227]', label: 'Huyền thoại' },
  mythic: { badge: 'bg-amber-100 text-amber-900', glow: 'from-[#0F172A] via-[#0F3D2E] to-[#C9A227]', label: 'Độc tôn' },
};

export function HonorRevealOverlay({ currentUserId }: { currentUserId: string }) {
  const supabase = createClient();
  const router = useRouter();
  const [queue, setQueue] = useState<UncelebratedHonor[]>([]);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    const load = async () => {
      const { data: myPlayers } = await supabase
        .from('players')
        .select('id')
        .eq('profile_id', currentUserId);
      const playerIds = (myPlayers ?? []).map((p) => p.id);
      if (playerIds.length === 0) return;

      const { data: notifs } = await supabase
        .from('title_notifications')
        .select(
          'id, title_award_id, title_awards(id, reason, club_id, clubs(name), title_definitions(name, rarity, icon_asset, reward_frame_id, avatar_frame_definitions(name)))',
        )
        .in('player_id', playerIds)
        .is('celebrated_at', null)
        .order('delivered_at', { ascending: true })
        .limit(5);

      if (!mounted || !notifs) return;

      const items: UncelebratedHonor[] = [];
      for (const n of notifs) {
        const aw = n.title_awards as unknown as {
          id: string;
          reason: string | null;
          clubs: { name: string } | null;
          title_definitions: {
            name: string;
            rarity: string;
            icon_asset: string | null;
            reward_frame_id: string | null;
            avatar_frame_definitions: { name: string } | null;
          } | null;
        } | null;
        if (!aw?.title_definitions) continue;
        items.push({
          notificationId: n.id,
          awardId: aw.id,
          titleName: aw.title_definitions.name,
          rarity: aw.title_definitions.rarity,
          iconAsset: aw.title_definitions.icon_asset,
          reason: aw.reason,
          clubName: aw.clubs?.name ?? null,
          rewardFrameId: aw.title_definitions.reward_frame_id,
          rewardFrameName: aw.title_definitions.avatar_frame_definitions?.name ?? null,
        });
      }
      setQueue(items);
    };

    void load();
    return () => {
      mounted = false;
    };
  }, [currentUserId, supabase]);

  const current = queue[0];
  if (!current) return null;

  const style = RARITY_STYLES[current.rarity] ?? RARITY_STYLES.common!;

  const dismissCurrent = async () => {
    await supabase.rpc('mark_title_celebrated', { p_notification_id: current.notificationId });
    setToast(null);
    setQueue((prev) => prev.slice(1));
  };

  const handleEquipNow = async () => {
    if (!current.rewardFrameId) {
      await dismissCurrent();
      return;
    }
    setBusy(true);
    const { error } = await supabase.rpc('equip_avatar_frame', { p_frame_id: current.rewardFrameId });
    await supabase.rpc('mark_title_celebrated', { p_notification_id: current.notificationId });
    setBusy(false);
    if (error) {
      setToast(`Không thể đeo khung: ${error.message}`);
    } else {
      setQueue((prev) => prev.slice(1));
      router.refresh();
    }
  };

  const handleShare = async () => {
    await supabase.rpc('mark_title_celebrated', { p_notification_id: current.notificationId });
    setQueue((prev) => prev.slice(1));
    router.push('/profile?tab=awards');
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Vinh danh danh hiệu mới"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm motion-reduce:transition-none"
    >
      <div className="relative w-full max-w-md overflow-hidden rounded-3xl border border-[#C9A227]/60 bg-white shadow-2xl">
        <button
          type="button"
          onClick={() => void dismissCurrent()}
          aria-label="Đóng thông báo vinh danh"
          className="absolute right-3 top-3 z-10 flex h-9 w-9 items-center justify-center rounded-full bg-black/25 text-white hover:bg-black/40"
        >
          <X className="h-4 w-4" />
        </button>

        <div className={`bg-gradient-to-br ${style.glow} px-6 py-8 text-center text-white`}>
          <div className="mx-auto mb-3 flex h-20 w-20 items-center justify-center rounded-full border-2 border-[#C9A227] bg-white/15 text-4xl shadow-lg">
            {current.iconAsset || <Award className="h-10 w-10 text-[#C9A227]" />}
          </div>
          <span className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-[11px] font-bold uppercase tracking-wider ${style.badge}`}>
            <Sparkles className="h-3 w-3" />
            {style.label} Title Unlocked
          </span>
          <h2 className="mt-3 text-xl font-extrabold tracking-tight">{current.titleName}</h2>
          {current.clubName && (
            <p className="mt-1 text-xs font-medium text-white/85">Trao bởi {current.clubName}</p>
          )}
        </div>

        <div className="space-y-4 p-5 text-center">
          {current.reason && (
            <p className="text-sm text-slate-600">{current.reason}</p>
          )}
          {current.rewardFrameName && (
            <div className="rounded-xl border border-[#C9A227]/40 bg-[#FFFDF5] px-3 py-2 text-xs font-semibold text-[#0F3D2E]">
              Mở khóa khung Avatar: <strong>{current.rewardFrameName}</strong>
            </div>
          )}
          {toast && <p className="text-xs font-semibold text-red-600">{toast}</p>}

          <div className="flex flex-col gap-2">
            {current.rewardFrameId && (
              <Button
                type="button"
                disabled={busy}
                onClick={() => void handleEquipNow()}
                className="min-h-[44px] w-full rounded-xl bg-[#0F3D2E] font-bold text-white hover:bg-[#165B43]"
              >
                <CheckCircle2 className="mr-2 h-4 w-4 text-[#C9A227]" />
                {busy ? 'Đang đeo khung...' : 'Đeo khung ngay'}
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              onClick={() => void handleShare()}
              className="min-h-[44px] w-full rounded-xl border-[#C9A227] font-bold text-[#0F3D2E] hover:bg-[#FEF3C7]/40"
            >
              <Share2 className="mr-2 h-4 w-4 text-[#C9A227]" />
              Khoe lên Tường nhà / Zalo 9:16
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
