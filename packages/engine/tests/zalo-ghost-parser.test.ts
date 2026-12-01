import { describe, it, expect } from 'vitest';
import { parseZaloGhostPlayers } from '../src/import/zalo-ghost-parser.js';
import type { ExistingClubPlayer } from '../src/zalo/parser.js';

const CLUB_PLAYERS: ExistingClubPlayer[] = [
  { id: 'p-1', name: 'Thương', gender: 'female' },
  { id: 'p-2', name: 'Quyết Hoàng', gender: 'male' },
  { id: 'p-3', name: 'Chiến', gender: 'male' },
];

describe('parseZaloGhostPlayers', () => {
  it('làm sạch danh sách Zalo hỗn hợp (số thứ tự, emoji, cặp, ghi chú CK, trình độ)', () => {
    const raw = `
Danh sách đánh sáng thứ 7:
---
1. Minh Vũ (Nam) (đã ck)
2) Thu Hiền - Nữ [Trung cấp]
1️⃣ Anh Tuấn - Chị Lan ✅
• Mr Hùng (Nâng cao) +1
4. Thảo Newbie ok
    `;

    const res = parseZaloGhostPlayers(raw, CLUB_PLAYERS);

    expect(res.ignoredLines.length).toBeGreaterThanOrEqual(2);
    expect(res.items.map((i) => i.displayName)).toEqual([
      'Minh Vũ',
      'Thu Hiền',
      'Anh Tuấn',
      'Chị Lan',
      'Mr Hùng',
      'Thảo',
    ]);

    expect(res.items[0].gender).toBe('male');
    expect(res.items[1].gender).toBe('female');
    expect(res.items[1].skillTier).toBe('Trung cấp');
    expect(res.items[2].gender).toBe('male');
    expect(res.items[3].gender).toBe('female');
    expect(res.items[4].gender).toBe('male');
    expect(res.items[4].skillTier).toBe('Nâng cao');
    expect(res.items[5].gender).toBeNull();
    expect(res.items[5].skillTier).toBe('Sơ cấp');
    expect(res.missingGenderCount).toBe(1);
  });

  it('khử trùng 2 lớp: trùng trong cùng đoạn dán và trùng không dấu với danh bạ CLB', () => {
    const raw = `
1. Chiến - Thuong
2. Minh Vũ (Nam)
3. minh vu (Nam)
4. Hải Đăng (Nam)
    `;

    const res = parseZaloGhostPlayers(raw, CLUB_PLAYERS);
    expect(res.items).toHaveLength(5);

    // Chiến trùng danh bạ CLB -> bỏ chọn mặc định
    const chien = res.items.find((i) => i.displayName === 'Chiến')!;
    expect(chien.existingMatches.map((m) => m.id)).toContain('p-3');
    expect(chien.selected).toBe(false);

    // "Thuong" không dấu khớp "Thương" trong CLB -> bỏ chọn mặc định
    const thuong = res.items.find((i) => i.displayName === 'Thuong')!;
    expect(thuong.existingMatches.map((m) => m.id)).toContain('p-1');
    expect(thuong.selected).toBe(false);

    // Minh Vũ lặp lần 2 trong cùng đoạn dán -> duplicateInInput = true & bỏ chọn
    const minhVus = res.items.filter((i) => i.normalizedName === 'minh vu');
    expect(minhVus).toHaveLength(2);
    expect(minhVus[0].duplicateInInput).toBe(false);
    expect(minhVus[0].selected).toBe(true);
    expect(minhVus[1].duplicateInInput).toBe(true);
    expect(minhVus[1].selected).toBe(false);

    // Hải Đăng sạch hoàn toàn -> được chọn
    const haiDang = res.items.find((i) => i.displayName === 'Hải Đăng')!;
    expect(haiDang.selected).toBe(true);
    expect(haiDang.existingMatches).toHaveLength(0);
  });

  it('hỗ trợ tùy chọn tắt splitPairs khi tên có dấu gạch ngang', () => {
    const res = parseZaloGhostPlayers('1. Lan - Anh (Nữ)', [], { splitPairs: false });
    expect(res.items).toHaveLength(1);
    expect(res.items[0].displayName).toBe('Lan - Anh');
    expect(res.items[0].gender).toBe('female');
  });
});
