'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Check, Globe, Loader2, Search, UserMinus, Users, X } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { resolveMediaUrl } from '@/lib/media/storage-adapter';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export interface TaggedPersonItem {
  user_id: string;
  display_name: string;
  avatar_url: string | null;
  club_label?: string | null;
}

export function TagPeopleSheet({
  open,
  clubId,
  selectedPeople,
  onChangeSelected,
  onClose,
}: {
  open: boolean;
  clubId: string | null;
  selectedPeople: TaggedPersonItem[];
  onChangeSelected: (next: TaggedPersonItem[]) => void;
  onClose: () => void;
}) {
  const supabase = useMemo(() => createClient(), []);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<
    Array<{
      user_id: string;
      display_name: string;
      avatar_url: string | null;
      club_label: string;
      is_same_club: boolean;
      is_global_result: boolean;
    }>
  >([]);
  const [loading, setLoading] = useState(false);
  const [isSuperAdmin, setIsSuperAdmin] = useState(false);

  useEffect(() => {
    if (!open) return;
    let active = true;
    void supabase.auth.getSession().then(async ({ data: { session } }) => {
      if (!active || !session?.user?.id) return;
      const { data } = await supabase
        .from('profiles')
        .select('is_platform_admin')
        .eq('id', session.user.id)
        .maybeSingle();
      if (active && data?.is_platform_admin) {
        setIsSuperAdmin(true);
      }
    });
    return () => {
      active = false;
    };
  }, [open, supabase]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);

    const timer = window.setTimeout(async () => {
      const { data, error } = await supabase.rpc('search_mentionable_users', {
        p_query: query.trim(),
        p_club_id: clubId && clubId.length >= 32 ? clubId : null,
        p_limit: 25,
      });
      if (cancelled) return;
      if (!error && Array.isArray(data)) {
        setResults(data);
        if (data.some((r) => r.is_global_result)) {
          setIsSuperAdmin(true);
        }
      } else {
        setResults([]);
      }
      setLoading(false);
    }, 200);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, query, clubId, supabase]);

  if (!open) return null;

  const selectedIdSet = new Set(selectedPeople.map((p) => p.user_id));

  const togglePerson = (person: TaggedPersonItem) => {
    if (selectedIdSet.has(person.user_id)) {
      onChangeSelected(selectedPeople.filter((p) => p.user_id !== person.user_id));
    } else {
      onChangeSelected([...selectedPeople, person]);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Gắn thẻ bạn bè"
      data-testid="tag-people-sheet"
      className="fixed inset-0 z-[70] bg-black/65 flex items-end sm:items-center justify-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-t-3xl sm:rounded-2xl max-w-md w-full max-h-[88dvh] flex flex-col overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3.5 bg-gradient-to-r from-[#0F3D2E] to-[#165B43] text-white flex items-center justify-between shrink-0 border-b border-[#C9A227]/35">
          <div className="flex items-center gap-2 min-w-0">
            <Users className="w-4 h-4 text-[#F4D77B] shrink-0" />
            <h3 className="font-bold text-base truncate">Gắn thẻ bạn bè</h3>
            {isSuperAdmin && (
              <span
                data-testid="tag-sheet-global-pill"
                className="inline-flex items-center gap-1 rounded-full bg-white/15 border border-[#C9A227]/50 px-2 py-0.5 text-[11px] font-bold text-[#F4D77B] shrink-0"
              >
                <Globe className="w-3 h-3" />
                🌐 Toàn PickGo
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng gắn thẻ bạn bè"
            className="min-w-[40px] min-h-[40px] rounded-full hover:bg-white/15 flex items-center justify-center"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Search Input */}
        <div className="p-3 border-b border-slate-100 space-y-2.5 shrink-0 bg-slate-50/70">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              data-testid="tag-people-search-input"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={
                isSuperAdmin
                  ? 'Tìm bất kỳ thành viên nào trên PickGo...'
                  : 'Tìm đồng đội cùng CLB hoặc bạn bè...'
              }
              className="w-full min-h-[46px] rounded-xl border border-slate-200 bg-white pl-10 pr-9 text-base text-[#0F172A] placeholder:text-slate-400 focus:outline-none focus:border-[#0F3D2E]"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Xóa tìm kiếm"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 w-7 h-7 rounded-full hover:bg-slate-100 flex items-center justify-center text-slate-400"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          {selectedPeople.length > 0 && (
            <div className="flex flex-wrap gap-1.5 max-h-20 overflow-y-auto">
              {selectedPeople.map((p) => (
                <span
                  key={p.user_id}
                  className="inline-flex items-center gap-1 rounded-full bg-[#ECFDF5] border border-[#0F3D2E]/25 pl-2.5 pr-1.5 py-1 text-xs font-semibold text-[#0F3D2E]"
                >
                  <span className="truncate max-w-[140px]">{p.display_name}</span>
                  <button
                    type="button"
                    onClick={() => togglePerson(p)}
                    aria-label={`Bỏ gắn thẻ ${p.display_name}`}
                    className="w-5 h-5 rounded-full hover:bg-[#0F3D2E]/10 flex items-center justify-center"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>

        {/* Candidate List */}
        <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
          {loading ? (
            <div className="py-10 flex flex-col items-center justify-center gap-2 text-slate-500 text-xs">
              <Loader2 className="w-5 h-5 animate-spin text-[#0F3D2E]" />
              <span>Đang tìm danh sách thành viên...</span>
            </div>
          ) : results.length === 0 ? (
            <div className="py-10 px-4 text-center text-xs text-slate-500">
              Không tìm thấy thành viên phù hợp.
            </div>
          ) : (
            results.map((r) => {
              const checked = selectedIdSet.has(r.user_id);
              return (
                <button
                  key={r.user_id}
                  type="button"
                  data-testid="tag-people-row"
                  onClick={() =>
                    togglePerson({
                      user_id: r.user_id,
                      display_name: r.display_name,
                      avatar_url: r.avatar_url,
                      club_label: r.club_label,
                    })
                  }
                  className={cn(
                    'w-full px-4 py-2.5 min-h-[52px] flex items-center gap-3 text-left transition',
                    checked ? 'bg-[#ECFDF5]/70' : 'hover:bg-slate-50',
                  )}
                >
                  <div className="w-9 h-9 rounded-full bg-[#ECFDF5] border border-[#0F3D2E]/15 text-[#0F3D2E] font-bold text-xs flex items-center justify-center overflow-hidden shrink-0">
                    {r.avatar_url ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={resolveMediaUrl(r.avatar_url) ?? r.avatar_url}
                        alt=""
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      r.display_name.charAt(0).toUpperCase()
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-bold text-[#0F172A] truncate">
                      {r.display_name}
                    </div>
                    <div className="text-xs text-slate-500 truncate">{r.club_label}</div>
                  </div>
                  <span
                    className={cn(
                      'w-6 h-6 rounded-full border flex items-center justify-center shrink-0 transition',
                      checked
                        ? 'bg-[#0F3D2E] border-[#0F3D2E] text-white'
                        : 'border-slate-300 bg-white',
                    )}
                  >
                    {checked && <Check className="w-3.5 h-3.5" />}
                  </span>
                </button>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div className="shrink-0 border-t border-slate-100 bg-white px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <Button
            type="button"
            data-testid="tag-people-done-btn"
            onClick={onClose}
            className="w-full min-h-[48px] bg-[#0F3D2E] hover:bg-[#165B43] font-semibold"
          >
            {selectedPeople.length > 0
              ? `Xong (${selectedPeople.length} người)`
              : 'Xong'}
          </Button>
        </div>
      </div>
    </div>
  );
}

/**
 * Facebook-style inline header fragment:
 * - 1 person: `cùng với [Người A]`
 * - 2 people: `cùng với [Người A] và [Người B]`
 * - >= 3 people: `cùng với [Người A] và N người khác` (tapping `N người khác` opens full list)
 */
export function FacebookTaggedPeopleInline({
  taggedPeople,
  interactiveLinks = true,
  onOpenOthersList,
}: {
  taggedPeople: TaggedPersonItem[];
  interactiveLinks?: boolean;
  onOpenOthersList?: () => void;
}) {
  if (taggedPeople.length === 0) return null;

  const first = taggedPeople[0]!;
  const second = taggedPeople[1];
  const othersCount = taggedPeople.length - 1;

  const renderPerson = (p: TaggedPersonItem) =>
    interactiveLinks ? (
      <Link
        href={`/members/${p.user_id}`}
        className="font-bold text-[#165B43] hover:underline"
      >
        {p.display_name}
      </Link>
    ) : (
      <strong className="font-bold text-[#165B43]">{p.display_name}</strong>
    );

  if (taggedPeople.length === 1) {
    return (
      <span className="text-[14px] sm:text-[15px] text-slate-600">
        {' '}
        cùng với {renderPerson(first)}
      </span>
    );
  }

  if (taggedPeople.length === 2 && second) {
    return (
      <span className="text-[14px] sm:text-[15px] text-slate-600">
        {' '}
        cùng với {renderPerson(first)} và {renderPerson(second)}
      </span>
    );
  }

  return (
    <span className="text-[14px] sm:text-[15px] text-slate-600">
      {' '}
      cùng với {renderPerson(first)} và{' '}
      {onOpenOthersList ? (
        <button
          type="button"
          onClick={onOpenOthersList}
          className="font-bold text-[#165B43] hover:underline"
        >
          {othersCount} người khác
        </button>
      ) : (
        <strong className="font-bold text-[#165B43]">{othersCount} người khác</strong>
      )}
    </span>
  );
}

export function TaggedPeopleListModal({
  open,
  people,
  currentUserId,
  canRemoveUser,
  onRemoveTag,
  onClose,
}: {
  open: boolean;
  people: TaggedPersonItem[];
  currentUserId?: string | null;
  canRemoveUser?: (userId: string) => boolean;
  onRemoveTag?: (userId: string) => void | Promise<void>;
  onClose: () => void;
}) {
  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Danh sách người được gắn thẻ"
      className="fixed inset-0 z-[75] bg-black/65 flex items-end sm:items-center justify-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-t-3xl sm:rounded-2xl max-w-sm w-full max-h-[80dvh] flex flex-col overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 border-b flex items-center justify-between">
          <h4 className="font-bold text-sm text-[#0F172A]">
            Mọi người trong bài viết ({people.length})
          </h4>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="min-w-[38px] min-h-[38px] rounded-full hover:bg-slate-100 flex items-center justify-center"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="overflow-y-auto divide-y divide-slate-100 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          {people.map((p) => {
            const removable =
              Boolean(onRemoveTag) &&
              (canRemoveUser ? canRemoveUser(p.user_id) : p.user_id === currentUserId);
            return (
              <div
                key={p.user_id}
                className="px-4 py-2.5 min-h-[52px] flex items-center justify-between gap-2.5"
              >
                <Link
                  href={`/members/${p.user_id}`}
                  onClick={onClose}
                  className="flex items-center gap-2.5 min-w-0 flex-1"
                >
                  <div className="w-9 h-9 rounded-full bg-[#ECFDF5] text-[#0F3D2E] font-bold text-xs flex items-center justify-center overflow-hidden shrink-0">
                    {p.avatar_url ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={resolveMediaUrl(p.avatar_url) ?? p.avatar_url}
                        alt=""
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      p.display_name.charAt(0).toUpperCase()
                    )}
                  </div>
                  <span className="text-sm font-bold text-[#0F172A] hover:underline truncate">
                    {p.display_name}
                  </span>
                </Link>
                {removable && onRemoveTag && (
                  <button
                    type="button"
                    onClick={() => void onRemoveTag(p.user_id)}
                    className="min-h-[36px] px-2.5 rounded-lg border border-red-200 text-xs font-semibold text-red-600 hover:bg-red-50 inline-flex items-center gap-1 shrink-0"
                  >
                    <UserMinus className="w-3.5 h-3.5" />
                    Gỡ thẻ
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
