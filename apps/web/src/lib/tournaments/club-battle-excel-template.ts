import * as XLSX from 'xlsx';
import type { ClubBattleImportRosterPlayer } from '@tournament-os/engine';

export function buildClubBattleExcelTemplateBuffer(params: {
  teamAName: string;
  teamBName: string;
  rosterA: ReadonlyArray<ClubBattleImportRosterPlayer>;
  rosterB: ReadonlyArray<ClubBattleImportRosterPlayer>;
  courts?: ReadonlyArray<{ name: string }>;
}): Uint8Array {
  const wb = XLSX.utils.book_new();

  const aMales = params.rosterA.filter((p) => p.gender !== 'female');
  const aFemales = params.rosterA.filter((p) => p.gender === 'female');
  const bMales = params.rosterB.filter((p) => p.gender !== 'female');
  const bFemales = params.rosterB.filter((p) => p.gender === 'female');

  const c1 = params.courts?.[0]?.name || 'Sân 1';
  const c2 = params.courts?.[1]?.name || 'Sân 2';
  const c3 = params.courts?.[2]?.name || 'Sân 3';

  const sampleA_MD =
    aMales.length >= 2 ? `${aMales[0]!.name} – ${aMales[1]!.name}` : 'VĐV Nam A1 – VĐV Nam A2';
  const sampleB_MD =
    bMales.length >= 2 ? `${bMales[0]!.name} – ${bMales[1]!.name}` : 'VĐV Nam B1 – VĐV Nam B2';
  const sampleA_WD =
    aFemales.length >= 2 ? `${aFemales[0]!.name} – ${aFemales[1]!.name}` : 'VĐV Nữ A1 – VĐV Nữ A2';
  const sampleB_WD =
    bFemales.length >= 2 ? `${bFemales[0]!.name} – ${bFemales[1]!.name}` : 'VĐV Nữ B1 – VĐV Nữ B2';
  const sampleA_XD =
    aMales[0] && aFemales[0]
      ? `${aMales[0].name} – ${aFemales[0].name}`
      : 'VĐV Nam A1 – VĐV Nữ A1';
  const sampleB_XD =
    bMales[0] && bFemales[0]
      ? `${bMales[0].name} – ${bFemales[0].name}`
      : 'VĐV Nam B1 – VĐV Nữ B1';

  const scheduleRows = [
    ['STT', 'Giờ', 'Sân', 'Nội dung', `Đội A (${params.teamAName})`, `Đội B (${params.teamBName})`],
    [1, '05:30', c1, 'Đôi nam', sampleA_MD, sampleB_MD],
    [2, '05:30', c2, 'Đôi nữ', sampleA_WD, sampleB_WD],
    [3, '05:30', c3, 'Đôi nam nữ', sampleA_XD, sampleB_XD],
  ];

  const wsSchedule = XLSX.utils.aoa_to_sheet(scheduleRows);
  wsSchedule['!cols'] = [
    { wch: 6 },
    { wch: 10 },
    { wch: 12 },
    { wch: 16 },
    { wch: 28 },
    { wch: 28 },
  ];
  XLSX.utils.book_append_sheet(wb, wsSchedule, 'Lich_Thi_Dau');

  const maxRosterLen = Math.max(params.rosterA.length, params.rosterB.length, 1);
  const rosterRows: string[][] = [
    [`${params.teamAName} (CLB A)`, 'Giới tính A', `${params.teamBName} (CLB B)`, 'Giới tính B'],
  ];
  for (let i = 0; i < maxRosterLen; i++) {
    const pA = params.rosterA[i];
    const pB = params.rosterB[i];
    rosterRows.push([
      pA?.name ?? '',
      pA?.gender === 'female' ? 'Nữ' : pA ? 'Nam' : '',
      pB?.name ?? '',
      pB?.gender === 'female' ? 'Nữ' : pB ? 'Nam' : '',
    ]);
  }
  const wsRoster = XLSX.utils.aoa_to_sheet(rosterRows);
  wsRoster['!cols'] = [{ wch: 24 }, { wch: 14 }, { wch: 24 }, { wch: 14 }];
  XLSX.utils.book_append_sheet(wb, wsRoster, 'Danh_Sach_VDV');

  const rawOut = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
  return new Uint8Array(rawOut);
}

export function downloadClubBattleExcelTemplate(params: {
  teamAName: string;
  teamBName: string;
  rosterA: ReadonlyArray<ClubBattleImportRosterPlayer>;
  rosterB: ReadonlyArray<ClubBattleImportRosterPlayer>;
  courts?: ReadonlyArray<{ name: string }>;
  filename?: string;
}): void {
  const bytes = buildClubBattleExcelTemplateBuffer(params);
  const copy = new Uint8Array(bytes.length);
  copy.set(bytes);
  const blob = new Blob([copy.buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = params.filename ?? 'mau-lich-giao-luu-2-clb.xlsx';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
