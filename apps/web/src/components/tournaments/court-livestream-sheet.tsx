'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  Eye,
  Loader2,
  Radio,
  Video,
  VideoOff,
  X,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { buildPublicAppUrl } from '@/lib/app-url';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  parseLivestreamEmbed,
  type LivestreamPlatform,
} from '@/lib/livestream-embed';

export interface CourtLivestreamTarget {
  id: string;
  name: string;
  livestream_url?: string | null;
  livestream_platform?: LivestreamPlatform | null;
}

export function CourtLivestreamSheet({
  court,
  onClose,
  onSaved,
}: {
  court: CourtLivestreamTarget | null;
  onClose: () => void;
  onSaved: (updated: {
    court_id: string;
    livestream_url: string | null;
    livestream_platform: LivestreamPlatform | null;
  }) => void;
}) {
  const supabase = useMemo(() => createClient(), []);
  const [urlInput, setUrlInput] = useState('');
  const [copiedOverlay, setCopiedOverlay] = useState(false);
  const [saving, setSaving] = useState(false);
  const [turningOff, setTurningOff] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!court) return;
    setUrlInput(court.livestream_url ?? '');
    setCopiedOverlay(false);
    setErrorMsg(null);
  }, [court]);

  if (!court) return null;

  const productionOverlayUrl = buildPublicAppUrl(`/overlay/court/${court.id}`);
  const previewOverlayPath = `/overlay/court/${court.id}`;
  const parsedPreview = parseLivestreamEmbed(urlInput);

  const handleCopyOverlay = async () => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard) {
        await navigator.clipboard.writeText(productionOverlayUrl);
      }
      setCopiedOverlay(true);
      setTimeout(() => setCopiedOverlay(false), 2000);
    } catch {
      setCopiedOverlay(false);
    }
  };

  const handleSaveLive = async () => {
    const trimmed = urlInput.trim();
    if (!trimmed) {
      setErrorMsg('Vui lòng dán link YouTube Live hoặc Facebook Live trước khi bật.');
      return;
    }
    const parsed = parseLivestreamEmbed(trimmed);
    if (!parsed.valid) {
      setErrorMsg('Link không hợp lệ. Vui lòng nhập URL đầy đủ bắt đầu bằng https://');
      return;
    }

    setSaving(true);
    setErrorMsg(null);
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase as any).rpc('update_court_livestream', {
        p_court_id: court.id,
        p_livestream_url: trimmed,
        p_livestream_platform: parsed.platform,
      });

      if (error) {
        const msg = error.message?.includes('FORBIDDEN_TOURNAMENT_BTC_ONLY')
          ? 'Chỉ Trưởng BTC hoặc Điều phối viên giải đấu mới có quyền cấu hình Livestream.'
          : error.message?.includes('INVALID_LIVESTREAM_URL')
            ? 'Link phát trực tiếp phải bắt đầu bằng https:// hoặc http://'
            : `Không thể lưu Livestream: ${error.message}`;
        setErrorMsg(msg);
        return;
      }

      const res = (data ?? {}) as {
        livestream_url?: string | null;
        livestream_platform?: LivestreamPlatform | null;
      };
      onSaved({
        court_id: court.id,
        livestream_url: res.livestream_url ?? trimmed,
        livestream_platform: res.livestream_platform ?? parsed.platform,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleTurnOffLive = async () => {
    setTurningOff(true);
    setErrorMsg(null);
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { error } = await (supabase as any).rpc('update_court_livestream', {
        p_court_id: court.id,
        p_livestream_url: null,
        p_livestream_platform: null,
      });

      if (error) {
        const msg = error.message?.includes('FORBIDDEN_TOURNAMENT_BTC_ONLY')
          ? 'Chỉ Trưởng BTC hoặc Điều phối viên giải đấu mới có quyền tắt Livestream.'
          : `Không thể tắt Livestream: ${error.message}`;
        setErrorMsg(msg);
        return;
      }

      onSaved({
        court_id: court.id,
        livestream_url: null,
        livestream_platform: null,
      });
      onClose();
    } finally {
      setTurningOff(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-[2px] p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="court-livestream-sheet-title"
      data-testid="court-livestream-sheet"
    >
      <div className="absolute inset-0" onClick={onClose} aria-hidden="true" />
      <div className="relative z-10 w-full max-w-lg rounded-t-3xl sm:rounded-3xl bg-white shadow-2xl border border-slate-200 max-h-[90vh] overflow-y-auto pb-[max(1.25rem,env(safe-area-inset-bottom))]">
        {/* Drag handle on mobile */}
        <div className="sm:hidden flex justify-center pt-2.5 pb-1">
          <div className="w-10 h-1 rounded-full bg-slate-300" />
        </div>

        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-slate-100">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-9 h-9 rounded-xl bg-[#0F3D2E] text-[#C9A227] flex items-center justify-center shrink-0">
              <Video className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <h2
                id="court-livestream-sheet-title"
                className="text-base font-extrabold text-[#0F172A] truncate"
              >
                Cấu hình Livestream {court.name}
              </h2>
              <p className="text-xs text-slate-500">
                Overlay tự đổi theo trận &amp; nhúng trực tiếp lên /live
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng bảng cấu hình Livestream"
            className="w-9 h-9 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 flex items-center justify-center text-slate-600 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-5">
          {/* Section 1: Overlay URL for Prism Live / OBS */}
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50/60 p-4 space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-xs font-extrabold uppercase tracking-wide text-[#0F3D2E]">
                  1. Link Overlay cho Prism Live / OBS
                </p>
                <p className="text-[11px] font-medium text-emerald-900/80 mt-0.5">
                  Chỉ dán 1 lần cho cả ngày — tự đổi tên đội &amp; tỷ số theo trận của {court.name}.
                </p>
              </div>
              <span className="shrink-0 rounded-full bg-[#0F3D2E] text-[#FDE68A] px-2 py-0.5 text-[10px] font-bold">
                0đ Cloud
              </span>
            </div>

            <div className="rounded-xl border border-emerald-200 bg-white px-3 py-2 text-xs font-mono text-slate-800 break-all select-all">
              {productionOverlayUrl}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <Button
                type="button"
                onClick={() => void handleCopyOverlay()}
                data-testid="copy-overlay-url-btn"
                className="min-h-[42px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-xs font-bold"
              >
                {copiedOverlay ? (
                  <>
                    <Check className="w-4 h-4 mr-1.5 text-[#C9A227]" />
                    <span>Đã copy link</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-4 h-4 mr-1.5" />
                    <span>📋 Copy Link Overlay</span>
                  </>
                )}
              </Button>

              <a
                href={previewOverlayPath}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="preview-overlay-url-link"
                className="min-h-[42px] rounded-xl border border-[#0F3D2E]/25 bg-white hover:bg-emerald-50 text-[#0F3D2E] text-xs font-bold inline-flex items-center justify-center gap-1.5"
              >
                <Eye className="w-4 h-4" />
                <span>👁️ Xem trước</span>
                <ExternalLink className="w-3 h-3 opacity-60" />
              </a>
            </div>

            <ol className="text-[11px] text-slate-700 space-y-1 pl-4 list-decimal leading-snug">
              <li>Mở ứng dụng <strong>Prism Live Studio</strong> (hoặc OBS).</li>
              <li>Chọn <strong>Web Widget</strong> → Dán link Overlay ở trên (góc <code>?pos=bl</code>).</li>
              <li>Quay chuẩn <strong>720p @ 30fps</strong> để đường truyền mượt cả ngày.</li>
            </ol>
          </div>

          {/* Section 2: Public Embed URL */}
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <Label
                htmlFor="court-livestream-url-input"
                className="text-xs font-extrabold uppercase tracking-wide text-slate-700"
              >
                2. Link phát trực tiếp cho khán giả (/live)
              </Label>
              {urlInput.trim() && parsedPreview.valid && (
                <span
                  data-testid="detected-livestream-platform"
                  className="rounded-full bg-slate-100 border border-slate-200 px-2.5 py-0.5 text-[11px] font-bold text-[#0F3D2E]"
                >
                  {parsedPreview.platformLabel}
                </span>
              )}
            </div>

            <Input
              id="court-livestream-url-input"
              data-testid="court-livestream-url-input"
              type="url"
              inputMode="url"
              value={urlInput}
              onChange={(e) => {
                setUrlInput(e.target.value);
                if (errorMsg) setErrorMsg(null);
              }}
              placeholder="Dán link YouTube Live hoặc Facebook Live..."
              className="min-h-[46px] rounded-xl text-sm"
            />
            <p className="text-[11px] text-slate-500">
              Hỗ trợ tự nhúng link <code>youtube.com/live/...</code>, <code>youtu.be/...</code>, <code>facebook.com/.../videos/...</code> hoặc <code>fb.watch/...</code>.
            </p>

            {errorMsg && (
              <div
                data-testid="court-livestream-error"
                className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700"
              >
                {errorMsg}
              </div>
            )}

            <div className="flex flex-col sm:flex-row gap-2 pt-1">
              <Button
                type="button"
                onClick={() => void handleSaveLive()}
                disabled={saving || turningOff}
                data-testid="save-court-livestream-btn"
                className="flex-1 min-h-[46px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white font-bold text-sm"
              >
                {saving ? (
                  <Loader2 className="w-4 h-4 animate-spin mr-1.5" />
                ) : (
                  <Radio className="w-4 h-4 mr-1.5 text-[#F87171]" />
                )}
                <span>✓ Lưu &amp; Bật 🔴 LIVE</span>
              </Button>

              {(court.livestream_url || urlInput.trim()) && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void handleTurnOffLive()}
                  disabled={saving || turningOff}
                  data-testid="disable-court-livestream-btn"
                  className="min-h-[46px] rounded-xl border-red-200 text-[#C81E3A] hover:bg-red-50 font-bold text-xs px-4"
                >
                  {turningOff ? (
                    <Loader2 className="w-4 h-4 animate-spin mr-1.5" />
                  ) : (
                    <VideoOff className="w-4 h-4 mr-1.5" />
                  )}
                  <span>Tắt LIVE</span>
                </Button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
