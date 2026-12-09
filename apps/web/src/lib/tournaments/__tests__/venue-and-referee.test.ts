import { describe, expect, it } from 'vitest';
import {
  detectRefereeCourtAssignmentChange,
  formatVenueChangeZaloPost,
  isVenueRecentlyChanged,
  resolveRefereeVisibleCourts,
} from '../venue-and-referee';

describe('venue-and-referee helpers', () => {
  it('checks 24h window for venue change banner', () => {
    const now = Date.UTC(2026, 11, 10, 12, 0, 0);
    expect(isVenueRecentlyChanged('2026-12-10T11:30:00.000Z', now)).toBe(true);
    expect(isVenueRecentlyChanged('2026-12-09T10:00:00.000Z', now)).toBe(false);
    expect(isVenueRecentlyChanged(null, now)).toBe(false);
  });

  it('formats clean Zalo venue change announcement without PII', () => {
    const text = formatVenueChangeZaloPost({
      tournamentName: '5H Dawn Cup S2',
      previousLocation: 'Sân Ngoài Trời 5H',
      newLocation: 'Cụm Sân Mái Che Hòa Xuân',
      venueChangeNote: 'Trời mưa dời sang sân có mái che từ 08:30',
      venueMapsUrl: 'https://maps.google.com/?q=16.0,108.2',
      liveUrl: 'https://pickgo.live/live/5h-dawn-cup',
    });

    expect(text).toContain('📢 THÔNG BÁO ĐỔI ĐỊA ĐIỂM THI ĐẤU — 5H Dawn Cup S2');
    expect(text).toContain('• Địa điểm cũ: Sân Ngoài Trời 5H');
    expect(text).toContain('📍 Địa điểm mới: Cụm Sân Mái Che Hòa Xuân');
    expect(text).toContain('📝 Ghi chú BTC: Trời mưa dời sang sân có mái che từ 08:30');
    expect(text).toContain('🗺️ Chỉ đường Google Maps: https://maps.google.com/?q=16.0,108.2');
    expect(text).toContain('🏓 Xem lịch & tỷ số trực tiếp: https://pickgo.live/live/5h-dawn-cup');
  });

  it('filters referee visible courts strictly to assigned courts when assigned >= 1, and detects reassignment changes', () => {
    const courts = [
      { id: 'c1', name: 'Sân 1', is_active: true, status: 'active' },
      { id: 'c2', name: 'Sân 2', is_active: true, status: 'active' },
      { id: 'c3', name: 'Sân 3', is_active: true, status: 'active' },
    ];
    const nameMap = new Map(courts.map((c) => [c.id, c.name]));

    const multi = resolveRefereeVisibleCourts(courts, ['c1', 'c2'], []);
    expect(multi.map((c) => c.id)).toEqual(['c1', 'c2']);

    const unassigned = resolveRefereeVisibleCourts(courts, [], []);
    expect(unassigned.map((c) => c.id)).toEqual(['c1', 'c2', 'c3']);

    const moved = detectRefereeCourtAssignmentChange(['c1', 'c2'], ['c3'], nameMap);
    expect(moved.changed).toBe(true);
    expect(moved.addedIds).toEqual(['c3']);
    expect(moved.removedIds).toEqual(['c1', 'c2']);
    expect(moved.toastMessage).toBe('BTC vừa chuyển bạn sang phụ trách Sân 3');
  });
});
