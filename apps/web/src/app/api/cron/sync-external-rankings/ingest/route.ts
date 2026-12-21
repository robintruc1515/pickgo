import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  mergeRankingEntryPages,
  normalizeRankingPlayerName,
  resolveVietnamProvince,
  validateRankingSnapshotGuardrail,
  type ExternalRankingCategoryKey,
  type ExternalRankingEntryInput,
} from '@tournament-os/engine';
import {
  isSafeExternalImageUrl,
  JUNK_AVATAR_URL_PATTERN,
  mirrorProPlayerAvatarToStorage,
  slugifyProPlayerKey,
} from '@/lib/external-rankings/avatar-sync';
import type { ExternalRankingSourceRow } from '@/lib/external-rankings/types';
import { runVnInternationalIdentitySync } from '@/lib/external-rankings/identity-sync';
import { getSupabaseAdminClient } from '@/lib/server/web-push';
import { createClient } from '@/lib/supabase/server';
import { RANKINGS_CACHE_TAG, safeRevalidateTag } from '@/lib/cache/public-data-cache';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;
export const preferredRegion = 'sin1';

const VALID_CATEGORIES = new Set<ExternalRankingCategoryKey>([
  'overall_men',
  'overall_women',
  'singles_men',
  'singles_women',
  'doubles_men',
  'doubles_women',
  'mixed_doubles',
]);

const OFFICIAL_AVATAR_HOSTS = [
  'ppatour.com',
  'ppatour-asia.com',
  'majorleaguepickleball.net',
  'pickleball.com',
  'dupr.com',
  'courlo.com',
  'sportix.vn',
  'supabase.co',
];

const CORS_ALLOWED_ORIGINS = new Set([
  'https://www.pickgo.live',
  'https://pickgo.live',
  'https://dashboard.dupr.com',
]);

function buildCorsHeaders(origin: string | null): Record<string, string> {
  const allowedOrigin =
    origin && (CORS_ALLOWED_ORIGINS.has(origin) || origin.startsWith('http://localhost:'))
      ? origin
      : 'https://www.pickgo.live';
  return {
    'Access-Control-Allow-Origin': allowedOrigin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, Accept',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function isOfficialAvatarHost(rawUrl: string | null | undefined): boolean {
  if (!rawUrl || !isSafeExternalImageUrl(rawUrl) || JUNK_AVATAR_URL_PATTERN.test(rawUrl)) {
    return false;
  }
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    return OFFICIAL_AVATAR_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
  } catch {
    return false;
  }
}

function verifyBearerCronSecret(authHeader: string | null): boolean {
  const expected = (process.env.CRON_SECRET ?? '').trim();
  if (!expected || !authHeader) return false;
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  const provided = match?.[1]?.trim() ?? '';
  if (!provided) return false;
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

async function resolveAuthorizedClient(request: Request): Promise<
  | { ok: true; client: SupabaseClient; syncTrigger: 'cron' | 'manual_import' }
  | { ok: false; status: number; code: string; error: string }
> {
  const authHeader = request.headers.get('authorization');
  if (authHeader && /^Bearer\s+/i.test(authHeader)) {
    const expectedSecret = (process.env.CRON_SECRET ?? '').trim();
    if (!expectedSecret) {
      return {
        ok: false,
        status: 503,
        code: 'CRON_SECRET_NOT_CONFIGURED',
        error: 'Máy chủ chưa cấu hình biến môi trường CRON_SECRET.',
      };
    }
    if (!verifyBearerCronSecret(authHeader)) {
      return {
        ok: false,
        status: 401,
        code: 'INVALID_CRON_SECRET',
        error: 'Mã CRON_SECRET không khớp với cấu hình máy chủ.',
      };
    }
    const adminClient = getSupabaseAdminClient();
    if (!adminClient) {
      return {
        ok: false,
        status: 503,
        code: 'SERVICE_ROLE_NOT_CONFIGURED',
        error: 'Thiếu cấu hình SUPABASE_SERVICE_ROLE_KEY trên máy chủ.',
      };
    }
    return { ok: true, client: adminClient, syncTrigger: 'cron' };
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return {
      ok: false,
      status: 401,
      code: 'UNAUTHORIZED',
      error: 'Chưa xác thực CRON_SECRET hoặc phiên Super Admin.',
    };
  }

  const { data: isAdmin } = await (
    supabase as unknown as {
      rpc: (fn: string) => Promise<{ data: unknown }>;
    }
  ).rpc('is_platform_admin');

  if (isAdmin !== true) {
    return {
      ok: false,
      status: 403,
      code: 'FORBIDDEN_PLATFORM_ADMIN_ONLY',
      error: 'Chỉ Super Admin hoặc Cron Harvester mới được phép đẩy dữ liệu BXH.',
    };
  }

  return {
    ok: true,
    client: getSupabaseAdminClient() ?? (supabase as unknown as SupabaseClient),
    syncTrigger: 'manual_import',
  };
}

function getTodayVnIso(): string {
  const vnTime = new Date(Date.now() + 7 * 60 * 60 * 1000);
  return vnTime.toISOString().slice(0, 10);
}

export async function OPTIONS(request: Request) {
  return new NextResponse(null, {
    status: 204,
    headers: buildCorsHeaders(request.headers.get('origin')),
  });
}

export async function POST(request: Request) {
  const corsHeaders = buildCorsHeaders(request.headers.get('origin'));
  try {
    const auth = await resolveAuthorizedClient(request);
    if (!auth.ok) {
      return NextResponse.json(
        { ok: false, code: auth.code, error: auth.error },
        { status: auth.status, headers: corsHeaders },
      );
    }

    const body = (await request.json().catch(() => ({}))) as {
      source_key?: string;
      category_key?: string;
      as_of_date?: string;
      source_url?: string;
      import_strategy?: 'replace' | 'merge_with_current';
      allow_shrink_override?: boolean;
      mirror_official_avatars?: boolean;
      note?: string;
      entries?: Array<Record<string, unknown>>;
    };

    const sourceKey = (body.source_key ?? '').trim();
    const categoryKey = (body.category_key ?? '').trim() as ExternalRankingCategoryKey;
    const rawEntries = Array.isArray(body.entries) ? body.entries : [];

    if (!sourceKey || !VALID_CATEGORIES.has(categoryKey)) {
      return NextResponse.json(
        { ok: false, error: 'Thiếu hoặc sai source_key / category_key.' },
        { status: 400, headers: corsHeaders },
      );
    }

    if (rawEntries.length < 3) {
      return NextResponse.json(
        { ok: false, error: 'Cần tối thiểu 3 VĐV hợp lệ trong entries.' },
        { status: 400, headers: corsHeaders },
      );
    }

    const { data: sourceRow, error: sourceErr } = await auth.client
      .from('external_ranking_sources')
      .select('*')
      .eq('source_key', sourceKey)
      .maybeSingle();

    if (sourceErr || !sourceRow) {
      return NextResponse.json(
        { ok: false, error: `Không tìm thấy nguồn "${sourceKey}".` },
        { status: 404, headers: corsHeaders },
      );
    }

    const src = sourceRow as ExternalRankingSourceRow;
    const isVnScope = src.region_scope === 'vietnam';

    // Strip any potential PII fields by explicitly mapping allowed ranking columns only
    const sanitizedIncoming: Array<
      ExternalRankingEntryInput & { player_name_normalized: string; country_code: string }
    > = [];

    for (const raw of rawEntries.slice(0, 500)) {
      const rank = Number(raw.rank);
      const playerName = String(raw.player_name ?? '').trim();
      const scoreValue = Number(raw.score_value);
      if (!Number.isInteger(rank) || rank < 1 || rank > 500 || !playerName || !Number.isFinite(scoreValue)) {
        continue;
      }

      const norm = normalizeRankingPlayerName(playerName);
      if (!norm) continue;

      const country = String(raw.country_code ?? (isVnScope ? 'VN' : 'US'))
        .trim()
        .toUpperCase()
        .slice(0, 2) || (isVnScope ? 'VN' : 'US');
      const clubOrRegion = raw.club_or_region ? String(raw.club_or_region).trim().slice(0, 120) : null;
      const profileUrl = raw.profile_url && isSafeExternalImageUrl(String(raw.profile_url))
        ? String(raw.profile_url).trim()
        : null;
      const rawAvatar = raw.avatar_url ? String(raw.avatar_url).trim() : null;
      const avatarUrl = isOfficialAvatarHost(rawAvatar) ? rawAvatar : null;

      let vnProvinceCode: string | null = null;
      let vnRegionCode: 'north' | 'central' | 'south' | null = null;
      if (isVnScope) {
        const provInput = raw.vn_province_code ? String(raw.vn_province_code).trim() : null;
        const resolved =
          (provInput ? resolveVietnamProvince(provInput) : null) ??
          (clubOrRegion ? resolveVietnamProvince(clubOrRegion) : null);
        if (resolved) {
          vnProvinceCode = resolved.provinceCode;
          vnRegionCode = resolved.regionCode;
        }
      }

      sanitizedIncoming.push({
        rank,
        player_name: playerName,
        player_name_normalized: norm,
        country_code: country,
        club_or_region: clubOrRegion,
        score_value: src.metric_type === 'rating' ? Math.round(scoreValue * 1000) / 1000 : Math.round(scoreValue),
        profile_url: profileUrl,
        avatar_url: avatarUrl,
        ...(vnProvinceCode ? { vn_province_code: vnProvinceCode, vn_region_code: vnRegionCode } : {}),
        extra_meta:
          raw.extra_meta && typeof raw.extra_meta === 'object' && !Array.isArray(raw.extra_meta)
            ? (raw.extra_meta as Record<string, unknown>)
            : {},
      });
    }

    // Load current published snapshot for merge & guardrail check
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: prevSnap } = await (auth.client as any)
      .from('external_ranking_snapshots')
      .select('id, entries_count')
      .eq('source_key', sourceKey)
      .eq('category_key', categoryKey)
      .eq('status', 'published')
      .order('as_of_date', { ascending: false })
      .order('synced_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    let finalEntries = sanitizedIncoming;
    const prevCount = Number(prevSnap?.entries_count ?? 0);

    if (body.import_strategy === 'merge_with_current' && prevSnap?.id) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data: existingRows } = await (auth.client as any)
        .from('external_ranking_entries')
        .select('rank, player_name, player_name_normalized, country_code, club_or_region, score_value, profile_url, avatar_url, vn_province_code, vn_region_code, extra_meta')
        .eq('snapshot_id', prevSnap.id)
        .order('rank', { ascending: true })
        .limit(500);

      finalEntries = mergeRankingEntryPages(
        Array.isArray(existingRows) ? (existingRows as ExternalRankingEntryInput[]) : [],
        sanitizedIncoming,
        500,
      );
    } else {
      finalEntries = mergeRankingEntryPages([], sanitizedIncoming, 500);
    }

    const guardrail = validateRankingSnapshotGuardrail(
      finalEntries,
      prevCount,
      src.metric_type,
      {
        targetTopN: src.target_top_n ?? 500,
        allowShrinkOverride: Boolean(body.allow_shrink_override),
      },
    );

    if (!guardrail.valid) {
      return NextResponse.json(
        {
          ok: false,
          code: 'GUARDRAIL_REJECTED',
          errors: guardrail.errors,
          warnings: guardrail.warnings,
          error: guardrail.errors[0] || 'Dữ liệu BXH chưa vượt qua kiểm tra an toàn.',
        },
        { status: 422, headers: corsHeaders },
      );
    }

    // Optional bounded official-domain avatar mirroring (never overwrites locked avatars)
    const shouldMirror = body.mirror_official_avatars !== false;
    let mirroredCount = 0;
    if (shouldMirror) {
      const mirrorCandidates = finalEntries.filter((e) => e.avatar_url && isOfficialAvatarHost(e.avatar_url)).slice(0, 12);
      if (mirrorCandidates.length > 0) {
        const norms = mirrorCandidates.map((c) => c.player_name_normalized);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { data: existingPros } = await (auth.client as any)
          .from('external_pro_players')
          .select('name_normalized, avatar_locked, avatar_url')
          .in('name_normalized', norms);
        const lockedSet = new Set<string>();
        const alreadyMirrored = new Map<string, string>();
        for (const p of (existingPros ?? []) as Array<{
          name_normalized: string;
          avatar_locked: boolean;
          avatar_url: string | null;
        }>) {
          if (p.avatar_locked) lockedSet.add(p.name_normalized);
          if (p.avatar_url?.includes('/external-rankings/avatars/')) {
            alreadyMirrored.set(p.name_normalized, p.avatar_url);
          }
        }

        for (const entry of mirrorCandidates) {
          if (lockedSet.has(entry.player_name_normalized)) {
            entry.avatar_url = null;
            continue;
          }
          const existingMirrored = alreadyMirrored.get(entry.player_name_normalized);
          if (existingMirrored) {
            entry.avatar_url = existingMirrored;
            continue;
          }
          const mirrored = await mirrorProPlayerAvatarToStorage(
            auth.client,
            entry.avatar_url!,
            slugifyProPlayerKey(entry.player_name_normalized),
          );
          if (mirrored.ok && mirrored.publicUrl) {
            entry.avatar_url = mirrored.publicUrl;
            mirroredCount += 1;
          } else {
            entry.avatar_url = null;
          }
        }
      }
    }

    const asOfDate =
      typeof body.as_of_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.as_of_date)
        ? body.as_of_date
        : getTodayVnIso();

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: published, error: pubErr } = await (auth.client as any).rpc(
      'publish_external_ranking_snapshot',
      {
        p_source_key: sourceKey,
        p_category_key: categoryKey,
        p_as_of_date: asOfDate,
        p_source_url: body.source_url || src.source_url,
        p_entries: finalEntries,
        p_sync_trigger: auth.syncTrigger,
        p_note:
          body.note ||
          `Harvester Ingest (${finalEntries.length} VĐV, ${asOfDate})`,
      },
    );

    if (pubErr) {
      return NextResponse.json(
        { ok: false, error: pubErr.message },
        { status: 500, headers: corsHeaders },
      );
    }

    await runVnInternationalIdentitySync(auth.client).catch(() => null);
    safeRevalidateTag(RANKINGS_CACHE_TAG);
    return NextResponse.json(
      {
        ok: true,
        source_key: sourceKey,
        category_key: categoryKey,
        entries_count: finalEntries.length,
        mirrored_avatars: mirroredCount,
        warnings: guardrail.warnings,
        published,
      },
      { headers: corsHeaders },
    );
  } catch (err: unknown) {
    return NextResponse.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : 'Lỗi máy chủ khi ingest BXH.',
      },
      { status: 500, headers: corsHeaders },
    );
  }
}
