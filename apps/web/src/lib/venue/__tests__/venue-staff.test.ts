import { describe, expect, it } from 'vitest';
import {
  buildStaffInviteZaloShareText,
  formatCashVarianceVi,
  getDefaultVenueTab,
  hasAccessPermission,
  normalizeVenueAccess,
  resolveVenueWorkspaceTabs,
  ROLE_DEFAULT_PERMISSIONS,
  type VenueAccessContext,
} from '../venue-staff';

function makeAccess(overrides: Partial<VenueAccessContext>): VenueAccessContext {
  return {
    is_venue_host_club: true,
    is_venue_staff: false,
    is_owner_or_admin: false,
    staff_id: null,
    staff_role: null,
    display_title: null,
    permissions: [],
    permissions_override: {},
    active_shift: null,
    ...overrides,
  };
}

describe('venue-staff helpers', () => {
  it('defines exact default permission matrix for the 4 roles', () => {
    expect(ROLE_DEFAULT_PERMISSIONS.venue_manager).toHaveLength(9);
    expect(ROLE_DEFAULT_PERMISSIONS.court_host).toEqual([
      'manage_courts',
      'manage_social_sessions',
      'manage_checkin',
    ]);
    expect(ROLE_DEFAULT_PERMISSIONS.cashier).toEqual([
      'manage_checkin',
      'collect_payments',
      'serve_orders',
      'manage_bookings',
    ]);
    expect(ROLE_DEFAULT_PERMISSIONS.server).toEqual(['serve_orders']);
  });

  it('resolves exact workspace tabs for each role and keeps member view clean', () => {
    const ownerTabs = resolveVenueWorkspaceTabs(
      makeAccess({ is_owner_or_admin: true }),
    ).map((t) => t.key);
    expect(ownerTabs).toEqual(['social', 'courts', 'canteen', 'revenue', 'staff', 'community']);

    const managerTabs = resolveVenueWorkspaceTabs(
      makeAccess({
        is_venue_staff: true,
        staff_role: 'venue_manager',
        permissions: [...ROLE_DEFAULT_PERMISSIONS.venue_manager],
      }),
    ).map((t) => t.key);
    expect(managerTabs).toContain('staff');
    expect(managerTabs).toContain('revenue');

    const courtHostTabs = resolveVenueWorkspaceTabs(
      makeAccess({
        is_venue_staff: true,
        staff_role: 'court_host',
        permissions: [...ROLE_DEFAULT_PERMISSIONS.court_host],
      }),
    ).map((t) => t.key);
    expect(courtHostTabs).toEqual(['social', 'courts', 'shifts', 'community']);
    expect(courtHostTabs).not.toContain('revenue');
    expect(courtHostTabs).not.toContain('staff');

    const cashierAccess = makeAccess({
      is_venue_staff: true,
      staff_role: 'cashier',
      permissions: [...ROLE_DEFAULT_PERMISSIONS.cashier],
    });
    expect(getDefaultVenueTab(cashierAccess)).toBe('checkin');
    expect(resolveVenueWorkspaceTabs(cashierAccess).map((t) => t.key)).toEqual([
      'checkin',
      'canteen',
      'bookings',
      'shifts',
    ]);

    const serverAccess = makeAccess({
      is_venue_staff: true,
      staff_role: 'server',
      permissions: [...ROLE_DEFAULT_PERMISSIONS.server],
    });
    expect(getDefaultVenueTab(serverAccess)).toBe('canteen');
    expect(resolveVenueWorkspaceTabs(serverAccess).map((t) => t.key)).toEqual([
      'canteen',
      'courts',
      'shifts',
    ]);
    expect(hasAccessPermission(serverAccess, 'collect_payments')).toBe(false);
    expect(hasAccessPermission(serverAccess, 'view_revenue_reports')).toBe(false);

    // Regular member never sees staff, shift, canteen or revenue tabs
    const memberTabs = resolveVenueWorkspaceTabs(makeAccess({})).map((t) => t.key);
    expect(memberTabs).toEqual(['social', 'courts', 'community']);
    expect(memberTabs).not.toContain('staff');
    expect(memberTabs).not.toContain('shifts');
  });

  it('respects permission overrides for server allowed to collect payments', () => {
    const serverWithCollect = normalizeVenueAccess({
      is_venue_host_club: true,
      is_venue_staff: true,
      is_owner_or_admin: false,
      staff_role: 'server',
      permissions: ['serve_orders', 'collect_payments'],
      permissions_override: { collect_payments: true },
    });
    expect(hasAccessPermission(serverWithCollect, 'serve_orders')).toBe(true);
    expect(hasAccessPermission(serverWithCollect, 'collect_payments')).toBe(true);
    expect(hasAccessPermission(serverWithCollect, 'view_revenue_reports')).toBe(false);
  });

  it('formats cash variance accurately for match, short, and over', () => {
    expect(formatCashVarianceVi(0)).toMatchObject({ label: '🟢 Khớp 0đ', tone: 'match' });
    expect(formatCashVarianceVi(-10000).tone).toBe('short');
    expect(formatCashVarianceVi(-10000).label).toContain('Thiếu');
    expect(formatCashVarianceVi(-10000).label).toContain('10.000');
    expect(formatCashVarianceVi(15000).tone).toBe('over');
    expect(formatCashVarianceVi(15000).label).toContain('Thừa +');
  });

  it('builds Vietnamese Zalo invite share text containing club name, role, and URL', () => {
    const text = buildStaffInviteZaloShareText(
      'CLB PickGo Arena',
      'server',
      'https://pickgo.live/clubs/pickgo/staff-join/abc123',
    );
    expect(text).toContain('CLB PickGo Arena');
    expect(text).toContain('Phục vụ');
    expect(text).toContain('https://pickgo.live/clubs/pickgo/staff-join/abc123');
  });
});
