'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Camera, Loader2, Plus, X } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { cn } from '@/lib/utils';

interface ChecklistTemplateRow {
  id: string;
  stage: 'open' | 'close';
  title: string;
  description: string | null;
  require_photo: boolean;
  is_required: boolean;
  sort_order: number;
  is_active: boolean;
}

interface VenueShiftChecklistTemplateModalProps {
  open: boolean;
  clubId: string;
  hasVenueFeature: boolean;
  onClose: () => void;
}

export function VenueShiftChecklistTemplateModal({
  open,
  clubId,
  hasVenueFeature,
  onClose,
}: VenueShiftChecklistTemplateModalProps) {
  const supabase = useMemo(() => createClient(), []);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = supabase as any;

  const [stage, setStage] = useState<'open' | 'close'>('close');
  const [templates, setTemplates] = useState<ChecklistTemplateRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [title, setTitle] = useState('');
  const [requirePhoto, setRequirePhoto] = useState(true);
  const [isRequired, setIsRequired] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const loadTemplates = useCallback(async () => {
    setLoading(true);
    const { data } = await db
      .from('venue_shift_checklist_templates')
      .select('id, stage, title, description, require_photo, is_required, sort_order, is_active')
      .eq('club_id', clubId)
      .order('stage', { ascending: false })
      .order('sort_order', { ascending: true });
    setLoading(false);
    if (Array.isArray(data)) setTemplates(data as ChecklistTemplateRow[]);
  }, [clubId, db]);

  useEffect(() => {
    if (!open) return;
    void loadTemplates();
  }, [open, loadTemplates]);

  if (!open) return null;

  const visible = templates.filter((t) => t.stage === stage);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hasVenueFeature || !title.trim() || busy) return;
    setBusy(true);
    setNotice(null);
    const { error } = await db.rpc('upsert_venue_shift_checklist_template', {
      p_club_id: clubId,
      p_stage: stage,
      p_title: title.trim(),
      p_require_photo: requirePhoto,
      p_is_required: isRequired,
      p_sort_order: visible.length + 1,
      p_is_active: true,
    });
    setBusy(false);
    if (error) {
      setNotice(error.message);
      return;
    }
    setTitle('');
    await loadTemplates();
  };

  const handleToggle = async (t: ChecklistTemplateRow, field: 'require_photo' | 'is_required' | 'is_active') => {
    if (!hasVenueFeature) return;
    const { error } = await db.rpc('upsert_venue_shift_checklist_template', {
      p_club_id: clubId,
      p_template_id: t.id,
      p_stage: t.stage,
      p_title: t.title,
      p_require_photo: field === 'require_photo' ? !t.require_photo : t.require_photo,
      p_is_required: field === 'is_required' ? !t.is_required : t.is_required,
      p_sort_order: t.sort_order,
      p_is_active: field === 'is_active' ? !t.is_active : t.is_active,
    });
    if (error) {
      setNotice(error.message);
      return;
    }
    await loadTemplates();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/65 p-0 sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-lg max-h-[88vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-white p-5 space-y-4 shadow-2xl pb-[calc(1.25rem+env(safe-area-inset-bottom))]"
      >
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-base font-extrabold text-[#0F3D2E]">
            ⚙️ Sửa mẫu Checklist ca trực
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] rounded-full hover:bg-slate-100 flex items-center justify-center"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => setStage('open')}
            className={cn(
              'min-h-[42px] rounded-xl border text-xs font-extrabold',
              stage === 'open'
                ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                : 'bg-white text-slate-700 border-slate-200',
            )}
          >
            Checklist Mở ca
          </button>
          <button
            type="button"
            onClick={() => setStage('close')}
            className={cn(
              'min-h-[42px] rounded-xl border text-xs font-extrabold',
              stage === 'close'
                ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                : 'bg-white text-slate-700 border-slate-200',
            )}
          >
            Checklist Đóng ca
          </button>
        </div>

        {notice && (
          <p className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-[#C81E3A]">
            {notice}
          </p>
        )}

        {loading ? (
          <div className="py-6 text-center text-xs text-slate-500">
            <Loader2 className="h-5 w-5 animate-spin mx-auto text-[#0F3D2E]" />
          </div>
        ) : (
          <div className="space-y-2">
            {visible.map((t) => (
              <div
                key={t.id}
                className={cn(
                  'rounded-2xl border p-3 space-y-2',
                  t.is_active ? 'border-slate-200 bg-white' : 'border-slate-200 bg-slate-100 opacity-65',
                )}
              >
                <p className="text-xs font-extrabold text-slate-900">{t.title}</p>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    disabled={!hasVenueFeature}
                    onClick={() => void handleToggle(t, 'require_photo')}
                    className={cn(
                      'min-h-[34px] rounded-full border px-2.5 text-[10.5px] font-bold inline-flex items-center gap-1',
                      t.require_photo
                        ? 'bg-[#ECFDF5] border-[#0F3D2E] text-[#0F3D2E]'
                        : 'bg-slate-50 border-slate-200 text-slate-600',
                    )}
                  >
                    <Camera className="h-3 w-3" />
                    <span>{t.require_photo ? 'Bắt buộc ảnh' : 'Không cần ảnh'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={!hasVenueFeature}
                    onClick={() => void handleToggle(t, 'is_required')}
                    className={cn(
                      'min-h-[34px] rounded-full border px-2.5 text-[10.5px] font-bold',
                      t.is_required
                        ? 'bg-amber-50 border-amber-300 text-amber-900'
                        : 'bg-slate-50 border-slate-200 text-slate-600',
                    )}
                  >
                    {t.is_required ? 'Bắt buộc' : 'Tùy chọn'}
                  </button>
                  <button
                    type="button"
                    disabled={!hasVenueFeature}
                    onClick={() => void handleToggle(t, 'is_active')}
                    className="min-h-[34px] rounded-full border border-slate-200 bg-white px-2.5 text-[10.5px] font-bold text-slate-600"
                  >
                    {t.is_active ? 'Đang bật (Ẩn)' : 'Đã ẩn (Bật lại)'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {hasVenueFeature && (
          <form onSubmit={handleAdd} className="rounded-2xl border border-emerald-200 bg-[#ECFDF5]/60 p-3 space-y-2.5">
            <p className="text-xs font-extrabold text-[#0F3D2E]">
              + Thêm mục {stage === 'open' ? 'Mở ca' : 'Đóng ca'} mới
            </p>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="VD: Đã rút điện máy bắn bóng"
              className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-base"
            />
            <div className="flex flex-wrap items-center gap-3 text-xs font-bold text-slate-700">
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={requirePhoto}
                  onChange={(e) => setRequirePhoto(e.target.checked)}
                  className="h-4 w-4 accent-[#0F3D2E]"
                />
                <span>Bắt buộc chụp ảnh</span>
              </label>
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={isRequired}
                  onChange={(e) => setIsRequired(e.target.checked)}
                  className="h-4 w-4 accent-[#0F3D2E]"
                />
                <span>Mục bắt buộc</span>
              </label>
            </div>
            <button
              type="submit"
              disabled={busy}
              className="w-full min-h-[44px] rounded-xl bg-[#0F3D2E] text-white text-xs font-black inline-flex items-center justify-center gap-1.5"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4 text-[#C9A227]" />}
              <span>Thêm vào mẫu checklist</span>
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
