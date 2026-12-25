'use client';

import { useMemo, useRef, useState } from 'react';
import {
  Bug,
  ImagePlus,
  Info,
  Lightbulb,
  Loader2,
  Send,
  X,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { resolveMediaUrl, uploadMediaToR2 } from '@/lib/media/storage-adapter';
import {
  collectDeviceContext,
  compressFeedbackScreenshot,
  FEEDBACK_CATEGORIES,
  type AppFeedbackItem,
  type FeedbackCategory,
  type FeedbackType,
} from '@/lib/feedback/feedback-types';
import { cn } from '@/lib/utils';

interface FeedbackComposerSheetProps {
  userId: string;
  defaultClubId?: string | null;
  fromPath?: string | null;
  initialType?: FeedbackType;
  onClose: () => void;
  onSubmitted: (item: AppFeedbackItem) => void;
}

export function FeedbackComposerSheet({
  userId,
  defaultClubId = null,
  fromPath = null,
  initialType = 'bug',
  onClose,
  onSubmitted,
}: FeedbackComposerSheetProps) {
  const supabase = useMemo(() => createClient(), []);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [type, setType] = useState<FeedbackType>(initialType);
  const [category, setCategory] = useState<FeedbackCategory>('tournaments');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [screenshots, setScreenshots] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length === 0) return;

    const remaining = Math.max(0, 3 - screenshots.length);
    if (remaining === 0) {
      setError('Tối đa 3 ảnh chụp màn hình cho mỗi phiếu.');
      return;
    }

    const batch = files.slice(0, remaining);
    setUploading(true);
    setError(null);

    try {
      const uploadedPaths: string[] = [];
      for (const rawFile of batch) {
        const compressed = await compressFeedbackScreenshot(rawFile);
        const result = await uploadMediaToR2(compressed, {
          scope: 'public-assets',
          folder: `feedback/${userId}`,
          suffix: 'fb',
        });
        uploadedPaths.push(result.path);
      }
      setScreenshots((prev) => [...prev, ...uploadedPaths].slice(0, 3));
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Không thể tải ảnh lên Cloudflare R2. Vui lòng thử lại.',
      );
    } finally {
      setUploading(false);
    }
  };

  const removeScreenshot = (idx: number) => {
    setScreenshots((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || uploading) return;

    const trimmedTitle = title.trim();
    const trimmedDesc = description.trim();
    if (trimmedTitle.length < 4 || trimmedTitle.length > 140) {
      setError('Tiêu đề cần từ 4 đến 140 ký tự.');
      return;
    }
    if (trimmedDesc.length < 8 || trimmedDesc.length > 2000) {
      setError('Mô tả chi tiết cần từ 8 đến 2000 ký tự.');
      return;
    }

    setSubmitting(true);
    setError(null);

    try {
      const deviceContext = collectDeviceContext(fromPath);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error: rpcErr } = await (supabase as any).rpc('submit_app_feedback', {
        p_type: type,
        p_category: category,
        p_title: trimmedTitle,
        p_description: trimmedDesc,
        p_screenshots: screenshots,
        p_device_context: deviceContext,
        p_club_id: defaultClubId || null,
      });

      if (rpcErr) {
        if (rpcErr.message.includes('RATE_LIMIT_EXCEEDED')) {
          setError('Bạn đã gửi tối đa 5 phiếu trong 1 giờ qua. Vui lòng thử lại sau ít phút.');
        } else {
          setError(rpcErr.message || 'Không thể gửi phiếu lúc này.');
        }
        return;
      }

      const created = data as AppFeedbackItem;

      // Non-blocking Web Push to Super Admins (never blocks or fails user submission)
      if (created?.id) {
        void fetch('/api/push/admin-feedback', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ feedbackId: created.id }),
          keepalive: true,
        }).catch(() => {});
      }

      onSubmitted({
        ...created,
        screenshots: Array.isArray(created.screenshots) ? created.screenshots : screenshots,
        device_context: created.device_context ?? deviceContext,
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-[2px] p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Gửi báo lỗi hoặc đề xuất tính năng"
      data-testid="feedback-composer-sheet"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg max-h-[92vh] bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl border border-slate-200 flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="bg-[#0F3D2E] text-white px-4 py-3.5 flex items-center justify-between gap-2 shrink-0">
          <div>
            <h3 className="text-base font-extrabold tracking-tight">
              Gửi Báo lỗi / Đề xuất mới
            </h3>
            <p className="text-[11px] text-emerald-100/80">
              {type === 'bug'
                ? 'Báo lỗi mặc định riêng tư — chỉ bạn & Admin PickGo thấy'
                : 'Đề xuất hay sẽ được Admin đưa lên bảng bình chọn cộng đồng'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="min-w-[44px] min-h-[44px] rounded-full hover:bg-white/10 flex items-center justify-center shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <form onSubmit={handleSubmit} className="flex flex-col flex-1 min-h-0">
          <div className="p-4 space-y-4 overflow-y-auto flex-1">
            {error && (
              <div
                data-testid="feedback-composer-error"
                className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs font-semibold text-[#C81E3A]"
              >
                {error}
              </div>
            )}

            {/* 1. Big 2-option toggle */}
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                data-testid="feedback-type-bug"
                onClick={() => setType('bug')}
                className={cn(
                  'min-h-[52px] rounded-2xl border-2 px-3 py-2.5 flex items-center justify-center gap-2 text-sm font-bold transition',
                  type === 'bug'
                    ? 'border-[#C81E3A] bg-rose-50 text-[#C81E3A] shadow-xs'
                    : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100',
                )}
              >
                <Bug className="w-4 h-4 shrink-0" />
                <span>🐛 Báo lỗi app</span>
              </button>
              <button
                type="button"
                data-testid="feedback-type-feature"
                onClick={() => setType('feature')}
                className={cn(
                  'min-h-[52px] rounded-2xl border-2 px-3 py-2.5 flex items-center justify-center gap-2 text-sm font-bold transition',
                  type === 'feature'
                    ? 'border-[#0F3D2E] bg-[#ECFDF5] text-[#0F3D2E] shadow-xs'
                    : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100',
                )}
              >
                <Lightbulb className="w-4 h-4 shrink-0 text-[#C9A227]" />
                <span>💡 Đề xuất tính năng</span>
              </button>
            </div>

            {/* 2. Category horizontal chips */}
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-700">Khu vực liên quan</label>
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1 -mx-1 px-1">
                {FEEDBACK_CATEGORIES.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setCategory(cat.id)}
                    className={cn(
                      'min-h-[38px] px-3.5 rounded-full text-xs font-bold whitespace-nowrap shrink-0 border transition',
                      category === cat.id
                        ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                        : 'bg-slate-100 text-slate-700 border-slate-200 hover:bg-slate-200',
                    )}
                  >
                    {cat.label}
                  </button>
                ))}
              </div>
            </div>

            {/* 3. Title */}
            <div className="space-y-1.5">
              <label htmlFor="feedback-title" className="text-xs font-bold text-slate-700">
                Tiêu đề ngắn gọn <span className="text-[#C81E3A]">*</span>
              </label>
              <input
                id="feedback-title"
                type="text"
                maxLength={140}
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={
                  type === 'bug'
                    ? 'VD: Không tải được ảnh lên bảng tin khi dùng 4G'
                    : 'VD: Thêm nút xuất lịch thi đấu sang Google Calendar'
                }
                className="w-full min-h-[46px] rounded-2xl border border-slate-200 bg-slate-50 px-3.5 text-base text-slate-900 placeholder:text-slate-400 focus:border-[#0F3D2E] focus:bg-white focus:outline-none"
              />
            </div>

            {/* 4. Description */}
            <div className="space-y-1.5">
              <label htmlFor="feedback-desc" className="text-xs font-bold text-slate-700">
                Mô tả chi tiết <span className="text-[#C81E3A]">*</span>
              </label>
              <textarea
                id="feedback-desc"
                rows={4}
                maxLength={2000}
                required
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={
                  type === 'bug'
                    ? 'Bạn đã bấm nút nào và thấy lỗi gì?'
                    : 'Tính năng này giúp ích gì cho CLB của bạn?'
                }
                className="w-full rounded-2xl border border-slate-200 bg-slate-50 px-3.5 py-3 text-base text-slate-900 placeholder:text-slate-400 focus:border-[#0F3D2E] focus:bg-white focus:outline-none resize-none"
              />
            </div>

            {/* 5. Screenshots upload (max 3, WebP 1440px 0.85 via R2) */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-slate-700">
                  Ảnh chụp màn hình ({screenshots.length}/3)
                </label>
                <span className="text-[11px] text-slate-400">Tự nén sắc nét WebP</span>
              </div>

              <div className="flex items-center gap-2.5 flex-wrap">
                {screenshots.map((path, idx) => {
                  const previewUrl = resolveMediaUrl(path) ?? path;
                  return (
                    <div
                      key={`${path}-${idx}`}
                      className="relative w-20 h-20 rounded-xl overflow-hidden border border-slate-200 bg-slate-100 shrink-0"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={previewUrl}
                        alt={`Ảnh đính kèm ${idx + 1}`}
                        className="w-full h-full object-cover"
                      />
                      <button
                        type="button"
                        onClick={() => removeScreenshot(idx)}
                        aria-label="Xóa ảnh"
                        className="absolute top-1 right-1 w-6 h-6 rounded-full bg-slate-900/80 text-white flex items-center justify-center"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })}

                {screenshots.length < 3 && (
                  <button
                    type="button"
                    disabled={uploading}
                    onClick={() => fileInputRef.current?.click()}
                    className="w-20 h-20 rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 hover:bg-emerald-50/40 hover:border-[#0F3D2E]/40 flex flex-col items-center justify-center gap-1 text-slate-500 transition shrink-0 disabled:opacity-50"
                  >
                    {uploading ? (
                      <Loader2 className="w-5 h-5 animate-spin text-[#0F3D2E]" />
                    ) : (
                      <ImagePlus className="w-5 h-5 text-[#0F3D2E]" />
                    )}
                    <span className="text-[10px] font-bold">
                      {uploading ? 'Đang tải' : 'Thêm ảnh'}
                    </span>
                  </button>
                )}
              </div>

              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                onChange={handleFileChange}
              />
            </div>

            {/* 6. Transparent auto-context notice */}
            <p className="flex items-start gap-1.5 text-[11px] text-slate-500 leading-relaxed bg-slate-50 rounded-xl px-3 py-2 border border-slate-200/70">
              <Info className="w-3.5 h-3.5 shrink-0 mt-0.5 text-slate-400" />
              <span>
                Hệ thống tự đính kèm thông tin trang hiện tại ({fromPath || '/feedback'}) &amp; loại
                thiết bị để Admin xử lý nhanh hơn.
              </span>
            </p>
          </div>

          {/* Sticky Footer Submit */}
          <div className="p-4 pb-[max(1rem,env(safe-area-inset-bottom))] border-t border-slate-100 bg-white shrink-0">
            <button
              type="submit"
              disabled={submitting || uploading}
              data-testid="feedback-submit-btn"
              className="w-full min-h-[48px] rounded-2xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-sm font-bold flex items-center justify-center gap-2 transition disabled:opacity-60"
            >
              {submitting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Send className="w-4 h-4 text-[#C9A227]" />
              )}
              <span>{submitting ? 'Đang gửi cho Admin...' : 'Gửi cho Admin PickGo'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
