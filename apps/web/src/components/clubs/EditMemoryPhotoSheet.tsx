'use client';

import { useEffect, useState } from 'react';
import { Loader2, Tag, X } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { MEMORY_EDIT_CATEGORIES } from '@/lib/social/moment-edit-helpers';
import { Button } from '@/components/ui/button';
import type { LightboxMemoryPhoto } from '@/components/clubs/memory-photo-lightbox';

export interface WritableAlbumOption {
  id: string;
  title: string;
}

export function EditMemoryPhotoSheet({
  open,
  clubId,
  photo,
  writableAlbums,
  onClose,
  onFocusTags,
  onSaved,
}: {
  open: boolean;
  clubId: string;
  photo: LightboxMemoryPhoto;
  writableAlbums: WritableAlbumOption[];
  onClose: () => void;
  onFocusTags?: () => void;
  onSaved: (patch: {
    photoId: string;
    caption: string | null;
    category: string;
    album_id: string;
    edited_at: string;
  }) => void;
}) {
  const supabase = createClient();
  const [caption, setCaption] = useState(photo.caption ?? '');
  const [category, setCategory] = useState(photo.category || 'general');
  const [albumId, setAlbumId] = useState(photo.album_id);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (!open) return;
    setCaption(photo.caption ?? '');
    setCategory(photo.category || 'general');
    setAlbumId(photo.album_id);
    setErrorMsg('');
  }, [open, photo]);

  if (!open) return null;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setErrorMsg('');
    try {
      const editedAt = new Date().toISOString();
      const nextCaption = caption.trim() || null;

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { error } = await (supabase as any)
        .from('memory_photos')
        .update({
          caption: nextCaption,
          category,
          album_id: albumId,
          edited_at: editedAt,
        })
        .eq('id', photo.id);

      if (error) {
        throw new Error(error.message);
      }

      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('pickgo:memory-photo-updated', {
            detail: {
              clubId,
              photoId: photo.id,
              caption: nextCaption,
              category,
              albumId,
              editedAt,
            },
          }),
        );
      }

      onSaved({
        photoId: photo.id,
        caption: nextCaption,
        category,
        album_id: albumId,
        edited_at: editedAt,
      });
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không thể cập nhật thông tin ảnh.');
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
      aria-label="Sửa thông tin ảnh kỷ niệm"
    >
      <form
        onSubmit={handleSave}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md bg-white text-slate-900 rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden max-h-[88vh] flex flex-col"
      >
        <div className="px-4 py-3 border-b border-slate-100 bg-[#0F3D2E] text-white flex items-center justify-between shrink-0">
          <h3 className="font-bold text-base">Sửa thông tin ảnh</h3>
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
            <label className="block text-xs font-bold text-slate-700">Chú thích ảnh</label>
            <textarea
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              rows={3}
              placeholder="Nhập chú thích cho tấm ảnh kỷ niệm..."
              className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-[16px] text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0F3D2E]/30 resize-none"
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-bold text-slate-700">Phân mục</label>
            <div className="grid grid-cols-2 gap-2">
              {MEMORY_EDIT_CATEGORIES.map((cat) => {
                const active = category === cat.value;
                return (
                  <button
                    key={cat.value}
                    type="button"
                    onClick={() => setCategory(cat.value)}
                    className={`min-h-[44px] rounded-xl border px-3 text-xs font-bold text-left transition ${
                      active
                        ? 'bg-[#0F3D2E] border-[#0F3D2E] text-white'
                        : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {cat.label}
                  </button>
                );
              })}
            </div>
          </div>

          {writableAlbums.length > 1 && (
            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-slate-700">Chuyển Album</label>
              <select
                value={albumId}
                onChange={(e) => setAlbumId(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-white px-3 text-[16px] text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0F3D2E]/30"
              >
                {writableAlbums.map((al) => (
                  <option key={al.id} value={al.id}>
                    {al.title}
                  </option>
                ))}
              </select>
            </div>
          )}

          {onFocusTags && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onFocusTags();
              }}
              className="w-full min-h-[44px] rounded-xl border border-dashed border-[#0F3D2E]/35 bg-[#ECFDF5] text-[#0F3D2E] text-xs font-bold inline-flex items-center justify-center gap-1.5 hover:bg-[#D1FAE5]"
            >
              <Tag className="w-4 h-4" /> Gắn thẻ đồng đội trong ảnh
            </button>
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
