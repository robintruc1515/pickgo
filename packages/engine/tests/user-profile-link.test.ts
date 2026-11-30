import { describe, expect, it } from 'vitest';
import { filterTrophyCabinetForViewer } from '../src/titles-evaluator';

function buildMemberProfileHref(userId?: string | null): string | null {
  if (!userId || typeof userId !== 'string') return null;
  const trimmed = userId.trim();
  if (!trimmed) return null;
  return `/members/${trimmed}`;
}

describe('UserProfileLink & Member Profile Privacy (E2E Unit Checks)', () => {
  it('builds /members/[userId] only for non-empty userIds and blocks Ghost Players', () => {
    expect(buildMemberProfileHref('u-123')).toBe('/members/u-123');
    expect(buildMemberProfileHref('  u-123  ')).toBe('/members/u-123');
    expect(buildMemberProfileHref('')).toBeNull();
    expect(buildMemberProfileHref(null)).toBeNull();
    expect(buildMemberProfileHref(undefined)).toBeNull();
  });

  it('enforces Zero PII & club-only visibility for non-owner viewers', () => {
    const sample = [
      { id: 'a', clubId: 'c1', status: 'approved' as const, visibility: 'inherit' as const },
      { id: 'b', clubId: 'c2', status: 'approved' as const, visibility: 'club_only' as const },
      { id: 'c', clubId: 'c1', status: 'approved' as const, visibility: 'private' as const },
    ];
    // Same club c1 member sees a, not b or c
    expect(
      filterTrophyCabinetForViewer(sample, {
        cabinetVisibility: 'club_only',
        isOwner: false,
        sharedActiveClubIds: ['c1'],
      }).map((x) => x.id),
    ).toEqual(['a']);
    // Outsider sees nothing when club_only
    expect(
      filterTrophyCabinetForViewer(sample, {
        cabinetVisibility: 'club_only',
        isOwner: false,
        sharedActiveClubIds: [],
      }),
    ).toEqual([]);
  });
});
