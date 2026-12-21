'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Compass, KeyRound, Loader2, Map, MapPin } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

interface LocationGateCardProps {
  onRequestGps: () => void;
  onOpenManualSelect: () => void;
  gpsBusy?: boolean;
  gpsError?: string | null;
}

export function LocationGateCard({
  onRequestGps,
  onOpenManualSelect,
  gpsBusy = false,
  gpsError = null,
}: LocationGateCardProps) {
  const router = useRouter();
  const [showInvite, setShowInvite] = useState(false);
  const [inviteCode, setInviteCode] = useState('');

  const handleJoinByCode = (e: React.FormEvent) => {
    e.preventDefault();
    const raw = inviteCode.trim();
    if (!raw) return;
    // Allow pasting full /join/CODE URLs or just the raw code
    const match = raw.match(/\/join\/([^/?#\s]+)/i);
    const code = match ? match[1] : raw;
    router.push(`/join/${encodeURIComponent(code)}`);
  };

  return (
    <div
      data-testid="location-gate-card"
      className="w-full rounded-none border-x-0 border-y border-[#E5E7EB] bg-white px-5 py-8 text-center md:rounded-3xl md:border md:p-8 md:shadow-[0_4px_20px_rgba(15,61,46,0.06)]"
    >
      <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl border border-[#C9A227]/35 bg-[#ECFDF5] shadow-xs">
        <MapPin className="h-8 w-8 text-[#0F3D2E]" strokeWidth={2.2} />
      </div>

      <h2 className="text-lg font-extrabold tracking-tight text-[#0F172A] sm:text-xl">
        Tìm CLB Pickleball gần sân bạn nhất
      </h2>
      <p className="mx-auto mt-2 max-w-sm text-sm leading-relaxed text-slate-600">
        Bật định vị hoặc chọn khu vực sinh hoạt để xem danh sách các CLB đang mở quanh bạn.
      </p>

      {gpsError && (
        <div className="mx-auto mt-4 max-w-sm rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-left text-xs font-medium leading-relaxed text-amber-900">
          {gpsError}
        </div>
      )}

      <div className="mx-auto mt-6 flex max-w-sm flex-col gap-2.5">
        <Button
          type="button"
          disabled={gpsBusy}
          onClick={onRequestGps}
          className="h-[46px] w-full rounded-2xl bg-[#C9A227] text-sm font-bold text-[#0F172A] shadow-xs hover:bg-[#D4AF37]"
        >
          {gpsBusy ? (
            <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
          ) : (
            <Compass className="mr-1.5 h-4 w-4" />
          )}
          {gpsBusy ? 'Đang lấy vị trí...' : '📍 Bật định vị ngay'}
        </Button>

        <Button
          type="button"
          variant="outline"
          disabled={gpsBusy}
          onClick={onOpenManualSelect}
          className="h-[46px] w-full rounded-2xl border border-[#0F3D2E] bg-white text-sm font-bold text-[#0F3D2E] hover:bg-[#ECFDF5]"
        >
          <Map className="mr-1.5 h-4 w-4" />
          🗺️ Chọn khu vực thủ công
        </Button>
      </div>

      <div className="mx-auto mt-5 max-w-sm border-t border-slate-100 pt-4">
        {!showInvite ? (
          <button
            type="button"
            onClick={() => setShowInvite(true)}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-3 text-xs font-bold text-[#0F3D2E] hover:bg-[#ECFDF5]"
          >
            <KeyRound className="h-3.5 w-3.5 text-[#C9A227]" />
            <span>🔑 Có mã mời CLB? Nhập để vào thẳng</span>
          </button>
        ) : (
          <form onSubmit={handleJoinByCode} className="flex items-center gap-2">
            <Input
              value={inviteCode}
              onChange={(e) => setInviteCode(e.target.value)}
              placeholder="Nhập mã mời hoặc dán link /join/..."
              className="h-[44px] flex-1 rounded-xl border-slate-200 text-sm"
            />
            <Button
              type="submit"
              disabled={!inviteCode.trim()}
              className="h-[44px] shrink-0 rounded-xl bg-[#0F3D2E] px-4 text-xs font-bold text-white hover:bg-[#165B43]"
            >
              Vào CLB
            </Button>
          </form>
        )}
      </div>
    </div>
  );
}
