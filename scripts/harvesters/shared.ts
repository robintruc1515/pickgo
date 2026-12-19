export interface HarvestedEntry {
  rank: number;
  player_name: string;
  country_code?: string;
  club_or_region?: string | null;
  score_value: number;
  profile_url?: string | null;
  avatar_url?: string | null;
  vn_province_code?: string | null;
  extra_meta?: Record<string, unknown>;
}

export interface HarvestBatch {
  source_key: string;
  category_key: string;
  source_url: string;
  entries: HarvestedEntry[];
  note?: string;
  allow_shrink_override?: boolean;
  mirror_official_avatars?: boolean;
}

export interface IngestSummary {
  source_key: string;
  category_key: string;
  harvested: number;
  status: 'ingested' | 'dry_run' | 'skipped' | 'failed';
  detail?: string;
}

export const BROWSER_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export function normalizeNameAscii(raw: string): string {
  return (raw || '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function getTodayVnIso(): string {
  const vnTime = new Date(Date.now() + 7 * 60 * 60 * 1000);
  return vnTime.toISOString().slice(0, 10);
}

export function isOfficialSafeHttps(url: unknown): string | null {
  if (typeof url !== 'string') return null;
  const trimmed = url.trim();
  if (!trimmed.startsWith('https://')) return null;
  if (/logo|favicon|sprite|placeholder|default-avatar|\.svg(?:\?|$)|\.gif(?:\?|$)/i.test(trimmed)) {
    return null;
  }
  try {
    new URL(trimmed);
    return trimmed;
  } catch {
    return null;
  }
}

export async function tryLaunchChromiumBrowser(): Promise<{
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  browser: any;
  close: () => Promise<void>;
} | null> {
  try {
    const pwName = 'playwright';
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const pw = (await import(pwName)) as any;
    const browser = await pw.chromium.launch({
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox'],
    });
    return {
      browser,
      close: async () => {
        await browser.close().catch(() => {});
      },
    };
  } catch {
    return null;
  }
}

export function getCliFlag(name: string): string | null {
  const prefix = `--${name}=`;
  for (const arg of process.argv.slice(2)) {
    if (arg === `--${name}`) return '1';
    if (arg.startsWith(prefix)) return arg.slice(prefix.length);
  }
  return null;
}

export async function postHarvestBatch(batch: HarvestBatch): Promise<IngestSummary> {
  const isDryRun =
    getCliFlag('dry-run') === '1' || process.env.HARVEST_DRY_RUN === '1';

  if (batch.entries.length < 3) {
    return {
      source_key: batch.source_key,
      category_key: batch.category_key,
      harvested: batch.entries.length,
      status: 'skipped',
      detail: 'Quá ít VĐV (< 3) — bỏ qua để giữ nguyên dữ liệu cũ.',
    };
  }

  if (isDryRun) {
    return {
      source_key: batch.source_key,
      category_key: batch.category_key,
      harvested: batch.entries.length,
      status: 'dry_run',
      detail: `Dry-run (${batch.entries.length} VĐV). Top 1: ${batch.entries[0]?.player_name} (${batch.entries[0]?.score_value})`,
    };
  }

  const baseUrl = (
    process.env.PICKGO_BASE_URL ||
    process.env.NEXT_PUBLIC_APP_URL ||
    'https://www.pickgo.live'
  ).replace(/\/$/, '');
  const cronSecret = (process.env.CRON_SECRET || '').trim();

  if (!cronSecret) {
    return {
      source_key: batch.source_key,
      category_key: batch.category_key,
      harvested: batch.entries.length,
      status: 'skipped',
      detail: 'Thiếu CRON_SECRET — không gửi lên endpoint ingest.',
    };
  }

  const res = await fetch(`${baseUrl}/api/cron/sync-external-rankings/ingest`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cronSecret}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      source_key: batch.source_key,
      category_key: batch.category_key,
      as_of_date: getTodayVnIso(),
      source_url: batch.source_url,
      import_strategy: 'replace',
      allow_shrink_override: Boolean(batch.allow_shrink_override),
      mirror_official_avatars: batch.mirror_official_avatars ?? false,
      note:
        batch.note ||
        `GitHub Actions Harvester (${batch.entries.length} VĐV, ${getTodayVnIso()})`,
      entries: batch.entries.slice(0, 500),
    }),
    signal: AbortSignal.timeout(55_000),
  });

  const text = await res.text();
  if (!res.ok) {
    return {
      source_key: batch.source_key,
      category_key: batch.category_key,
      harvested: batch.entries.length,
      status: 'failed',
      detail: `HTTP ${res.status}: ${text.slice(0, 220)}`,
    };
  }

  let detail = `HTTP 200 (${batch.entries.length} VĐV)`;
  try {
    const parsed = JSON.parse(text) as { entries_count?: number; mirrored_avatars?: number };
    detail = `Đã nạp ${parsed.entries_count ?? batch.entries.length} VĐV (mirror ${parsed.mirrored_avatars ?? 0} ảnh)`;
  } catch {
    // Keep fallback detail
  }

  return {
    source_key: batch.source_key,
    category_key: batch.category_key,
    harvested: batch.entries.length,
    status: 'ingested',
    detail,
  };
}

export function printSummaryTable(summaries: IngestSummary[]): void {
  console.log('\n=== TỔNG KẾT HARVESTER ===');
  for (const s of summaries) {
    const badge =
      s.status === 'ingested'
        ? '✅'
        : s.status === 'dry_run'
          ? '🧪'
          : s.status === 'skipped'
            ? '⏭️'
            : '❌';
    console.log(
      `${badge} ${s.source_key.padEnd(16)} | ${s.category_key.padEnd(14)} | ${String(s.harvested).padStart(3)} VĐV | ${s.detail || s.status}`,
    );
  }
}

export async function maybeSaveJsonOutput(batches: HarvestBatch[]): Promise<void> {
  const outPath = getCliFlag('output');
  if (!outPath) return;
  const fs = await import('node:fs/promises');
  await fs.writeFile(outPath, JSON.stringify(batches, null, 2), 'utf8');
  console.log(`💾 Đã lưu dữ liệu harvest ra: ${outPath}`);
}
