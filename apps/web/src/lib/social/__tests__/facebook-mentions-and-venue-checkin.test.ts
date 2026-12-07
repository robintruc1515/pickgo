import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  applyMentionInsertion,
  buildVenueGoogleMapsUrl,
  detectActiveMentionQuery,
  encodeMentionsInText,
  formatDistanceKmVi,
  formatVenueAreaLabel,
  parseMentionSegments,
  stripMentionTokensToPlainText,
} from '../mention-utils';

describe('Facebook-style Mentions & Regional Pickleball Venue Check-in', () => {
  describe('detectActiveMentionQuery & applyMentionInsertion', () => {
    it('detects @ mentions with Vietnamese diacritics right at the cursor position', () => {
      const text = 'Tối nay lên sân nhé @Quyết và anh em!';
      const cursorPos = 'Tối nay lên sân nhé @Quyết'.length;
      const trigger = detectActiveMentionQuery(text, cursorPos);

      expect(trigger).toEqual({
        query: 'Quyết',
        atIndex: 20,
        cursorPos,
      });

      const inserted = applyMentionInsertion(
        text,
        trigger!.atIndex,
        trigger!.cursorPos,
        'Quyết Hoàng',
      );
      expect(inserted.nextText).toBe('Tối nay lên sân nhé @Quyết Hoàng và anh em!');
    });

    it('supports multi-word Vietnamese prefixes up to 3 words and closes on punctuation', () => {
      const multiWord = 'Chúc mừng @Nguyễn Thanh Trúc';
      expect(detectActiveMentionQuery(multiWord, multiWord.length)?.query).toBe(
        'Nguyễn Thanh Trúc',
      );

      const closedPunct = 'Chúc mừng @Trúc, đánh hay quá';
      expect(detectActiveMentionQuery(closedPunct, closedPunct.length)).toBeNull();
    });
  });

  describe('encodeMentionsInText, parseMentionSegments & stripMentionTokensToPlainText', () => {
    const uidQuyetHoang = '11111111-2222-3333-4444-555555555555';
    const uidQuyet = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
    const uidTruc = '99999999-8888-7777-6666-555555555555';

    it('encodes longest display names first and excludes users deleted from text', () => {
      const raw = 'Hẹn @Quyết Hoàng tối nay giao lưu đôi nam nhé!';
      const { encodedText, activeUserIds, isMentionAll } = encodeMentionsInText(raw, [
        { user_id: uidQuyet, display_name: 'Quyết' },
        { user_id: uidQuyetHoang, display_name: 'Quyết Hoàng' },
        { user_id: uidTruc, display_name: 'Thanh Trúc' },
      ]);

      expect(encodedText).toBe(
        `Hẹn @[Quyết Hoàng](${uidQuyetHoang}) tối nay giao lưu đôi nam nhé!`,
      );
      expect(activeUserIds).toEqual([uidQuyetHoang]);
      expect(isMentionAll).toBe(false);
    });

    it('parses @[Tên Hiển Thị](user_id) into profile-linked segments and strips cleanly for Zalo share', () => {
      const stored = `Cháy sân cùng @[Quyết Hoàng](${uidQuyetHoang}) và @All tại Đà Nẵng!`;
      const segments = parseMentionSegments(stored);

      expect(segments).toEqual([
        { type: 'text', value: 'Cháy sân cùng ' },
        {
          type: 'user_mention',
          displayName: 'Quyết Hoàng',
          userId: uidQuyetHoang,
        },
        { type: 'text', value: ' và ' },
        { type: 'legacy_mention', value: '@All' },
        { type: 'text', value: ' tại Đà Nẵng!' },
      ]);

      expect(stripMentionTokensToPlainText(stored)).toBe(
        'Cháy sân cùng @Quyết Hoàng và @All tại Đà Nẵng!',
      );
    });
  });

  describe('Venue distance, area formatting & Google Maps URL', () => {
    it('formats Haversine distance in Vietnamese units', () => {
      expect(formatDistanceKmVi(null)).toBeNull();
      expect(formatDistanceKmVi(0.04)).toBe('< 100 m');
      expect(formatDistanceKmVi(0.45)).toBe('450 m');
      expect(formatDistanceKmVi(1.42)).toBe('1,4 km');
    });

    it('formats regional area label and Google Maps navigation link', () => {
      expect(formatVenueAreaLabel('Liên Chiểu', 'Đà Nẵng')).toBe('Liên Chiểu, Đà Nẵng');
      const url = buildVenueGoogleMapsUrl({
        name: 'Sân Pickleball 365 Đà Nẵng',
        address: 'Đường 2 Tháng 9, Hải Châu, Đà Nẵng',
        lat: 16.0438,
        lng: 108.2239,
      });
      expect(url).toContain('https://www.google.com/maps/search/?api=1');
      expect(url).toContain('16.0438,108.2239');
    });
  });

  describe('Migration 122 additive & zero-PII security invariants', () => {
    it('enforces RLS, zero-PII search_mentionable_users signature, and NOTIFY pgrst reload', () => {
      const migrationPath = path.resolve(
        process.cwd(),
        'supabase/migrations/20261207190000_122_facebook_mentions_and_regional_venue_checkin.sql',
      );
      const sql = fs.readFileSync(migrationPath, 'utf8');

      expect(sql).toContain('ALTER TABLE public.pickleball_venues ENABLE ROW LEVEL SECURITY;');
      expect(sql).toContain('ALTER TABLE public.club_post_user_tags ENABLE ROW LEVEL SECURITY;');
      expect(sql).toContain('CREATE OR REPLACE FUNCTION public.search_mentionable_users(');
      expect(sql).toContain('CREATE OR REPLACE FUNCTION public.search_pickleball_venues(');
      expect(sql).toContain('CREATE OR REPLACE FUNCTION public.create_pickleball_venue(');
      expect(sql).toContain('REVOKE ALL ON FUNCTION public.search_mentionable_users(TEXT, UUID, INTEGER) FROM PUBLIC, anon;');
      expect(sql).not.toMatch(/pr\.phone|pr\.email/i);
      expect(sql.trim().endsWith("NOTIFY pgrst, 'reload schema';")).toBe(true);
    });
  });
});
