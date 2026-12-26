import { describe, expect, it } from 'vitest';
import { buildUtf8BomCsv, sanitizeCsvCell } from '../csv-export';

describe('reports/csv-export', () => {
  it('prepends UTF-8 BOM and joins lines with CRLF for Excel Vietnamese compatibility', () => {
    const csv = buildUtf8BomCsv(
      ['STT', 'Tên VĐV', 'Ghi chú'],
      [
        [1, 'Nguyễn Minh Quân', 'Đôi nam, hạt giống #1'],
        [2, 'Trần "Linh" Anh', 'Dòng 1\nDòng 2'],
      ],
    );
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv.slice(1).split('\r\n')).toEqual([
      'STT,Tên VĐV,Ghi chú',
      '1,Nguyễn Minh Quân,"Đôi nam, hạt giống #1"',
      '2,"Trần ""Linh"" Anh","Dòng 1\nDòng 2"',
    ]);
  });

  it('neutralizes spreadsheet formula injection characters while preserving numeric values', () => {
    expect(sanitizeCsvCell('=SUM(A1:A5)')).toBe("'=SUM(A1:A5)");
    expect(sanitizeCsvCell('+cmd|calc')).toBe("'+cmd|calc");
    expect(sanitizeCsvCell('-1+1')).toBe("'-1+1");
    expect(sanitizeCsvCell('@evil')).toBe("'@evil");
    expect(sanitizeCsvCell(-12)).toBe('-12');
    expect(sanitizeCsvCell(null)).toBe('');
    expect(sanitizeCsvCell(undefined)).toBe('');
  });
});
