'use client';

import { useState } from 'react';
import Link from 'next/link';
import {
  ClipboardList,
  Download,
  FileSpreadsheet,
  Printer,
  X,
} from 'lucide-react';
import { buildUtf8BomCsv } from '@tournament-os/engine';

export interface ExportRegistrationRow {
  playerName: string;
  gender: string;
  categoryName: string;
  partnerOrTeamName: string;
  pvnaRating: string | number | null;
  pvnaStatus: string;
  paymentStatus: string;
}

export interface ExportMatchRow {
  matchCode: string;
  roundOrGroup: string;
  courtName: string;
  scheduledTime: string;
  teamA: string;
  teamB: string;
  setScores: string;
  winner: string;
  status: string;
}

function downloadCsv(filename: string, headers: string[], rows: Array<Array<unknown>>) {
  const csv = buildUtf8BomCsv(headers, rows);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function TournamentExportPrintMenu({
  tournamentId,
  tournamentSlug,
  registrations,
  matches,
}: {
  tournamentId: string;
  tournamentSlug?: string | null;
  registrations: ExportRegistrationRow[];
  matches: ExportMatchRow[];
}) {
  const [open, setOpen] = useState(false);
  const safeSlug = (tournamentSlug || tournamentId.slice(0, 8)).replace(/[^a-zA-Z0-9_-]/g, '-');

  const handleExportPlayers = () => {
    downloadCsv(
      `vdv-${safeSlug}.csv`,
      [
        'STT',
        'Tên VĐV',
        'Giới tính',
        'Nội dung',
        'Partner / Đội',
        'Điểm PVNA',
        'Trạng thái phân trình',
        'Trạng thái thanh toán',
      ],
      registrations.map((r, idx) => [
        idx + 1,
        r.playerName,
        r.gender,
        r.categoryName,
        r.partnerOrTeamName,
        r.pvnaRating ?? '',
        r.pvnaStatus,
        r.paymentStatus,
      ]),
    );
    setOpen(false);
  };

  const handleExportMatches = () => {
    downloadCsv(
      `lich-dau-${safeSlug}.csv`,
      [
        'Mã trận',
        'Vòng / Bảng',
        'Sân',
        'Giờ dự kiến',
        'Đội A',
        'Đội B',
        'Tỷ số các set',
        'Đội thắng',
        'Trạng thái',
      ],
      matches.map((m) => [
        m.matchCode,
        m.roundOrGroup,
        m.courtName,
        m.scheduledTime,
        m.teamA,
        m.teamB,
        m.setScores,
        m.winner,
        m.status,
      ]),
    );
    setOpen(false);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        data-testid="tournament-export-print-btn"
        className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-[#C9A227]/50 bg-[#FFFDF7] px-3 text-xs font-extrabold text-[#0F3D2E] hover:bg-amber-50 transition shrink-0"
      >
        <Download className="h-3.5 w-3.5 text-[#C9A227]" />
        <span>Xuất &amp; In</span>
      </button>

      {open && (
        <div
          className="fixed inset-0 z-[95] flex items-end sm:items-center justify-center bg-slate-950/60 p-0 sm:p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-label="Xuất Excel và In phiếu giải đấu"
        >
          <div className="w-full max-w-sm rounded-t-3xl sm:rounded-3xl bg-white shadow-2xl overflow-hidden pb-[max(1rem,env(safe-area-inset-bottom))]">
            <div className="flex items-center justify-between border-b border-slate-100 bg-[#0F3D2E] px-4 py-3 text-white">
              <div className="font-extrabold text-sm">📥 Xuất Excel &amp; In Phiếu A4</div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Đóng"
                className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-white/10 hover:bg-white/20"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-4 space-y-2.5">
              <button
                type="button"
                onClick={handleExportPlayers}
                className="flex min-h-[56px] w-full items-center gap-3 rounded-2xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-left hover:bg-emerald-50 hover:border-emerald-200 transition"
              >
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#0F3D2E] text-[#C9A227]">
                  <FileSpreadsheet className="h-5 w-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-extrabold text-[#0F172A]">
                    Xuất Excel Danh sách VĐV (.csv)
                  </p>
                  <p className="text-[11px] text-slate-500 tabular-nums">
                    {registrations.length} dòng • Chuẩn UTF-8 tiếng Việt (Zero PII)
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={handleExportMatches}
                className="flex min-h-[56px] w-full items-center gap-3 rounded-2xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-left hover:bg-emerald-50 hover:border-emerald-200 transition"
              >
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#165B43] text-white">
                  <ClipboardList className="h-5 w-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-extrabold text-[#0F172A]">
                    Xuất Excel Lịch đấu &amp; Kết quả (.csv)
                  </p>
                  <p className="text-[11px] text-slate-500 tabular-nums">
                    {matches.length} trận • Đầy đủ sân, giờ, tỷ số set
                  </p>
                </div>
              </button>

              <Link
                href={`/tournaments/${tournamentId}/print`}
                onClick={() => setOpen(false)}
                className="flex min-h-[56px] w-full items-center gap-3 rounded-2xl border border-[#C9A227]/45 bg-[#FFFDF7] px-3.5 py-2.5 text-left hover:bg-amber-50 transition"
              >
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#C9A227] text-[#0F3D2E]">
                  <Printer className="h-5 w-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-extrabold text-[#0F3D2E]">
                    In Phiếu Ghi Điểm Dự Phòng A4
                  </p>
                  <p className="text-[11px] text-slate-600">
                    Chia theo từng sân • Phòng mất 4G ngoài sân
                  </p>
                </div>
              </Link>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
