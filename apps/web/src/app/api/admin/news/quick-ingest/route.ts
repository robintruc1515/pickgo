import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { getPublicAppUrl } from '@/lib/app-url';
import { summarizeNewsWithAiEditor } from '@/lib/news-bot/ai-editor';
import {
  computeNewsDedupeHash,
  fetchUrlMetadataForQuickIngest,
} from '@/lib/news-bot/rss-fetcher';
import type { NewsRegionScope } from '@/lib/news-bot/types';
import { checkRateLimit, rateLimitExceededResponse } from '@/lib/server/rate-limit';
import { createClient } from '@/lib/supabase/server';
import { NEWS_CACHE_TAG, safeRevalidateTag } from '@/lib/cache/public-data-cache';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const VALID_REGIONS = new Set<NewsRegionScope>(['danang', 'vietnam', 'international']);

export async function POST(request: Request) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ ok: false, error: 'Chưa đăng nhập.' }, { status: 401 });
    }

    const { data: isAdmin } = await (
      supabase as unknown as {
        rpc: (fn: string) => Promise<{ data: unknown }>;
      }
    ).rpc('is_platform_admin');

    if (isAdmin !== true) {
      return NextResponse.json(
        { ok: false, error: 'Chỉ Super Admin mới có quyền đăng nhanh bản tin.' },
        { status: 403 },
      );
    }

    const rl = checkRateLimit(`admin-quick-ingest:${user.id}`, 30, 60_000);
    if (!rl.allowed) {
      return rateLimitExceededResponse(rl.retryAfterSec);
    }

    const body = (await request.json().catch(() => null)) as {
      raw_url?: string;
      raw_text?: string;
      region_scope?: string;
      is_breaking?: boolean;
      source_name?: string;
    } | null;

    if (!body) {
      return NextResponse.json({ ok: false, error: 'Dữ liệu gửi lên không hợp lệ.' }, { status: 400 });
    }

    const rawUrl = (body.raw_url ?? '').trim();
    const rawText = (body.raw_text ?? '').trim();
    const regionScope = (body.region_scope ?? 'danang').trim() as NewsRegionScope;
    const isBreaking = Boolean(body.is_breaking);

    if (!VALID_REGIONS.has(regionScope)) {
      return NextResponse.json({ ok: false, error: 'Khu vực không hợp lệ.' }, { status: 400 });
    }

    if (!rawUrl && !rawText) {
      return NextResponse.json(
        { ok: false, error: 'Vui lòng dán ít nhất 1 đường link hoặc đoạn nội dung thông báo giải/tin tức.' },
        { status: 400 },
      );
    }

    let sourceUrl = '';
    let sourceName = (body.source_name ?? '').trim();
    let seedTitle = '';
    let seedExcerpt = '';
    let thumbnailUrl: string | null = null;

    if (rawUrl) {
      const meta = await fetchUrlMetadataForQuickIngest(rawUrl);
      sourceUrl = meta.canonicalUrl;
      if (!sourceName) sourceName = meta.sourceName;
      seedTitle = meta.title;
      seedExcerpt = [rawText, meta.excerpt].filter(Boolean).join('\n');
      thumbnailUrl = meta.thumbnailUrl;
    } else {
      // Extract any URL embedded inside the pasted Zalo announcement if present
      const embeddedUrl = rawText.match(/https?:\/\/[^\s)>\]]+/i)?.[0] ?? '';
      const shortId = crypto.randomUUID().slice(0, 8);
      sourceUrl =
        embeddedUrl ||
        `${getPublicAppUrl()}/news?region=${regionScope}#brief-${Date.now()}-${shortId}`;
      if (!sourceName) {
        sourceName =
          regionScope === 'danang'
            ? 'Cộng đồng Pickleball Đà Nẵng'
            : regionScope === 'vietnam'
              ? 'Bản tin nhanh PickGo VN'
              : 'PickGo Quốc tế';
      }
      const firstLine =
        rawText
          .split(/\r?\n/)
          .map((l) => l.trim())
          .find((l) => l.length >= 6) ?? rawText.slice(0, 80);
      seedTitle = firstLine.replace(/^[🔥🏆📣⚡📍🎯💥🚨\s-]+/, '').trim() || firstLine;
      seedExcerpt = rawText;
    }

    const embeddedRegUrl = rawText.match(/https?:\/\/[^\s)>\]]+/i)?.[0] ?? null;
    const edited = await summarizeNewsWithAiEditor({
      rawTitle: seedTitle,
      rawExcerpt: seedExcerpt,
      sourceName,
      sourceUrl,
      defaultRegion: regionScope,
      precomputedEventMeta: embeddedRegUrl ? { registration_url: embeddedRegUrl } : undefined,
    });

    const nowIso = new Date().toISOString();
    const dedupeHash = computeNewsDedupeHash(edited.title, nowIso);

    // Ensure unique source_url if an identical URL was previously ingested and admin re-ingests with updated Zalo text
    const { data: existingUrlRow } = await (
      supabase as unknown as {
        from: (t: string) => {
          select: (c: string) => {
            eq: (col: string, val: string) => {
              maybeSingle: () => Promise<{ data: { id: string } | null }>;
            };
          };
        };
      }
    )
      .from('news_items')
      .select('id')
      .eq('source_url', sourceUrl)
      .maybeSingle();

    const finalSourceUrl = existingUrlRow
      ? `${sourceUrl}${sourceUrl.includes('#') ? '-' : '#rev-'}${Date.now().toString(36)}`
      : sourceUrl;

    const hotScore = isBreaking ? Math.max(88, edited.hot_score) : edited.hot_score;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const db = supabase as any;
    const { data: inserted, error: insErr } = await db
      .from('news_items')
      .insert({
        source_id: null,
        source_name: sourceName,
        source_url: finalSourceUrl,
        dedupe_hash: dedupeHash,
        region_scope: edited.region_scope,
        category: edited.category,
        title: edited.title,
        summary_bullets: edited.summary_bullets,
        event_meta: edited.event_meta,
        thumbnail_url: thumbnailUrl,
        hot_score: hotScore,
        is_breaking: isBreaking,
        status: 'published',
        published_at: nowIso,
      })
      .select('*')
      .single();

    if (insErr) {
      return NextResponse.json({ ok: false, error: insErr.message }, { status: 500 });
    }

    safeRevalidateTag(NEWS_CACHE_TAG);
    return NextResponse.json({
      ok: true,
      used_ai: edited.used_ai,
      item: inserted,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Lỗi xử lý tin nhanh.';
    return NextResponse.json({ ok: false, error: message }, { status: 400 });
  }
}
