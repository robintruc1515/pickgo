'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ClipboardCopy,
  ExternalLink,
  EyeOff,
  Flame,
  Loader2,
  Plus,
  Radio,
  RefreshCw,
  Rss,
  Sparkles,
  Terminal,
  X,
  Zap,
} from 'lucide-react';
import { getPublicAppUrl } from '@/lib/app-url';
import { createClient } from '@/lib/supabase/client';
import { cn } from '@/lib/utils';
import {
  buildNewsBotCronUrl,
  computeLastCrawlStatus,
} from '@/lib/news-bot/cron-status';
import {
  NEWS_CATEGORY_META,
  NEWS_REGION_META,
  formatNewsZaloCopyText,
  formatRelativeTimeVi,
  normalizeEventMeta,
  normalizeSummaryBullets,
  type NewsItemRow,
  type NewsItemStatus,
  type NewsRegionScope,
  type NewsSourceRow,
  type NewsSourceType,
  type NewsTrustLevel,
} from '@/lib/news-bot/types';

type AdminNewsSubView = 'items' | 'sources';

const REGION_FILTER_PILLS: ReadonlyArray<{
  key: 'all' | NewsRegionScope;
  label: string;
}> = [
  { key: 'all', label: 'Tất cả vùng' },
  { key: 'danang', label: '📍 Đà Nẵng' },
  { key: 'vietnam', label: '🇻🇳 Việt Nam' },
  { key: 'international', label: '🌍 Quốc tế' },
];

const SOURCE_TYPE_LABELS: Record<NewsSourceType, string> = {
  rss: 'RSS / Atom XML',
  google_news_rss: 'Google News RSS',
  youtube_rss: 'YouTube RSS',
  pickgo_internal: 'Giải nội bộ PickGo',
  manual: 'Tin nhanh Zalo / Thủ công',
};

export function AdminNewsBotPanel() {
  const supabase = useMemo(() => createClient(), []);

  const [subView, setSubView] = useState<AdminNewsSubView>('items');
  const [statusTab, setStatusTab] = useState<NewsItemStatus>('published');
  const [regionFilter, setRegionFilter] = useState<'all' | NewsRegionScope>('all');

  const [items, setItems] = useState<NewsItemRow[]>([]);
  const [sources, setSources] = useState<NewsSourceRow[]>([]);
  const [loading, setLoading] = useState(true);

  const [crawling, setCrawling] = useState(false);
  const [banner, setBanner] = useState<{
    tone: 'success' | 'error' | 'info';
    message: string;
  } | null>(null);

  const [busyItemId, setBusyItemId] = useState<string | null>(null);
  const [copiedItemId, setCopiedItemId] = useState<string | null>(null);
  const [busySourceId, setBusySourceId] = useState<string | null>(null);
  const [showCronHint, setShowCronHint] = useState(false);
  const [copiedCronCmd, setCopiedCronCmd] = useState(false);

  // Modal: + Dán tin Zalo / Link nhanh
  const [quickIngestOpen, setQuickIngestOpen] = useState(false);
  const [ingestRegion, setIngestRegion] = useState<NewsRegionScope>('danang');
  const [ingestUrl, setIngestUrl] = useState('');
  const [ingestText, setIngestText] = useState('');
  const [ingestBreaking, setIngestBreaking] = useState(false);
  const [ingestSubmitting, setIngestSubmitting] = useState(false);

  // Modal: + Thêm nguồn RSS mới
  const [addSourceOpen, setAddSourceOpen] = useState(false);
  const [newSourceName, setNewSourceName] = useState('');
  const [newSourceRegion, setNewSourceRegion] = useState<NewsRegionScope>('danang');
  const [newSourceType, setNewSourceType] = useState<'rss' | 'google_news_rss' | 'youtube_rss'>(
    'rss',
  );
  const [newSourceUrl, setNewSourceUrl] = useState('');
  const [newSourceKeywords, setNewSourceKeywords] = useState('pickleball');
  const [newSourceTrust, setNewSourceTrust] = useState<NewsTrustLevel>('auto_publish');
  const [addSourceSubmitting, setAddSourceSubmitting] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    const [itemsRes, sourcesRes] = await Promise.all([
      supabase
        .from('news_items')
        .select('*')
        .order('is_breaking', { ascending: false })
        .order('published_at', { ascending: false })
        .limit(120),
      supabase
        .from('news_sources')
        .select('*')
        .order('region_scope', { ascending: true })
        .order('created_at', { ascending: true }),
    ]);

    if (itemsRes.data) {
      const mapped: NewsItemRow[] = itemsRes.data.map((row) => ({
        id: row.id,
        source_id: row.source_id,
        source_name: row.source_name,
        source_url: row.source_url,
        dedupe_hash: row.dedupe_hash,
        region_scope: row.region_scope,
        category: row.category,
        title: row.title,
        summary_bullets: normalizeSummaryBullets(row.summary_bullets),
        event_meta: normalizeEventMeta(row.event_meta),
        thumbnail_url: row.thumbnail_url,
        hot_score: row.hot_score,
        is_breaking: row.is_breaking,
        status: row.status,
        published_at: row.published_at,
        created_at: row.created_at,
      }));
      setItems(mapped);
    }

    if (sourcesRes.data) {
      setSources(sourcesRes.data as NewsSourceRow[]);
    }
    setLoading(false);
  }, [supabase]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const statusCounts = useMemo(() => {
    const counts: Record<NewsItemStatus, number> = {
      pending: 0,
      published: 0,
      rejected: 0,
    };
    for (const item of items) {
      if (regionFilter !== 'all' && item.region_scope !== regionFilter) continue;
      counts[item.status] = (counts[item.status] ?? 0) + 1;
    }
    return counts;
  }, [items, regionFilter]);

  const filteredItems = useMemo(() => {
    return items.filter((item) => {
      if (item.status !== statusTab) return false;
      if (regionFilter !== 'all' && item.region_scope !== regionFilter) return false;
      return true;
    });
  }, [items, statusTab, regionFilter]);

  const filteredSources = useMemo(() => {
    if (regionFilter === 'all') return sources;
    return sources.filter((s) => s.region_scope === regionFilter);
  }, [sources, regionFilter]);

  const sourcesByRegion = useMemo(() => {
    const order: NewsRegionScope[] = ['danang', 'vietnam', 'international'];
    return order
      .map((region) => ({
        region,
        meta: NEWS_REGION_META[region],
        list: filteredSources.filter((s) => s.region_scope === region),
      }))
      .filter((g) => g.list.length > 0);
  }, [filteredSources]);

  const lastCrawlStatus = useMemo(
    () => computeLastCrawlStatus(sources, items),
    [sources, items],
  );
  const cronEndpointUrl = useMemo(() => buildNewsBotCronUrl(), []);
  const cronShellCommand = `curl --fail-with-body -sS --max-time 55 -X POST ${cronEndpointUrl} -H "Authorization: Bearer $CRON_SECRET"`;

  const handleCopyCronCommand = async () => {
    try {
      await navigator.clipboard.writeText(cronShellCommand);
      setCopiedCronCmd(true);
      setTimeout(() => setCopiedCronCmd(false), 2000);
    } catch {
      setBanner({
        tone: 'error',
        message: 'Không thể sao chép tự động. Vui lòng bôi đen lệnh Cron để copy.',
      });
    }
  };

  const handleTriggerCrawl = async () => {
    setCrawling(true);
    setBanner({
      tone: 'info',
      message: 'Đang quét nguồn RSS 3 vùng (Đà Nẵng • Việt Nam • Quốc tế) và tóm tắt AI...',
    });
    try {
      const res = await fetch('/api/cron/news-bot', {
        method: 'POST',
        credentials: 'same-origin',
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        fetched?: number;
        inserted?: number;
        skipped_duplicate?: number;
        ai_summarized?: number;
        fallback_used?: number;
        errors?: Array<{ source?: string; error?: string }>;
      };

      if (!res.ok) {
        setBanner({
          tone: 'error',
          message: data.error || 'Không thể chạy trình quét tin. Vui lòng thử lại.',
        });
      } else {
        const errSuffix =
          data.errors && data.errors.length > 0
            ? ` • ${data.errors.length} nguồn phản hồi chậm`
            : '';
        const aiSuffix =
          (data.inserted ?? 0) > 0 && typeof data.ai_summarized === 'number'
            ? ` • AI tóm tắt: ${data.ai_summarized}/${data.inserted}`
            : '';
        setBanner({
          tone: 'success',
          message: `Quét hoàn tất: +${data.inserted ?? 0} bản tin mới (đã đọc ${data.fetched ?? 0} bài, bỏ qua ${data.skipped_duplicate ?? 0} bài trùng${aiSuffix}${errSuffix}).`,
        });
        await loadAll();
      }
    } catch {
      setBanner({
        tone: 'error',
        message: 'Mất kết nối khi gọi /api/cron/news-bot.',
      });
    } finally {
      setCrawling(false);
    }
  };

  const handleQuickIngestSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ingestUrl.trim() && !ingestText.trim()) {
      setBanner({
        tone: 'error',
        message: 'Vui lòng dán link bài viết hoặc nội dung thông báo giải đấu từ Zalo.',
      });
      return;
    }

    setIngestSubmitting(true);
    try {
      const res = await fetch('/api/admin/news/quick-ingest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          raw_url: ingestUrl.trim() || undefined,
          raw_text: ingestText.trim() || undefined,
          region_scope: ingestRegion,
          is_breaking: ingestBreaking,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        duplicate?: boolean;
        message?: string;
        item?: NewsItemRow;
      };

      if (!res.ok) {
        setBanner({
          tone: 'error',
          message: data.error || 'Không thể tạo bản tin nhanh.',
        });
        return;
      }

      setQuickIngestOpen(false);
      setIngestUrl('');
      setIngestText('');
      setIngestBreaking(false);
      setSubView('items');
      setStatusTab('published');
      setBanner({
        tone: 'success',
        message:
          data.message ||
          `Đã tóm tắt AI và xuất bản ngay: "${data.item?.title ?? 'Bản tin mới'}"!`,
      });
      await loadAll();
    } catch {
      setBanner({
        tone: 'error',
        message: 'Lỗi kết nối khi gửi tin nhanh.',
      });
    } finally {
      setIngestSubmitting(false);
    }
  };

  const handleUpdateItemStatus = async (item: NewsItemRow, nextStatus: NewsItemStatus) => {
    setBusyItemId(item.id);
    const payload: { status: NewsItemStatus; published_at?: string } = {
      status: nextStatus,
    };
    if (nextStatus === 'published' && item.status !== 'published') {
      payload.published_at = new Date().toISOString();
    }
    const { error } = await supabase
      .from('news_items')
      .update(payload)
      .eq('id', item.id);

    if (error) {
      setBanner({ tone: 'error', message: `Không thể cập nhật trạng thái: ${error.message}` });
    } else {
      setItems((prev) =>
        prev.map((it) =>
          it.id === item.id
            ? {
                ...it,
                status: nextStatus,
                ...(payload.published_at ? { published_at: payload.published_at } : {}),
              }
            : it,
        ),
      );
      setBanner({
        tone: 'success',
        message:
          nextStatus === 'published'
            ? `Đã duyệt đăng bản tin "${item.title}".`
            : `Đã ẩn bản tin "${item.title}".`,
      });
    }
    setBusyItemId(null);
  };

  const handleToggleBreaking = async (item: NewsItemRow) => {
    setBusyItemId(item.id);
    const nextBreaking = !item.is_breaking;
    const { error } = await supabase
      .from('news_items')
      .update({ is_breaking: nextBreaking })
      .eq('id', item.id);

    if (error) {
      setBanner({ tone: 'error', message: `Không thể ghim tin nóng: ${error.message}` });
    } else {
      setItems((prev) =>
        prev.map((it) => (it.id === item.id ? { ...it, is_breaking: nextBreaking } : it)),
      );
      setBanner({
        tone: 'success',
        message: nextBreaking
          ? 'Đã ghim nóng bản tin lên đầu Tường nhà & /news.'
          : 'Đã gỡ ghim nóng cho bản tin.',
      });
    }
    setBusyItemId(null);
  };

  const handleCopyZalo = async (item: NewsItemRow) => {
    const baseUrl = getPublicAppUrl();
    const text = formatNewsZaloCopyText(item, baseUrl);
    try {
      await navigator.clipboard.writeText(text);
      setCopiedItemId(item.id);
      setTimeout(() => {
        setCopiedItemId((prev) => (prev === item.id ? null : prev));
      }, 2200);
    } catch {
      setBanner({ tone: 'error', message: 'Trình duyệt không cho phép sao chép tự động.' });
    }
  };

  const handleToggleSourceActive = async (source: NewsSourceRow) => {
    setBusySourceId(source.id);
    const nextActive = !source.is_active;
    const { error } = await supabase
      .from('news_sources')
      .update({ is_active: nextActive })
      .eq('id', source.id);

    if (error) {
      setBanner({ tone: 'error', message: `Không thể bật/tắt nguồn tin: ${error.message}` });
    } else {
      setSources((prev) =>
        prev.map((s) => (s.id === source.id ? { ...s, is_active: nextActive } : s)),
      );
    }
    setBusySourceId(null);
  };

  const handleToggleSourceTrust = async (source: NewsSourceRow) => {
    setBusySourceId(source.id);
    const nextTrust: NewsTrustLevel =
      source.trust_level === 'auto_publish' ? 'require_review' : 'auto_publish';
    const { error } = await supabase
      .from('news_sources')
      .update({ trust_level: nextTrust })
      .eq('id', source.id);

    if (error) {
      setBanner({ tone: 'error', message: `Không thể đổi chế độ duyệt: ${error.message}` });
    } else {
      setSources((prev) =>
        prev.map((s) => (s.id === source.id ? { ...s, trust_level: nextTrust } : s)),
      );
    }
    setBusySourceId(null);
  };

  const handleAddSourceSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSourceName.trim() || !newSourceUrl.trim()) {
      setBanner({ tone: 'error', message: 'Vui lòng nhập tên nguồn và đường dẫn RSS/Atom.' });
      return;
    }

    setAddSourceSubmitting(true);
    const keywords = newSourceKeywords
      .split(',')
      .map((k) => k.trim())
      .filter(Boolean);

    const { error } = await supabase.from('news_sources').insert({
      name: newSourceName.trim(),
      region_scope: newSourceRegion,
      source_type: newSourceType,
      feed_url: newSourceUrl.trim(),
      keyword_filter: keywords,
      trust_level: newSourceTrust,
      is_active: true,
    });

    if (error) {
      setBanner({ tone: 'error', message: `Không thể thêm nguồn RSS: ${error.message}` });
    } else {
      setAddSourceOpen(false);
      setNewSourceName('');
      setNewSourceUrl('');
      setNewSourceKeywords('pickleball');
      setBanner({
        tone: 'success',
        message: `Đã thêm nguồn RSS "${newSourceName.trim()}" vào luồng ${NEWS_REGION_META[newSourceRegion].label}.`,
      });
      await loadAll();
    }
    setAddSourceSubmitting(false);
  };

  return (
    <div className="space-y-4" data-testid="admin-news-bot-panel">
      {/* Thanh thao tác nhanh */}
      <div className="rounded-2xl bg-gradient-to-br from-[#0F3D2E] via-[#134B38] to-[#165B43] p-4 text-white shadow-sm border border-[#C9A227]/30 space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="inline-flex items-center gap-1.5 rounded-full bg-white/12 px-2.5 py-0.5 text-[11px] font-extrabold text-[#F4D77B]">
              <Zap className="w-3.5 h-3.5" />
              <span>PICKGO NEWS BOT • AI 15 GIÂY</span>
            </div>
            <h2 className="text-base sm:text-lg font-extrabold leading-snug">
              Trạm điều phối Bản tin 3 vùng
            </h2>
            <p className="text-xs text-emerald-100/85 leading-relaxed">
              Tự động thu thập RSS, lọc trùng tiêu đề đa báo và tóm tắt 3 gạch đầu dòng chuẩn bản quyền cho Đà Nẵng, Việt Nam &amp; Quốc tế.
            </p>
          </div>
          <Link
            href="/news"
            className="shrink-0 inline-flex min-h-[40px] items-center gap-1 rounded-xl bg-white/12 hover:bg-white/20 border border-white/20 px-3 text-xs font-bold text-white transition"
          >
            <span>Xem /news</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </Link>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <button
            type="button"
            disabled={crawling}
            onClick={() => void handleTriggerCrawl()}
            data-testid="admin-news-crawl-now-btn"
            className="min-h-[48px] rounded-xl bg-[#C9A227] hover:bg-[#D9B53E] text-[#0F3D2E] px-4 text-sm font-extrabold flex items-center justify-center gap-2 shadow-sm active:scale-[0.99] transition disabled:opacity-60"
          >
            {crawling ? (
              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
            ) : (
              <RefreshCw className="w-4 h-4 shrink-0" />
            )}
            <span>{crawling ? 'Đang quét 3 vùng...' : '🔄 Quét tin ngay'}</span>
          </button>

          <button
            type="button"
            onClick={() => setQuickIngestOpen(true)}
            data-testid="admin-news-quick-ingest-btn"
            className="min-h-[48px] rounded-xl bg-white/15 hover:bg-white/25 border border-white/25 text-white px-4 text-sm font-extrabold flex items-center justify-center gap-2 active:scale-[0.99] transition"
          >
            <Plus className="w-4 h-4 text-[#F4D77B] shrink-0" />
            <span>+ Dán tin Zalo / Link nhanh</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 pt-1 border-t border-white/10 text-[11px] text-emerald-100/80">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
            <span>
              Nguồn đang bật:{' '}
              <strong className="text-white tabular-nums">
                {sources.filter((s) => s.is_active).length}/{sources.length}
              </strong>{' '}
              • Tin đã đăng:{' '}
              <strong className="text-[#F4D77B] tabular-nums">
                {items.filter((i) => i.status === 'published').length}
              </strong>
            </span>
            <span aria-hidden="true" className="hidden sm:inline text-white/30">
              |
            </span>
            <span data-testid="admin-news-last-crawl">
              Quét tự động gần nhất:{' '}
              <strong
                className={cn(
                  'tabular-nums',
                  lastCrawlStatus.state === 'error'
                    ? 'text-rose-200'
                    : lastCrawlStatus.state === 'partial'
                      ? 'text-[#F4D77B]'
                      : 'text-white',
                )}
              >
                {lastCrawlStatus.hasRun && lastCrawlStatus.formattedTime
                  ? `${lastCrawlStatus.formattedTime} • ${lastCrawlStatus.statusLabel}`
                  : 'Chưa chạy'}
              </strong>
            </span>
          </div>
          <button
            type="button"
            onClick={() => setShowCronHint((v) => !v)}
            className="inline-flex min-h-[36px] shrink-0 items-center gap-1 font-bold text-[#F4D77B] hover:underline"
          >
            <Terminal className="w-3.5 h-3.5" />
            <span>{showCronHint ? 'Ẩn lệnh Cron 30p' : 'Lệnh Cron 30p'}</span>
          </button>
        </div>

        {showCronHint && (
          <div className="rounded-xl bg-black/30 border border-white/15 p-3 text-[11px] text-emerald-50 space-y-2">
            <div className="flex items-start justify-between gap-2">
              <div className="space-y-0.5 min-w-0">
                <p className="font-bold text-[#F4D77B]">
                  Tự động quét mỗi 30 phút (GitHub Actions + Crontab):
                </p>
                <p className="text-[11px] text-emerald-100/80 leading-relaxed">
                  Workflow <code className="text-white">.github/workflows/pickgo-news-cron.yml</code> chạy định kỳ 30 phút. Chỉ cần cấu hình biến <code className="text-white">CRON_SECRET</code> giống nhau trên Vercel &amp; GitHub Secrets.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleCopyCronCommand()}
                className="shrink-0 inline-flex min-h-[36px] items-center gap-1 rounded-lg bg-white/15 hover:bg-white/25 px-2.5 text-[11px] font-bold text-white transition"
              >
                {copiedCronCmd ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-[#F4D77B]" />
                    <span>Đã copy</span>
                  </>
                ) : (
                  <>
                    <ClipboardCopy className="w-3.5 h-3.5 text-[#F4D77B]" />
                    <span>Copy lệnh</span>
                  </>
                )}
              </button>
            </div>
            <code className="block font-mono text-[11px] break-all rounded-lg bg-black/30 p-2 text-white/95">
              */30 * * * * {cronShellCommand}
            </code>
          </div>
        )}
      </div>

      {/* Thông báo kết quả thao tác */}
      {banner && (
        <div
          role="status"
          data-testid="admin-news-status-banner"
          className={cn(
            'rounded-2xl border px-3.5 py-3 text-xs sm:text-sm font-semibold flex items-start justify-between gap-2.5',
            banner.tone === 'success' && 'bg-emerald-50 border-emerald-200 text-[#0F3D2E]',
            banner.tone === 'error' && 'bg-rose-50 border-rose-200 text-[#9F1239]',
            banner.tone === 'info' && 'bg-amber-50 border-amber-200 text-amber-900',
          )}
        >
          <div className="flex items-start gap-2 min-w-0">
            {banner.tone === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-[#165B43] shrink-0 mt-0.5" />
            ) : banner.tone === 'error' ? (
              <AlertCircle className="w-4 h-4 text-[#C81E3A] shrink-0 mt-0.5" />
            ) : (
              <Sparkles className="w-4 h-4 text-[#C9A227] shrink-0 mt-0.5" />
            )}
            <span className="leading-snug">{banner.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setBanner(null)}
            aria-label="Đóng thông báo"
            className="text-slate-400 hover:text-slate-700 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Chuyển chế độ: Danh sách tin vs Nguồn tin RSS */}
      <div className="grid grid-cols-2 gap-2 rounded-2xl bg-white p-1.5 border border-slate-200/80 shadow-xs">
        <button
          type="button"
          onClick={() => setSubView('items')}
          data-testid="admin-news-subview-items"
          className={cn(
            'min-h-[44px] rounded-xl px-3 text-xs sm:text-sm font-extrabold flex items-center justify-center gap-1.5 transition',
            subView === 'items'
              ? 'bg-[#0F3D2E] text-white shadow-xs'
              : 'text-slate-600 hover:bg-slate-50',
          )}
        >
          <Radio className="w-4 h-4 shrink-0" />
          <span>Hàng đợi &amp; Bản tin ({items.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setSubView('sources')}
          data-testid="admin-news-subview-sources"
          className={cn(
            'min-h-[44px] rounded-xl px-3 text-xs sm:text-sm font-extrabold flex items-center justify-center gap-1.5 transition',
            subView === 'sources'
              ? 'bg-[#0F3D2E] text-white shadow-xs'
              : 'text-slate-600 hover:bg-slate-50',
          )}
        >
          <Rss className="w-4 h-4 shrink-0" />
          <span>Nguồn tin RSS ({sources.length})</span>
        </button>
      </div>

      {/* Bộ lọc 3 vùng chung */}
      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
        {REGION_FILTER_PILLS.map((pill) => {
          const active = regionFilter === pill.key;
          return (
            <button
              key={pill.key}
              type="button"
              onClick={() => setRegionFilter(pill.key)}
              className={cn(
                'min-h-[40px] shrink-0 rounded-full px-3.5 text-xs font-extrabold border transition',
                active
                  ? 'bg-[#0F3D2E] text-white border-[#0F3D2E] shadow-xs'
                  : 'bg-white text-slate-700 border-slate-200 hover:border-[#0F3D2E]/40',
              )}
            >
              {pill.label}
            </button>
          );
        })}
      </div>

      {/* =================================================================== */}
      {/* SUB-VIEW 1: HÀNG ĐỢI & DANH SÁCH BẢN TIN                            */}
      {/* =================================================================== */}
      {subView === 'items' && (
        <div className="space-y-3">
          {/* 3 Tab trạng thái: Chờ duyệt | Đã đăng | Đã ẩn */}
          <div className="grid grid-cols-3 gap-1.5 rounded-2xl bg-white p-1.5 border border-slate-200/80">
            {(
              [
                { key: 'pending', label: 'Chờ duyệt' },
                { key: 'published', label: 'Đã đăng' },
                { key: 'rejected', label: 'Đã ẩn' },
              ] as const
            ).map((st) => {
              const active = statusTab === st.key;
              const count = statusCounts[st.key] ?? 0;
              return (
                <button
                  key={st.key}
                  type="button"
                  onClick={() => setStatusTab(st.key)}
                  className={cn(
                    'min-h-[42px] rounded-xl px-2 text-xs font-extrabold flex items-center justify-center gap-1.5 transition',
                    active
                      ? 'bg-[#165B43] text-white shadow-xs'
                      : 'text-slate-600 hover:bg-slate-50',
                  )}
                >
                  <span>{st.label}</span>
                  <span
                    className={cn(
                      'rounded-full px-1.5 py-0.5 text-[10px] font-extrabold tabular-nums',
                      active
                        ? 'bg-[#C9A227] text-[#0F3D2E]'
                        : st.key === 'pending' && count > 0
                          ? 'bg-amber-100 text-amber-900'
                          : 'bg-slate-100 text-slate-600',
                    )}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>

          {loading ? (
            <div className="rounded-2xl bg-white border border-slate-200/80 p-8 text-center text-sm text-slate-500 flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-[#0F3D2E]" />
              <span>Đang tải danh sách bản tin...</span>
            </div>
          ) : filteredItems.length === 0 ? (
            <div className="rounded-2xl bg-white border border-slate-200/80 p-6 text-center space-y-2">
              <p className="text-sm font-bold text-slate-800">
                Chưa có bản tin nào trong mục này
              </p>
              <p className="text-xs text-slate-500">
                Bấm &ldquo;🔄 Quét tin ngay&rdquo; hoặc &ldquo;+ Dán tin Zalo / Link nhanh&rdquo; ở trên để thu thập tin tức mới.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredItems.map((item) => {
                const reg = NEWS_REGION_META[item.region_scope];
                const cat = NEWS_CATEGORY_META[item.category];
                const isBusy = busyItemId === item.id;
                const isCopied = copiedItemId === item.id;
                return (
                  <article
                    key={item.id}
                    data-testid="admin-news-item-card"
                    className={cn(
                      'rounded-2xl bg-white border p-4 shadow-xs space-y-3',
                      item.is_breaking
                        ? 'border-[#C81E3A]/40 ring-1 ring-[#C81E3A]/15'
                        : 'border-slate-200/85',
                    )}
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span
                          className={cn(
                            'inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-extrabold',
                            reg.badgeClass,
                          )}
                        >
                          {reg.label}
                        </span>
                        <span
                          className={cn(
                            'inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-bold',
                            cat?.badgeClass ?? 'bg-slate-100 text-slate-700 border-slate-200',
                          )}
                        >
                          {cat?.label ?? item.category}
                        </span>
                        {item.is_breaking && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-[#C81E3A] px-2.5 py-0.5 text-[11px] font-extrabold text-white">
                            🔥 Đang ghim nóng
                          </span>
                        )}
                      </div>
                      <span className="text-[11px] font-semibold text-slate-500">
                        {item.source_name} • {formatRelativeTimeVi(item.published_at)}
                      </span>
                    </div>

                    <h3 className="text-[15px] sm:text-base font-extrabold text-slate-900 leading-snug">
                      {item.title}
                    </h3>

                    {item.summary_bullets.length > 0 && (
                      <ul className="space-y-1.5 text-[13px] text-slate-700 leading-snug">
                        {item.summary_bullets.map((b, idx) => (
                          <li key={idx} className="flex items-start gap-2">
                            <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-[#165B43] shrink-0" />
                            <span>{b}</span>
                          </li>
                        ))}
                      </ul>
                    )}

                    {(item.event_meta.event_date ||
                      item.event_meta.venue_name ||
                      item.event_meta.location ||
                      item.event_meta.fee ||
                      item.event_meta.skill_requirement) && (
                      <div className="rounded-xl bg-[#ECFDF5]/80 border border-emerald-200/70 px-3 py-2 text-xs text-[#0F3D2E] flex flex-wrap gap-x-3 gap-y-1 font-semibold">
                        {item.event_meta.event_date && (
                          <span>📅 {item.event_meta.event_date}</span>
                        )}
                        {(item.event_meta.venue_name || item.event_meta.location) && (
                          <span>
                            📍{' '}
                            {[item.event_meta.venue_name, item.event_meta.location]
                              .filter(Boolean)
                              .join(' — ')}
                          </span>
                        )}
                        {item.event_meta.fee && <span>💰 {item.event_meta.fee}</span>}
                        {item.event_meta.skill_requirement && (
                          <span>🎾 {item.event_meta.skill_requirement}</span>
                        )}
                      </div>
                    )}

                    {/* Các nút thao tác 1 chạm (>= 48px) */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 border-t border-slate-100">
                      {item.status !== 'published' ? (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleUpdateItemStatus(item, 'published')}
                          className="min-h-[48px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white px-3 text-xs font-extrabold flex items-center justify-center gap-1.5 transition disabled:opacity-50"
                        >
                          <Check className="w-4 h-4 text-[#F4D77B] shrink-0" />
                          <span>✓ Duyệt đăng</span>
                        </button>
                      ) : (
                        <a
                          href={item.source_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="min-h-[48px] rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 px-3 text-xs font-extrabold flex items-center justify-center gap-1.5 transition"
                        >
                          <span>Bài gốc</span>
                          <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                        </a>
                      )}

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleToggleBreaking(item)}
                        className={cn(
                          'min-h-[48px] rounded-xl px-3 text-xs font-extrabold flex items-center justify-center gap-1.5 border transition disabled:opacity-50',
                          item.is_breaking
                            ? 'bg-[#C81E3A] text-white border-[#C81E3A]'
                            : 'bg-amber-50 hover:bg-amber-100 text-[#92600A] border-amber-200',
                        )}
                      >
                        <Flame className="w-4 h-4 shrink-0" />
                        <span>{item.is_breaking ? '🔥 Bỏ ghim' : '🔥 Ghim nóng'}</span>
                      </button>

                      {item.status !== 'rejected' ? (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleUpdateItemStatus(item, 'rejected')}
                          className="min-h-[48px] rounded-xl bg-rose-50 hover:bg-rose-100 text-[#C81E3A] border border-rose-200 px-3 text-xs font-extrabold flex items-center justify-center gap-1.5 transition disabled:opacity-50"
                        >
                          <EyeOff className="w-4 h-4 shrink-0" />
                          <span>✕ Ẩn</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleUpdateItemStatus(item, 'published')}
                          className="min-h-[48px] rounded-xl bg-emerald-50 hover:bg-emerald-100 text-[#0F3D2E] border border-emerald-200 px-3 text-xs font-extrabold flex items-center justify-center gap-1.5 transition disabled:opacity-50"
                        >
                          <Check className="w-4 h-4 shrink-0" />
                          <span>✓ Duyệt đăng</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => void handleCopyZalo(item)}
                        className="min-h-[48px] rounded-xl bg-[#ECFDF5] hover:bg-emerald-100 text-[#0F3D2E] border border-emerald-200 px-3 text-xs font-extrabold flex items-center justify-center gap-1.5 transition"
                      >
                        {isCopied ? (
                          <>
                            <Check className="w-4 h-4 text-[#165B43] shrink-0" />
                            <span>Đã copy!</span>
                          </>
                        ) : (
                          <>
                            <ClipboardCopy className="w-4 h-4 shrink-0" />
                            <span>📋 Copy Zalo</span>
                          </>
                        )}
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* =================================================================== */}
      {/* SUB-VIEW 2: QUẢN LÝ NGUỒN TIN (news_sources)                        */}
      {/* =================================================================== */}
      {subView === 'sources' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-bold text-slate-600">
              Danh sách nguồn thu thập tự động theo 3 vùng
            </p>
            <button
              type="button"
              onClick={() => setAddSourceOpen(true)}
              className="min-h-[44px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white px-3.5 text-xs font-extrabold inline-flex items-center gap-1.5 shadow-xs transition"
            >
              <Plus className="w-4 h-4 text-[#F4D77B]" />
              <span>+ Thêm nguồn RSS mới</span>
            </button>
          </div>

          {sourcesByRegion.map((group) => (
            <div key={group.region} className="space-y-2.5">
              <div className="flex items-center gap-2">
                <span
                  className={cn(
                    'inline-flex items-center rounded-full border px-3 py-1 text-xs font-extrabold',
                    group.meta.badgeClass,
                  )}
                >
                  {group.meta.label} ({group.list.length})
                </span>
              </div>

              <div className="space-y-2.5">
                {group.list.map((src) => {
                  const busy = busySourceId === src.id;
                  return (
                    <div
                      key={src.id}
                      className={cn(
                        'rounded-2xl bg-white border p-3.5 sm:p-4 shadow-xs space-y-2.5',
                        src.is_active ? 'border-slate-200/85' : 'border-slate-200/50 opacity-70',
                      )}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <p className="text-sm font-extrabold text-slate-900">{src.name}</p>
                            <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-600">
                              {SOURCE_TYPE_LABELS[src.source_type]}
                            </span>
                          </div>
                          {src.feed_url && (
                            <p className="text-[11px] text-slate-400 truncate max-w-[280px] sm:max-w-md font-mono">
                              {src.feed_url}
                            </p>
                          )}
                        </div>
                        <span
                          className={cn(
                            'shrink-0 rounded-full px-2.5 py-0.5 text-[10px] font-extrabold',
                            src.is_active
                              ? 'bg-emerald-100 text-[#0F3D2E]'
                              : 'bg-slate-200 text-slate-600',
                          )}
                        >
                          {src.is_active ? 'Đang bật' : 'Tạm tắt'}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
                        <span>
                          Quét gần nhất:{' '}
                          <strong className="text-slate-700">
                            {src.last_fetched_at
                              ? formatRelativeTimeVi(src.last_fetched_at)
                              : 'Chưa quét'}
                          </strong>
                        </span>
                        {src.keyword_filter && src.keyword_filter.length > 0 && (
                          <span>
                            Lọc từ khóa:{' '}
                            <strong className="text-slate-700">
                              {src.keyword_filter.join(', ')}
                            </strong>
                          </span>
                        )}
                      </div>

                      {src.last_error && (
                        <div className="rounded-xl bg-rose-50 border border-rose-200 px-3 py-1.5 text-[11px] text-[#9F1239] font-medium">
                          Lỗi gần nhất: {src.last_error}
                        </div>
                      )}

                      <div className="grid grid-cols-2 gap-2 pt-1 border-t border-slate-100">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleToggleSourceActive(src)}
                          className={cn(
                            'min-h-[44px] rounded-xl px-3 text-xs font-extrabold border transition disabled:opacity-50',
                            src.is_active
                              ? 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-200'
                              : 'bg-[#0F3D2E] text-white border-[#0F3D2E]',
                          )}
                        >
                          {src.is_active ? 'Tạm tắt nguồn' : 'Bật lại nguồn'}
                        </button>

                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleToggleSourceTrust(src)}
                          className={cn(
                            'min-h-[44px] rounded-xl px-3 text-xs font-extrabold border transition disabled:opacity-50',
                            src.trust_level === 'auto_publish'
                              ? 'bg-emerald-50 text-[#0F3D2E] border-emerald-200 hover:bg-emerald-100'
                              : 'bg-amber-50 text-[#92600A] border-amber-200 hover:bg-amber-100',
                          )}
                        >
                          {src.trust_level === 'auto_publish'
                            ? '⚡ Chế độ: Tự đăng'
                            : '🛡️ Chế độ: Chờ duyệt'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* =================================================================== */}
      {/* MODAL 1: + DÁN TIN ZALO / LINK NHANH                                */}
      {/* =================================================================== */}
      {quickIngestOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 p-0 sm:p-4"
          onClick={() => !ingestSubmitting && setQuickIngestOpen(false)}
        >
          <form
            onSubmit={(e) => void handleQuickIngestSubmit(e)}
            onClick={(e) => e.stopPropagation()}
            data-testid="admin-news-quick-ingest-modal"
            className="w-full max-w-lg max-h-[90dvh] flex flex-col rounded-t-3xl sm:rounded-3xl bg-white shadow-2xl overflow-hidden pb-[max(1rem,env(safe-area-inset-bottom))]"
          >
            <div className="flex items-center justify-between px-5 py-4 bg-gradient-to-r from-[#0F3D2E] to-[#165B43] text-white shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <Sparkles className="w-4 h-4 text-[#F4D77B] shrink-0" />
                <h3 className="text-sm sm:text-base font-extrabold truncate">
                  Dán tin giải đấu Zalo / Link nhanh (5 giây)
                </h3>
              </div>
              <button
                type="button"
                disabled={ingestSubmitting}
                onClick={() => setQuickIngestOpen(false)}
                aria-label="Đóng"
                className="w-9 h-9 rounded-full bg-white/15 flex items-center justify-center text-white hover:bg-white/25"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 sm:p-5 space-y-4 overflow-y-auto flex-1">
              <div className="space-y-1.5">
                <label className="text-xs font-extrabold text-slate-700">
                  1. Chọn luồng vùng hiển thị
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { key: 'danang', label: '📍 Đà Nẵng' },
                      { key: 'vietnam', label: '🇻🇳 Việt Nam' },
                      { key: 'international', label: '🌍 Quốc tế' },
                    ] as const
                  ).map((r) => (
                    <button
                      key={r.key}
                      type="button"
                      onClick={() => setIngestRegion(r.key)}
                      className={cn(
                        'min-h-[44px] rounded-xl text-xs font-extrabold border transition',
                        ingestRegion === r.key
                          ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                          : 'bg-slate-50 text-slate-700 border-slate-200',
                      )}
                    >
                      {r.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-extrabold text-slate-700">
                  2. Đường dẫn bài báo / bài đăng Facebook (không bắt buộc nếu dán chữ)
                </label>
                <input
                  type="url"
                  value={ingestUrl}
                  onChange={(e) => setIngestUrl(e.target.value)}
                  placeholder="https://baodanang.vn/... hoặc link đăng ký giải"
                  className="w-full min-h-[48px] rounded-xl border border-slate-200 bg-[#F8FAFC] px-3.5 text-base text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0F3D2E]/30 focus:border-[#0F3D2E]"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-extrabold text-slate-700">
                  3. Nội dung thông báo giải đấu từ nhóm Zalo / Facebook
                </label>
                <textarea
                  rows={5}
                  value={ingestText}
                  onChange={(e) => setIngestText(e.target.value)}
                  data-testid="admin-news-quick-ingest-textarea"
                  placeholder="Dán nguyên đoạn thông báo giải đấu từ Zalo vào đây (ví dụ: Giải Pickleball Sông Hàn Mở Rộng 2026 tại Cụm sân Tuyên Sơn, Hải Châu, Đà Nẵng ngày 20/12/2026, lệ phí 500k/VĐV, trình DUPR 3.0 - 4.0)..."
                  className="w-full rounded-xl border border-slate-200 bg-[#F8FAFC] p-3.5 text-base text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0F3D2E]/30 focus:border-[#0F3D2E]"
                />
              </div>

              <label className="flex items-center gap-2.5 rounded-xl bg-amber-50/70 border border-amber-200/80 px-3.5 py-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={ingestBreaking}
                  onChange={(e) => setIngestBreaking(e.target.checked)}
                  className="w-4 h-4 accent-[#C81E3A]"
                />
                <span className="text-xs font-extrabold text-amber-950">
                  🔥 Ghim làm Tin nóng (ưu tiên hiện ngay trên đầu Tường nhà &amp; /news)
                </span>
              </label>
            </div>

            <div className="px-4 sm:px-5 pt-3 border-t border-slate-100 flex items-center gap-2 bg-white shrink-0">
              <button
                type="button"
                disabled={ingestSubmitting}
                onClick={() => setQuickIngestOpen(false)}
                className="flex-1 min-h-[48px] rounded-xl bg-slate-100 text-slate-700 text-sm font-bold hover:bg-slate-200 transition"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={ingestSubmitting}
                data-testid="admin-news-quick-ingest-submit"
                className="flex-[1.4] min-h-[48px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-sm font-extrabold flex items-center justify-center gap-1.5 transition disabled:opacity-50"
              >
                {ingestSubmitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Đang tóm tắt AI...</span>
                  </>
                ) : (
                  <>
                    <Zap className="w-4 h-4 text-[#F4D77B]" />
                    <span>Tóm tắt &amp; Đăng ngay</span>
                  </>
                )}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* =================================================================== */}
      {/* MODAL 2: + THÊM NGUỒN RSS MỚI                                       */}
      {/* =================================================================== */}
      {addSourceOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 p-0 sm:p-4"
          onClick={() => !addSourceSubmitting && setAddSourceOpen(false)}
        >
          <form
            onSubmit={(e) => void handleAddSourceSubmit(e)}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg max-h-[90dvh] flex flex-col rounded-t-3xl sm:rounded-3xl bg-white shadow-2xl overflow-hidden pb-[max(1rem,env(safe-area-inset-bottom))]"
          >
            <div className="flex items-center justify-between px-5 py-4 bg-gradient-to-r from-[#0F3D2E] to-[#165B43] text-white shrink-0">
              <div className="flex items-center gap-2">
                <Rss className="w-4 h-4 text-[#F4D77B]" />
                <h3 className="text-sm sm:text-base font-extrabold">
                  Thêm nguồn RSS / Atom mới
                </h3>
              </div>
              <button
                type="button"
                disabled={addSourceSubmitting}
                onClick={() => setAddSourceOpen(false)}
                aria-label="Đóng"
                className="w-9 h-9 rounded-full bg-white/15 flex items-center justify-center text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 sm:p-5 space-y-3.5 overflow-y-auto flex-1">
              <div className="space-y-1">
                <label className="text-xs font-extrabold text-slate-700">Tên hiển thị nguồn</label>
                <input
                  type="text"
                  required
                  value={newSourceName}
                  onChange={(e) => setNewSourceName(e.target.value)}
                  placeholder="Ví dụ: Báo Đà Nẵng Thể Thao"
                  className="w-full min-h-[48px] rounded-xl border border-slate-200 bg-[#F8FAFC] px-3.5 text-base text-slate-900 focus:bg-white focus:outline-none focus:border-[#0F3D2E]"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <label className="text-xs font-extrabold text-slate-700">Luồng vùng</label>
                  <select
                    value={newSourceRegion}
                    onChange={(e) => setNewSourceRegion(e.target.value as NewsRegionScope)}
                    className="w-full min-h-[48px] rounded-xl border border-slate-200 bg-[#F8FAFC] px-3 text-base text-slate-900"
                  >
                    <option value="danang">📍 Đà Nẵng</option>
                    <option value="vietnam">🇻🇳 Việt Nam</option>
                    <option value="international">🌍 Quốc tế</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-extrabold text-slate-700">Loại nguồn</label>
                  <select
                    value={newSourceType}
                    onChange={(e) =>
                      setNewSourceType(
                        e.target.value as 'rss' | 'google_news_rss' | 'youtube_rss',
                      )
                    }
                    className="w-full min-h-[48px] rounded-xl border border-slate-200 bg-[#F8FAFC] px-3 text-base text-slate-900"
                  >
                    <option value="rss">RSS / Atom chuẩn</option>
                    <option value="google_news_rss">Google News RSS</option>
                    <option value="youtube_rss">YouTube RSS</option>
                  </select>
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-extrabold text-slate-700">Đường dẫn RSS / Atom URL</label>
                <input
                  type="url"
                  required
                  value={newSourceUrl}
                  onChange={(e) => setNewSourceUrl(e.target.value)}
                  placeholder="https://.../rss.xml"
                  className="w-full min-h-[48px] rounded-xl border border-slate-200 bg-[#F8FAFC] px-3.5 text-base text-slate-900 focus:bg-white focus:outline-none focus:border-[#0F3D2E]"
                />
              </div>

              <div className="space-y-1">
                <label className="text-xs font-extrabold text-slate-700">
                  Từ khóa bắt buộc (cách nhau bằng dấu phẩy, để trống nếu là trang chuyên Pickleball)
                </label>
                <input
                  type="text"
                  value={newSourceKeywords}
                  onChange={(e) => setNewSourceKeywords(e.target.value)}
                  placeholder="pickleball, dupr"
                  className="w-full min-h-[48px] rounded-xl border border-slate-200 bg-[#F8FAFC] px-3.5 text-base text-slate-900 focus:bg-white focus:outline-none focus:border-[#0F3D2E]"
                />
              </div>

              <div className="space-y-1">
                <label className="text-xs font-extrabold text-slate-700">Chế độ xuất bản</label>
                <select
                  value={newSourceTrust}
                  onChange={(e) => setNewSourceTrust(e.target.value as NewsTrustLevel)}
                  className="w-full min-h-[48px] rounded-xl border border-slate-200 bg-[#F8FAFC] px-3 text-base text-slate-900"
                >
                  <option value="auto_publish">⚡ Tự đăng ngay</option>
                  <option value="require_review">🛡️ Chờ Admin duyệt</option>
                </select>
              </div>
            </div>

            <div className="px-4 sm:px-5 pt-3 border-t border-slate-100 flex items-center gap-2 bg-white shrink-0">
              <button
                type="button"
                disabled={addSourceSubmitting}
                onClick={() => setAddSourceOpen(false)}
                className="flex-1 min-h-[48px] rounded-xl bg-slate-100 text-slate-700 text-sm font-bold"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={addSourceSubmitting}
                className="flex-1 min-h-[48px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-sm font-extrabold"
              >
                {addSourceSubmitting ? 'Đang lưu...' : 'Lưu nguồn RSS'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
