'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { Globe, Loader2, Users } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import { resolveMediaUrl } from '@/lib/media/storage-adapter';
import {
  applyMentionInsertion,
  detectActiveMentionQuery,
  parseMentionSegments,
  type ActiveMentionTrigger,
  type MentionedUserToken,
} from '@/lib/social/mention-utils';

export interface MentionMember {
  user_id: string;
  display_name: string;
  avatar_url: string | null;
  role: string;
  club_label?: string | null;
  is_same_club?: boolean;
  is_global_result?: boolean;
}

export interface MentionSelection {
  mentionedUserIds: string[];
  isMentionAll: boolean;
  mentionedUsers?: MentionedUserToken[];
}

interface RpcMentionCandidate {
  user_id: string;
  display_name: string;
  avatar_url: string | null;
  club_label: string;
  is_same_club: boolean;
  is_global_result: boolean;
}

let cachedAdminCheckUid: string | null = null;
let cachedIsPlatformAdmin = false;

async function resolveCurrentUserIsPlatformAdmin(
  supabase: ReturnType<typeof createClient>,
): Promise<boolean> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  const uid = session?.user?.id ?? null;
  if (!uid) return false;
  if (cachedAdminCheckUid === uid) return cachedIsPlatformAdmin;

  const { data } = await supabase
    .from('profiles')
    .select('is_platform_admin')
    .eq('id', uid)
    .maybeSingle();

  cachedAdminCheckUid = uid;
  cachedIsPlatformAdmin = Boolean(data?.is_platform_admin);
  return cachedIsPlatformAdmin;
}

export function MentionTextarea({
  value,
  onChange,
  members,
  clubId,
  isStaff,
  isPlatformAdmin: isPlatformAdminProp,
  placeholder,
  rows = 2,
  variant = 'default',
  dropdownPlacement,
  onMentionsChange,
  onEnterSubmit,
  onTyping,
  dataTestId,
}: {
  value: string;
  onChange: (val: string) => void;
  members: MentionMember[];
  clubId?: string | null;
  isStaff: boolean;
  isPlatformAdmin?: boolean;
  placeholder?: string;
  rows?: number;
  variant?: 'default' | 'messenger' | 'comment';
  dropdownPlacement?: 'top' | 'bottom';
  onMentionsChange?: (sel: MentionSelection) => void;
  onEnterSubmit?: () => void;
  onTyping?: () => void;
  dataTestId?: string;
}) {
  const supabase = useMemo(() => createClient(), []);
  const [trigger, setTrigger] = useState<ActiveMentionTrigger | null>(null);
  const [rpcResults, setRpcResults] = useState<RpcMentionCandidate[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [isSuperAdmin, setIsSuperAdmin] = useState(Boolean(isPlatformAdminProp));
  const [trackedUsers, setTrackedUsers] = useState<MentionedUserToken[]>([]);
  const [mentionAll, setMentionAll] = useState(false);
  const ref = useRef<HTMLTextAreaElement | null>(null);

  const effectivePlacement =
    dropdownPlacement ?? (variant === 'default' ? 'bottom' : 'top');

  useEffect(() => {
    if (typeof isPlatformAdminProp === 'boolean') {
      setIsSuperAdmin(isPlatformAdminProp);
      return;
    }
    let mounted = true;
    void resolveCurrentUserIsPlatformAdmin(supabase).then((flag) => {
      if (mounted) setIsSuperAdmin(flag);
    });
    return () => {
      mounted = false;
    };
  }, [isPlatformAdminProp, supabase]);

  // Reset tracked users when textarea is cleared after submit
  useEffect(() => {
    if (!value) {
      setTrackedUsers([]);
      setMentionAll(false);
      setTrigger(null);
    }
  }, [value]);

  // Auto-grow 1-4 lines in Messenger / Comment pill mode
  useEffect(() => {
    if ((variant !== 'messenger' && variant !== 'comment') || !ref.current) return;
    const el = ref.current;
    if (!value) {
      el.style.height = '';
      return;
    }
    el.style.height = 'auto';
    if (el.scrollHeight > 0) {
      el.style.height = `${Math.min(el.scrollHeight, 104)}px`;
    }
  }, [value, variant]);

  // Debounced 200ms RPC search_mentionable_users
  useEffect(() => {
    if (!trigger) {
      setRpcResults(null);
      setSearching(false);
      return;
    }

    let cancelled = false;
    setSearching(true);

    const timer = window.setTimeout(async () => {
      const { data, error } = await supabase.rpc('search_mentionable_users', {
        p_query: trigger.query.trim(),
        p_club_id: clubId && clubId.length >= 32 ? clubId : null,
        p_limit: 15,
      });

      if (cancelled) return;
      if (!error && Array.isArray(data)) {
        setRpcResults(data);
        if (data.some((r) => r.is_global_result)) {
          setIsSuperAdmin(true);
        }
      } else {
        setRpcResults(null);
      }
      setSearching(false);
    }, 200);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [trigger, clubId, supabase]);

  const evaluateCursorMention = useCallback(
    (nextText: string, cursorPosition: number | null | undefined) => {
      const pos =
        typeof cursorPosition === 'number' ? cursorPosition : nextText.length;
      const detected = detectActiveMentionQuery(nextText, pos);
      setTrigger(detected);
    },
    [],
  );

  const handleTextChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const next = e.target.value;
    onChange(next);
    onTyping?.();
    evaluateCursorMention(next, e.target.selectionStart);
  };

  const candidates: RpcMentionCandidate[] = useMemo(() => {
    if (!trigger) return [];
    if (rpcResults !== null) {
      return rpcResults;
    }
    // Instant local fallback during the 200ms debounce window
    const qLower = trigger.query.trim().toLowerCase();
    return members
      .filter((m) => !qLower || m.display_name.toLowerCase().includes(qLower))
      .slice(0, 8)
      .map((m) => ({
        user_id: m.user_id,
        display_name: m.display_name,
        avatar_url: m.avatar_url,
        club_label: m.club_label ?? 'Thành viên CLB',
        is_same_club: true,
        is_global_result: false,
      }));
  }, [trigger, rpcResults, members]);

  const insertMention = (candidate: {
    user_id: string | 'ALL';
    display_name: string;
    avatar_url?: string | null;
    club_label?: string | null;
  }) => {
    const currentTrigger =
      trigger ?? detectActiveMentionQuery(value, ref.current?.selectionStart ?? value.length);

    const { nextText, nextCursorPos } = currentTrigger
      ? applyMentionInsertion(
          value,
          currentTrigger.atIndex,
          currentTrigger.cursorPos,
          candidate.display_name,
        )
      : {
          nextText: `${value}@${candidate.display_name} `,
          nextCursorPos: `${value}@${candidate.display_name} `.length,
        };

    onChange(nextText);
    setTrigger(null);

    let nextTracked = trackedUsers;
    let nextAll = mentionAll;

    if (candidate.user_id === 'ALL') {
      nextAll = true;
      setMentionAll(true);
    } else if (!trackedUsers.some((u) => u.user_id === candidate.user_id)) {
      nextTracked = [
        ...trackedUsers,
        {
          user_id: candidate.user_id,
          display_name: candidate.display_name,
          avatar_url: candidate.avatar_url ?? null,
          club_label: candidate.club_label ?? null,
        },
      ];
      setTrackedUsers(nextTracked);
    }

    onMentionsChange?.({
      mentionedUserIds: nextTracked.map((u) => u.user_id),
      isMentionAll: nextAll,
      mentionedUsers: nextTracked,
    });

    window.requestAnimationFrame(() => {
      if (ref.current) {
        ref.current.focus();
        ref.current.setSelectionRange(nextCursorPos, nextCursorPos);
      }
    });
  };

  const queryLower = trigger?.query.trim().toLowerCase() ?? '';
  const showMentionAllOption =
    trigger !== null &&
    isStaff &&
    (queryLower === '' || 'all'.includes(queryLower) || 'cả clb'.includes(queryLower));

  const showDropdown =
    trigger !== null && (searching || showMentionAllOption || candidates.length > 0 || isSuperAdmin);

  return (
    <div className="relative w-full">
      {showDropdown && (
        <div
          data-testid="mention-suggestions-popover"
          className={cn(
            'left-0 right-0 z-40 rounded-2xl border border-slate-200 bg-white shadow-xl max-h-56 overflow-y-auto divide-y divide-slate-100',
            effectivePlacement === 'bottom'
              ? 'mt-1.5 relative sm:absolute sm:top-full'
              : 'absolute bottom-full mb-1.5',
          )}
        >
          {/* Header bar for Super Admin global scope or loading state */}
          {(isSuperAdmin || searching) && (
            <div className="px-3 py-1.5 bg-[#ECFDF5]/75 flex items-center justify-between gap-2 sticky top-0 z-10 backdrop-blur-xs">
              {isSuperAdmin ? (
                <span
                  data-testid="mention-global-pickgo-pill"
                  className="inline-flex items-center gap-1 rounded-full bg-[#0F3D2E] text-[#F4D77B] px-2.5 py-0.5 text-[11px] font-bold"
                >
                  <Globe className="w-3 h-3" />
                  🌐 Toàn PickGo
                </span>
              ) : (
                <span className="text-[11px] font-semibold text-[#0F3D2E]">
                  Gợi ý gắn thẻ đồng đội
                </span>
              )}
              {searching && (
                <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
                  <Loader2 className="w-3 h-3 animate-spin text-[#165B43]" />
                  Đang tìm...
                </span>
              )}
            </div>
          )}

          {showMentionAllOption && (
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() =>
                insertMention({
                  user_id: 'ALL',
                  display_name: 'All',
                })
              }
              className="w-full px-3 py-2 text-left flex items-center gap-2.5 hover:bg-[#ECFDF5] min-h-[44px] transition"
            >
              <div className="w-8 h-8 rounded-full bg-[#0F3D2E] text-white flex items-center justify-center shrink-0">
                <Users className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="text-sm font-bold text-[#0F3D2E]">@All</div>
                <div className="text-[11px] text-slate-500 truncate">
                  Thông báo toàn bộ thành viên CLB
                </div>
              </div>
            </button>
          )}

          {candidates.map((m) => (
            <button
              key={m.user_id}
              type="button"
              data-testid="mention-suggestion-item"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => insertMention(m)}
              className="w-full px-3 py-2 text-left flex items-center gap-2.5 hover:bg-[#ECFDF5]/60 active:bg-[#ECFDF5] min-h-[44px] transition"
            >
              <div className="w-8 h-8 rounded-full bg-[#ECFDF5] border border-[#0F3D2E]/15 text-[#0F3D2E] font-bold text-xs flex items-center justify-center overflow-hidden shrink-0">
                {m.avatar_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={resolveMediaUrl(m.avatar_url) ?? m.avatar_url}
                    alt=""
                    className="w-full h-full object-cover"
                  />
                ) : (
                  m.display_name.charAt(0).toUpperCase()
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-sm font-bold text-[#0F172A] truncate">
                  {m.display_name}
                </div>
                <div className="text-[11px] text-slate-500 truncate">
                  {m.club_label || 'Thành viên PickGo'}
                </div>
              </div>
              {m.is_global_result && (
                <span className="shrink-0 rounded-full bg-amber-50 border border-[#C9A227]/40 px-2 py-0.5 text-[10px] font-semibold text-amber-900">
                  Ngoài CLB
                </span>
              )}
            </button>
          ))}

          {!searching && candidates.length === 0 && !showMentionAllOption && (
            <div className="px-3 py-2.5 text-xs text-slate-500 text-center">
              Không tìm thấy thành viên phù hợp với &ldquo;@{trigger?.query}&rdquo;
            </div>
          )}
        </div>
      )}

      {variant === 'messenger' || variant === 'comment' ? (
        <textarea
          ref={ref}
          rows={1}
          data-testid={dataTestId}
          value={value}
          onChange={handleTextChange}
          onClick={(e) => evaluateCursorMention(value, e.currentTarget.selectionStart)}
          onKeyUp={(e) => {
            if (e.key === 'Escape') {
              setTrigger(null);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && trigger !== null) {
              e.preventDefault();
              setTrigger(null);
              return;
            }
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && onEnterSubmit) {
              if (trigger === null) {
                e.preventDefault();
                onEnterSubmit();
              }
            }
          }}
          placeholder={
            placeholder ??
            (variant === 'comment'
              ? 'Viết bình luận... (gõ @ để gắn thẻ)'
              : 'Nhắn tin...')
          }
          className={cn(
            'block w-full resize-none text-base leading-snug text-[#0F172A] placeholder:text-slate-400 focus:outline-none max-h-[104px] overflow-y-auto',
            variant === 'comment'
              ? 'min-h-[44px] rounded-2xl border border-slate-200 bg-white px-3.5 py-2.5 focus:border-[#0F3D2E]'
              : 'bg-transparent py-1',
          )}
        />
      ) : (
        <Textarea
          ref={ref}
          rows={rows}
          data-testid={dataTestId}
          value={value}
          onChange={handleTextChange}
          onClick={(e) => evaluateCursorMention(value, e.currentTarget.selectionStart)}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && trigger !== null) {
              e.preventDefault();
              setTrigger(null);
            }
          }}
          placeholder={placeholder ?? 'Nhập nội dung... (gõ @ để nhắc tên)'}
          className="text-base min-h-[48px]"
        />
      )}
    </div>
  );
}

/**
 * Renders `@[Tên Hiển Thị](user_id)` tokens as clickable Facebook-style `#165B43` profile links
 * (`/members/[userId]`) and highlights `@All` / legacy `@Name` mentions.
 */
export function renderMentionText(
  text: string,
  onDark = false,
  knownMembers?: ReadonlyArray<{ user_id: string; display_name: string }>,
) {
  const segments = parseMentionSegments(text);
  const nameLookup = new Map<string, string>();
  if (knownMembers) {
    for (const m of knownMembers) {
      if (m.display_name && m.user_id) {
        nameLookup.set(m.display_name.trim().toLowerCase(), m.user_id);
      }
    }
  }

  return segments.map((seg, idx) => {
    if (seg.type === 'user_mention') {
      return (
        <Link
          key={idx}
          href={`/members/${seg.userId}`}
          onClick={(e) => e.stopPropagation()}
          className={
            onDark
              ? 'font-semibold text-[#FDE68A] underline decoration-[#FDE68A]/60 hover:text-white'
              : 'font-semibold text-[#165B43] hover:underline'
          }
        >
          {seg.displayName}
        </Link>
      );
    }

    if (seg.type === 'legacy_mention') {
      const bareName = seg.value.slice(1).trim().toLowerCase();
      const matchedUid = bareName !== 'all' ? nameLookup.get(bareName) : undefined;
      if (matchedUid) {
        return (
          <Link
            key={idx}
            href={`/members/${matchedUid}`}
            onClick={(e) => e.stopPropagation()}
            className={
              onDark
                ? 'font-semibold text-[#FDE68A] underline decoration-[#FDE68A]/60'
                : 'font-semibold text-[#165B43] hover:underline'
            }
          >
            {seg.value}
          </Link>
        );
      }
      return (
        <span
          key={idx}
          className={
            onDark
              ? 'font-bold text-[#FDE68A] underline decoration-[#FDE68A]/50'
              : 'font-semibold text-[#165B43]'
          }
        >
          {seg.value}
        </span>
      );
    }

    return <span key={idx}>{seg.value}</span>;
  });
}
