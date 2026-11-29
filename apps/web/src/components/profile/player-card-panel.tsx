'use client';

import { useState } from 'react';
import { Download, Lock, Globe, Users, Sparkles, Check } from 'lucide-react';
import { resolveRankFromXp } from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export type CardVariant = 'classic' | 'neon' | 'gold' | 'emerald' | 'minimal';
export type CardPrivacy = 'club_only' | 'private' | 'public';

interface PlayerCardPanelProps {
  profileId: string;
  displayName: string;
  clubName: string;
  careerXp: number;
  matchesWon: number;
  matchesPlayed: number;
  winRate: number;
  badgeCount: number;
  initialVariant: CardVariant;
  initialPrivacy: CardPrivacy;
  featuredTitle?: string | null;
}

const VARIANT_META: Record<
  CardVariant,
  { label: string; bgClass: string; textClass: string; hexTop: string; hexBottom: string }
> = {
  classic: {
    label: 'Nordic Pine',
    bgClass: 'bg-gradient-to-br from-[#0F3D2E] to-[#165B43]',
    textClass: 'text-white',
    hexTop: '#0F3D2E',
    hexBottom: '#165B43',
  },
  neon: {
    label: 'Neon Court',
    bgClass: 'bg-gradient-to-br from-slate-900 via-indigo-950 to-cyan-900',
    textClass: 'text-white',
    hexTop: '#0F172A',
    hexBottom: '#164E63',
  },
  gold: {
    label: 'Champion Gold',
    bgClass: 'bg-gradient-to-br from-amber-500 via-yellow-600 to-amber-800',
    textClass: 'text-white',
    hexTop: '#D97706',
    hexBottom: '#78350F',
  },
  emerald: {
    label: 'Emerald Spin',
    bgClass: 'bg-gradient-to-br from-emerald-600 to-teal-800',
    textClass: 'text-white',
    hexTop: '#059669',
    hexBottom: '#115E59',
  },
  minimal: {
    label: 'Minimal White',
    bgClass: 'bg-gradient-to-br from-slate-100 to-slate-200 border border-slate-300',
    textClass: 'text-slate-900',
    hexTop: '#F8FAFC',
    hexBottom: '#E2E8F0',
  },
};

export function PlayerCardPanel({
  profileId,
  displayName,
  clubName,
  careerXp,
  matchesWon,
  matchesPlayed,
  winRate,
  badgeCount,
  initialVariant,
  initialPrivacy,
  featuredTitle,
}: PlayerCardPanelProps) {
  const supabase = createClient();
  const [variant, setVariant] = useState<CardVariant>(initialVariant);
  const [privacy, setPrivacy] = useState<CardPrivacy>(initialPrivacy);
  const [saving, setSaving] = useState(false);
  const [savedFlag, setSavedFlag] = useState(false);

  const rankInfo = resolveRankFromXp(careerXp);
  const meta = VARIANT_META[variant];

  const handleSave = async (nextVariant: CardVariant, nextPrivacy: CardPrivacy) => {
    setVariant(nextVariant);
    setPrivacy(nextPrivacy);
    setSaving(true);
    setSavedFlag(false);
    try {
      await supabase.from('player_cards').upsert(
        {
          profile_id: profileId,
          variant: nextVariant,
          privacy_level: nextPrivacy,
        },
        { onConflict: 'profile_id' },
      );
      setSavedFlag(true);
      setTimeout(() => setSavedFlag(false), 1800);
    } finally {
      setSaving(false);
    }
  };

  const handleExport9x16Png = () => {
    const canvas = document.createElement('canvas');
    canvas.width = 1080;
    canvas.height = 1920;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const grad = ctx.createLinearGradient(0, 0, 1080, 1920);
    grad.addColorStop(0, meta.hexTop);
    grad.addColorStop(1, meta.hexBottom);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 1080, 1920);

    // Subtle Champagne Gold Pickleball court lines
    ctx.strokeStyle = 'rgba(201, 162, 39, 0.28)';
    ctx.lineWidth = 4;
    ctx.strokeRect(52, 52, 976, 1816);
    ctx.beginPath();
    ctx.moveTo(52, 960);
    ctx.lineTo(1028, 960);
    ctx.stroke();

    const isDark = variant !== 'minimal';
    ctx.fillStyle = isDark ? '#FFFFFF' : '#0F172A';
    ctx.font = 'bold 42px system-ui, sans-serif';
    ctx.fillText('PICKGO PLAYER CARD', 84, 150);

    ctx.font = 'bold 78px system-ui, sans-serif';
    ctx.fillText(displayName.slice(0, 22), 84, 340);

    ctx.fillStyle = isDark ? 'rgba(255,255,255,0.85)' : '#475569';
    ctx.font = '38px system-ui, sans-serif';
    ctx.fillText(featuredTitle || clubName, 84, 415);

    // Rank Pill
    ctx.fillStyle = isDark ? 'rgba(255,255,255,0.18)' : 'rgba(0,104,255,0.12)';
    ctx.fillRect(84, 520, 912, 160);
    ctx.fillStyle = isDark ? '#FFFFFF' : '#0F3D2E';
    ctx.font = 'bold 52px system-ui, sans-serif';
    ctx.fillText(`Lv.${rankInfo.level} • ${rankInfo.label}`, 124, 615);

    // Stats Box
    ctx.fillStyle = isDark ? 'rgba(255,255,255,0.14)' : '#FFFFFF';
    ctx.fillRect(84, 760, 912, 420);
    ctx.fillStyle = isDark ? '#FFFFFF' : '#0F172A';
    ctx.font = 'bold 46px system-ui, sans-serif';
    ctx.fillText(`Trận thắng: ${matchesWon} / ${matchesPlayed}`, 130, 880);
    ctx.fillText(`Tỷ lệ thắng: ${winRate}%`, 130, 975);
    ctx.fillText(`Huy hiệu thành tích: ${badgeCount}`, 130, 1070);

    ctx.fillStyle = isDark ? 'rgba(255,255,255,0.75)' : '#64748B';
    ctx.font = '32px system-ui, sans-serif';
    ctx.fillText('PickGo • Lên sân, Kết nối & Giải đấu Pickleball', 84, 1790);

    const url = canvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = url;
    a.download = `pickgo-card-${displayName.toLowerCase().replace(/\s+/g, '-')}.png`;
    a.click();
  };

  return (
    <div className="rounded-2xl bg-white border border-slate-200/80 p-4 space-y-3 shadow-xs">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-[#0F3D2E]" />
          <h2 className="text-sm font-bold text-slate-900">Player Card (5 biến thể)</h2>
        </div>
        {savedFlag && (
          <span className="text-[11px] font-semibold text-emerald-600 inline-flex items-center gap-1">
            <Check className="w-3.5 h-3.5" /> Đã lưu
          </span>
        )}
      </div>

      {/* Card Preview */}
      <div className={cn('rounded-2xl p-4 shadow-md space-y-3 transition-all', meta.bgClass, meta.textClass)}>
        <div className="flex items-start justify-between gap-2">
          <div>
            <p className="text-[10px] uppercase tracking-widest opacity-80 font-bold">PickGo Identity</p>
            <h3 className="text-lg font-extrabold tracking-tight">{displayName}</h3>
            <p className="text-xs opacity-85">{featuredTitle || clubName}</p>
          </div>
          <span className="px-2.5 py-1 rounded-full bg-white/20 backdrop-blur text-[11px] font-bold">
            Lv.{rankInfo.level} • {rankInfo.label}
          </span>
        </div>

        <div className="grid grid-cols-3 gap-2 pt-1 text-center">
          <div className="rounded-xl bg-black/15 px-2 py-2">
            <p className="text-base font-extrabold">{matchesWon}/{matchesPlayed}</p>
            <p className="text-[10px] opacity-80">Trận thắng</p>
          </div>
          <div className="rounded-xl bg-black/15 px-2 py-2">
            <p className="text-base font-extrabold">{winRate}%</p>
            <p className="text-[10px] opacity-80">Tỷ lệ thắng</p>
          </div>
          <div className="rounded-xl bg-black/15 px-2 py-2">
            <p className="text-base font-extrabold">{badgeCount}</p>
            <p className="text-[10px] opacity-80">Huy hiệu</p>
          </div>
        </div>
      </div>

      {/* Variant Selector */}
      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
        {(Object.keys(VARIANT_META) as CardVariant[]).map((v) => (
          <button
            key={v}
            type="button"
            disabled={saving}
            onClick={() => void handleSave(v, privacy)}
            className={cn(
              'min-h-[36px] px-3 rounded-full text-xs font-semibold shrink-0 border transition',
              variant === v
                ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                : 'bg-slate-50 text-slate-600 border-slate-200',
            )}
          >
            {VARIANT_META[v].label}
          </button>
        ))}
      </div>

      {/* Privacy + 9:16 Export */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <div className="flex items-center gap-1">
          {[
            { key: 'club_only' as const, label: 'CLB', icon: Users },
            { key: 'private' as const, label: 'Riêng tư', icon: Lock },
            { key: 'public' as const, label: 'Công khai', icon: Globe },
          ].map((p) => {
            const Icon = p.icon;
            return (
              <button
                key={p.key}
                type="button"
                disabled={saving}
                onClick={() => void handleSave(variant, p.key)}
                className={cn(
                  'min-h-[38px] px-2.5 rounded-xl text-xs font-medium inline-flex items-center gap-1 border',
                  privacy === p.key
                    ? 'bg-blue-50 text-[#0F3D2E] border-blue-200 font-semibold'
                    : 'bg-white text-slate-600 border-slate-200',
                )}
              >
                <Icon className="w-3.5 h-3.5" />
                {p.label}
              </button>
            );
          })}
        </div>

        <Button
          type="button"
          onClick={handleExport9x16Png}
          className="min-h-[44px] bg-[#0F3D2E] hover:bg-[#165B43] text-xs font-bold"
        >
          <Download className="w-4 h-4" />
          Xuất PNG 9:16
        </Button>
      </div>
    </div>
  );
}
