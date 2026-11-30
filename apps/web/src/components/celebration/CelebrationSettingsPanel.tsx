'use client';

import { useEffect, useState } from 'react';
import { Volume2, VolumeX } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { celebrationAudio } from '@/lib/celebration/audio-controller';
import { Card, CardContent } from '@/components/ui/card';

export function CelebrationSettingsPanel({ currentUserId }: { currentUserId: string }) {
  const supabase = createClient();
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(0.7);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  useEffect(() => {
    const load = async () => {
      const { data } = await supabase
        .from('user_celebration_preferences')
        .select('muted, volume, reduced_motion')
        .eq('user_id', currentUserId)
        .maybeSingle();
      if (data) {
        setMuted(data.muted);
        setVolume(Number(data.volume));
        setReducedMotion(data.reduced_motion);
      }
    };
    void load();
  }, [currentUserId, supabase]);

  const save = async (next: { muted?: boolean; volume?: number; reduced_motion?: boolean }) => {
    setSavedMsg(null);
    if (next.muted !== undefined) {
      setMuted(next.muted);
      celebrationAudio.setMuted(next.muted);
    }
    if (next.volume !== undefined) {
      setVolume(next.volume);
      celebrationAudio.setVolume(next.volume);
    }
    if (next.reduced_motion !== undefined) setReducedMotion(next.reduced_motion);

    await supabase.rpc('update_user_celebration_preferences', {
      p_muted: next.muted ?? null,
      p_volume: next.volume ?? null,
      p_reduced_motion: next.reduced_motion ?? null,
    });
    setSavedMsg('Đã lưu cài đặt hiệu ứng vinh danh.');
  };

  return (
    <Card className="border-[#E5E7EB]">
      <CardContent className="p-4 space-y-3">
        <div className="flex items-center justify-between">
          <span className="text-sm font-bold text-[#0F172A] flex items-center gap-1.5">
            {muted ? <VolumeX className="w-4 h-4 text-slate-400" /> : <Volume2 className="w-4 h-4 text-[#0F3D2E]" />}
            Âm thanh &amp; Hiệu ứng Vinh danh
          </span>
          <button
            type="button"
            onClick={() => void save({ muted: !muted })}
            className={`rounded-xl px-3 py-1.5 text-xs font-bold ${
              muted ? 'bg-slate-200 text-slate-700' : 'bg-[#0F3D2E] text-white'
            }`}
          >
            {muted ? 'Đang tắt tiếng' : 'Đang bật tiếng'}
          </button>
        </div>

        <label className="block space-y-1 text-xs text-slate-600">
          <span>Âm lượng ({Math.round(volume * 100)}%)</span>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={volume}
            onChange={(e) => void save({ volume: Number(e.target.value) })}
            className="w-full accent-[#0F3D2E]"
          />
        </label>

        <label className="flex items-center justify-between text-xs font-medium text-slate-700">
          <span>Giảm chuyển động (Reduced Motion)</span>
          <input
            type="checkbox"
            checked={reducedMotion}
            onChange={(e) => void save({ reduced_motion: e.target.checked })}
          />
        </label>

        {savedMsg && <p className="text-[11px] font-semibold text-[#0F3D2E]">{savedMsg}</p>}
      </CardContent>
    </Card>
  );
}
