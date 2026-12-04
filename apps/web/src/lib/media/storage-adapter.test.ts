import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resolveMediaUrl } from './storage-adapter';

describe('resolveMediaUrl', () => {
  const originalR2Url = process.env.NEXT_PUBLIC_R2_PUBLIC_URL;
  const originalSupabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;

  beforeEach(() => {
    process.env.NEXT_PUBLIC_R2_PUBLIC_URL = 'https://pub-test-pickgo.r2.dev';
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://qsajuybvglbijwmvxzrj.supabase.co';
  });

  afterEach(() => {
    process.env.NEXT_PUBLIC_R2_PUBLIC_URL = originalR2Url;
    process.env.NEXT_PUBLIC_SUPABASE_URL = originalSupabaseUrl;
  });

  it('resolves r2: prefixed keys against NEXT_PUBLIC_R2_PUBLIC_URL', () => {
    expect(resolveMediaUrl('r2:club-media/club-123/1700000000-uuid.webp')).toBe(
      'https://pub-test-pickgo.r2.dev/club-media/club-123/1700000000-uuid.webp',
    );
    expect(resolveMediaUrl('r2:/public-assets/avatars/user-1.webp')).toBe(
      'https://pub-test-pickgo.r2.dev/public-assets/avatars/user-1.webp',
    );
  });

  it('returns full http/https URLs unchanged', () => {
    const supabaseFull =
      'https://qsajuybvglbijwmvxzrj.supabase.co/storage/v1/object/public/public-assets/avatars/old.jpg';
    expect(resolveMediaUrl(supabaseFull)).toBe(supabaseFull);
    expect(resolveMediaUrl('https://lh3.googleusercontent.com/a/avatar')).toBe(
      'https://lh3.googleusercontent.com/a/avatar',
    );
  });

  it('resolves legacy relative Supabase Storage paths with bucket fallback', () => {
    expect(resolveMediaUrl('avatars/user-1/avatar.webp')).toBe(
      'https://qsajuybvglbijwmvxzrj.supabase.co/storage/v1/object/public/public-assets/avatars/user-1/avatar.webp',
    );
    expect(resolveMediaUrl('club-1/photo.webp', 'club-media')).toBe(
      'https://qsajuybvglbijwmvxzrj.supabase.co/storage/v1/object/public/club-media/club-1/photo.webp',
    );
  });

  it('returns null for empty or nullish inputs', () => {
    expect(resolveMediaUrl(null)).toBeNull();
    expect(resolveMediaUrl(undefined)).toBeNull();
    expect(resolveMediaUrl('   ')).toBeNull();
  });
});
