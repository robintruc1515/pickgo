'use client';

import React from 'react';
import { Calendar, Sparkles, X } from 'lucide-react';
import { PickleballTitleIcon } from '@/components/prestige/PickleballTitleIcon';
import { dispatchHonorReplay } from '@/lib/honor-reveal-logic';
import {
  getRarityViLabel,
  getScopeViLabel,
  type GroupedEarnedTitle,
} from '@/lib/prestige-vi';

export interface TitleInstanceView {
  id: string;
  scopeType: 'global' | 'club';
  clubName: string | null;
  awardedAt: string | null;
  reason: string | null;
  titleKey: string;
  titleName: string;
  rarity: string;
}

interface GroupedTitleDetailSheetProps<T> {
  group: GroupedEarnedTitle<T> | null;
  extractInstance: (item: T) => TitleInstanceView;
  onClose: () => void;
}

export function GroupedTitleDetailSheet<T>({
  group,
  extractInstance,
  onClose,
}: GroupedTitleDetailSheetProps<T>) {
  if (!group) return null;

  const instances = group.items.map(extractInstance);
  const latest = instances[0];

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-t-3xl sm:rounded-3xl bg-white p-5 pb-7 sm:pb-5 space-y-4 shadow-2xl max-h-[85vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#ECFDF5] border border-[#0F3D2E]/15">
              <PickleballTitleIcon titleKey={group.titleKey} rarity={group.rarity} size={28} />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <h3 className="text-base font-bold text-[#0F172A] truncate">
                  {group.titleName}
                </h3>
                {group.count > 1 && (
                  <span className="shrink-0 rounded-full bg-[#C9A227] px-2 py-0.5 text-[11px] font-extrabold text-white">
                    ×{group.count}
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500">
                {group.primaryScopeLabel} · {getRarityViLabel(group.rarity)}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng chi tiết danh hiệu"
            className="rounded-full p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="overflow-y-auto space-y-2 pr-0.5">
          {instances.map((inst) => (
            <div
              key={inst.id}
              className="rounded-2xl border border-slate-200 bg-[#F8F9FA] p-3 space-y-1.5"
            >
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-[#0F3D2E] truncate">
                  {getScopeViLabel(inst.scopeType, inst.clubName)}
                </span>
                {inst.awardedAt && (
                  <span className="inline-flex items-center gap-1 text-[11px] text-slate-500 shrink-0">
                    <Calendar className="h-3 w-3" />
                    {new Date(inst.awardedAt).toLocaleDateString('vi-VN')}
                  </span>
                )}
              </div>
              {inst.reason && (
                <p className="text-xs text-slate-600 leading-relaxed">{inst.reason}</p>
              )}
            </div>
          ))}
        </div>

        <div className="space-y-2 pt-1">
          {latest && (
            <button
              type="button"
              onClick={() => {
                onClose();
                dispatchHonorReplay({
                  notificationId: null,
                  kind: 'title_award',
                  awardId: latest.id,
                  titleName: group.titleName,
                  rarity: group.rarity,
                  clubName: latest.clubName ?? 'PickGo Pickleball',
                  reason: latest.reason,
                  awardedAt: latest.awardedAt,
                  isReplay: true,
                });
              }}
              className="w-full min-h-[44px] rounded-xl bg-gradient-to-r from-[#FDE68A] via-[#C9A227] to-[#B48811] text-xs font-extrabold text-[#0F3D2E] flex items-center justify-center gap-1.5"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Xem lại khoảnh khắc vinh danh
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="w-full min-h-[40px] rounded-xl bg-[#0F3D2E] text-xs font-bold text-white"
          >
            Đóng
          </button>
        </div>
      </div>
    </div>
  );
}
