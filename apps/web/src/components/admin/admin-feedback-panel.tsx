'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bug,
  Check,
  Globe,
  Lightbulb,
  Loader2,
  RefreshCw,
  Smartphone,
  ThumbsUp,
  X,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { resolveMediaUrl } from '@/lib/media/storage-adapter';
import {
  ADMIN_REPLY_QUICK_CHIPS,
  FEEDBACK_CATEGORY_LABELS,
  FEEDBACK_PRIORITY_META,
  FEEDBACK_STATUS_META,
  type AppFeedbackItem,
  type FeedbackPriority,
  type FeedbackStatus,
  type FeedbackType,
} from '@/lib/feedback/feedback-types';
import { cn } from '@/lib/utils';

interface AdminFeedbackPanelProps {
  onNewCountChange?: (count: number) => void;
  highlightFeedbackId?: string | null;
}

interface DraftState {
  status: FeedbackStatus;
  priority: FeedbackPriority;
  is_public_roadmap: boolean;
  admin_reply: string;
}

function formatDateVi(iso: string): string {
  try {
    return new Intl.DateTimeFormat('vi-VN', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function AdminFeedbackPanel({
  onNewCountChange,
  highlightFeedbackId = null,
}: AdminFeedbackPanelProps) {
  const supabase = useMemo(() => createClient(), []);
  const [items, setItems] = useState<AppFeedbackItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeHighlightId, setActiveHighlightId] = useState<string | null>(null);
  const [typeFilter, setTypeFilter] = useState<'all' | FeedbackType>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | FeedbackStatus>('all');
  const [sortBy, setSortBy] = useState<'newest' | 'upvotes'>('newest');
  const [drafts, setDrafts] = useState<Record<string, DraftState>>({});
  const [savingId, setSavingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);

  const loadFeedback = useCallback(async () => {
    setLoading(true);
    setNotice(null);
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase as any)
        .from('app_feedback')
        .select(
          'id, user_id, club_id, type, category, title, description, screenshots, device_context, status, priority, is_public_roadmap, upvote_count, admin_reply, admin_replied_by, admin_replied_at, created_at, updated_at, author:profiles!app_feedback_user_id_fkey(display_name, full_name, avatar_url), club:clubs(name)',
        )
        .order('created_at', { ascending: false })
        .limit(150);

      if (error) {
        setNotice({ type: 'err', text: `Không tải được danh sách góp ý: ${error.message}` });
        return;
      }

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const normalized: AppFeedbackItem[] = ((data ?? []) as any[]).map((row) => ({
        id: row.id,
        user_id: row.user_id,
        club_id: row.club_id ?? null,
        type: row.type,
        category: row.category,
        title: row.title,
        description: row.description,
        screenshots: Array.isArray(row.screenshots) ? row.screenshots : [],
        device_context:
          row.device_context && typeof row.device_context === 'object'
            ? row.device_context
            : {},
        status: row.status,
        priority: row.priority,
        is_public_roadmap: Boolean(row.is_public_roadmap),
        upvote_count: Number(row.upvote_count ?? 0),
        admin_reply: row.admin_reply ?? null,
        admin_replied_by: row.admin_replied_by ?? null,
        admin_replied_at: row.admin_replied_at ?? null,
        created_at: row.created_at,
        updated_at: row.updated_at,
        author_name: row.author?.display_name || row.author?.full_name || 'Thành viên PickGo',
        author_avatar_url: row.author?.avatar_url ?? null,
        club_name: row.club?.name ?? null,
      }));

      setItems(normalized);
      const nextDrafts: Record<string, DraftState> = {};
      for (const item of normalized) {
        nextDrafts[item.id] = {
          status: item.status,
          priority: item.priority,
          is_public_roadmap: item.is_public_roadmap,
          admin_reply: item.admin_reply ?? '',
        };
      }
      setDrafts(nextDrafts);
      onNewCountChange?.(normalized.filter((x) => x.status === 'new').length);
    } finally {
      setLoading(false);
    }
  }, [supabase, onNewCountChange]);

  useEffect(() => {
    void loadFeedback();
  }, [loadFeedback]);

  // Deep-link scroll & 2-second gold highlight (#C9A227) for /admin?tab=feedback&id=<feedback_id>
  useEffect(() => {
    if (!highlightFeedbackId || loading || items.length === 0) return;
    const exists = items.some((x) => x.id === highlightFeedbackId);
    if (!exists) return;

    setActiveHighlightId(highlightFeedbackId);
    const scrollTimer = window.setTimeout(() => {
      const el = document.querySelector(`[data-testid="admin-feedback-card-${highlightFeedbackId}"]`);
      if (el instanceof HTMLElement) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }, 80);

    const clearTimer = window.setTimeout(() => {
      setActiveHighlightId((curr) => (curr === highlightFeedbackId ? null : curr));
    }, 2000);

    return () => {
      window.clearTimeout(scrollTimer);
      window.clearTimeout(clearTimer);
    };
  }, [highlightFeedbackId, loading, items]);

  const kpis = useMemo(() => {
    const newCount = items.filter((x) => x.status === 'new').length;
    const inProgressCount = items.filter(
      (x) => x.status === 'acknowledged' || x.status === 'in_progress',
    ).length;
    const openBugs = items.filter(
      (x) => x.type === 'bug' && x.status !== 'resolved' && x.status !== 'closed',
    ).length;
    const topFeatureVotes = items
      .filter((x) => x.type === 'feature')
      .reduce((max, x) => Math.max(max, x.upvote_count), 0);
    return { newCount, inProgressCount, openBugs, topFeatureVotes };
  }, [items]);

  const filteredItems = useMemo(() => {
    const list = items.filter((item) => {
      if (typeFilter !== 'all' && item.type !== typeFilter) return false;
      if (statusFilter !== 'all' && item.status !== statusFilter) return false;
      return true;
    });
    if (sortBy === 'upvotes') {
      return [...list].sort(
        (a, b) =>
          b.upvote_count - a.upvote_count ||
          new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
      );
    }
    return list;
  }, [items, typeFilter, statusFilter, sortBy]);

  const updateDraft = (id: string, patch: Partial<DraftState>) => {
    setDrafts((prev) => ({
      ...prev,
      [id]: {
        ...(prev[id] ?? {
          status: 'new',
          priority: 'normal',
          is_public_roadmap: false,
          admin_reply: '',
        }),
        ...patch,
      },
    }));
  };

  const handleSave = async (item: AppFeedbackItem) => {
    const draft = drafts[item.id];
    if (!draft || savingId) return;
    setSavingId(item.id);
    setNotice(null);

    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase as any).rpc('admin_update_app_feedback', {
        p_feedback_id: item.id,
        p_status: draft.status,
        p_priority: draft.priority,
        p_admin_reply: draft.admin_reply,
        p_is_public_roadmap: item.type === 'feature' ? draft.is_public_roadmap : false,
      });

      if (error) {
        setNotice({ type: 'err', text: `Lỗi lưu phiếu: ${error.message}` });
        return;
      }

      const updatedRow = (data ?? {}) as Partial<AppFeedbackItem>;
      setItems((prev) => {
        const next = prev.map((x) =>
          x.id === item.id
            ? {
                ...x,
                status: (updatedRow.status as FeedbackStatus) ?? draft.status,
                priority: (updatedRow.priority as FeedbackPriority) ?? draft.priority,
                is_public_roadmap:
                  typeof updatedRow.is_public_roadmap === 'boolean'
                    ? updatedRow.is_public_roadmap
                    : item.type === 'feature'
                      ? draft.is_public_roadmap
                      : false,
                admin_reply:
                  updatedRow.admin_reply !== undefined
                    ? updatedRow.admin_reply
                    : draft.admin_reply.trim() || null,
                admin_replied_at: updatedRow.admin_replied_at ?? x.admin_replied_at,
                updated_at: updatedRow.updated_at ?? new Date().toISOString(),
              }
            : x,
        );
        onNewCountChange?.(next.filter((x) => x.status === 'new').length);
        return next;
      });

      setNotice({
        type: 'ok',
        text: `Đã cập nhật phiếu "${item.title}" và gửi thông báo tới người gửi.`,
      });
    } finally {
      setSavingId(null);
    }
  };

  return (
    <div className="space-y-4" data-testid="admin-feedback-panel">
      {/* Header + Refresh */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div>
          <h2 className="text-base font-extrabold text-[#0F3D2E] flex items-center gap-2">
            <Bug className="w-4 h-4 text-[#C81E3A]" />
            Hộp xử lý Báo lỗi &amp; Đóng góp tính năng
          </h2>
          <p className="text-xs text-slate-500">
            Quản lý lỗi riêng tư, duyệt ý tưởng lên bảng vote cộng đồng và phản hồi trực tiếp cho người dùng.
          </p>
        </div>
        <button
          type="button"
          disabled={loading}
          onClick={() => void loadFeedback()}
          className="min-h-[40px] px-3.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-[#0F3D2E] inline-flex items-center gap-1.5"
        >
          <RefreshCw className={cn('w-3.5 h-3.5', loading && 'animate-spin')} />
          Làm mới
        </button>
      </div>

      {/* 4 Mini KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <div className="rounded-2xl bg-white border border-slate-200/80 p-3">
          <div className="text-[11px] font-semibold text-slate-500">Mới gửi</div>
          <div className="text-xl font-extrabold tabular-nums text-[#C81E3A] mt-0.5">
            {kpis.newCount}
          </div>
        </div>
        <div className="rounded-2xl bg-white border border-slate-200/80 p-3">
          <div className="text-[11px] font-semibold text-slate-500">Đang xử lý</div>
          <div className="text-xl font-extrabold tabular-nums text-[#0F3D2E] mt-0.5">
            {kpis.inProgressCount}
          </div>
        </div>
        <div className="rounded-2xl bg-white border border-slate-200/80 p-3">
          <div className="text-[11px] font-semibold text-slate-500">Báo lỗi chưa xong</div>
          <div className="text-xl font-extrabold tabular-nums text-amber-700 mt-0.5">
            {kpis.openBugs}
          </div>
        </div>
        <div className="rounded-2xl bg-white border border-slate-200/80 p-3">
          <div className="text-[11px] font-semibold text-slate-500">Ý tưởng nhiều vote</div>
          <div className="text-xl font-extrabold tabular-nums text-[#165B43] mt-0.5">
            {kpis.topFeatureVotes}
          </div>
        </div>
      </div>

      {notice && (
        <div
          className={cn(
            'rounded-xl border px-3.5 py-2.5 text-xs font-semibold',
            notice.type === 'ok'
              ? 'border-emerald-200 bg-[#ECFDF5] text-[#0F3D2E]'
              : 'border-rose-200 bg-rose-50 text-[#C81E3A]',
          )}
        >
          {notice.text}
        </div>
      )}

      {/* Quick Filter Bar */}
      <div className="rounded-2xl bg-white border border-slate-200/80 p-3 space-y-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'all', label: 'Tất cả' },
              { id: 'bug', label: '🐛 Báo lỗi' },
              { id: 'feature', label: '💡 Tính năng' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTypeFilter(t.id)}
              className={cn(
                'min-h-[36px] px-3 rounded-full text-xs font-bold transition',
                typeFilter === t.id
                  ? 'bg-[#0F3D2E] text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200',
              )}
            >
              {t.label}
            </button>
          ))}

          <div className="ml-auto flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSortBy(sortBy === 'newest' ? 'upvotes' : 'newest')}
              className="min-h-[36px] px-3 rounded-full border border-slate-200 bg-slate-50 text-xs font-bold text-slate-700 hover:bg-slate-100"
            >
              {sortBy === 'newest' ? 'Sắp xếp: Mới nhất' : 'Sắp xếp: Nhiều vote nhất'}
            </button>
          </div>
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
          {(
            [
              { id: 'all', label: 'Mọi trạng thái' },
              { id: 'new', label: 'Mới' },
              { id: 'acknowledged', label: 'Đã tiếp nhận' },
              { id: 'in_progress', label: 'Đang làm' },
              { id: 'resolved', label: 'Đã xong' },
              { id: 'closed', label: 'Đã đóng' },
            ] as const
          ).map((st) => (
            <button
              key={st.id}
              type="button"
              onClick={() => setStatusFilter(st.id)}
              className={cn(
                'min-h-[32px] px-2.5 rounded-full text-[11px] font-bold whitespace-nowrap shrink-0 transition',
                statusFilter === st.id
                  ? 'bg-[#165B43] text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200',
              )}
            >
              {st.label}
            </button>
          ))}
        </div>
      </div>

      {/* Feedback Cards */}
      {loading ? (
        <div className="py-10 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin text-[#0F3D2E]" />
          Đang tải danh sách báo lỗi &amp; góp ý...
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="rounded-2xl bg-white border border-dashed border-slate-200 p-8 text-center text-xs text-slate-500">
          Không có phiếu nào khớp bộ lọc hiện tại.
        </div>
      ) : (
        <div className="space-y-3">
          {filteredItems.map((item) => {
            const draft = drafts[item.id] ?? {
              status: item.status,
              priority: item.priority,
              is_public_roadmap: item.is_public_roadmap,
              admin_reply: item.admin_reply ?? '',
            };
            const priorityMeta = FEEDBACK_PRIORITY_META[item.priority] ?? FEEDBACK_PRIORITY_META.normal;
            const statusMeta = FEEDBACK_STATUS_META[item.status] ?? FEEDBACK_STATUS_META.new;
            const ctx = item.device_context ?? {};
            const avatarUrl = item.author_avatar_url
              ? resolveMediaUrl(item.author_avatar_url)
              : null;

            return (
              <article
                key={item.id}
                data-testid={`admin-feedback-card-${item.id}`}
                className={cn(
                  'rounded-2xl bg-white border p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04)] space-y-3 transition-all duration-300',
                  activeHighlightId === item.id
                    ? 'border-[#C9A227] ring-2 ring-[#C9A227]/70 bg-amber-50/30'
                    : 'border-slate-200',
                )}
              >
                {/* Author + Meta */}
                <div className="flex items-start justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2.5 min-w-0">
                    {avatarUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={avatarUrl}
                        alt={item.author_name || 'User'}
                        className="w-9 h-9 rounded-full object-cover border border-slate-200 shrink-0"
                      />
                    ) : (
                      <div className="w-9 h-9 rounded-full bg-[#0F3D2E]/10 text-[#0F3D2E] text-xs font-extrabold flex items-center justify-center shrink-0">
                        {(item.author_name || 'P').slice(0, 1).toUpperCase()}
                      </div>
                    )}
                    <div className="min-w-0">
                      <div className="text-xs font-extrabold text-slate-900 truncate">
                        {item.author_name || 'Thành viên PickGo'}
                        {item.club_name && (
                          <span className="ml-1.5 font-semibold text-[#165B43]">
                            • {item.club_name}
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {formatDateVi(item.created_at)} ·{' '}
                        {FEEDBACK_CATEGORY_LABELS[item.category] ?? 'Khác'}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span
                      className={cn(
                        'inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold',
                        item.type === 'bug'
                          ? 'bg-rose-50 text-[#C81E3A]'
                          : 'bg-amber-50 text-amber-900',
                      )}
                    >
                      {item.type === 'bug' ? (
                        <Bug className="w-3 h-3" />
                      ) : (
                        <Lightbulb className="w-3 h-3" />
                      )}
                      {item.type === 'bug' ? 'Báo lỗi' : 'Tính năng'}
                    </span>
                    <span
                      className={cn(
                        'px-2 py-0.5 rounded-full border text-[11px] font-bold',
                        priorityMeta.badgeClass,
                      )}
                    >
                      {priorityMeta.label}
                    </span>
                    <span
                      className={cn(
                        'px-2 py-0.5 rounded-full border text-[11px] font-bold',
                        statusMeta.badgeClass,
                      )}
                    >
                      {statusMeta.emoji} {statusMeta.label}
                    </span>
                    {item.type === 'feature' && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 text-[11px] font-bold tabular-nums">
                        <ThumbsUp className="w-3 h-3" /> {item.upvote_count}
                      </span>
                    )}
                  </div>
                </div>

                {/* Title & Description */}
                <div className="space-y-1">
                  <h3 className="text-sm font-extrabold text-[#0F172A]">{item.title}</h3>
                  <p className="text-xs text-slate-700 leading-relaxed whitespace-pre-line">
                    {item.description}
                  </p>
                </div>

                {/* Admin-only Device Context Box */}
                <div className="rounded-xl bg-slate-50 border border-slate-200/80 px-3 py-2 text-[11px] text-slate-600 flex items-center gap-2 flex-wrap">
                  <Smartphone className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span>
                    Trang: <strong className="text-slate-800">{ctx.page_path || '—'}</strong>
                  </span>
                  {ctx.os && <span>• {ctx.os}</span>}
                  {ctx.in_app_browser && <span>• {ctx.in_app_browser}</span>}
                  {ctx.is_pwa && <span className="font-bold text-[#0F3D2E]">• PWA</span>}
                  {ctx.viewport && <span>• {ctx.viewport}</span>}
                </div>

                {/* Screenshots */}
                {item.screenshots.length > 0 && (
                  <div className="flex items-center gap-2 flex-wrap">
                    {item.screenshots.map((shot, idx) => {
                      const url = resolveMediaUrl(shot) ?? shot;
                      return (
                        <button
                          key={`${item.id}-adm-shot-${idx}`}
                          type="button"
                          onClick={() => setLightboxUrl(url)}
                          className="w-16 h-16 rounded-xl overflow-hidden border border-slate-200 bg-slate-100 hover:opacity-90 transition"
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={url}
                            alt={`Ảnh đính kèm ${idx + 1}`}
                            className="w-full h-full object-cover"
                          />
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* Admin Triage Controls */}
                <div className="pt-3 border-t border-slate-100 space-y-2.5">
                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <label className="text-[11px] font-bold text-slate-600">Trạng thái</label>
                      <select
                        value={draft.status}
                        onChange={(e) =>
                          updateDraft(item.id, { status: e.target.value as FeedbackStatus })
                        }
                        className="w-full min-h-[42px] rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-xs font-bold text-slate-800"
                      >
                        <option value="new">Mới gửi</option>
                        <option value="acknowledged">Đã tiếp nhận</option>
                        <option value="in_progress">Đang làm</option>
                        <option value="resolved">Đã ra mắt / Sửa xong</option>
                        <option value="closed">Đã đóng</option>
                      </select>
                    </div>
                    <div className="space-y-1">
                      <label className="text-[11px] font-bold text-slate-600">Độ ưu tiên</label>
                      <select
                        value={draft.priority}
                        onChange={(e) =>
                          updateDraft(item.id, { priority: e.target.value as FeedbackPriority })
                        }
                        className="w-full min-h-[42px] rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-xs font-bold text-slate-800"
                      >
                        <option value="low">Thấp</option>
                        <option value="normal">Bình thường</option>
                        <option value="high">Cao</option>
                        <option value="urgent">Gấp</option>
                      </select>
                    </div>
                  </div>

                  {item.type === 'feature' && (
                    <label className="flex items-center justify-between gap-3 rounded-xl border border-[#0F3D2E]/20 bg-[#ECFDF5]/60 px-3 py-2.5 cursor-pointer min-h-[44px]">
                      <span className="text-xs font-bold text-[#0F3D2E] flex items-center gap-1.5">
                        <Globe className="w-4 h-4 text-[#165B43] shrink-0" />
                        Hiển thị lên Bảng Ý tưởng Cộng đồng (cho phép Vote)
                      </span>
                      <input
                        type="checkbox"
                        checked={draft.is_public_roadmap}
                        onChange={(e) =>
                          updateDraft(item.id, { is_public_roadmap: e.target.checked })
                        }
                        className="w-4 h-4 accent-[#0F3D2E]"
                      />
                    </label>
                  )}

                  {/* Reply box + 3 quick chips */}
                  <div className="space-y-1.5">
                    <label className="text-[11px] font-bold text-slate-600">
                      Phản hồi gửi tới người dùng
                    </label>
                    <div className="flex flex-wrap gap-1.5">
                      {ADMIN_REPLY_QUICK_CHIPS.map((chip) => (
                        <button
                          key={chip}
                          type="button"
                          onClick={() => updateDraft(item.id, { admin_reply: chip })}
                          className="px-2.5 py-1 rounded-full bg-slate-100 hover:bg-emerald-50 hover:text-[#0F3D2E] text-[11px] font-medium text-slate-600 transition text-left"
                        >
                          {chip}
                        </button>
                      ))}
                    </div>
                    <textarea
                      rows={2}
                      value={draft.admin_reply}
                      onChange={(e) => updateDraft(item.id, { admin_reply: e.target.value })}
                      placeholder="Nhập phản hồi của Admin PickGo..."
                      className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-base sm:text-xs text-slate-900 focus:border-[#0F3D2E] focus:bg-white focus:outline-none"
                    />
                  </div>

                  <button
                    type="button"
                    disabled={savingId === item.id}
                    onClick={() => void handleSave(item)}
                    data-testid={`admin-save-feedback-${item.id}`}
                    className="w-full min-h-[44px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-xs font-bold flex items-center justify-center gap-1.5 transition disabled:opacity-60"
                  >
                    {savingId === item.id ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Check className="w-4 h-4 text-[#C9A227]" />
                    )}
                    <span>
                      {savingId === item.id ? 'Đang lưu...' : '✓ Lưu & Thông báo người gửi'}
                    </span>
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Lightbox */}
      {lightboxUrl && (
        <div
          className="fixed inset-0 z-50 bg-black/85 flex items-center justify-center p-4"
          onClick={() => setLightboxUrl(null)}
          role="dialog"
          aria-modal="true"
        >
          <button
            type="button"
            onClick={() => setLightboxUrl(null)}
            aria-label="Đóng ảnh"
            className="absolute top-4 right-4 w-11 h-11 rounded-full bg-white/15 text-white flex items-center justify-center"
          >
            <X className="w-5 h-5" />
          </button>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={lightboxUrl}
            alt="Ảnh phóng to"
            onClick={(e) => e.stopPropagation()}
            className="max-w-full max-h-[85vh] rounded-2xl object-contain shadow-2xl"
          />
        </div>
      )}
    </div>
  );
}
