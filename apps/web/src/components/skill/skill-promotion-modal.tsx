'use client';

import React, { useEffect, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { Crown, Sparkles, X } from 'lucide-react';
import {
  MetallicRacketIcon,
  PublicSkillTierCode,
  getPublicSkillTierMeta,
} from './skill-badges';

interface SkillPromotionRow {
  id: string;
  notification_type: 'tier_upgrade' | 'club_top_entry';
  new_tier_code: PublicSkillTierCode;
  new_tier_name: string;
  top_rank: 1 | 2 | 3 | null;
  title_label: string | null;
  created_at: string;
}

export function SkillPromotionModal() {
  const [queue, setQueue] = useState<SkillPromotionRow[]>([]);
  const [closing, setClosing] = useState(false);

  useEffect(() => {
    let active = true;
    const supabase = createClient();

    async function loadPendingPromotions() {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user || !active) return;

      const { data } = await supabase
        .from('skill_promotion_notifications')
        .select(
          'id, notification_type, new_tier_code, new_tier_name, top_rank, title_label, created_at',
        )
        .eq('user_id', user.id)
        .is('celebrated_at', null)
        .order('created_at', { ascending: true })
        .limit(5);

      if (active && data && data.length > 0) {
        setQueue(data as SkillPromotionRow[]);
      }
    }

    loadPendingPromotions();
    return () => {
      active = false;
    };
  }, []);

  const current = queue[0];
  if (!current) return null;

  const meta = getPublicSkillTierMeta(current.new_tier_code);
  const isTopEntry = current.notification_type === 'club_top_entry';

  async function handleDismiss() {
    if (closing || !current) return;
    setClosing(true);
    try {
      const supabase = createClient();
      await supabase
        .from('skill_promotion_notifications')
        .update({ celebrated_at: new Date().toISOString() })
        .eq('id', current.id);
    } finally {
      setQueue((prev) => prev.slice(1));
      setClosing(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="skill-promo-title"
    >
      <div className="relative w-full max-w-sm rounded-3xl bg-white p-6 shadow-2xl border border-slate-100 text-center motion-safe:animate-in motion-safe:fade-in motion-safe:zoom-in-95">
        <button
          type="button"
          onClick={handleDismiss}
          aria-label="Đóng thông báo thăng hạng"
          className="absolute right-4 top-4 inline-flex h-10 w-10 items-center justify-center rounded-full text-slate-400 hover:bg-slate-100 hover:text-slate-700"
        >
          <X className="w-5 h-5" />
        </button>

        <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-[#0F3D2E]/8 border border-[#0F3D2E]/15">
          {isTopEntry ? (
            <Crown className="w-8 h-8 text-[#C9A227]" />
          ) : (
            <MetallicRacketIcon
              tierCode={current.new_tier_code}
              className="w-9 h-9"
            />
          )}
        </div>

        <div className="inline-flex items-center gap-1.5 rounded-full bg-[#C9A227]/15 px-3 py-1 text-xs font-semibold text-[#8A6D0B] mb-2">
          <Sparkles className="w-3.5 h-3.5" />
          <span>{isTopEntry ? 'Vinh danh CLB' : 'Thăng hạng trình độ'}</span>
        </div>

        <h2
          id="skill-promo-title"
          className="text-xl font-bold text-slate-900 mt-1"
        >
          {isTopEntry
            ? current.title_label || 'Top 3 Bảng CLB'
            : `Chúc mừng lên ${current.new_tier_name}!`}
        </h2>

        <p className="mt-2 text-sm text-slate-600 leading-relaxed">
          {isTopEntry
            ? `Phong độ thi đấu ổn định giúp bạn góp mặt trong nhóm dẫn đầu CLB với danh hiệu ${current.title_label}.`
            : `Thành tích thi đấu qua các trận xác minh đã đưa bạn đạt bậc ${current.new_tier_name} (${meta.shortDesc}).`}
        </p>

        <button
          type="button"
          onClick={handleDismiss}
          disabled={closing}
          className="mt-6 w-full min-h-[44px] rounded-2xl bg-[#0F3D2E] px-4 py-3 text-sm font-semibold text-white hover:bg-[#165B43] transition-colors disabled:opacity-60"
        >
          {closing ? 'Đang lưu...' : 'Tuyệt vời!'}
        </button>
      </div>
    </div>
  );
}
