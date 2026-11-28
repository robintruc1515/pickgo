import { describe, it, expect } from 'vitest';
import { parseZaloRegistrationText } from '../src/zalo/parser.js';

describe('parseZaloRegistrationText', () => {
  it('parses numbered singles, pairs, gender hints, phone numbers and ignores headers', () => {
    const text = `
      Danh sách đăng ký giải cuối tuần:
      1. Nguyễn Văn An (Nam) 0901234567
      2) Trần Thị Bình (Nữ)
      3. Minh Tuấn + Hoàng Lan (Nữ)
      4. Đức Anh - Quốc Bảo 0912.345.678
      5. ✅ Lê Thị Mai (Nữ) & Phạm Văn Nam
      ---
      Tổng: 8 VĐV
    `;

    const existing = [
      { id: 'p-1', name: 'Nguyen Van An', gender: 'male' as const, phone: '0901234567' },
      { id: 'p-2', name: 'Trần Thị Bình', gender: 'female' as const, phone: null },
    ];

    const result = parseZaloRegistrationText(text, existing);

    expect(result.entries).toHaveLength(5);
    expect(result.singles).toHaveLength(2);
    expect(result.pairs).toHaveLength(3);
    expect(result.totalPlayers).toBe(8);
    expect(result.matchedExistingCount).toBe(2);

    expect(result.singles[0]!.players[0]!.cleanName).toBe('Nguyễn Văn An');
    expect(result.singles[0]!.players[0]!.gender).toBe('male');
    expect(result.singles[0]!.players[0]!.phone).toBe('0901234567');
    expect(result.singles[0]!.players[0]!.isDuplicateInClub).toBe(true);
    expect(result.singles[0]!.players[0]!.matchedPlayerId).toBe('p-1');

    expect(result.singles[1]!.players[0]!.gender).toBe('female');
    expect(result.singles[1]!.players[0]!.matchedPlayerId).toBe('p-2');

    expect(result.pairs[0]!.pairLabel).toBe('Minh Tuấn + Hoàng Lan');
    expect(result.pairs[1]!.players[1]!.phone).toBe('0912345678');
  });
});
