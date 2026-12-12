'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Ghost,
  Link2,
  Loader2,
  Phone,
  Search,
  Trophy,
  Users,
  X,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { resolveMediaUrl } from '@/lib/media/storage-adapter';
import { cn } from '@/lib/utils';

export interface LinkGhostTarget {
  player_id: string;
  display_name: string;
  gender?: string | null;
  source_scope?: 'club' | 'standalone_tournament' | 'orphan' | string | null;
  club_name?: string | null;
  tournament_names?: string[];
  tournaments_count?: number;
  matches_count?: number;
  trophy_count?: number;
  contact_phone?: string | null;
}

export interface LinkableAccountCandidate {
  user_id: string;
  display_name: string;
  avatar_url: string | null;
  gender: string | null;
  email: string | null;
  phone_number: string | null;
  is_suspended: boolean;
  existing_player_id: string | null;
  existing_matches_count: number;
  existing_tournaments_count: number;
  club_names: string[];
}

export interface LinkGhostAccountResult {
  mode: 'direct_attach' | 'merge_into_existing';
  ghost_player_id: string;
  ghost_name: string;
  target_user_id: string;
  target_display_name: string;
  final_player_id: string;
}

export interface LinkGhostAccountModalProps {
  open: boolean;
  ghost: LinkGhostTarget | null;
  onClose: () => void;
  onLinked: (result: LinkGhostAccountResult) => void;
}

export function LinkGhostAccountModal({
  open,
  ghost,
  onClose,
  onLinked,
}: LinkGhostAccountModalProps) {
  const supabase = useMemo(() => createClient(), []);
  const [query, setQuery] = useState('');
  const [candidates, setCandidates] = useState<LinkableAccountCandidate[]>([]);
  const [searching, setSearching] = useState(false);
  const [selected, setSelected] = useState<LinkableAccountCandidate | null>(null);
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !ghost) return;
    setQuery(ghost.display_name || '');
    setSelected(null);
    setReason('');
    setErrorMsg(null);
  }, [open, ghost]);

  useEffect(() => {
    if (!open || !ghost) return;
    let active = true;
    const timer = setTimeout(async () => {
      setSearching(true);
      setErrorMsg(null);
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { data, error } = await (supabase as any).rpc(
          'admin_search_linkable_accounts',
          {
            p_query: query.trim() || null,
            p_limit: 20,
          },
        );
        if (!active) return;
        if (error) {
          setErrorMsg(error.message);
          setCandidates([]);
        } else {
          setCandidates(Array.isArray(data) ? (data as LinkableAccountCandidate[]) : []);
        }
      } finally {
        if (active) setSearching(false);
      }
    }, 300);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [open, ghost, query, supabase]);

  if (!open || !ghost) return null;

  const isStandalone = ghost.source_scope !== 'club';
  const tournamentSummary =
    ghost.tournament_names && ghost.tournament_names.length > 0
      ? ghost.tournament_names.join(', ')
      : null;

  const handleConfirm = async () => {
    if (!selected || submitting) return;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase as any).rpc('admin_link_ghost_to_user', {
        p_ghost_player_id: ghost.player_id,
        p_target_user_id: selected.user_id,
        p_reason: reason.trim() || null,
      });

      if (error) {
        setErrorMsg(error.message);
        return;
      }

      const payload = data as LinkGhostAccountResult | null;
      onLinked(
        payload ?? {
          mode: selected.existing_matches_count > 0 ? 'merge_into_existing' : 'direct_attach',
          ghost_player_id: ghost.player_id,
          ghost_name: ghost.display_name,
          target_user_id: selected.user_id,
          target_display_name: selected.display_name,
          final_player_id: ghost.player_id,
        },
      );
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Liên kết Ghost ${ghost.display_name}`}
      data-testid="link-ghost-account-modal"
      className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-xs p-0 sm:p-4"
      onClick={() => !submitting && onClose()}
    >
      <div
        className="w-full max-w-lg max-h-[90dvh] flex flex-col rounded-t-3xl sm:rounded-3xl bg-white shadow-2xl overflow-hidden pb-[max(1rem,env(safe-area-inset-bottom))]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-4 sm:px-5 py-3.5 border-b border-slate-100 bg-gradient-to-r from-[#0F3D2E] to-[#165B43] text-white shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Link2 className="w-4 h-4 text-[#F4D77B] shrink-0" />
            <h3 className="text-sm sm:text-base font-extrabold truncate">
              Liên kết Ghost với tài khoản PickGo
            </h3>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label="Đóng"
            className="w-9 h-9 rounded-full bg-white/15 flex items-center justify-center text-white hover:bg-white/25 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 sm:p-5 space-y-3.5 overflow-y-auto flex-1">
          {/* Source Ghost Summary */}
          <div className="rounded-2xl bg-amber-50/75 border border-[#C9A227]/35 p-3.5 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <span className="inline-flex items-center gap-1 text-[11px] font-extrabold text-amber-900">
                <Ghost className="w-3.5 h-3.5" />
                Hồ sơ Ghost nguồn
              </span>
              {isStandalone ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 border border-[#C9A227]/45 px-2 py-0.5 text-[10px] font-extrabold text-amber-900">
                  <Trophy className="w-3 h-3 text-[#C9A227]" />
                  {tournamentSummary ? `Giải độc lập • ${tournamentSummary}` : 'Giải độc lập'}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 border border-emerald-200 px-2 py-0.5 text-[10px] font-extrabold text-[#0F3D2E]">
                  <Users className="w-3 h-3" />
                  {ghost.club_name || 'Thuộc CLB'}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm sm:text-base font-extrabold text-slate-900">
                {ghost.display_name}
              </p>
              <span className="text-xs font-bold text-slate-700 tabular-nums">
                {ghost.tournaments_count ?? 0} giải • {ghost.matches_count ?? 0} trận
              </span>
            </div>

            {ghost.contact_phone && (
              <p className="text-xs font-semibold text-[#0F3D2E] inline-flex items-center gap-1 tabular-nums">
                <Phone className="w-3 h-3" />
                SĐT đăng ký: {ghost.contact_phone}
              </p>
            )}
          </div>

          {/* Search Real Account */}
          <div className="space-y-2">
            <label className="block text-xs font-extrabold text-slate-700">
              Tìm tài khoản thật theo Tên, SĐT hoặc Email
            </label>
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Nhập tên VĐV, số điện thoại hoặc email..."
                data-testid="link-ghost-search-input"
                className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-[#F8FAFC] pl-10 pr-10 text-base text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0F3D2E]/30 focus:border-[#0F3D2E]"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label="Xóa từ khóa"
                  className="absolute right-1 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full flex items-center justify-center text-slate-400 hover:text-slate-600"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            <div
              data-testid="link-ghost-candidates-list"
              className="max-h-56 overflow-y-auto space-y-1.5 rounded-2xl border border-slate-200/80 p-2 bg-[#F8FAFC]"
            >
              {searching ? (
                <div className="py-6 flex items-center justify-center gap-2 text-xs text-slate-500">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Đang tìm tài khoản PickGo...
                </div>
              ) : candidates.length === 0 ? (
                <p className="text-xs text-slate-500 text-center py-6">
                  Không tìm thấy tài khoản phù hợp. Hãy thử SĐT hoặc Email.
                </p>
              ) : (
                candidates.map((cand) => {
                  const isActive = selected?.user_id === cand.user_id;
                  return (
                    <button
                      key={cand.user_id}
                      type="button"
                      disabled={cand.is_suspended}
                      onClick={() => setSelected(cand)}
                      data-testid={`link-ghost-candidate-${cand.user_id}`}
                      className={cn(
                        'w-full min-h-[54px] flex items-center gap-3 rounded-xl px-3 py-2 text-left transition border',
                        isActive
                          ? 'bg-[#0F3D2E] text-white border-[#0F3D2E] shadow-xs'
                          : 'bg-white text-slate-800 border-slate-100 hover:border-slate-300',
                        cand.is_suspended && 'opacity-50 cursor-not-allowed',
                      )}
                    >
                      <div
                        className={cn(
                          'w-9 h-9 rounded-xl flex items-center justify-center font-extrabold text-xs shrink-0 overflow-hidden',
                          isActive ? 'bg-white/20 text-white' : 'bg-[#0F3D2E]/10 text-[#0F3D2E]',
                        )}
                      >
                        {cand.avatar_url ? (
                          <img
                            src={resolveMediaUrl(cand.avatar_url) ?? undefined}
                            alt={cand.display_name}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          cand.display_name.charAt(0).toUpperCase()
                        )}
                      </div>

                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-xs sm:text-sm font-bold truncate">
                            {cand.display_name}
                          </p>
                          <span
                            className={cn(
                              'rounded-md px-1.5 py-0.5 text-[10px] font-bold tabular-nums shrink-0',
                              isActive
                                ? 'bg-white/15 text-[#F4D77B]'
                                : 'bg-slate-100 text-slate-600',
                            )}
                          >
                            {cand.existing_matches_count} trận
                          </span>
                        </div>
                        <p
                          className={cn(
                            'text-[11px] truncate tabular-nums',
                            isActive ? 'text-emerald-100' : 'text-slate-500',
                          )}
                        >
                          {cand.phone_number || cand.email || 'Chưa có SĐT/Email'}
                          {cand.club_names.length > 0 ? ` • ${cand.club_names.join(', ')}` : ''}
                        </p>
                      </div>

                      {isActive && (
                        <CheckCircle2 className="w-4 h-4 text-[#F4D77B] shrink-0" />
                      )}
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Selected Branch Preview */}
          {selected && (
            <div
              data-testid="link-ghost-branch-preview"
              className="rounded-2xl bg-emerald-50/80 border border-emerald-200 p-3.5 text-xs text-[#0F3D2E] space-y-1.5"
            >
              {selected.existing_matches_count > 0 ? (
                <p className="font-extrabold leading-relaxed">
                  Tài khoản đã có {selected.existing_matches_count} trận → Gộp toàn bộ{' '}
                  {ghost.matches_count ?? 0} trận từ giải đấu vào hồ sơ chính của{' '}
                  <span className="underline">{selected.display_name}</span>.
                </p>
              ) : (
                <p className="font-extrabold leading-relaxed">
                  Tài khoản chưa có trận → Gắn trực tiếp tài khoản{' '}
                  <span className="underline">{selected.display_name}</span> vào hồ sơ Ghost này
                  (bảo toàn 100% lịch sử trận).
                </p>
              )}
              <p className="text-[11px] text-emerald-900/80">
                Mọi trận đấu, đội hình, Cúp và danh hiệu đều được giữ nguyên và ghi nhận vào nhật ký kiểm toán.
              </p>
            </div>
          )}

          {/* Optional reason */}
          <div className="space-y-1">
            <label className="block text-xs font-bold text-slate-700">
              Lý do liên kết (tùy chọn)
            </label>
            <input
              type="text"
              value={reason}
              disabled={submitting}
              onChange={(e) => setReason(e.target.value)}
              placeholder="VD: VĐV đã cài app PickGo, khớp SĐT đăng ký"
              data-testid="link-ghost-reason-input"
              className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-white px-3 text-base text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0F3D2E]/30 focus:border-[#0F3D2E]"
            />
          </div>

          {errorMsg && (
            <div
              data-testid="link-ghost-error"
              className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-[#C81E3A]"
            >
              {errorMsg}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 sm:px-5 pt-3 border-t border-slate-100 flex items-center gap-2 bg-white shrink-0">
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className="min-h-[44px] px-4 rounded-xl bg-slate-100 text-slate-700 text-sm font-bold hover:bg-slate-200 transition"
          >
            Hủy
          </button>
          <button
            type="button"
            disabled={!selected || submitting}
            data-testid="link-ghost-confirm-btn"
            onClick={() => void handleConfirm()}
            className="flex-1 min-h-[44px] rounded-xl bg-[#0F3D2E] text-white text-sm font-extrabold hover:bg-[#165B43] transition disabled:opacity-45 inline-flex items-center justify-center gap-1.5"
          >
            {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
            <span>✓ Xác nhận liên kết</span>
          </button>
        </div>
      </div>
    </div>
  );
}
