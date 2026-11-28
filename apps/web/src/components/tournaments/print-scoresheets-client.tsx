'use client';

import Link from 'next/link';
import { ArrowLeft, Printer } from 'lucide-react';
import { Button } from '@/components/ui/button';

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
  const catMap = new Map(categories.map((c) => [c.id, c.name]));
  const courtMap = new Map(courts.map((c) => [c.id, c.name]));
  const teamMap = new Map(teams.map((t) => [t.id, t.name]));

  const printableMatches = matches.filter((m) => m.team1_id && m.team2_id);

  return (
    <div className="space-y-6">
      <style>{`
        @media print {
          @page { size: A4 portrait; margin: 10mm; }
          body { background: #fff !important; }
        }
      `}</style>

      {/* Toolbar (hidden when printing) */}
      <div className="print:hidden flex items-center justify-between gap-4 bg-white p-4 rounded-xl border border-gray-200">
        <Link
          href={`/tournaments/${tournament.id}`}
          className="inline-flex items-center gap-2 text-sm text-gray-600 hover:text-gray-900"
        >
          <ArrowLeft className="w-4 h-4" />
          Quay lại giải đấu
        </Link>
        <div className="flex items-center gap-3">
          <span className="text-sm text-gray-500">
            {printableMatches.length} phiếu ghi điểm khổ A4
          </span>
          <Button onClick={() => window.print()}>
            <Printer className="w-4 h-4" />
            In phiếu điểm A4
          </Button>
        </div>
      </div>

      {printableMatches.length === 0 ? (
        <div className="p-8 text-center text-sm text-gray-500 bg-white rounded-xl border">
          Chưa có trận đấu đủ 2 đội để in phiếu điểm dự phòng.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 print:grid-cols-2 gap-4">
          {printableMatches.map((m, idx) => (
            <div
              key={m.id}
              className="bg-white border-2 border-gray-800 rounded-lg p-4 space-y-3 break-inside-avoid text-black"
            >
              <div className="flex items-start justify-between border-b border-gray-300 pb-2">
                <div>
                  <p className="text-[11px] uppercase font-bold tracking-wider text-gray-600">
                    {tournament.name}
                  </p>
                  <p className="text-sm font-bold">
                    {catMap.get(m.category_id) ?? 'Nội dung'} • Vòng {m.round} (Trận #{idx + 1})
                  </p>
                </div>
                <div className="text-right text-xs">
                  <p className="font-bold">
                    {m.court_id ? courtMap.get(m.court_id) : 'Sân: ____'}
                  </p>
                  <p className="text-gray-600">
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
                    <th className="border border-gray-400 p-1.5 text-left w-1/2">Đội / VĐV</th>
                    <th className="border border-gray-400 p-1.5 text-center">Set 1</th>
                    <th className="border border-gray-400 p-1.5 text-center">Set 2</th>
                    <th className="border border-gray-400 p-1.5 text-center">Set 3</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td className="border border-gray-400 p-2 font-semibold">
                      {teamMap.get(m.team1_id ?? '') ?? 'Đội 1'}
                    </td>
                    <td className="border border-gray-400 p-2 h-9" />
                    <td className="border border-gray-400 p-2 h-9" />
                    <td className="border border-gray-400 p-2 h-9" />
                  </tr>
                  <tr>
                    <td className="border border-gray-400 p-2 font-semibold">
                      {teamMap.get(m.team2_id ?? '') ?? 'Đội 2'}
                    </td>
                    <td className="border border-gray-400 p-2 h-9" />
                    <td className="border border-gray-400 p-2 h-9" />
                    <td className="border border-gray-400 p-2 h-9" />
                  </tr>
                </tbody>
              </table>

              <div className="grid grid-cols-3 gap-2 pt-2 text-[11px] text-center text-gray-600">
                <div className="border-t border-gray-300 pt-1">Ký tên Đội 1</div>
                <div className="border-t border-gray-300 pt-1">Ký tên Đội 2</div>
                <div className="border-t border-gray-300 pt-1">Trọng tài sân</div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
