'use client';

import { useEffect, useState } from 'react';
import { Loader2, Star, Trash2, X } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { StorySticker } from '@/components/social/story-composer-modal';
import type { StoryItem } from '@/components/social/story-viewer-modal';

export function EditStorySheet({
  open,
  story,
  onClose,
  onSaved,
}: {
  open: boolean;
  story: StoryItem;
  onClose: () => void;
  onSaved: (patch: {
    caption: string | null;
    is_highlight: boolean;
    highlight_title: string | null;
    stickers: StorySticker[];
    edited_at: string;
  }) => void;
}) {
  const supabase = createClient();
  const [caption, setCaption] = useState(story.caption ?? '');
  const [isHighlight, setIsHighlight] = useState(Boolean(story.is_highlight));
  const [highlightTitle, setHighlightTitle] = useState(story.highlight_title ?? 'Khoảnh khắc');
  const [stickers, setStickers] = useState<StorySticker[]>(story.stickers ?? []);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (!open) return;
    setCaption(story.caption ?? '');
    setIsHighlight(Boolean(story.is_highlight));
    setHighlightTitle(story.highlight_title ?? 'Khoảnh khắc');
    setStickers((story.stickers ?? []).map((s) => ({ ...s })));
    setErrorMsg('');
  }, [open, story]);

  if (!open) return null;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setErrorMsg('');
    try {
      const editedAt = new Date().toISOString();
      const nextCaption = caption.trim() || null;
      const nextHighlightTitle = isHighlight ? highlightTitle.trim() || 'Khoảnh khắc' : null;
      const cleanedStickers = stickers
        .map((st) => ({
          ...st,
          label: st.label.trim(),
          sublabel: st.sublabel?.trim() || undefined,
        }))
        .filter((st) => st.label.length > 0);

      const { error } = await supabase
        .from('club_stories')
        .update({
          caption: nextCaption,
          is_highlight: isHighlight,
          highlight_title: nextHighlightTitle,
          stickers: cleanedStickers,
          edited_at: editedAt,
        })
        .eq('id', story.id);

      if (error) {
        throw new Error(error.message);
      }

      onSaved({
        caption: nextCaption,
        is_highlight: isHighlight,
        highlight_title: nextHighlightTitle,
        stickers: cleanedStickers,
        edited_at: editedAt,
      });
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không thể cập nhật tin.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[95] bg-black/70 flex items-end sm:items-center justify-center sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Chỉnh sửa tin 24h"
    >
      <form
        onSubmit={handleSave}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md bg-white text-slate-900 rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden max-h-[85vh] flex flex-col"
      >
        <div className="px-4 py-3 border-b border-slate-100 bg-[#0F3D2E] text-white flex items-center justify-between shrink-0">
          <h3 className="font-bold text-base">Chỉnh sửa tin 24h</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="min-w-[44px] min-h-[44px] rounded-full hover:bg-white/15 flex items-center justify-center"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {errorMsg && (
            <div className="rounded-xl bg-[#C81E3A]/10 border border-[#C81E3A]/30 px-3 py-2 text-xs font-semibold text-[#C81E3A]">
              {errorMsg}
            </div>
          )}

          <div className="space-y-1.5">
            <label className="block text-xs font-bold text-slate-700">Chú thích tin</label>
            <textarea
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              rows={3}
              placeholder="Thêm hoặc sửa chú thích cho tin..."
              className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-[16px] text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0F3D2E]/30 resize-none"
            />
          </div>

          <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3 space-y-2.5">
            <label className="flex items-center justify-between gap-2 min-h-[44px] cursor-pointer">
              <span className="inline-flex items-center gap-2 text-sm font-bold text-slate-800">
                <Star
                  className={`w-4 h-4 ${isHighlight ? 'text-[#C9A227] fill-[#C9A227]' : 'text-slate-400'}`}
                />
                Lưu làm Tin nổi bật (Highlight)
              </span>
              <input
                type="checkbox"
                checked={isHighlight}
                onChange={(e) => setIsHighlight(e.target.checked)}
                className="w-5 h-5 accent-[#0F3D2E] rounded"
              />
            </label>
            {isHighlight && (
              <Input
                value={highlightTitle}
                onChange={(e) => setHighlightTitle(e.target.value)}
                placeholder="Tên nhóm nổi bật (vd: Khoảnh khắc)"
                className="min-h-[44px] text-[16px] bg-white"
              />
            )}
          </div>

          {stickers.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs font-bold text-slate-700">Sticker gắn kèm</p>
              {stickers.map((st, idx) => (
                <div
                  key={st.id}
                  className="rounded-xl border border-slate-200 p-3 space-y-2 bg-white"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-[#0F3D2E] uppercase">
                      {st.type === 'tournament_invite'
                        ? 'Mời giải'
                        : st.type === 'activity_rsvp'
                          ? 'Rủ kèo'
                          : st.type === 'score_badge'
                            ? 'Tỷ số'
                            : 'Vị trí'}
                    </span>
                    <button
                      type="button"
                      onClick={() => setStickers((prev) => prev.filter((_, i) => i !== idx))}
                      aria-label="Gỡ sticker"
                      className="min-w-[36px] min-h-[36px] rounded-full hover:bg-rose-50 text-rose-500 flex items-center justify-center"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                  <Input
                    value={st.label}
                    onChange={(e) =>
                      setStickers((prev) =>
                        prev.map((item, i) =>
                          i === idx ? { ...item, label: e.target.value } : item,
                        ),
                      )
                    }
                    placeholder="Nội dung sticker"
                    className="min-h-[44px] text-[16px]"
                  />
                  {(st.type === 'tournament_invite' || st.sublabel !== undefined) && (
                    <Input
                      value={st.sublabel ?? ''}
                      onChange={(e) =>
                        setStickers((prev) =>
                          prev.map((item, i) =>
                            i === idx ? { ...item, sublabel: e.target.value } : item,
                          ),
                        )
                      }
                      placeholder="Phụ đề / nút kêu gọi (vd: Đăng ký ngay)"
                      className="min-h-[44px] text-[16px]"
                    />
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] border-t border-slate-100 flex items-center gap-2 shrink-0">
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            className="flex-1 min-h-[48px] rounded-xl font-bold"
          >
            Hủy
          </Button>
          <Button
            type="submit"
            disabled={saving}
            className="flex-[1.5] min-h-[48px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white font-bold"
          >
            {saving ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin mr-1.5" /> Đang lưu...
              </>
            ) : (
              'Lưu thay đổi'
            )}
          </Button>
        </div>
      </form>
    </div>
  );
}
