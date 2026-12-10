import {
  getPublicAppUrl,
  isLocalhostHostname,
  type AppUrlOverrides,
} from '../app-url';
import type { NewsItemRow, NewsSourceRow } from './types';

export const CANONICAL_CRON_ORIGIN = 'https://www.pickgo.live';

export interface LastCrawlStatusSummary {
  hasRun: boolean;
  lastRunAt: string | null;
  formattedTime: string | null;
  state: 'never' | 'success' | 'partial' | 'error';
  statusLabel: string;
  errorCount: number;
  activeCount: number;
}

/**
 * Returns the direct canonical HTTPS Cron endpoint URL (`https://www.pickgo.live/api/cron/news-bot`)
 * matching Vercel's active primary domain so scheduled jobs never hit a `308` apex→www redirect.
 */
export function buildNewsBotCronUrl(overrides?: AppUrlOverrides): string {
  const publicUrl = getPublicAppUrl(overrides);
  try {
    const parsed = new URL(publicUrl);
    if (isLocalhostHostname(parsed.hostname) || parsed.protocol !== 'https:') {
      return `${CANONICAL_CRON_ORIGIN}/api/cron/news-bot`;
    }
    if (parsed.hostname.toLowerCase() === 'pickgo.live') {
      return `${CANONICAL_CRON_ORIGIN}/api/cron/news-bot`;
    }
    return `${parsed.origin}/api/cron/news-bot`;
  } catch {
    return `${CANONICAL_CRON_ORIGIN}/api/cron/news-bot`;
  }
}

/**
 * Formats an ISO timestamp into Vietnam wall-clock time (`HH:mm dd/MM`).
 */
export function formatCronTimestampVN(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';

  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    minute: '2-digit',
    day: '2-digit',
    month: '2-digit',
    hour12: false,
  }).formatToParts(date);

  const pick = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value ?? '00';

  return `${pick('hour')}:${pick('minute')} ${pick('day')}/${pick('month')}`;
}

/**
 * Summarizes the latest News Bot crawl timestamp and health across active `news_sources`
 * (falling back to latest `news_items.created_at` if no source timestamp is present).
 */
export function computeLastCrawlStatus(
  sources: ReadonlyArray<
    Pick<NewsSourceRow, 'is_active' | 'last_fetched_at' | 'last_error'>
  >,
  items: ReadonlyArray<Pick<NewsItemRow, 'created_at'>> = [],
): LastCrawlStatusSummary {
  const activeSources = sources.filter((s) => s.is_active);
  const fetchedSources = activeSources.filter((s) => Boolean(s.last_fetched_at));

  let latestMs = 0;
  let latestIso: string | null = null;

  for (const s of fetchedSources) {
    const ms = new Date(s.last_fetched_at ?? '').getTime();
    if (Number.isFinite(ms) && ms > latestMs) {
      latestMs = ms;
      latestIso = s.last_fetched_at ?? null;
    }
  }

  if (!latestIso) {
    for (const item of items) {
      const ms = new Date(item.created_at).getTime();
      if (Number.isFinite(ms) && ms > latestMs) {
        latestMs = ms;
        latestIso = item.created_at;
      }
    }
  }

  if (!latestIso) {
    return {
      hasRun: false,
      lastRunAt: null,
      formattedTime: null,
      state: 'never',
      statusLabel: 'Chưa chạy',
      errorCount: 0,
      activeCount: activeSources.length,
    };
  }

  // Consider sources touched within 5 minutes of the latest scan timestamp as part of that run
  const RUN_WINDOW_MS = 5 * 60 * 1000;
  const recentSources = fetchedSources.filter((s) => {
    const ms = new Date(s.last_fetched_at ?? '').getTime();
    return Number.isFinite(ms) && latestMs - ms <= RUN_WINDOW_MS;
  });

  const errorCount = recentSources.filter((s) => Boolean(s.last_error)).length;
  const totalInRun = recentSources.length;

  let state: LastCrawlStatusSummary['state'] = 'success';
  let statusLabel = 'Thành công';

  if (totalInRun > 0 && errorCount === totalInRun) {
    state = 'error';
    statusLabel = 'Lỗi';
  } else if (errorCount > 0) {
    state = 'partial';
    statusLabel = `Thành công (${errorCount} nguồn lỗi)`;
  }

  return {
    hasRun: true,
    lastRunAt: latestIso,
    formattedTime: formatCronTimestampVN(latestIso),
    state,
    statusLabel,
    errorCount,
    activeCount: activeSources.length,
  };
}
