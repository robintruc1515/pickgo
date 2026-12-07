'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  CheckCircle2,
  ExternalLink,
  Globe,
  Loader2,
  Lock,
  Send,
  Users,
  X,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';
import {
  fetchUserPostableClubs,
  publishClubPost,
  type ClubPostType,
  type ClubPostVisibility,
  type PostableClubOption,
} from '@/lib/social/club-post-share';

export interface ShareToClubFeedModalProps {
  open: boolean;
  onClose: () => void;
  modalTitle: string;
  preferredClubId?: string | null;
  tournamentId?: string | null;
  postType?: ClubPostType;
  initialContent: string;
  title?: string | null;
  metadata?: Record<string, unknown>;
  defaultVisibility?: ClubPostVisibility;
}

export function ShareToClubFeedModal({
  open,
  onClose,
  modalTitle,
  preferredClubId = null,
  tournamentId = null,
  postType = 'tournament_recap',
  initialContent,
  title = null,
  metadata,
  defaultVisibility = 'club_only',
}: ShareToClubFeedModalProps) {
  const supabase = createClient();

  const [loadingClubs, setLoadingClubs] = useState(false);
  const [clubs, setClubs] = useState<PostableClubOption[]>([]);
  const [isLoggedIn, setIsLoggedIn] = useState<boolean>(true);
  const [targetClubId, setTargetClubId] = useState<string>('');
  const [content, setContent] = useState<string>(initialContent);
  const [visibility, setVisibility] = useState<ClubPostVisibility>(defaultVisibility);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [postedClubId, setPostedClubId] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setContent(initialContent);
    setVisibility(defaultVisibility);
    setErrorMsg(null);
    setPostedClubId(null);

    let cancelled = false;
    setLoadingClubs(true);

    void (async () => {
      try {
        const {
          data: { user },
        } = await supabase.auth.getUser();

        if (cancelled) return;

        if (!user) {
          setIsLoggedIn(false);
          setClubs([]);
          setTargetClubId('');
          return;
        }

        setIsLoggedIn(true);
        const list = await fetchUserPostableClubs(supabase, user.id);
        if (cancelled) return;

        setClubs(list);
        if (list.length > 0) {
          const preferredMatch = preferredClubId
            ? list.find((c) => c.id === preferredClubId)
            : undefined;
          setTargetClubId(preferredMatch?.id ?? list[0]!.id);
        } else {
          setTargetClubId('');
        }
      } finally {
        if (!cancelled) setLoadingClubs(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [open, initialContent, defaultVisibility, preferredClubId, supabase]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || postedClubId) return;
    setErrorMsg(null);

    setSubmitting(true);
    try {
      const res = await publishClubPost(supabase, {
        clubId: targetClubId,
        tournamentId,
        postType,
        visibility,
        title,
        content,
        metadata,
      });

      if (!res.ok) {
        setErrorMsg(res.error);
        return;
      }

      setPostedClubId(targetClubId);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-[1px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={modalTitle}
        data-testid="share-to-club-feed-modal"
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-lg bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl overflow-hidden max-h-[90dvh] flex flex-col"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3.5 border-b border-slate-100 bg-gradient-to-r from-[#0F3D2E] to-[#165B43] text-white shrink-0">
          <div className="min-w-0 pr-2">
            <h3 className="text-sm sm:text-base font-extrabold truncate">{modalTitle}</h3>
            <p className="text-[11px] text-emerald-100/90">
              Đăng trực tiếp lên Tường CLB (Feed) cho thành viên theo dõi
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="min-w-[44px] min-h-[44px] rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form
          onSubmit={handleSubmit}
          className="flex-1 min-h-0 flex flex-col"
        >
          <div className="flex-1 overflow-y-auto p-4 space-y-3.5">
          {loadingClubs ? (
            <div className="py-8 flex items-center justify-center gap-2 text-sm text-slate-500">
              <Loader2 className="w-4 h-4 animate-spin text-[#0F3D2E]" />
              <span>Đang tải danh sách CLB của bạn...</span>
            </div>
          ) : !isLoggedIn ? (
            <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 space-y-2">
              <p className="font-bold">Chưa đăng nhập tài khoản PickGo</p>
              <p className="text-xs leading-relaxed">
                Vui lòng đăng nhập để chia sẻ bảng xếp hạng hoặc kết quả trận đấu lên Tường CLB.
              </p>
            </div>
          ) : clubs.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700 space-y-2">
              <div className="flex items-center gap-2 font-bold text-[#0F3D2E]">
                <Users className="w-4 h-4" />
                <span>Bạn chưa tham gia CLB nào</span>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                Bạn cần là thành viên của ít nhất một CLB để đăng bài lên Tường nhà CLB.
              </p>
            </div>
          ) : (
            <>
              {/* Target Club Picker */}
              <div className="space-y-1.5">
                <label
                  htmlFor="share-target-club-select"
                  className="text-xs font-bold text-slate-700"
                >
                  Chọn CLB đăng bài
                </label>
                {clubs.length === 1 ? (
                  <div className="rounded-xl border border-[#0F3D2E]/25 bg-[#ECFDF5] px-3 py-2.5 text-sm font-bold text-[#0F3D2E]">
                    {clubs[0]!.name}
                  </div>
                ) : (
                  <select
                    id="share-target-club-select"
                    value={targetClubId}
                    onChange={(e) => setTargetClubId(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-base font-semibold text-[#0F172A] focus:outline-none focus:ring-2 focus:ring-[#0F3D2E]/20 focus:border-[#0F3D2E]"
                  >
                    {clubs.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              {/* Visibility Picker */}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setVisibility('club_only')}
                  className={`flex-1 min-h-[44px] rounded-xl border px-3 text-xs font-bold flex items-center justify-center gap-1.5 transition ${
                    visibility === 'club_only'
                      ? 'border-[#0F3D2E] bg-[#ECFDF5] text-[#0F3D2E]'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  <Lock className="w-3.5 h-3.5" />
                  Nội bộ CLB
                </button>
                <button
                  type="button"
                  onClick={() => setVisibility('public_community')}
                  className={`flex-1 min-h-[44px] rounded-xl border px-3 text-xs font-bold flex items-center justify-center gap-1.5 transition ${
                    visibility === 'public_community'
                      ? 'border-[#0F3D2E] bg-[#ECFDF5] text-[#0F3D2E]'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  <Globe className="w-3.5 h-3.5" />
                  Cộng đồng
                </button>
              </div>

              {/* Editable Content Preview */}
              <div className="space-y-1.5">
                <label
                  htmlFor="share-club-post-content"
                  className="text-xs font-bold text-slate-700"
                >
                  Nội dung bài đăng (có thể chỉnh sửa trước khi đăng)
                </label>
                <textarea
                  id="share-club-post-content"
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                  rows={7}
                  className="w-full rounded-xl border border-slate-300 bg-white p-3 text-base leading-relaxed text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0F3D2E]/20 focus:border-[#0F3D2E]"
                />
              </div>
            </>
          )}

          {errorMsg && (
            <div
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700"
            >
              {errorMsg}
            </div>
          )}

          {postedClubId && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 space-y-2">
              <div className="flex items-center gap-2 text-xs font-bold text-[#0F3D2E]">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>Đã chia sẻ thành công lên Tường CLB!</span>
              </div>
              <Link
                href={`/clubs/${postedClubId}/chat?tab=feed`}
                onClick={onClose}
                className="inline-flex items-center gap-1.5 text-xs font-extrabold text-[#0F3D2E] underline underline-offset-2"
              >
                <span>Xem bài viết trên Tường CLB</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </Link>
            </div>
          )}

          </div>

          {/* Footer Actions */}
          <div className="shrink-0 flex items-center gap-2 px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] border-t border-slate-100 bg-white">
            <Button
              type="button"
              variant="outline"
              onClick={onClose}
              className="flex-1 min-h-[46px] rounded-xl font-semibold"
            >
              {postedClubId ? 'Đóng' : 'Hủy'}
            </Button>
            {!postedClubId && isLoggedIn && clubs.length > 0 && (
              <Button
                type="submit"
                disabled={submitting || loadingClubs || !targetClubId || !content.trim()}
                data-testid="confirm-share-club-feed-btn"
                className="flex-[1.5] min-h-[46px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white font-bold text-sm"
              >
                {submitting ? (
                  <Loader2 className="w-4 h-4 animate-spin mr-1.5" />
                ) : (
                  <Send className="w-4 h-4 mr-1.5 text-[#C9A227]" />
                )}
                Đăng lên Tường CLB
              </Button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}
