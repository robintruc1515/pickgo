'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Play, RefreshCw, Shield, Sparkles, Volume2 } from 'lucide-react';
import type { CelebrationEventRecord, CelebrationEventType, CelebrationRarity } from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { celebrationAudio } from '@/lib/celebration/audio-controller';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { CelebrationOverlay } from './CelebrationOverlay';

interface AdminEventRow {
  id: string;
  event_type: CelebrationEventType;
  rarity: CelebrationRarity;
  status: string;
  retry_count: number;
  last_error: string | null;
  created_at: string;
  payload: { title?: string };
}

export function CelebrationAdminPanel({ currentUserId }: { currentUserId: string }) {
  const supabase = createClient();
  const [enabled, setEnabled] = useState(true);
  const [durations, setDurations] = useState<Record<CelebrationRarity, number>>({
    COMMON: 2000,
    RARE: 3000,
    EPIC: 4000,
    LEGENDARY: 5000,
    MYTHIC: 8000,
  });
  const [events, setEvents] = useState<AdminEventRow[]>([]);
  const [previewType, setPreviewType] = useState<CelebrationEventType>('CHAMPION_MOMENT');
  const [previewRarity, setPreviewRarity] = useState<CelebrationRarity>('LEGENDARY');
  const [previewEvent, setPreviewEvent] = useState<CelebrationEventRecord | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    const [{ data: cfg }, { data: evRows }] = await Promise.all([
      supabase.from('celebration_config').select('enabled, rarity_durations').eq('id', 'default').maybeSingle(),
      supabase.from('celebration_events').select('id, event_type, rarity, status, retry_count, last_error, created_at, payload').order('created_at', { ascending: false }).limit(30),
    ]);
    if (cfg) {
      setEnabled(cfg.enabled);
      setDurations(cfg.rarity_durations as Record<CelebrationRarity, number>);
    }
    setEvents((evRows ?? []) as unknown as AdminEventRow[]);
  }, [supabase]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleSaveConfig = async () => {
    setMsg(null);
    const { error } = await supabase.rpc('update_celebration_config', {
      p_enabled: enabled,
      p_rarity_durations: durations,
    });
    setMsg(error ? `Lỗi: ${error.message}` : 'Đã lưu cấu hình Celebration Engine!');
  };

  const handleRetry = async (eventId: string) => {
    await supabase.rpc('retry_failed_celebration_event', { p_event_id: eventId });
    await loadData();
  };

  const launchPreview = () => {
    setPreviewEvent({
      id: `preview-${Date.now()}`,
      player_id: 'preview-player',
      event_type: previewType,
      source_type: 'admin_preview',
      source_id: 'preview',
      rarity: previewRarity,
      tournament_tier: 'NATIONAL',
      title_level: 'GOLD',
      payload: {
        isPreview: true,
        title: `Preview: ${previewType}`,
        tournament_name: 'PickGo Grand Championship',
        placement: 1,
        club_name: 'PickGo Elite Club',
        result: 'Vô Địch',
      },
      idempotency_key: `preview-${Date.now()}`,
      status: 'pending',
      created_at: new Date().toISOString(),
    });
  };

  return (
    <div className="max-w-3xl mx-auto space-y-4 pb-10">
      <div className="flex items-center justify-between gap-2 rounded-2xl bg-gradient-to-br from-[#0F3D2E] to-[#165B43] p-4 text-white">
        <div className="flex items-center gap-2.5">
          <Link href="/admin/saas" className="p-2 rounded-xl bg-white/15 hover:bg-white/25">
            <ArrowLeft className="w-5 h-5" />
          </Link>
          <div>
            <h1 className="text-lg font-extrabold flex items-center gap-1.5">
              <Shield className="w-5 h-5 text-[#C9A227]" />
              Celebration Control Center (AAA)
            </h1>
            <p className="text-xs text-emerald-100">Cấu hình hiệu ứng, xem thử animation/audio &amp; xử lý event lỗi</p>
          </div>
        </div>
      </div>

      {msg && <p className="rounded-xl bg-[#ECFDF5] px-4 py-2 text-xs font-semibold text-[#0F3D2E]">{msg}</p>}

      {/* Preview Studio (Zero real DB rewards) */}
      <Card className="border-[#C9A227]/50 bg-[#FFFDF5]">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm flex items-center gap-1.5 text-[#0F3D2E]">
            <Sparkles className="w-4 h-4 text-[#C9A227]" />
            Studio Xem Thử Animation &amp; Audio (Không tạo thưởng thật)
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <select
              value={previewType}
              onChange={(e) => setPreviewType(e.target.value as CelebrationEventType)}
              className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold"
            >
              <option value="CHAMPION_MOMENT">CHAMPION_MOMENT</option>
              <option value="TROPHY_AWARDED">TROPHY_AWARDED</option>
              <option value="TITLE_UNLOCKED">TITLE_UNLOCKED</option>
              <option value="FRAME_UNLOCKED">FRAME_UNLOCKED</option>
              <option value="ACHIEVEMENT_APPROVED">ACHIEVEMENT_APPROVED</option>
            </select>
            <select
              value={previewRarity}
              onChange={(e) => setPreviewRarity(e.target.value as CelebrationRarity)}
              className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold"
            >
              <option value="COMMON">COMMON (2s)</option>
              <option value="RARE">RARE (3s)</option>
              <option value="EPIC">EPIC (4s)</option>
              <option value="LEGENDARY">LEGENDARY (5s)</option>
              <option value="MYTHIC">MYTHIC (7–9s)</option>
            </select>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" onClick={launchPreview} className="bg-[#0F3D2E] text-white text-xs font-bold">
              <Play className="w-3.5 h-3.5 mr-1.5" /> Preview Fullscreen
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => void celebrationAudio.play(previewRarity, previewType)}
              className="text-xs font-bold"
            >
              <Volume2 className="w-3.5 h-3.5 mr-1.5" /> Preview Audio
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Global Config */}
      <Card className="border-[#E5E7EB]">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">Cấu hình Toàn hệ thống</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-xs">
          <label className="flex items-center justify-between font-semibold">
            <span>Bật Celebration Engine toàn hệ thống</span>
            <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
          </label>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
            {(['COMMON', 'RARE', 'EPIC', 'LEGENDARY', 'MYTHIC'] as const).map((r) => (
              <label key={r} className="space-y-1">
                <span className="font-bold text-slate-600">{r} (ms)</span>
                <input
                  type="number"
                  value={durations[r] ?? 3000}
                  onChange={(e) => setDurations((prev) => ({ ...prev, [r]: Number(e.target.value) }))}
                  className="min-h-[44px] w-full rounded-xl border border-slate-200 px-3 text-base"
                />
              </label>
            ))}
          </div>
          <Button type="button" onClick={() => void handleSaveConfig()} className="bg-[#0F3D2E] text-white text-xs">
            Lưu cấu hình
          </Button>
        </CardContent>
      </Card>

      {/* Event History & Failed Retries */}
      <Card className="border-[#E5E7EB]">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">Lịch sử Event &amp; Hàng đợi Lỗi ({events.length})</CardTitle>
        </CardHeader>
        <CardContent className="divide-y divide-slate-100">
          {events.length === 0 ? (
            <p className="py-4 text-xs text-slate-500">Chưa có event nào.</p>
          ) : (
            events.map((ev) => (
              <div key={ev.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                <div>
                  <p className="font-bold text-[#0F172A]">
                    {ev.event_type} ({ev.rarity}) — {ev.payload?.title || ev.id.slice(0, 8)}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    Retry: {ev.retry_count} {ev.last_error ? `• ${ev.last_error}` : ''}
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <Badge variant={ev.status === 'failed' ? 'danger' : ev.status === 'acknowledged' ? 'success' : 'warning'}>
                    {ev.status}
                  </Badge>
                  {ev.status === 'failed' && (
                    <Button type="button" size="sm" variant="outline" onClick={() => void handleRetry(ev.id)} className="h-7 text-[11px]">
                      <RefreshCw className="w-3 h-3 mr-1" /> Retry
                    </Button>
                  )}
                </div>
              </div>
            ))
          )}
        </CardContent>
      </Card>

      <CelebrationOverlay
        currentUserId={currentUserId}
        previewEvent={previewEvent}
        onPreviewClose={() => setPreviewEvent(null)}
      />
    </div>
  );
}
