'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Check,
  Copy,
  Loader2,
  MessageCircle,
  Newspaper,
  Upload,
  X,
} from 'lucide-react';
import { formatWaterZaloText } from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { compressImageToWebP, LONG_TERM_CACHE_CONTROL } from '@/lib/image-compress';
import {
  buildWaterCardPayload,
  toWaterEngineInput,
  type WaterMatchView,
} from '@/lib/water/types';

/* ------------------------------------------------------------------ */
/* 1. Settle Treat Modal (Check-in mời đủ nước + WebP photo upload)    */
/* ------------------------------------------------------------------ */

const CHECKIN_PRESETS = [
  '🥤 Check-in đủ ly mát lạnh tại sân!',
  '⚡ Đã nhận đủ Revive / Pocari hồi sức!',
  '☕ Đã làm kèo cà phê sau giờ đánh!',
];

export function WaterSettleModal({
  open,
  match,
  onClose,
  onSettled,
}: {
  open: boolean;
  match: WaterMatchView | null;
  onClose: () => void;
  onSettled: (matchId: string, treatStatus: 'settled' | 'waived') => void;
}) {
  const supabase = useMemo(() => createClient(), []);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [note, setNote] = useState('');
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [proofPath, setProofPath] = useState<string | null>(null);
  const [proofPreview, setProofPreview] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !match) return;
    setNote(match.note ?? '');
    setProofPath(match.treat_proof_path ?? null);
    setProofPreview(match.treat_proof_signed_url ?? null);
    setErrorMsg(null);
  }, [open, match]);

  if (!open || !match) return null;

  const handleUploadProof = async (file: File) => {
    setUploadingPhoto(true);
    setErrorMsg(null);
    try {
      const webpBlob = await compressImageToWebP(file, 1440, 0.8, 220 * 1024);
      const path = `clubs/${match.club_id}/water-proofs/${match.id}-${Date.now()}.webp`;
      const { error: uploadErr } = await supabase.storage
        .from('club-media')
        .upload(path, webpBlob, {
          contentType: 'image/webp',
          cacheControl: LONG_TERM_CACHE_CONTROL,
          upsert: true,
        });
      if (uploadErr) {
        setErrorMsg(`Không thể tải ảnh: ${uploadErr.message}`);
        return;
      }
      setProofPath(path);
      setProofPreview(URL.createObjectURL(webpBlob));
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Lỗi xử lý ảnh WebP.');
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleConfirm = async (
    targetStatus: 'settled' | 'waived',
    overrideNote?: string,
  ) => {
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const finalNote =
        overrideNote ??
        (note.trim() ||
          (targetStatus === 'settled'
            ? '✓ Đã xác nhận mời đủ nước tại sân'
            : '🤝 Giao lưu vui vẻ, miễn mời nước'));

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { error } = await (supabase as any).rpc('settle_water_match_treat', {
        p_match_id: match.id,
        p_treat_status: targetStatus,
        p_note: finalNote,
        p_proof_path: proofPath,
      });
      if (error) {
        setErrorMsg(error.message || 'Không thể cập nhật trạng thái mời nước.');
        return;
      }
      onSettled(match.id, targetStatus);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[95] flex items-end justify-center bg-slate-950/60 backdrop-blur-[2px] sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Xác nhận mời đủ nước"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[90dvh] w-full max-w-md flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl">
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3.5">
          <h3 className="text-base font-extrabold text-[#0F3D2E]">
            🥤 Xác nhận đã mời đủ nước
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="flex h-9 w-9 items-center justify-center rounded-full bg-slate-100 text-slate-600"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          <p className="text-xs leading-relaxed text-slate-600">
            Đánh dấu toàn bộ{' '}
            <strong className="text-slate-900">
              {match.drink_rule.drink_count} phần {match.drink_rule.item_label}
            </strong>{' '}
            đã được trao và cập nhật BXH Vui Tháng CLB.
          </p>

          {/* Quick presets */}
          <div className="space-y-1.5">
            <span className="block text-[11px] font-bold uppercase tracking-wider text-slate-400">
              Chạm nhanh nhãn check-in vui
            </span>
            <div className="flex flex-col gap-1.5">
              {CHECKIN_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  disabled={submitting}
                  onClick={() => void handleConfirm('settled', preset)}
                  className="min-h-[42px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-left text-xs font-semibold text-slate-800 hover:border-[#0F3D2E] hover:bg-[#ECFDF5]"
                >
                  {preset}
                </button>
              ))}
            </div>
          </div>

          {/* Custom Note */}
          <div>
            <label className="mb-1 block text-xs font-bold text-slate-700">
              Ghi chú check-in (Tùy chọn)
            </label>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="VD: Đã mời đủ 3 trái dừa sân 1..."
              className="min-h-[44px] w-full rounded-xl border border-slate-200 px-3 text-base text-slate-900 focus:border-[#0F3D2E] focus:outline-none"
            />
          </div>

          {/* WebP Proof Upload */}
          <div className="space-y-2">
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleUploadProof(f);
              }}
            />
            <button
              type="button"
              disabled={uploadingPhoto}
              onClick={() => fileRef.current?.click()}
              className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-dashed border-slate-300 bg-slate-50 px-3 text-xs font-bold text-slate-700 hover:border-[#0F3D2E] hover:bg-[#ECFDF5]/40"
            >
              {uploadingPhoto ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Đang nén WebP &amp; tải ảnh...
                </>
              ) : (
                <>
                  <Camera className="h-4 w-4 text-[#0F3D2E]" />
                  {proofPreview ? 'Đổi ảnh check-in cốc nước' : 'Đính kèm ảnh check-in vui (WebP)'}
                </>
              )}
            </button>

            {proofPreview && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={proofPreview}
                alt="Ảnh check-in Kèo Nước"
                className="max-h-40 w-full rounded-2xl border border-slate-200 object-cover"
              />
            )}
          </div>

          {errorMsg && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">
              {errorMsg}
            </div>
          )}
        </div>

        <div className="space-y-2 border-t border-slate-100 bg-white px-5 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">
          <button
            type="button"
            disabled={submitting || uploadingPhoto}
            onClick={() => void handleConfirm('settled')}
            className="flex min-h-[48px] w-full items-center justify-center gap-1.5 rounded-2xl bg-[#0F3D2E] text-sm font-extrabold text-white hover:bg-[#165B43] disabled:opacity-50"
          >
            {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
            Xác nhận hoàn tất kèo nước
          </button>
          <button
            type="button"
            disabled={submitting || uploadingPhoto}
            onClick={() => void handleConfirm('waived')}
            className="min-h-[42px] w-full rounded-xl border border-slate-200 text-xs font-bold text-slate-600 hover:bg-slate-50"
          >
            Giao lưu miễn mời (Waived)
          </button>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 2. Share Modal (Copy Zalo + Đăng Tường CLB + Gửi Nhóm Chat CLB)     */
/* ------------------------------------------------------------------ */

export function WaterShareModal({
  open,
  match,
  clubName,
  onClose,
  onShared,
}: {
  open: boolean;
  match: WaterMatchView | null;
  clubName: string;
  onClose: () => void;
  onShared: (message: string) => void;
}) {
  const supabase = useMemo(() => createClient(), []);
  const [channels, setChannels] = useState<Array<{ id: string; name: string }>>([]);
  const [selectedChannelId, setSelectedChannelId] = useState<string>('');
  const [busyAction, setBusyAction] = useState<'zalo' | 'feed' | 'chat' | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !match) return;
    setErrorMsg(null);
    let active = true;
    const loadChannels = async () => {
      const { data } = await supabase
        .from('club_chat_channels')
        .select('id, name, channel_type')
        .eq('club_id', match.club_id)
        .eq('is_archived', false)
        .eq('is_readonly_for_members', false)
        .order('created_at', { ascending: true });
      if (!active || !data) return;
      setChannels(data);
      const preferred =
        data.find((c) => c.channel_type === 'general') ?? data[0] ?? null;
      if (preferred) setSelectedChannelId(preferred.id);
    };
    void loadChannels();
    return () => {
      active = false;
    };
  }, [open, match, supabase]);

  if (!open || !match) return null;

  const detailUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/clubs/${match.club_id}/water-matches?matchId=${match.id}`
      : undefined;

  const zaloText = formatWaterZaloText(toWaterEngineInput(match), clubName, detailUrl);
  const cardPayload = buildWaterCardPayload(match, clubName);

  const handleCopyZalo = async () => {
    setBusyAction('zalo');
    try {
      await navigator.clipboard.writeText(zaloText);
      onShared('📋 Đã copy bản tin! Dán thẳng vào nhóm Zalo CLB.');
      onClose();
    } catch {
      setErrorMsg('Trình duyệt không cho phép copy tự động, bạn hãy bôi đen đoạn văn bản trên.');
    } finally {
      setBusyAction(null);
    }
  };

  const handlePostToFeed = async () => {
    setBusyAction('feed');
    setErrorMsg(null);
    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) {
        setErrorMsg('Vui lòng đăng nhập.');
        return;
      }

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { error } = await (supabase as any).from('club_posts').insert({
        club_id: match.club_id,
        author_user_id: user.id,
        post_type: 'water_match_card',
        content: zaloText,
        metadata: { water_card: cardPayload },
        visibility: 'club_only',
      });
      if (error) {
        setErrorMsg(error.message || 'Không thể đăng lên Tường nhà CLB.');
        return;
      }
      onShared('📰 Đã chia sẻ thẻ Kèo Nước lên Tường nhà CLB!');
      onClose();
    } finally {
      setBusyAction(null);
    }
  };

  const handleSendToChat = async () => {
    if (!selectedChannelId) {
      setErrorMsg('Không tìm thấy kênh chat CLB phù hợp.');
      return;
    }
    setBusyAction('chat');
    setErrorMsg(null);
    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) {
        setErrorMsg('Vui lòng đăng nhập.');
        return;
      }

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { error } = await (supabase as any).from('club_chat_messages').insert({
        channel_id: selectedChannelId,
        club_id: match.club_id,
        sender_user_id: user.id,
        message_type: 'water_match_card',
        content: zaloText,
        card_payload: cardPayload,
      });
      if (error) {
        setErrorMsg(error.message || 'Không thể gửi thẻ vào nhóm chat.');
        return;
      }
      onShared('💬 Đã gửi thẻ Kèo Nước vào Nhóm Chat CLB!');
      onClose();
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[95] flex items-end justify-center bg-slate-950/60 backdrop-blur-[2px] sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Chia sẻ Kèo Nước"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[90dvh] w-full max-w-md flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl">
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3.5">
          <h3 className="text-base font-extrabold text-[#0F3D2E]">
            📤 Chia sẻ Kèo Nước
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="flex h-9 w-9 items-center justify-center rounded-full bg-slate-100 text-slate-600"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-3.5 overflow-y-auto px-5 py-4">
          <textarea
            readOnly
            rows={7}
            value={zaloText}
            className="w-full rounded-2xl border border-slate-200 bg-slate-50 p-3 text-xs font-medium leading-relaxed text-slate-800 focus:outline-none"
          />

          <button
            type="button"
            disabled={busyAction !== null}
            onClick={() => void handleCopyZalo()}
            className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl bg-[#0F3D2E] text-sm font-extrabold text-white hover:bg-[#165B43]"
          >
            <Copy className="h-4 w-4" />
            Copy dán vào Zalo ngay
          </button>

          <div className="grid grid-cols-1 gap-2 border-t border-slate-100 pt-3">
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void handlePostToFeed()}
              className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl border border-[#0F3D2E]/25 bg-[#ECFDF5] text-xs font-extrabold text-[#0F3D2E] hover:bg-emerald-100"
            >
              {busyAction === 'feed' ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Newspaper className="h-4 w-4" />
              )}
              Đăng lên Tường nhà CLB
            </button>

            {channels.length > 0 && (
              <div className="flex gap-2">
                <select
                  value={selectedChannelId}
                  onChange={(e) => setSelectedChannelId(e.target.value)}
                  className="min-h-[46px] flex-1 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700"
                >
                  {channels.map((ch) => (
                    <option key={ch.id} value={ch.id}>
                      Kênh: {ch.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => void handleSendToChat()}
                  className="inline-flex min-h-[46px] shrink-0 items-center justify-center gap-1.5 rounded-xl bg-[#C9A227] px-3.5 text-xs font-extrabold text-[#0F3D2E]"
                >
                  {busyAction === 'chat' ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <MessageCircle className="h-4 w-4" />
                  )}
                  Gửi Chat
                </button>
              </div>
            )}
          </div>

          {errorMsg && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">
              {errorMsg}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
