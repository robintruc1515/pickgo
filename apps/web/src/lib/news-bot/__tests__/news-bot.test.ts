import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  RSS_FEED_TIMEOUT_MS,
  computeNewsDedupeHash,
  detectDaNangLocation,
  parseRssOrAtomXml,
  refineRegionScope,
  stripPublisherSuffix,
} from '../rss-fetcher';
import {
  buildFallbackNewsBrief,
  extractRuleBasedEventMeta,
  summarizeNewsWithAiEditor,
} from '../ai-editor';
import { runWithConcurrency } from '../crawler-runner';
import {
  buildNewsBotCronUrl,
  computeLastCrawlStatus,
} from '../cron-status';
import { formatNewsZaloCopyText } from '../types';

describe('PickGo News Bot — Deduplication, Da Nang Region Detection & RSS Parser', () => {
  describe('computeNewsDedupeHash & stripPublisherSuffix', () => {
    it('collapses syndicated articles across multiple Vietnamese newspapers on the same day', () => {
      const pubMorning = '2026-12-07T02:15:00.000Z';
      const pubAfternoon = '2026-12-07T10:45:00.000Z';

      const hashBaoDaNang = computeNewsDedupeHash(
        'Giải Pickleball Sông Hàn Mở Rộng 2026 khởi tranh sôi nổi - Báo Đà Nẵng',
        pubMorning,
      );
      const hashVnExpressUnaccented = computeNewsDedupeHash(
        'Giai Pickleball Song Han Mo Rong 2026 khoi tranh soi noi! - VnExpress',
        pubAfternoon,
      );

      expect(hashBaoDaNang).toHaveLength(32);
      expect(hashBaoDaNang).toBe(hashVnExpressUnaccented);

      const stripped = stripPublisherSuffix(
        'Giải Pickleball Sông Hàn Mở Rộng 2026 khởi tranh sôi nổi - Báo Đà Nẵng',
      );
      expect(stripped.cleanTitle).toBe(
        'Giải Pickleball Sông Hàn Mở Rộng 2026 khởi tranh sôi nổi',
      );
      expect(stripped.extractedPublisher).toBe('Báo Đà Nẵng');
    });

    it('produces distinct hashes for different tournaments or different publication dates', () => {
      const h1 = computeNewsDedupeHash(
        'Giải Pickleball Sông Hàn Mở Rộng 2026',
        '2026-12-07T08:00:00Z',
      );
      const h2 = computeNewsDedupeHash(
        'Giải Pickleball Sông Hàn Mở Rộng 2026',
        '2026-12-20T08:00:00Z',
      );
      const h3 = computeNewsDedupeHash(
        'Giải Pickleball Sơn Trà Cup 2026',
        '2026-12-07T08:00:00Z',
      );

      expect(h1).not.toBe(h2);
      expect(h1).not.toBe(h3);
    });
  });

  describe('detectDaNangLocation & refineRegionScope', () => {
    it('detects Da Nang city, districts, and sports complexes with or without Vietnamese accents', () => {
      expect(detectDaNangLocation('Giải giao lưu CLB tại Cụm sân Tuyên Sơn, Hải Châu')).toBe(true);
      expect(detectDaNangLocation('Mở đăng ký giải Pickleball quận Sơn Trà')).toBe(true);
      expect(detectDaNangLocation('Khai trương cụm sân mới tại Liên Chiểu và Ngũ Hành Sơn')).toBe(
        true,
      );
      expect(detectDaNangLocation('Giai Pickleball Da Nang Open 2026 tai Cam Le')).toBe(true);
      expect(detectDaNangLocation('Phong trào Pickleball tại Thanh Khê và Hòa Vang')).toBe(true);

      expect(detectDaNangLocation('Giải Pickleball Hà Nội Mở Rộng tại Cầu Giấy')).toBe(false);
      expect(detectDaNangLocation('PPA Tour Masters tại California')).toBe(false);
    });

    it('automatically promotes Vietnam news mentioning Da Nang districts to the danang stream', () => {
      expect(
        refineRegionScope('vietnam', 'Hơn 200 VĐV tranh tài tại cụm sân Tuyên Sơn, quận Hải Châu'),
      ).toBe('danang');
      expect(refineRegionScope('vietnam', 'Giải Pickleball TP.HCM mở rộng 2026')).toBe('vietnam');
      expect(refineRegionScope('international', 'Ben Johns wins PPA Tour Masters')).toBe(
        'international',
      );
    });
  });

  describe('parseRssOrAtomXml', () => {
    it('parses RSS 2.0 items, applies keyword_filter, extracts publisher/thumbnail, and upgrades Da Nang scope', () => {
      const sampleRss = `<?xml version="1.0" encoding="UTF-8"?>
        <rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/">
          <channel>
            <title>Thể thao tổng hợp</title>
            <item>
              <title><![CDATA[Khai mạc Giải Pickleball Sơn Trà Mở Rộng 2026 - Báo Đà Nẵng]]></title>
              <link>https://baodanang.vn/the-thao/pickleball-son-tra-2026</link>
              <pubDate>Mon, 07 Dec 2026 08:30:00 GMT</pubDate>
              <source url="https://baodanang.vn">Báo Đà Nẵng</source>
              <media:thumbnail url="https://cdn.baodanang.vn/images/pickleball-son-tra.jpg" />
              <description><![CDATA[<p>Giải quy tụ 128 cặp VĐV trình DUPR 3.2 - 4.0 tại quận Sơn Trà, Đà Nẵng.</p>]]></description>
            </item>
            <item>
              <title>Kết quả vòng 12 V-League bóng đá chuyên nghiệp</title>
              <link>https://baodanang.vn/the-thao/bong-da-vleague</link>
              <pubDate>Mon, 07 Dec 2026 07:00:00 GMT</pubDate>
              <description>Trận cầu tâm điểm trên sân Hòa Xuân.</description>
            </item>
          </channel>
        </rss>`;

      const parsed = parseRssOrAtomXml(sampleRss, {
        id: 'src-vn-1',
        name: 'Google News Pickleball VN',
        region_scope: 'vietnam',
        source_type: 'google_news_rss',
        keyword_filter: ['pickleball'],
        trust_level: 'auto_publish',
      });

      expect(parsed).toHaveLength(1);
      expect(parsed[0]?.rawTitle).toBe('Khai mạc Giải Pickleball Sơn Trà Mở Rộng 2026');
      expect(parsed[0]?.sourceName).toBe('Báo Đà Nẵng');
      expect(parsed[0]?.defaultRegion).toBe('danang');
      expect(parsed[0]?.thumbnailUrl).toBe('https://cdn.baodanang.vn/images/pickleball-son-tra.jpg');
      expect(parsed[0]?.rawExcerpt).toContain('DUPR 3.2 - 4.0');
      expect(parsed[0]?.rawExcerpt).not.toContain('<p>');
    });

    it('parses Atom XML feeds (e.g. YouTube / PPA Tour Atom) cleanly', () => {
      const sampleAtom = `<?xml version="1.0" encoding="utf-8"?>
        <feed xmlns="http://www.w3.org/2005/Atom">
          <title>PPA Tour Official</title>
          <entry>
            <title>PPA Tour Finals: Third Shot Drop &amp; Kitchen Dink Masterclass</title>
            <link rel="alternate" href="https://ppatour.com/news/kitchen-dink-masterclass" />
            <published>2026-12-07T06:00:00Z</published>
            <summary type="html">&lt;img src="https://ppatour.com/img/dink.webp" /&gt; Pro tips on DUPR consistency and Side-out defense.</summary>
          </entry>
        </feed>`;

      const parsed = parseRssOrAtomXml(sampleAtom, {
        id: 'src-intl-1',
        name: 'PPA Tour',
        region_scope: 'international',
        source_type: 'rss',
        keyword_filter: [],
        trust_level: 'auto_publish',
      });

      expect(parsed).toHaveLength(1);
      expect(parsed[0]?.sourceUrl).toBe('https://ppatour.com/news/kitchen-dink-masterclass');
      expect(parsed[0]?.thumbnailUrl).toBe('https://ppatour.com/img/dink.webp');
      expect(parsed[0]?.defaultRegion).toBe('international');
    });
  });

  describe('buildFallbackNewsBrief & formatNewsZaloCopyText', () => {
    it('produces a copyright-safe 3-bullet Vietnamese summary and Zalo share text', () => {
      const brief = buildFallbackNewsBrief({
        rawTitle: 'Mở đăng ký Giải Pickleball Sông Hàn Mở Rộng 2026 tại Hải Châu, Đà Nẵng',
        rawExcerpt:
          'Giải diễn ra ngày 20/12/2026 tại Cụm sân Tuyên Sơn, Hải Châu, Đà Nẵng. Lệ phí 500k/VĐV cho nội dung đôi nam nữ DUPR 3.5. Hạn chót đăng ký trước 18/12/2026.',
        sourceName: 'CLB Pickleball Đà Nẵng',
        sourceUrl: 'https://pickgo.live/news',
        defaultRegion: 'vietnam',
      });

      expect(brief.region_scope).toBe('danang');
      expect(brief.category).toBe('registration');
      expect(brief.summary_bullets).toHaveLength(3);
      expect(brief.title.length).toBeLessThanOrEqual(80);

      const zaloText = formatNewsZaloCopyText(
        {
          title: brief.title,
          summary_bullets: brief.summary_bullets,
          region_scope: brief.region_scope,
          category: brief.category,
          source_name: 'CLB Pickleball Đà Nẵng',
          source_url: 'https://pickgo.live/tournaments',
          event_meta: brief.event_meta,
          is_breaking: true,
        },
        'https://pickgo.live',
      );

      expect(zaloText).toContain('🚨 TIN NÓNG PICKLEBALL (📍 Đà Nẵng)');
      expect(zaloText).toContain('https://pickgo.live/news?region=danang');
    });
  });

  describe('Cron Automation URL, Status Summary & Bounded Concurrency', () => {
    it('builds canonical https://www.pickgo.live cron URL without 308 redirect, preview host, or localhost', () => {
      expect(
        buildNewsBotCronUrl({
          windowHostname: 'pickgo-eight.vercel.app',
          windowOrigin: 'https://pickgo-eight.vercel.app',
          envUrl: 'https://pickgo-eight.vercel.app',
        }),
      ).toBe('https://www.pickgo.live/api/cron/news-bot');

      expect(
        buildNewsBotCronUrl({
          windowHostname: 'localhost',
          windowOrigin: 'http://localhost:3000',
          envUrl: undefined,
        }),
      ).toBe('https://www.pickgo.live/api/cron/news-bot');

      expect(
        buildNewsBotCronUrl({
          windowHostname: 'pickgo.live',
          windowOrigin: 'https://pickgo.live',
        }),
      ).toBe('https://www.pickgo.live/api/cron/news-bot');

      expect(
        buildNewsBotCronUrl({
          windowHostname: 'www.pickgo.live',
          windowOrigin: 'https://www.pickgo.live',
        }),
      ).toBe('https://www.pickgo.live/api/cron/news-bot');
    });

    it('summarizes last crawl timestamp in Vietnam timezone and distinguishes success/partial/error/never', () => {
      expect(computeLastCrawlStatus([], [])).toMatchObject({
        hasRun: false,
        state: 'never',
        statusLabel: 'Chưa chạy',
      });

      const okSummary = computeLastCrawlStatus([
        {
          is_active: true,
          last_fetched_at: '2026-12-10T02:27:34.523Z',
          last_error: null,
        },
        {
          is_active: true,
          last_fetched_at: '2026-12-10T02:27:33.000Z',
          last_error: null,
        },
      ]);
      expect(okSummary).toMatchObject({
        hasRun: true,
        formattedTime: '09:27 10/12',
        state: 'success',
        statusLabel: 'Thành công',
        errorCount: 0,
      });

      const partialSummary = computeLastCrawlStatus([
        {
          is_active: true,
          last_fetched_at: '2026-12-10T02:27:34.523Z',
          last_error: null,
        },
        {
          is_active: true,
          last_fetched_at: '2026-12-10T02:27:34.000Z',
          last_error: 'HTTP 404',
        },
      ]);
      expect(partialSummary).toMatchObject({
        hasRun: true,
        state: 'partial',
        statusLabel: 'Thành công (1 nguồn lỗi)',
        errorCount: 1,
      });

      const errSummary = computeLastCrawlStatus([
        {
          is_active: true,
          last_fetched_at: '2026-12-10T02:27:34.523Z',
          last_error: 'Timeout',
        },
      ]);
      expect(errSummary).toMatchObject({
        hasRun: true,
        state: 'error',
        statusLabel: 'Lỗi',
        errorCount: 1,
      });
    });

    it('enforces 7000ms RSS feed timeout constant and isolates slow/failing workers in runWithConcurrency', async () => {
      expect(RSS_FEED_TIMEOUT_MS).toBe(7000);

      let active = 0;
      let peakActive = 0;
      const results = await runWithConcurrency([1, 2, 3, 4, 5, 6], 3, async (n) => {
        active++;
        peakActive = Math.max(peakActive, active);
        await new Promise((r) => setTimeout(r, 10));
        active--;
        if (n === 3 || n === 5) {
          throw new Error(`boom-${n}`);
        }
        return n * 10;
      });

      expect(peakActive).toBeLessThanOrEqual(3);
      expect(results).toHaveLength(6);
      expect(results[0]).toEqual({ status: 'fulfilled', value: 10 });
      expect(results[2]?.status).toBe('rejected');
      expect(results[4]?.status).toBe('rejected');
      expect(results[5]).toEqual({ status: 'fulfilled', value: 60 });
    });
  });

  describe('extractRuleBasedEventMeta regression & Gemini fallback chain', () => {
    const originalFetch = globalThis.fetch;
    const originalGeminiKey = process.env.GEMINI_API_KEY;

    afterEach(() => {
      globalThis.fetch = originalFetch;
      if (originalGeminiKey === undefined) {
        delete process.env.GEMINI_API_KEY;
      } else {
        process.env.GEMINI_API_KEY = originalGeminiKey;
      }
      vi.restoreAllMocks();
    });

    it('never parses calendar year + Vietnamese letter ("2026 Đoàn...") as fee or headline prose as venue_name', () => {
      const yearHeadline = extractRuleBasedEventMeta(
        'Đoàn Công an Nhân dân thống trị pickleball Đại hội Thể thao toàn quốc 2026 Đoàn Công an Nhân dân thắng lớn',
        'vietnam',
      );
      expect(yearHeadline.fee).toBeNull();

      const accidentHeadline = extractRuleBasedEventMeta(
        'Người phụ nữ ở Hải Phòng nhập viện sau cú ngã trên sân pickleball Người phụ nữ ở Hải Phòng nhập viện',
        'vietnam',
      );
      expect(accidentHeadline.venue_name).toBeNull();

      const realTournament = extractRuleBasedEventMeta(
        'Giải tại Cụm sân Tuyên Sơn, Hải Châu, Đà Nẵng ngày 20/12/2026, lệ phí 500k/VĐV.',
        'danang',
      );
      expect(realTournament.venue_name).toBe('Cụm sân Tuyên Sơn');
      expect(realTournament.fee).toBe('500k/VĐV');
    });

    it('sends x-goog-api-key header and falls back cleanly from Interactions API to gemini-2.5-flash:generateContent', async () => {
      process.env.GEMINI_API_KEY = 'test-secret-key-not-logged';

      const calls: Array<{ url: string; apiKeyHeader: string | null }> = [];
      globalThis.fetch = vi.fn(async (input, init) => {
        const url = String(input);
        const headers = new Headers(init?.headers);
        calls.push({ url, apiKeyHeader: headers.get('x-goog-api-key') });

        if (url.includes('/v1beta/interactions')) {
          return new Response('model not found', { status: 404 });
        }

        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        title: 'Giải Pickleball Tuyên Sơn khởi tranh tháng 12',
                        summary_bullets: [
                          'Giải quy tụ 120 VĐV phong trào tranh tài cuối tuần này.',
                          'Thi đấu tại Cụm sân Tuyên Sơn, quận Hải Châu, Đà Nẵng.',
                          'Áp dụng thể thức đôi nam nữ tính điểm DUPR hấp dẫn.',
                        ],
                        category: 'tournament',
                        region_scope: 'danang',
                        hot_score: 86,
                        event_meta: {
                          location: 'Đà Nẵng',
                          venue_name: 'Cụm sân Tuyên Sơn',
                        },
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }) as typeof fetch;

      const res = await summarizeNewsWithAiEditor({
        rawTitle: 'Giải Pickleball tại Tuyên Sơn',
        rawExcerpt: 'Hơn 120 VĐV tranh tài tại Hải Châu.',
        sourceName: 'PickGo',
        defaultRegion: 'vietnam',
      });

      expect(calls).toHaveLength(2);
      expect(calls[0]?.url).toBe('https://generativelanguage.googleapis.com/v1beta/interactions');
      expect(calls[0]?.apiKeyHeader).toBe('test-secret-key-not-logged');
      expect(calls[1]?.url).toContain('/models/gemini-2.5-flash:generateContent');
      expect(calls[1]?.apiKeyHeader).toBe('test-secret-key-not-logged');
      expect(res.used_ai).toBe(true);
      expect(res.ai_error).toBeNull();
      expect(res.region_scope).toBe('danang');
      expect(res.summary_bullets).toHaveLength(3);
    });
  });
});
