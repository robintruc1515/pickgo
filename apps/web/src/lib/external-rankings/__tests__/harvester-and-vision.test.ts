import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { passesStrictPortraitVision, type VisionCheckResult } from '../avatar-discovery';

const REPO_ROOT = path.resolve(__dirname, '../../../../../..');

describe('passesStrictPortraitVision', () => {
  const validPortrait: VisionCheckResult = {
    is_real_human_photo: true,
    is_illustration_or_cartoon: false,
    is_text_banner_or_logo: false,
    has_clear_human_face: true,
    confidence: 0.85,
  };

  it('accepts genuine athlete portraits with confidence >= 0.75', () => {
    expect(passesStrictPortraitVision(validPortrait)).toBe(true);
    expect(passesStrictPortraitVision({ ...validPortrait, confidence: 0.75 })).toBe(true);
  });

  it('rejects cartoons, illustrations, text banners, missing face, low confidence, or null', () => {
    expect(passesStrictPortraitVision(null)).toBe(false);
    expect(
      passesStrictPortraitVision({ ...validPortrait, is_illustration_or_cartoon: true }),
    ).toBe(false);
    expect(passesStrictPortraitVision({ ...validPortrait, is_text_banner_or_logo: true })).toBe(
      false,
    );
    expect(passesStrictPortraitVision({ ...validPortrait, is_real_human_photo: false })).toBe(
      false,
    );
    expect(passesStrictPortraitVision({ ...validPortrait, has_clear_human_face: false })).toBe(
      false,
    );
    expect(passesStrictPortraitVision({ ...validPortrait, confidence: 0.74 })).toBe(false);
  });
});

describe('Admin Rankings Harvester & Cleanup UI wiring', () => {
  it('renders 1-click DUPR extractor tab & Console snippet in admin-external-rankings-panel', () => {
    const src = fs.readFileSync(
      path.join(REPO_ROOT, 'apps/web/src/components/admin/admin-external-rankings-panel.tsx'),
      'utf8',
    );
    expect(src).toContain('⚡ Hút tự động từ DUPR (1 chạm)');
    expect(src).toContain('dashboard.dupr.com');
    expect(src).toContain('📋 Dán kết quả JSON/CSV &amp; Công bố');
    expect(src).toContain('/api/cron/sync-external-rankings/ingest');
  });

  it('renders bad-avatar audit cleanup button in admin-pro-player-avatars-panel', () => {
    const src = fs.readFileSync(
      path.join(REPO_ROOT, 'apps/web/src/components/admin/admin-pro-player-avatars-panel.tsx'),
      'utf8',
    );
    expect(src).toContain('🧹 Quét & gỡ ảnh minh họa/banner lỗi');
    expect(src).toContain('/api/admin/rankings/avatars/audit-clean');
    expect(src).toContain('sportix_official');
  });

  it('keeps vercel.json Hobby-compliant with <= 2 daily crons', () => {
    const raw = JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, 'vercel.json'), 'utf8'),
    ) as { crons?: Array<{ path: string; schedule: string }> };
    const crons = raw.crons ?? [];
    expect(crons.length).toBeLessThanOrEqual(2);
    for (const c of crons) {
      // Every cron expression must be strictly once per day (numeric minute & hour, no */)
      const [min, hour] = c.schedule.split(/\s+/);
      expect(min).toMatch(/^\d+$/);
      expect(hour).toMatch(/^\d+$/);
    }
  });
});
