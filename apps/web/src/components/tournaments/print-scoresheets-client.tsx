'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Printer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

interface PrintProps {
  tournament: {
    id: string;
    name: string;
    start_date: string;
    location: string;
  };
  categories: Array<{ id: string; name: string }>;
  courts: Array<{ id: string; name: string }>;
  teams: Array<{ id: string; name: string }>;
  matches: Array<{
    id: string;
    category_id: string;
    round: number;
    match_index: number;
    team1_id: string | null;
    team2_id: string | null;
    court_id: string | null;
    scheduled_time: string | null;
    status: string;
  }>;
}

export function PrintScoresheetsClient({
  tournament,
  categories,
  courts,
  teams,
  matches,
}: PrintProps) {
  const [selectedCourtId, setSelectedCourtId] = useState<string>('all');
  const [groupByCourt, setGroupByCourt] = useState(true);

  const catMap = useMemo(() => new Map(categories.map((c) => [c.id, c.name])), [categories]);
  const courtMap = useMemo(() => new Map(courts.map((c) => [c.id, c.name])), [courts]);
  const teamMap = useMemo(() => new Map(teams.map((t) => [t.id, t.name])), [teams]);

  const printableMatches = useMemo(
    () =>
      matches
        .filter((m) => m.team1_id && m.team2_id)
        .filter((m) => selectedCourtId === 'all' || m.court_id === selectedCourtId),
    [matches, selectedCourtId],
  );

  const courtGroups = useMemo(() => {
    const groups = new Map<string, { label: string; items: typeof printableMatches }>();
    for (const m of printableMatches) {
      const key = m.court_id ?? '__unassigned__';
      const label = m.court_id ? (courtMap.get(m.court_id) ?? 'Sân chưa tên') : 'Chưa phân sân';
      const bucket = groups.get(key) ?? { label, items: [] };
      bucket.items.push(m);
      groups.set(key, bucket);
    }
    return Array.from(groups.entries()).sort((a, b) => a[1].label.localeCompare(b[1].label, 'vi'));
  }, [courtMap, printableMatches]);

  const renderCard = (m: PrintProps['matches'][number], idx: number) => (
    <div
      key={m.id}
      className="bg-white border-2 border-gray-900 rounded-lg p-4 space-y-3 break-inside-avoid text-black"
    >
      <div className="flex items-start justify-between border-b border-gray-400 pb-2 gap-2">
        <div className="min-w-0">
          <p className="text-[10px] uppercase font-bold tracking-wider text-gray-600 truncate">
            {tournament.name}
          </p>
          <p className="text-sm font-extrabold">
            {catMap.get(m.category_id) ?? 'Nội dung'} • Vòng {m.round} • Trận #{idx + 1}
          </p>
        </div>
        <div className="text-right text-xs shrink-0">
          <p className="font-extrabold">
            {m.court_id ? courtMap.get(m.court_id) : 'Sân: ____'}
          </p>
          <p className="text-gray-700 tabular-nums">
            {m.scheduled_time
              ? new Date(m.scheduled_time).toLocaleTimeString('vi-VN', {
                  hour: '2-digit',
                  minute: '2-digit',
                })
              : '__:__'}
          </p>
        </div>
      </div>

      <table className="w-full border-collapse text-xs">
        <thead>
          <tr className="bg-gray-100">
            <th className="border border-gray-500 p-2 text-left w-[48%]">Đội / VĐV</th>
            <th className="border border-gray-500 p-2 text-center w-[17%]">Set 1</th>
            <th className="border border-gray-500 p-2 text-center w-[17%]">Set 2</th>
            <th className="border border-gray-500 p-2 text-center w-[18%]">Set 3</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td className="border border-gray-500 p-2.5 font-bold text-sm">
              {teamMap.get(m.team1_id ?? '') ?? 'Đội A'}
            </td>
            <td className="border border-gray-500 p-2 h-11" />
            <td className="border border-gray-500 p-2 h-11" />
            <td className="border border-gray-500 p-2 h-11" />
          </tr>
          <tr>
            <td className="border border-gray-500 p-2.5 font-bold text-sm">
              {teamMap.get(m.team2_id ?? '') ?? 'Đội B'}
            </td>
            <td className="border border-gray-500 p-2 h-11" />
            <td className="border border-gray-500 p-2 h-11" />
            <td className="border border-gray-500 p-2 h-11" />
          </tr>
        </tbody>
      </table>

      <div className="flex items-center justify-between text-[11px] text-gray-700 pt-0.5">
        <span>Đội thắng: ______________________</span>
        <span>Giờ kết thúc: ____:____</span>
      </div>

      <div className="grid grid-cols-3 gap-3 pt-6 text-[10.5px] font-semibold text-center text-gray-700">
        <div className="border-t border-gray-500 pt-1">Đội trưởng A</div>
        <div className="border-t border-gray-500 pt-1">Đội trưởng B</div>
        <div className="border-t border-gray-500 pt-1">Trọng tài sân</div>
      </div>
    </div>
  );

  return (
    <div className="space-y-5 p-3 sm:p-4 max-w-5xl mx-auto">
      <style>{`
        @media print {
          @page { size: A4 portrait; margin: 10mm; }
          body { background: #fff !important; }
          .print-break-before { page-break-before: always; break-before: page; }
        }
      `}</style>

      {/* Toolbar (hidden when printing) */}
      <div className="print:hidden space-y-3 bg-white p-4 rounded-2xl border border-slate-200 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link
            href={`/tournaments/${tournament.id}`}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 text-xs font-bold text-[#0F3D2E] hover:bg-slate-100"
          >
            <ArrowLeft className="w-4 h-4" />
            Quay lại giải đấu
          </Link>
          <div className="flex items-center gap-3">
            <span className="text-xs font-semibold text-slate-600 tabular-nums">
              {printableMatches.length} phiếu A4
            </span>
            <Button
              onClick={() => window.print()}
              className="min-h-[44px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white font-bold"
            >
              <Printer className="w-4 h-4 mr-1.5" />
              In / Lưu PDF
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
          <button
            type="button"
            onClick={() => setSelectedCourtId('all')}
            className={cn(
              'min-h-[38px] rounded-full border px-3 text-xs font-bold',
              selectedCourtId === 'all'
                ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                : 'bg-slate-50 text-slate-700 border-slate-200',
            )}
          >
            Tất cả sân
          </button>
          {courts.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setSelectedCourtId(c.id)}
              className={cn(
                'min-h-[38px] rounded-full border px-3 text-xs font-bold',
                selectedCourtId === c.id
                  ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                  : 'bg-slate-50 text-slate-700 border-slate-200',
              )}
            >
              {c.name}
            </button>
          ))}
          <label className="ml-auto inline-flex items-center gap-1.5 text-xs font-bold text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={groupByCourt}
              onChange={(e) => setGroupByCourt(e.target.checked)}
              className="h-4 w-4 accent-[#0F3D2E]"
            />
            <span>Chia trang theo sân</span>
          </label>
        </div>
      </div>

      {printableMatches.length === 0 ? (
        <div className="p-8 text-center text-sm text-gray-500 bg-white rounded-xl border">
          Chưa có trận đấu đủ 2 đội để in phiếu điểm dự phòng.
        </div>
      ) : groupByCourt ? (
        <div className="space-y-6">
          {courtGroups.map(([key, group], gIdx) => (
            <section
              key={key}
              className={cn('space-y-3', gIdx > 0 && 'print-break-before')}
            >
              <div className="border-b-2 border-[#0F3D2E] pb-1.5 flex items-baseline justify-between">
                <h2 className="text-base font-extrabold text-[#0F3D2E] uppercase">
                  {group.label} — {tournament.name}
                </h2>
                <span className="text-xs font-bold text-slate-600 tabular-nums">
                  {group.items.length} trận
                </span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 print:grid-cols-1 gap-4">
                {group.items.map((m, idx) => renderCard(m, idx))}
              </div>
            </section>
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 print:grid-cols-1 gap-4">
          {printableMatches.map((m, idx) => renderCard(m, idx))}
        </div>
      )}
    </div>
  );
}
