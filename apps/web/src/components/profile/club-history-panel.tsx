'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { History, Loader2 } from 'lucide-react';
import { ROLE_LABELS } from '@/lib/utils';

interface ClubHistoryItem {
  id: string;
  club_id: string;
  episode: number;
  event_type?: string;
  role: string;
  joined_at: string;
  left_at: string | null;
  reason: string | null;
  clubs: {
    id: string;
    name: string;
    slug: string;
    logo_url: string | null;
  } | null;
}

interface ActiveClubItem {
  id: string;
  name: string;
  role: string;
}

export function ClubHistoryPanel({ activeClubs = [] }: { activeClubs?: ActiveClubItem[] }) {
  const [items, setItems] = useState<ClubHistoryItem[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    fetch('/api/me/club-history?limit=15')
      .then((res) => (res.ok ? res.json() : { items: [] }))
      .then((json: { items?: ClubHistoryItem[] }) => {
        if (active) setItems(json.items ?? []);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="space-y-3">
      {/* CLB đang tham gia */}
      <section className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_2px_8px_rgba(15,23,42,0.04)]">
        <div className="mb-2.5 flex items-center justify-between">
          <h3 className="text-[15px] font-extrabold text-[#0F172A]">
            CLB đang tham gia ({activeClubs.length})
          </h3>
          <Link
            href="/clubs"
            className="text-[13px] font-semibold text-[#0F3D2E] hover:underline"
          >
            Khám phá CLB
          </Link>
        </div>
        {activeClubs.length === 0 ? (
          <p className="text-[13px] text-slate-500">Bạn chưa tham gia CLB nào.</p>
        ) : (
          <div className="divide-y divide-[#F1F5F9]">
            {activeClubs.map((c) => (
              <div key={c.id} className="flex items-center justify-between gap-3 py-2">
                <Link
                  href={`/clubs/${c.id}`}
                  className="truncate text-sm font-bold text-[#0F3D2E] hover:underline"
                >
                  {c.name}
                </Link>
                <span className="shrink-0 rounded-full bg-[#ECFDF5] px-2.5 py-0.5 text-[11px] font-semibold text-[#0F3D2E]">
                  {ROLE_LABELS[c.role] ?? c.role}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Lịch sử các đợt gia nhập / rời CLB */}
      <section className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_2px_8px_rgba(15,23,42,0.04)]">
        <div className="mb-3 flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#ECFDF5] text-[#0F3D2E]">
            <History className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-[15px] font-extrabold text-[#0F172A]">Lịch sử các đợt tham gia &amp; rời CLB</h2>
            <p className="text-[13px] text-slate-500">
              Bảo toàn đầy đủ các đợt tham gia/rời CLB và thành tích đã xác minh
            </p>
          </div>
        </div>

        {loading ? (
          <div className="flex items-center py-4 text-[13px] text-slate-500">
            <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#0F3D2E]" />
            Đang tải lịch sử...
          </div>
        ) : items.length === 0 ? (
          <p className="py-2 text-[13px] text-slate-500">
            Chưa có bản ghi rời hoặc tái gia nhập CLB nào.
          </p>
        ) : (
          <div className="divide-y divide-[#F1F5F9]">
            {items.map((row) => (
              <div key={row.id} className="flex items-center justify-between gap-3 py-2.5">
                <div className="min-w-0">
                  <Link
                    href={`/clubs/${row.club_id}`}
                    className="truncate text-sm font-bold text-[#0F3D2E] hover:underline"
                  >
                    {row.clubs?.name ?? 'CLB'}
                  </Link>
                  <p className="text-[11px] text-[#64748B]">
                    Đợt #{row.episode} • Vai trò: {ROLE_LABELS[row.role] ?? row.role} •{' '}
                    {new Date(row.joined_at).toLocaleDateString('vi-VN')} →{' '}
                    {row.left_at ? new Date(row.left_at).toLocaleDateString('vi-VN') : 'Hiện tại'}
                  </p>
                </div>
                <span className="shrink-0 rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-600">
                  {row.event_type === 'rejoined'
                    ? 'Tái gia nhập'
                    : row.event_type === 'joined'
                      ? 'Gia nhập'
                      : row.left_at || row.event_type === 'left'
                        ? 'Đã rời'
                        : 'Đang hoạt động'}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
