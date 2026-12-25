'use client';

import { useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import {
  Bug,
  CheckCircle2,
  Lightbulb,
  MessageSquareText,
  Plus,
  Sparkles,
  ThumbsUp,
  X,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { resolveMediaUrl } from '@/lib/media/storage-adapter';
import {
  FEEDBACK_CATEGORY_LABELS,
  FEEDBACK_STATUS_META,
  type AppFeedbackItem,
} from '@/lib/feedback/feedback-types';
import { cn } from '@/lib/utils';

const FeedbackComposerSheet = dynamic(
  () =>
    import('@/components/feedback/FeedbackComposerSheet').then(
      (m) => m.FeedbackComposerSheet,
    ),
  { ssr: false },
);

interface FeedbackHubClientProps {
  userId: string;
  defaultClubId: string | null;
  fromPath: string | null;
  initialTab?: 'community' | 'mine';
  initialCommunityItems: AppFeedbackItem[];
  initialMyItems: AppFeedbackItem[];
}

function formatShortDateVi(iso: string): string {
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

export function FeedbackHubClient({
  userId,
  defaultClubId,
  fromPath,
  initialTab = 'community',
  initialCommunityItems,
  initialMyItems,
}: FeedbackHubClientProps) {
  const supabase = useMemo(() => createClient(), []);
  const [activeTab, setActiveTab] = useState<'community' | 'mine'>(initialTab);
  const [communityItems, setCommunityItems] = useState<AppFeedbackItem[]>(initialCommunityItems);
  const [myItems, setMyItems] = useState<AppFeedbackItem[]>(initialMyItems);
  const [composerOpen, setComposerOpen] = useState(false);
  const [votingIds, setVotingIds] = useState<Set<string>>(() => new Set());
  const [toast, setToast] = useState<string | null>(null);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);

  const handleToggleUpvote = async (item: AppFeedbackItem) => {
    if (votingIds.has(item.id)) return;
    setVotingIds((prev) => new Set(prev).add(item.id));

    // Optimistic update
    const wasUpvoted = Boolean(item.viewer_upvoted);
    const optimisticCount = Math.max(0, item.upvote_count + (wasUpvoted ? -1 : 1));
    setCommunityItems((prev) =>
      prev.map((x) =>
        x.id === item.id
          ? { ...x, viewer_upvoted: !wasUpvoted, upvote_count: optimisticCount }
          : x,
      ),
    );

    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase as any).rpc('toggle_app_feedback_upvote', {
        p_feedback_id: item.id,
      });

      if (error) {
        // Revert optimistic update
        setCommunityItems((prev) =>
          prev.map((x) =>
            x.id === item.id
              ? { ...x, viewer_upvoted: wasUpvoted, upvote_count: item.upvote_count }
              : x,
          ),
        );
        return;
      }

      const payload = (data ?? {}) as { upvoted?: boolean; upvote_count?: number };
      setCommunityItems((prev) =>
        prev
          .map((x) =>
            x.id === item.id
              ? {
                  ...x,
                  viewer_upvoted: Boolean(payload.upvoted),
                  upvote_count:
                    typeof payload.upvote_count === 'number'
                      ? payload.upvote_count
                      : optimisticCount,
                }
              : x,
          )
          .sort((a, b) => b.upvote_count - a.upvote_count),
      );
    } finally {
      setVotingIds((prev) => {
        const next = new Set(prev);
        next.delete(item.id);
        return next;
      });
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] pb-24">
      <div className="max-w-2xl mx-auto">
        {/* Hero Card (PickGo Hub Template) */}
        <section className="mx-4 mt-3 rounded-3xl bg-gradient-to-br from-[#0F3D2E] to-[#165B43] text-white p-5 shadow-md space-y-3.5">
          <div className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-[11px] font-bold tracking-wide text-[#FDE68A]">
            <Sparkles className="w-3.5 h-3.5" />
            <span>PICKGO • FEEDBACK HUB</span>
          </div>

          <div className="space-y-1">
            <h1 className="text-xl font-extrabold tracking-tight">
              Báo lỗi &amp; Đóng góp ý tưởng
            </h1>
            <p className="text-xs text-emerald-100/90 leading-relaxed">
              Giúp đội ngũ PickGo sửa lỗi nhanh và xây đúng tính năng CLB bạn cần.
            </p>
          </div>

          <button
            type="button"
            data-testid="open-feedback-composer-btn"
            onClick={() => setComposerOpen(true)}
            className="w-full h-[46px] rounded-2xl bg-[#C9A227] hover:bg-[#b8921f] active:scale-[0.99] text-[#0F172A] text-sm font-bold flex items-center justify-center gap-2 transition shadow-sm"
          >
            <Plus className="w-4 h-4 stroke-[2.5]" />
            <span>Gửi báo lỗi / Đề xuất mới</span>
          </button>
        </section>

        {toast && (
          <div className="mx-4 mt-3 rounded-2xl border border-emerald-200 bg-[#ECFDF5] px-4 py-3 text-xs font-semibold text-[#0F3D2E] flex items-center justify-between gap-2">
            <span className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 text-[#165B43]" />
              {toast}
            </span>
            <button
              type="button"
              onClick={() => setToast(null)}
              className="p-1 text-slate-500 hover:text-slate-800"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* 2 Horizontal Pill Tabs */}
        <div className="mx-4 mt-3.5 flex items-center gap-2 overflow-x-auto no-scrollbar">
          <button
            type="button"
            data-testid="feedback-tab-community"
            onClick={() => setActiveTab('community')}
            className={cn(
              'h-9 px-4 rounded-full text-xs font-bold whitespace-nowrap transition shrink-0',
              activeTab === 'community'
                ? 'bg-[#0F3D2E] text-white shadow-xs'
                : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-50',
            )}
          >
            Ý tưởng cộng đồng ({communityItems.length})
          </button>
          <button
            type="button"
            data-testid="feedback-tab-mine"
            onClick={() => setActiveTab('mine')}
            className={cn(
              'h-9 px-4 rounded-full text-xs font-bold whitespace-nowrap transition shrink-0',
              activeTab === 'mine'
                ? 'bg-[#0F3D2E] text-white shadow-xs'
                : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-50',
            )}
          >
            Góp ý của tôi ({myItems.length})
          </button>
        </div>

        {/* Tab 1: Community Roadmap */}
        {activeTab === 'community' && (
          <div className="mx-4 mt-3 space-y-3">
            {communityItems.length === 0 ? (
              <div className="rounded-2xl bg-white border border-slate-200/80 p-8 text-center space-y-2">
                <Lightbulb className="w-8 h-8 text-[#C9A227] mx-auto" />
                <p className="text-sm font-bold text-slate-800">
                  Chưa có ý tưởng cộng đồng nào được mở bình chọn
                </p>
                <p className="text-xs text-slate-500">
                  Hãy là người đầu tiên đề xuất tính năng mới cho CLB của bạn!
                </p>
              </div>
            ) : (
              communityItems.map((item) => {
                const statusMeta = FEEDBACK_STATUS_META[item.status] ?? FEEDBACK_STATUS_META.new;
                const upvoted = Boolean(item.viewer_upvoted);
                return (
                  <article
                    key={item.id}
                    data-testid={`community-feedback-card-${item.id}`}
                    className="rounded-2xl bg-white border border-slate-200/80 p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04)] space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-700 text-[11px] font-bold">
                          {FEEDBACK_CATEGORY_LABELS[item.category] ?? 'Khác'}
                        </span>
                        <span
                          className={cn(
                            'px-2.5 py-0.5 rounded-full border text-[11px] font-bold',
                            statusMeta.badgeClass,
                          )}
                        >
                          {statusMeta.emoji} {statusMeta.label}
                        </span>
                      </div>
                      <span className="text-[11px] text-slate-400">
                        {formatShortDateVi(item.created_at)}
                      </span>
                    </div>

                    <div className="space-y-1">
                      <h2 className="text-sm font-extrabold text-[#0F172A] leading-snug">
                        {item.title}
                      </h2>
                      <p className="text-xs text-slate-600 leading-relaxed whitespace-pre-line">
                        {item.description}
                      </p>
                    </div>

                    <div className="pt-1 flex items-center justify-between gap-2">
                      <span className="text-[11px] text-slate-500 truncate">
                        Đề xuất bởi{' '}
                        <strong className="text-slate-700">{item.author_name || 'Thành viên PickGo'}</strong>
                      </span>

                      <button
                        type="button"
                        disabled={votingIds.has(item.id)}
                        data-testid={`upvote-btn-${item.id}`}
                        onClick={() => void handleToggleUpvote(item)}
                        className={cn(
                          'min-h-[40px] px-3.5 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 transition tabular-nums shrink-0',
                          upvoted
                            ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                            : 'bg-white text-slate-700 border-slate-200 hover:border-[#0F3D2E]/40 hover:bg-emerald-50/40',
                        )}
                      >
                        <ThumbsUp className={cn('w-3.5 h-3.5', upvoted && 'fill-current')} />
                        <span>Ủng hộ ({item.upvote_count})</span>
                      </button>
                    </div>
                  </article>
                );
              })
            )}
          </div>
        )}

        {/* Tab 2: My Submissions */}
        {activeTab === 'mine' && (
          <div className="mx-4 mt-3 space-y-3">
            {myItems.length === 0 ? (
              <div className="rounded-2xl bg-white border border-slate-200/80 p-8 text-center space-y-2">
                <MessageSquareText className="w-8 h-8 text-[#0F3D2E]/50 mx-auto" />
                <p className="text-sm font-bold text-slate-800">Bạn chưa gửi báo lỗi hay góp ý nào</p>
                <p className="text-xs text-slate-500">
                  Mọi báo lỗi bạn gửi đều được giữ riêng tư giữa bạn và đội ngũ Admin PickGo.
                </p>
              </div>
            ) : (
              myItems.map((item) => {
                const statusMeta = FEEDBACK_STATUS_META[item.status] ?? FEEDBACK_STATUS_META.new;
                return (
                  <article
                    key={item.id}
                    data-testid={`my-feedback-card-${item.id}`}
                    className="rounded-2xl bg-white border border-slate-200/80 p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04)] space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span
                          className={cn(
                            'inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold',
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
                          {item.type === 'bug' ? 'Báo lỗi' : 'Đề xuất'}
                        </span>
                        <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 text-[11px] font-semibold">
                          {FEEDBACK_CATEGORY_LABELS[item.category] ?? 'Khác'}
                        </span>
                        <span
                          className={cn(
                            'px-2.5 py-0.5 rounded-full border text-[11px] font-bold',
                            statusMeta.badgeClass,
                          )}
                        >
                          {statusMeta.emoji} {statusMeta.label}
                        </span>
                      </div>
                      <span className="text-[11px] text-slate-400">
                        {formatShortDateVi(item.created_at)}
                      </span>
                    </div>

                    <div className="space-y-1">
                      <h2 className="text-sm font-extrabold text-[#0F172A] leading-snug">
                        {item.title}
                      </h2>
                      <p className="text-xs text-slate-600 leading-relaxed whitespace-pre-line">
                        {item.description}
                      </p>
                    </div>

                    {item.screenshots.length > 0 && (
                      <div className="flex items-center gap-2 flex-wrap pt-0.5">
                        {item.screenshots.map((shot, idx) => {
                          const url = resolveMediaUrl(shot) ?? shot;
                          return (
                            <button
                              key={`${item.id}-shot-${idx}`}
                              type="button"
                              onClick={() => setLightboxUrl(url)}
                              className="w-16 h-16 rounded-xl overflow-hidden border border-slate-200 bg-slate-100 hover:opacity-90 transition"
                            >
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img
                                src={url}
                                alt={`Ảnh chụp ${idx + 1}`}
                                className="w-full h-full object-cover"
                              />
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {item.admin_reply && (
                      <div
                        data-testid={`admin-reply-box-${item.id}`}
                        className="rounded-xl bg-[#ECFDF5] border border-[#0F3D2E]/20 p-3 space-y-1"
                      >
                        <div className="text-[11px] font-extrabold text-[#0F3D2E] flex items-center justify-between gap-2">
                          <span>Phản hồi từ Admin PickGo</span>
                          {item.admin_replied_at && (
                            <span className="font-normal text-[#165B43]">
                              {formatShortDateVi(item.admin_replied_at)}
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-[#0F3D2E] leading-relaxed whitespace-pre-line">
                          {item.admin_reply}
                        </p>
                      </div>
                    )}
                  </article>
                );
              })
            )}
          </div>
        )}
      </div>

      {/* Lazy-loaded Composer Sheet */}
      {composerOpen && (
        <FeedbackComposerSheet
          userId={userId}
          defaultClubId={defaultClubId}
          fromPath={fromPath}
          onClose={() => setComposerOpen(false)}
          onSubmitted={(created) => {
            setMyItems((prev) => [created, ...prev]);
            setComposerOpen(false);
            setActiveTab('mine');
            setToast('Đã gửi phiếu thành công! Admin PickGo sẽ xem và phản hồi sớm nhất.');
          }}
        />
      )}

      {/* Image Lightbox */}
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
            alt="Ảnh chụp màn hình phóng to"
            onClick={(e) => e.stopPropagation()}
            className="max-w-full max-h-[85vh] rounded-2xl object-contain shadow-2xl"
          />
        </div>
      )}
    </div>
  );
}
