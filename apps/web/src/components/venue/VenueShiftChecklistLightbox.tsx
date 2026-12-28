'use client';

import { CheckCircle2, X } from 'lucide-react';
import { SmartImage } from '@/components/ui/smart-image';
import { cn } from '@/lib/utils';

export interface ChecklistLightboxItem {
  stage: 'open' | 'close';
  title: string;
  is_checked: boolean;
  photo_path: string | null;
  note: string | null;
}

interface VenueShiftChecklistLightboxProps {
  open: boolean;
  staffName: string;
  items: ChecklistLightboxItem[];
  onClose: () => void;
}

export function VenueShiftChecklistLightbox({
  open,
  staffName,
  items,
  onClose,
}: VenueShiftChecklistLightboxProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/75 p-0 sm:p-4 backdrop-blur-[2px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-lg max-h-[88vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-white p-5 space-y-4 shadow-2xl pb-[calc(1.25rem+env(safe-area-inset-bottom))]"
      >
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-extrabold text-[#0F3D2E]">
              Checklist ca trực — {staffName}
            </h3>
            <p className="text-xs text-slate-500">Ảnh kiểm chứng lưu trữ bảo mật trên Cloudflare R2.</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="min-h-[44px] min-w-[44px] rounded-full hover:bg-slate-100 flex items-center justify-center"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {items.length === 0 ? (
          <p className="py-6 text-center text-xs text-slate-500">
            Ca trực này chưa có dữ liệu checklist.
          </p>
        ) : (
          <div className="space-y-3">
            {items.map((item, idx) => (
              <div
                key={`${item.stage}-${idx}`}
                className="rounded-2xl border border-slate-200 bg-slate-50 p-3 space-y-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2 min-w-0">
                    <CheckCircle2
                      className={cn(
                        'h-4 w-4 shrink-0 mt-0.5',
                        item.is_checked ? 'text-[#165B43]' : 'text-slate-300',
                      )}
                    />
                    <div className="min-w-0">
                      <span className="text-[10px] font-bold uppercase tracking-wide text-slate-500">
                        {item.stage === 'open' ? 'Mở ca' : 'Đóng ca'}
                      </span>
                      <p className="text-xs font-extrabold text-slate-900">{item.title}</p>
                      {item.note && (
                        <p className="text-[11px] text-slate-600 mt-0.5">📝 {item.note}</p>
                      )}
                    </div>
                  </div>
                </div>

                {item.photo_path && (
                  <div className="overflow-hidden rounded-xl border border-slate-200 bg-slate-900">
                    <SmartImage
                      src={item.photo_path}
                      alt={item.title}
                      className="w-full max-h-80 object-contain"
                    />
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
