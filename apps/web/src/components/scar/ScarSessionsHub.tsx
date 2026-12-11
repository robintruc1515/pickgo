'use client';

import Link from 'next/link';
import { CalendarClock, ChevronRight, MapPin, Plus, ShieldCheck, Swords, Users } from 'lucide-react';
import { UnifiedPageHeader } from '@/components/ui/unified-page-header';
import { SparseStateActionCard } from '@/components/ui/sparse-state-action-card';
import { isScarRotationPairingMode } from '@tournament-os/engine';
import type { ScarSessionStatus } from '@/lib/scar/types';

export interface ScarSessionListCardItem {
  id: string;
  club_id: string | null;
  club_name: string | null;
  invite_code: string;
  title: string;
  location: string | null;
  scheduled_at: string;
  status: ScarSessionStatus;
  total_cost_vnd: number;
  pairing_mode?: string | null;
  participant_count: number;
  matches_count: number;
  my_scars: number | null;
}

const STATUS_BADGE: Record<ScarSessionStatus, { label: string; cls: string }> = {
  inviting: { label: 'Đang gom kèo', cls: 'bg-amber-50 text-[#B45309] border-amber-200' },
  in_progress: { label: 'Đang lên sân', cls: 'bg-[#ECFDF5] text-[#0F3D2E] border-emerald-200' },
  settling: { label: 'Đang chia sân', cls: 'bg-red-50 text-[#C81E3A] border-red-200' },
  completed: { label: 'Đã chốt sổ', cls: 'bg-slate-100 text-slate-700 border-slate-200' },
  cancelled: { label: 'Đã hủy', cls: 'bg-slate-100 text-slate-400 border-slate-200' },
};

export function ScarSessionsHub({
  sessions,
  clubId = null,
  clubName = null,
}: {
  sessions: ScarSessionListCardItem[];
  clubId?: string | null;
  clubName?: string | null;
}) {
  const createHref = clubId ? `/scar-sessions/new?clubId=${clubId}` : '/scar-sessions/new';

  return (
    <div className="max-w-3xl mx-auto space-y-4">
      <UnifiedPageHeader
        title="Gạ Kèo Kiếm Sẹo"
        subtitle={clubName ? `${clubName} • Chia chi phí sân bóng theo sẹo` : 'Giao lưu ≥ 6 người • Chia chi phí sân bóng theo trận'}
        backHref={clubId ? `/clubs/${clubId}/activities` : '/clubs'}
        action={
          <Link
            href={createHref}
            className="min-h-[44px] px-3.5 rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-xs sm:text-sm font-bold inline-flex items-center gap-1.5 shadow-xs transition"
          >
            <Plus className="w-4 h-4" />
            <span>Mở kèo</span>
          </Link>
        }
      />

      <div className="rounded-2xl border border-emerald-200/80 bg-[#ECFDF5]/70 px-3.5 py-2.5 flex items-center gap-2.5 text-xs font-medium text-[#0F3D2E]">
        <ShieldCheck className="w-4 h-4 shrink-0 text-[#0F3D2E]" />
        <span>
          <strong>Giao lưu Kiếm Sẹo — Chia chi phí sân bóng theo trận:</strong> Hoàn toàn tách biệt khỏi Giải đấu chính thức &amp; không ảnh hưởng điểm Rank/DUPR.
        </span>
      </div>

      {sessions.length === 0 ? (
        <SparseStateActionCard
          title="Chưa có buổi Gạ Kèo Kiếm Sẹo nào"
          subtitle="Tạo buổi giao lưu từ 6 người trở lên, mời bạn bè hoặc thành viên CLB, anh em tự bắt cặp ngay tại sân và chia chi phí sân bóng công bằng theo số sẹo."
          actions={[
            {
              label: '+ Gạ Kèo Kiếm Sẹo ngay',
              description: 'Mời bạn bè, thành viên CLB hoặc thêm khách vãng lai',
              href: createHref,
              icon: <Swords className="w-5 h-5 text-[#C81E3A]" />,
              accent: 'primary',
            },
          ]}
        />
      ) : (
        <div className="space-y-2.5">
          {sessions.map((s) => {
            const badge = STATUS_BADGE[s.status] ?? STATUS_BADGE.inviting;
            const dateText = new Date(s.scheduled_at).toLocaleString('vi-VN', {
              day: '2-digit',
              month: '2-digit',
              hour: '2-digit',
              minute: '2-digit',
            });
            return (
              <Link
                key={s.id}
                href={`/scar-sessions/${s.id}`}
                className="block rounded-2xl border border-slate-200/80 bg-white p-4 shadow-xs hover:border-[#0F3D2E]/40 active:scale-[0.99] transition"
              >
                <div className="flex items-start justify-between gap-2.5">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${badge.cls}`}
                      >
                        {badge.label}
                      </span>
                      {isScarRotationPairingMode(s.pairing_mode) && (
                        <span className="inline-flex items-center rounded-full bg-[#ECFDF5] border border-[#0F3D2E]/25 px-2.5 py-0.5 text-[11px] font-bold text-[#0F3D2E]">
                          🔄 Xoay vòng {s.participant_count} VĐV
                        </span>
                      )}
                      {s.club_name && (
                        <span className="inline-flex items-center rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">
                          {s.club_name}
                        </span>
                      )}
                    </div>
                    <h2 className="text-base font-extrabold text-[#0F172A] truncate">
                      {s.title}
                    </h2>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                      <span className="inline-flex items-center gap-1">
                        <CalendarClock className="w-3.5 h-3.5" />
                        {dateText}
                      </span>
                      {s.location && (
                        <span className="inline-flex items-center gap-1 truncate">
                          <MapPin className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">{s.location}</span>
                        </span>
                      )}
                    </div>
                  </div>
                  <ChevronRight className="w-5 h-5 text-slate-400 shrink-0 mt-1" />
                </div>

                <div className="mt-3 pt-2.5 border-t border-slate-100 flex items-center justify-between text-xs">
                  <div className="flex items-center gap-3 text-slate-600 font-semibold">
                    <span className="inline-flex items-center gap-1">
                      <Users className="w-3.5 h-3.5 text-[#0F3D2E]" />
                      {s.participant_count} người
                    </span>
                    <span>• {s.matches_count} trận</span>
                  </div>
                  {s.my_scars !== null && (
                    <span
                      className={`rounded-full px-2.5 py-0.5 font-extrabold ${
                        s.my_scars === 0
                          ? 'bg-[#ECFDF5] text-[#0F3D2E]'
                          : 'bg-red-50 text-[#C81E3A]'
                      }`}
                    >
                      {s.my_scars === 0 ? '🛡️ 0 sẹo' : `🩹 ${s.my_scars} sẹo`}
                    </span>
                  )}
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
