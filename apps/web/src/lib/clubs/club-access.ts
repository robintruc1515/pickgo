const CLUB_UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type ClubEffectiveRole = 'owner' | 'admin' | 'member';

export const SUPER_ADMIN_SYSTEM_MODE_BADGE =
  '🛡️ Super Admin (Chế độ hệ thống — Không thuộc danh sách TV CLB)';

export const SUPER_ADMIN_BYPASS_TITLE = 'Vào mọi CLB không cần duyệt';

export const SUPER_ADMIN_BYPASS_ON_DESC =
  'Đang bật — Bạn có thể mở trực tiếp mọi CLB kể cả CLB yêu cầu duyệt thành viên (không tính vào sĩ số TV CLB).';

export const SUPER_ADMIN_BYPASS_OFF_DESC =
  'Đang tắt — Bạn đang xem các CLB dưới góc nhìn người dùng thông thường để kiểm tra luồng xin gia nhập.';

export interface ClubEntryAccessInput {
  membershipRole?: string | null;
  membershipStatus?: string | null;
  functionalRole?: string | null;
  isPlatformAdmin?: boolean | null;
  superAdminClubBypassEnabled?: boolean | null;
}

export interface ClubEntryAccessResult {
  isActualActiveMember: boolean;
  canEnterClub: boolean;
  isSystemSuperAdminMode: boolean;
  effectiveRole: ClubEffectiveRole;
  isActualClubStaff: boolean;
  isActualSocialStaff: boolean;
}

/**
 * Determine whether a string is a valid UUID (vs. a club slug).
 */
export function isClubUuid(value: string | null | undefined): boolean {
  return typeof value === 'string' && CLUB_UUID_REGEX.test(value.trim());
}

/**
 * Evaluate club access cleanly without ever granting fake `club_members` membership
 * to a Super Admin inspecting a club in System Mode.
 */
export function evaluateClubEntryAccess(
  input: ClubEntryAccessInput,
): ClubEntryAccessResult {
  const isActualActiveMember = input.membershipStatus === 'active';
  const isPlatformAdmin = Boolean(input.isPlatformAdmin);
  const isSuperAdminBypassActive =
    isPlatformAdmin && input.superAdminClubBypassEnabled !== false;
  const canEnterClub = isActualActiveMember || isSuperAdminBypassActive;
  const isSystemSuperAdminMode = isSuperAdminBypassActive && !isActualActiveMember;

  const rawRole = input.membershipRole ?? null;
  const rawFunc = input.functionalRole ?? null;

  const effectiveRole: ClubEffectiveRole =
    isActualActiveMember && (rawRole === 'owner' || rawRole === 'admin')
      ? rawRole
      : 'member';

  const isActualClubStaff =
    isActualActiveMember &&
    (rawRole === 'owner' || rawRole === 'admin' || rawRole === 'staff');

  const isActualSocialStaff =
    isActualClubStaff ||
    (isActualActiveMember &&
      Boolean(
        rawFunc && ['owner', 'admin', 'organizer', 'moderator'].includes(rawFunc),
      ));

  return {
    isActualActiveMember,
    canEnterClub,
    isSystemSuperAdminMode,
    effectiveRole,
    isActualClubStaff,
    isActualSocialStaff,
  };
}

/**
 * Filter a club member list strictly to genuine `status === 'active'` rows,
 * never synthesizing or injecting a non-member Super Admin viewing in System Mode.
 */
export function filterActiveClubMembers<T extends { status?: string | null }>(
  members: readonly T[],
): T[] {
  return members.filter((m) => m.status === 'active');
}

/**
 * Count strictly `status === 'active'` club members without ever adding +1
 * for a Super Admin viewing the club in System Mode.
 */
export function countActiveClubMembers<T extends { status?: string | null }>(
  members: readonly T[],
): number {
  return filterActiveClubMembers(members).length;
}
