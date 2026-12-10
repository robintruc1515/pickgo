export type NewsRegionScope = 'danang' | 'vietnam' | 'international';

export type NewsCategory = 'hot' | 'tournament' | 'registration' | 'tips';

export type NewsSourceType =
  | 'rss'
  | 'google_news_rss'
  | 'youtube_rss'
  | 'pickgo_internal'
  | 'manual';

export type NewsTrustLevel = 'auto_publish' | 'require_review';

export type NewsItemStatus = 'pending' | 'published' | 'rejected';

export interface NewsEventMeta {
  event_date?: string | null;
  location?: string | null;
  venue_name?: string | null;
  fee?: string | null;
  registration_url?: string | null;
  skill_requirement?: string | null;
}

export interface NewsSourceRow {
  id: string;
  name: string;
  region_scope: NewsRegionScope;
  source_type: NewsSourceType;
  feed_url: string;
  keyword_filter: string[];
  trust_level: NewsTrustLevel;
  is_active: boolean;
  last_fetched_at: string | null;
  last_error: string | null;
  created_at: string;
}

export interface NewsItemRow {
  id: string;
  source_id: string | null;
  source_name: string;
  source_url: string;
  dedupe_hash: string;
  region_scope: NewsRegionScope;
  category: NewsCategory;
  title: string;
  summary_bullets: string[];
  event_meta: NewsEventMeta;
  thumbnail_url: string | null;
  hot_score: number;
  is_breaking: boolean;
  status: NewsItemStatus;
  published_at: string;
  created_at: string;
}

export interface RawCrawledArticle {
  sourceId: string | null;
  sourceName: string;
  sourceUrl: string;
  rawTitle: string;
  rawExcerpt: string;
  publishedAt: string;
  thumbnailUrl: string | null;
  defaultRegion: NewsRegionScope;
  trustLevel: NewsTrustLevel;
  dedupeHash: string;
  precomputedEventMeta?: NewsEventMeta;
}

export interface AiEditedNewsPayload {
  title: string;
  summary_bullets: [string, string, string];
  category: NewsCategory;
  region_scope: NewsRegionScope;
  hot_score: number;
  event_meta: NewsEventMeta;
  used_ai: boolean;
  ai_error?: string | null;
}

export const NEWS_REGION_META: Record<
  NewsRegionScope,
  { label: string; shortLabel: string; badgeClass: string }
> = {
  danang: {
    label: '📍 Đà Nẵng',
    shortLabel: '📍 Đà Nẵng',
    badgeClass: 'bg-[#ECFDF5] text-[#0F3D2E] border-[#0F3D2E]/20',
  },
  vietnam: {
    label: '🇻🇳 Việt Nam',
    shortLabel: '🇻🇳 Việt Nam',
    badgeClass: 'bg-amber-50 text-amber-900 border-[#C9A227]/35',
  },
  international: {
    label: '🌍 Quốc tế',
    shortLabel: '🌍 Quốc tế',
    badgeClass: 'bg-sky-50 text-sky-900 border-sky-200',
  },
};

export const NEWS_CATEGORY_META: Record<
  NewsCategory,
  { label: string; shortLabel: string; badgeClass: string }
> = {
  hot: {
    label: '🔥 Tin nóng',
    shortLabel: '🔥 Nóng',
    badgeClass: 'bg-[#C81E3A]/10 text-[#C81E3A] border-[#C81E3A]/25',
  },
  tournament: {
    label: '🏆 Giải đấu',
    shortLabel: '🏆 Giải đấu',
    badgeClass: 'bg-[#FEF3C7] text-[#92400E] border-[#C9A227]/40',
  },
  registration: {
    label: '📅 Mở đăng ký',
    shortLabel: '📅 Mở đơn',
    badgeClass: 'bg-[#ECFDF5] text-[#0F3D2E] border-[#165B43]/25',
  },
  tips: {
    label: '💡 Kỹ thuật',
    shortLabel: '💡 Kỹ thuật',
    badgeClass: 'bg-slate-100 text-slate-700 border-slate-200',
  },
};

export function normalizeSummaryBullets(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw
      .map((item) => (typeof item === 'string' ? item.trim() : ''))
      .filter(Boolean)
      .slice(0, 3);
  }
  return [];
}

export function normalizeEventMeta(raw: unknown): NewsEventMeta {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }
  const obj = raw as Record<string, unknown>;
  const pickStr = (k: string) =>
    typeof obj[k] === 'string' && obj[k]!.trim().length > 0 ? obj[k]!.trim() : null;
  return {
    event_date: pickStr('event_date'),
    location: pickStr('location'),
    venue_name: pickStr('venue_name'),
    fee: pickStr('fee'),
    registration_url: pickStr('registration_url'),
    skill_requirement: pickStr('skill_requirement'),
  };
}

export function formatRelativeTimeVi(isoDate: string | null | undefined): string {
  if (!isoDate) return 'Vừa xong';
  const ts = new Date(isoDate).getTime();
  if (Number.isNaN(ts)) return 'Vừa xong';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'Vừa xong';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} phút trước`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} giờ trước`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `${diffDay} ngày trước`;
  const d = new Date(ts);
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
}

/**
 * Formats a clean, ready-to-paste Zalo club briefing message with emoji bullets
 * and canonical PickGo News link.
 */
export function formatNewsZaloCopyText(
  item: Pick<
    NewsItemRow,
    | 'title'
    | 'summary_bullets'
    | 'region_scope'
    | 'category'
    | 'source_name'
    | 'source_url'
    | 'event_meta'
    | 'is_breaking'
  >,
  publicAppUrl = 'https://pickgo.live',
): string {
  const cleanBase = publicAppUrl.replace(/\/+$/, '') || 'https://pickgo.live';
  const regionLabel = NEWS_REGION_META[item.region_scope]?.label ?? '📍 Tin Pickleball';
  const headerTag = item.is_breaking
    ? '🚨 TIN NÓNG PICKLEBALL'
    : NEWS_CATEGORY_META[item.category]?.label.toUpperCase() ?? '⚡ BẢN TIN PICKLEBALL';

  const lines: string[] = [
    `${headerTag} (${regionLabel})`,
    `🏓 ${item.title}`,
    '',
  ];

  const bullets = normalizeSummaryBullets(item.summary_bullets);
  for (const b of bullets) {
    lines.push(`• ${b}`);
  }

  const meta = normalizeEventMeta(item.event_meta);
  const metaParts: string[] = [];
  if (meta.event_date) metaParts.push(`📅 Thời gian: ${meta.event_date}`);
  if (meta.venue_name || meta.location) {
    metaParts.push(
      `📍 Địa điểm: ${[meta.venue_name, meta.location].filter(Boolean).join(' — ')}`,
    );
  }
  if (meta.fee) metaParts.push(`💰 Lệ phí: ${meta.fee}`);
  if (meta.skill_requirement) metaParts.push(`🎯 Trình độ: ${meta.skill_requirement}`);

  if (metaParts.length > 0) {
    lines.push('', ...metaParts);
  }

  lines.push(
    '',
    `📰 Nguồn: ${item.source_name}`,
    `🔗 Xem bản tin PickGo: ${cleanBase}/news?region=${item.region_scope}`,
  );

  return lines.join('\n');
}
