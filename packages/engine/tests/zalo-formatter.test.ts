import { describe, it, expect } from 'vitest';
import {
  formatZaloRegistrationPost,
  formatZaloDrawResultPost,
  formatZaloLiveCallPost,
  formatZaloRecapAndFeePost,
  formatZaloMemoryAlbumPost,
} from '../src/export/zalo-formatter.js';

describe('Zalo Post Formatters (Zero PII)', () => {
  it('formats registration post cleanly without undefined/null', () => {
    const text = formatZaloRegistrationPost({
      eventName: 'Giải Hải Vân Bay Cup',
      clubName: 'CLB Gáy Sớm',
      dateText: '08:00 Chủ nhật 30/11',
      location: 'Cụm 11 sân Hải Vân',
      formatOrFee: 'Vua Sân • 200.000đ/VĐV',
      registeredCount: 18,
      maxSlots: 22,
      registerUrl: 'https://app.pickleball.vn/register/hai-van-bay',
    });

    expect(text).toContain('GIẢI HẢI VÂN BAY CUP');
    expect(text).toContain('CLB Gáy Sớm');
    expect(text).toContain('18/22 suất');
    expect(text).toContain('https://app.pickleball.vn/register/hai-van-bay');
    expect(text).not.toContain('undefined');
    expect(text).not.toContain('null');
  });

  it('formats draw result post with fixed pair badges', () => {
    const text = formatZaloDrawResultPost({
      tournamentName: 'Giải Nội Bộ Tháng 11',
      categoryName: 'Đôi Nam Phong Trào',
      groups: [
        {
          groupName: 'Bảng A',
          teams: [
            { name: 'Minh + Hùng', isFixedPair: true },
            { name: 'Tuấn + Bảo', isFixedPair: false },
          ],
        },
      ],
      liveUrl: 'https://app.pickleball.vn/live/noi-bo-t11',
    });

    expect(text).toContain('Bảng A:');
    expect(text).toContain('Minh + Hùng [Cặp cố định]');
    expect(text).toContain('Tuấn + Bảo');
    expect(text).not.toContain('undefined');
  });

  it('includes PickGo brand signature in recap post', () => {
    const text = formatZaloRecapAndFeePost({
      title: 'Giải PickGo Cup',
      podium: [{ rank: 1, teamName: 'Minh + Hùng' }],
    });
    expect(text).toContain('— PickGo');
  });

  it('formats live call post with active courts and up-next queue', () => {
    const text = formatZaloLiveCallPost({
      tournamentName: 'Gáy Sớm × ToLo',
      liveMatches: [
        { courtName: 'Sân 1', team1: 'GS Đôi Nam 1', team2: 'ToLo Đôi Nam 1', scoreText: '9-7' },
      ],
      upNextMatches: [
        { courtName: 'Sân 2', team1: 'GS Mixed 1', team2: 'ToLo Mixed 1' },
      ],
      liveUrl: 'https://app.pickleball.vn/live/gay-som-tolo',
    });

    expect(text).toContain('ĐANG THI ĐẤU:');
    expect(text).toContain('Sân 1: GS Đôi Nam 1 vs ToLo Đôi Nam 1 (9-7)');
    expect(text).toContain('CHUẨN BỊ RA SÂN:');
    expect(text).not.toContain('undefined');
  });

  it('formats recap and gala/club fee post without PII', () => {
    const text = formatZaloRecapAndFeePost({
      title: 'Gala Giải Mùa Thu',
      podium: [
        { rank: 1, teamName: 'Đội An + Bình' },
        { rank: 2, teamName: 'Đội Chi + Dũng' },
      ],
      feeSummary: '334.000đ/người (phần dư vào Quỹ CLB)',
      unpaidMembers: [{ name: 'Nguyễn Văn A', amountDue: 334000 }],
      paymentUrl: 'https://app.pickleball.vn/clubs/demo',
    });

    expect(text).toContain('🥇 Hạng 1: Đội An + Bình');
    expect(text).toContain('334.000đ');
    expect(text).toContain('Nguyễn Văn A');
    expect(text).not.toContain('undefined');
    expect(text).not.toContain('null');
  });

  it('normalizes legacy .vercel.app and relative share links to https://pickgo.live', () => {
    const regText = formatZaloRegistrationPost({
      eventName: 'Pick Thách Đấu',
      dateText: '07/12/2026',
      registerUrl: 'https://pickgo-eight.vercel.app/register/pick-thach-dau',
    });
    expect(regText).toContain('https://pickgo.live/register/pick-thach-dau');
    expect(regText).not.toContain('vercel.app');

    const liveText = formatZaloDrawResultPost({
      tournamentName: 'Pick Thách Đấu',
      groups: [],
      liveUrl: '/live/pick-thach-dau',
    });
    expect(liveText).toContain('https://pickgo.live/live/pick-thach-dau');
  });

  it('formats memory album post cleanly with/without photographer, tags (>5 truncation), and zero PII', () => {
    const full = formatZaloMemoryAlbumPost({
      clubName: 'Gáy Sớm Team',
      albumTitle: 'Christmas Cup 2026',
      seasonLabel: 'Mùa 2',
      totalPhotos: 128,
      photographerName: 'Minh Photo',
      taggedNames: ['An', 'Bình', 'Chi', 'Dũng', 'Hà', 'Khang', 'Linh', 'test@example.com', '0905123456'],
      shareUrl: 'https://pickgo.live/memories/share/abc123token',
    });

    expect(full).toContain('GÁY SỚM TEAM');
    expect(full).toContain('Christmas Cup 2026 (Mùa 2)');
    expect(full).toContain('128 khoảnh khắc đẹp');
    expect(full).toContain('Nhiếp ảnh: Minh Photo');
    expect(full).toContain('Góp mặt: An, Bình, Chi, Dũng, Hà +2 người khác');
    expect(full).not.toContain('test@example.com');
    expect(full).not.toContain('0905123456');
    expect(full).toContain('không lo Zalo xóa hạn');
    expect(full).toContain('https://pickgo.live/memories/share/abc123token');
    expect(full).not.toContain('undefined');
    expect(full).not.toContain('null');

    const minimal = formatZaloMemoryAlbumPost({
      clubName: 'ToLo Club',
      albumTitle: 'Đời thường',
      totalPhotos: 12,
      shareUrl: '/memories/share/xyz789',
      photoId: 'photo-uuid-1',
    });
    expect(minimal).not.toContain('Nhiếp ảnh:');
    expect(minimal).not.toContain('Góp mặt:');
    expect(minimal).toContain('https://pickgo.live/memories/share/xyz789?photo=photo-uuid-1');
  });
});
