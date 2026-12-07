'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowDown,
  ArrowLeft,
  Ban,
  Check,
  Info,
  Loader2,
  MoreHorizontal,
  Search,
  SendHorizontal,
  Smile,
  User,
  X,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { useRealtimeResync } from '@/hooks/use-realtime-resync';
import { useVisualViewportHeight } from '@/hooks/use-visual-viewport-height';
import { Button } from '@/components/ui/button';
import {
  MessengerActionOverlay,
  MessengerTypingBubble,
  QUICK_EMOJIS,
  computeMessageGroupMeta,
  formatExactTimeVi,
  getMessengerBubbleRadius,
  reactionIconForKey,
} from './messenger-chat-primitives';
import { cn } from '@/lib/utils';
import { AvatarWithFrame, type AvatarFrameInfo } from '@/components/ui/avatar-with-frame';
import { resolveMediaUrl } from '@/lib/media/storage-adapter';

interface DmMsg {
  id: string;
  sender_id: string;
  content: string;
  is_read: boolean;
  created_at: string;
}

export function DmRoomClient({
  threadId,
  currentUserId,
  otherUser,
  initialStatus,
  initiatedBy,
}: {
  threadId: string;
  currentUserId: string;
  otherUser: {
    id: string;
    name: string;
    avatar_url: string | null;
    active_frame?: AvatarFrameInfo | null;
  };
  initialStatus: 'active' | 'request' | 'declined' | 'blocked';
  initiatedBy: string;
}) {
  const supabase = useMemo(() => createClient(), []);
  const router = useRouter();
  const instanceId = useId().replace(/:/g, '');
  const viewport = useVisualViewportHeight(true);

  const [status, setStatus] = useState(initialStatus);
  const [messages, setMessages] = useState<DmMsg[]>([]);
  const [loading, setLoading] = useState(true);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);

  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [infoOpen, setInfoOpen] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);

  const [replyTo, setReplyTo] = useState<DmMsg | null>(null);
  const [actionMsg, setActionMsg] = useState<DmMsg | null>(null);
  const [expandedTimeId, setExpandedTimeId] = useState<string | null>(null);
  const [heartBounceId, setHeartBounceId] = useState<string | null>(null);
  const [localReactions, setLocalReactions] = useState<Record<string, string>>({});
  const [swipeOffset, setSwipeOffset] = useState<{ id: string; dx: number } | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const [otherOnline, setOtherOnline] = useState(false);
  const [otherTyping, setOtherTyping] = useState(false);

  const [showScrollDown, setShowScrollDown] = useState(false);
  const [unseenNewCount, setUnseenNewCount] = useState(0);

  const feedRef = useRef<HTMLDivElement | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const presenceRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const isAtBottomRef = useRef(true);
  const prevMsgCountRef = useRef(0);

  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTapRef = useRef<{ id: string; ts: number }>({ id: '', ts: 0 });
  const swipeStartRef = useRef<{ id: string; x: number; y: number } | null>(null);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg((cur) => (cur === msg ? null : cur)), 2000);
  }, []);

  // Auto-grow composer textarea 1-4 lines (guard against scrollHeight=0)
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    if (!text) {
      el.style.height = '';
      return;
    }
    el.style.height = 'auto';
    if (el.scrollHeight > 0) {
      el.style.height = `${Math.min(el.scrollHeight, 104)}px`;
    }
  }, [text]);

  const loadMessages = useCallback(async () => {
    const { data } = await supabase
      .from('dm_messages')
      .select('id, sender_id, content, is_read, created_at')
      .eq('thread_id', threadId)
      .order('created_at', { ascending: true })
      .limit(120);
    setMessages((data ?? []) as DmMsg[]);
    setLoading(false);
    await supabase.rpc('mark_dm_thread_read', { p_thread_id: threadId });
  }, [supabase, threadId]);

  useEffect(() => {
    void loadMessages();
  }, [loadMessages]);

  const realtimeFilters = useMemo(
    () => [
      {
        event: '*' as const,
        table: 'dm_messages',
        filter: `thread_id=eq.${threadId}`,
      },
    ],
    [threadId],
  );

  useRealtimeResync(
    `dm-room-${threadId}-${instanceId}`,
    loadMessages,
    realtimeFilters,
  );

  // Realtime Presence & Typing Broadcast (ZERO DB writes)
  useEffect(() => {
    let active = true;
    const room = supabase.channel(`presence-dm-${threadId}-${instanceId}`, {
      config: { presence: { key: currentUserId } },
    });
    presenceRef.current = room;

    room
      .on('presence', { event: 'sync' }, () => {
        if (!active) return;
        const state = room.presenceState();
        setOtherOnline(Boolean(state[otherUser.id]));
      })
      .on('broadcast', { event: 'typing' }, ({ payload }) => {
        if (!active) return;
        const uid = (payload as { userId?: string })?.userId;
        if (uid && uid !== currentUserId) {
          setOtherTyping(true);
          setTimeout(() => {
            if (active) setOtherTyping(false);
          }, 2600);
        }
      })
      .on('broadcast', { event: 'reaction' }, ({ payload }) => {
        if (!active) return;
        const p = payload as { messageId?: string; emoji?: string };
        if (p.messageId && p.emoji) {
          setLocalReactions((prev) => ({ ...prev, [p.messageId!]: p.emoji! }));
        }
      })
      .subscribe(async (s) => {
        if (active && s === 'SUBSCRIBED') {
          await room.track({ user_id: currentUserId, online_at: new Date().toISOString() });
        }
      });

    return () => {
      active = false;
      presenceRef.current = null;
      void supabase.removeChannel(room);
    };
  }, [currentUserId, instanceId, otherUser.id, supabase, threadId]);

  const emitTyping = () => {
    void presenceRef.current?.send({
      type: 'broadcast',
      event: 'typing',
      payload: { userId: currentUserId },
    });
  };

  const handleReact = (messageId: string, emoji: string) => {
    setLocalReactions((prev) => {
      const next = { ...prev };
      if (next[messageId] === emoji) delete next[messageId];
      else next[messageId] = emoji;
      return next;
    });
    void presenceRef.current?.send({
      type: 'broadcast',
      event: 'reaction',
      payload: { messageId, emoji },
    });
  };

  useEffect(() => {
    const prevCount = prevMsgCountRef.current;
    prevMsgCountRef.current = messages.length;
    if (messages.length === 0) return;

    if (prevCount === 0) {
      requestAnimationFrame(() => {
        bottomRef.current?.scrollIntoView({ behavior: 'auto' });
      });
      return;
    }

    if (messages.length > prevCount) {
      const latest = messages[messages.length - 1];
      if (isAtBottomRef.current || latest?.sender_id === currentUserId) {
        requestAnimationFrame(() => {
          bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
        });
        setUnseenNewCount(0);
      } else {
        setUnseenNewCount((c) => c + (messages.length - prevCount));
      }
    }
  }, [messages, currentUserId]);

  useEffect(() => {
    if (viewport.isKeyboardOpen && isAtBottomRef.current) {
      requestAnimationFrame(() => {
        bottomRef.current?.scrollIntoView({ behavior: 'auto' });
      });
    }
  }, [viewport.isKeyboardOpen, viewport.height]);

  const sendMessageContent = async (rawContent: string) => {
    const trimmed = rawContent.trim();
    if (!trimmed || sending) return;
    setSending(true);
    setEmojiOpen(false);
    const finalContent = replyTo
      ? `↩ "${replyTo.content.slice(0, 60)}${replyTo.content.length > 60 ? '…' : ''}"\n${trimmed}`
      : trimmed;

    const { error } = await supabase.rpc('send_dm_message', {
      p_thread_id: threadId,
      p_content: finalContent,
    });
    setSending(false);
    if (!error) {
      setText('');
      setReplyTo(null);
      await loadMessages();
    }
  };

  const handleSend = async (e?: React.FormEvent) => {
    e?.preventDefault();
    await sendMessageContent(text);
  };

  const handleRespondRequest = async (accept: boolean) => {
    const { error } = await supabase.rpc('respond_dm_request', {
      p_thread_id: threadId,
      p_accept: accept,
    });
    if (!error) {
      setStatus(accept ? 'active' : 'declined');
    }
  };

  const handleBlock = async () => {
    if (
      !window.confirm(
        `Chặn ${otherUser.name}? Người này sẽ không thể nhắn tin hoặc kết bạn với bạn.`,
      )
    )
      return;
    await supabase.rpc('block_or_unblock_user', {
      p_target_user_id: otherUser.id,
      p_block: true,
    });
    setStatus('blocked');
    router.push('/chat/dm');
  };

  const isPendingIncoming = status === 'request' && initiatedBy !== currentUserId;
  const isClosed = status === 'blocked' || status === 'declined';

  const visibleMessages = useMemo(
    () =>
      searchQuery.trim()
        ? messages.filter((m) =>
            m.content.toLowerCase().includes(searchQuery.trim().toLowerCase()),
          )
        : messages,
    [messages, searchQuery],
  );

  const groupMetas = useMemo(
    () =>
      computeMessageGroupMeta(
        visibleMessages,
        (m) => m.sender_id,
        (m) => m.created_at,
      ),
    [visibleMessages],
  );

  // Latest message sent by current user that has been read by otherUser
  const lastReadMineId = useMemo(() => {
    for (let i = visibleMessages.length - 1; i >= 0; i--) {
      const m = visibleMessages[i]!;
      if (m.sender_id === currentUserId && m.is_read) {
        return m.id;
      }
    }
    return null;
  }, [visibleMessages, currentUserId]);

  const handleFeedScroll = () => {
    const el = feedRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const atBottom = distanceFromBottom < 90;
    isAtBottomRef.current = atBottom;
    setShowScrollDown(!atBottom);
    if (atBottom) setUnseenNewCount(0);
  };

  const handleBubbleTap = (m: DmMsg) => {
    const now = Date.now();
    if (lastTapRef.current.id === m.id && now - lastTapRef.current.ts < 300) {
      lastTapRef.current = { id: '', ts: 0 };
      setHeartBounceId(m.id);
      setTimeout(() => setHeartBounceId((cur) => (cur === m.id ? null : cur)), 500);
      handleReact(m.id, 'love');
      return;
    }
    lastTapRef.current = { id: m.id, ts: now };
    setExpandedTimeId((cur) => (cur === m.id ? null : m.id));
  };

  const startLongPress = (m: DmMsg) => {
    if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
    longPressTimerRef.current = setTimeout(() => {
      setActionMsg(m);
    }, 350);
  };

  const cancelLongPress = () => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const mobileViewportStyle =
    viewport.height !== null
      ? { height: `${viewport.height}px`, top: `${viewport.offsetTop}px` }
      : undefined;

  const hasText = Boolean(text.trim());

  return (
    <div
      style={mobileViewportStyle}
      className="fixed inset-0 z-50 h-[100dvh] lg:static lg:inset-auto lg:z-auto lg:mx-auto lg:max-w-2xl lg:h-[78vh] lg:min-h-[560px] lg:rounded-2xl lg:border lg:border-slate-200 lg:shadow-sm flex flex-col bg-white overflow-hidden"
    >
      {/* 2.1 Messenger Header */}
      <header className="bg-white/95 backdrop-blur border-b border-slate-100 pt-[max(0.5rem,env(safe-area-inset-top))] px-2 pb-2.5 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-1.5 min-w-0">
          <Link
            href="/chat/dm"
            aria-label="Quay lại tin riêng"
            className="min-w-[44px] min-h-[44px] rounded-full hover:bg-slate-100 active:bg-slate-200 flex items-center justify-center text-[#0F3D2E] shrink-0 transition"
          >
            <ArrowLeft className="h-5 w-5" />
          </Link>

          <Link
            href={`/members/${otherUser.id}`}
            className="flex items-center gap-2.5 min-w-0 rounded-xl py-0.5 pr-2 hover:bg-slate-50 transition overflow-visible"
          >
            <div className="relative p-0.5 overflow-visible shrink-0">
              <AvatarWithFrame
                src={otherUser.avatar_url}
                name={otherUser.name}
                size="sm"
                frame={otherUser.active_frame ?? null}
              />
              {otherOnline && (
                <span
                  aria-label="Đang hoạt động"
                  className="absolute bottom-0 right-0 z-30 h-3 w-3 rounded-full bg-[#22C55E] ring-2 ring-white"
                />
              )}
            </div>
            <div className="min-w-0">
              <h1 className="text-[16px] font-bold text-[#0F172A] leading-tight truncate">
                {otherUser.name}
              </h1>
              <p className="text-[12px] text-slate-500 truncate">
                {status === 'request'
                  ? 'Tin nhắn chờ'
                  : isClosed
                    ? 'Cuộc trò chuyện đã đóng'
                    : otherOnline
                      ? 'Đang hoạt động'
                      : 'Trò chuyện 1–1'}
              </p>
            </div>
          </Link>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setSearchOpen((v) => !v)}
            aria-label="Tìm tin nhắn"
            className={cn(
              'w-10 h-10 rounded-full flex items-center justify-center text-[#0F3D2E] transition',
              searchOpen ? 'bg-[#ECFDF5]' : 'hover:bg-slate-100 active:bg-slate-200',
            )}
          >
            <Search className="h-5 w-5" />
          </button>
          <button
            type="button"
            onClick={() => setInfoOpen(true)}
            aria-label="Thông tin đoạn chat"
            className="w-10 h-10 rounded-full hover:bg-slate-100 active:bg-slate-200 flex items-center justify-center text-[#0F3D2E] transition"
          >
            <Info className="h-5 w-5" />
          </button>
        </div>
      </header>

      {/* Inline Search Bar */}
      {searchOpen && (
        <div className="px-3 py-2 bg-white border-b border-slate-100 flex items-center gap-2 shrink-0">
          <Search className="w-4 h-4 text-slate-400 shrink-0" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Tìm trong cuộc trò chuyện..."
            className="flex-1 min-h-[36px] text-base text-[#0F172A] placeholder:text-slate-400 focus:outline-none"
            autoFocus
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="min-h-[36px] px-2 text-xs text-[#0F3D2E] font-semibold"
            >
              Xóa
            </button>
          )}
        </div>
      )}

      {/* Incoming Request Banner */}
      {isPendingIncoming && (
        <div className="flex flex-wrap items-center justify-between gap-2 bg-amber-50 border-b border-amber-200 px-4 py-2.5 text-xs shrink-0">
          <span className="font-semibold text-amber-900">
            {otherUser.name} muốn nhắn tin với bạn.
          </span>
          <div className="flex gap-1.5">
            <Button
              size="sm"
              onClick={() => void handleRespondRequest(true)}
              className="min-h-[36px] bg-[#0F3D2E] text-white text-xs"
            >
              <Check className="w-3.5 h-3.5 mr-1" /> Chấp nhận
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => void handleRespondRequest(false)}
              className="min-h-[36px] border-red-200 text-[#C81E3A] text-xs"
            >
              <X className="w-3.5 h-3.5 mr-1" /> Từ chối
            </Button>
          </div>
        </div>
      )}

      {/* 2.2 Messages Feed */}
      <div
        ref={feedRef}
        onScroll={handleFeedScroll}
        className="relative flex-1 overflow-y-auto px-3 py-3 bg-white"
      >
        {loading ? (
          <div className="h-full flex items-center justify-center text-xs text-slate-500">
            <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#0F3D2E]" /> Đang tải tin nhắn...
          </div>
        ) : visibleMessages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center px-6 py-10 space-y-2.5">
            <div className="w-16 h-16 rounded-full bg-[#ECFDF5] text-[#0F3D2E] font-extrabold text-xl flex items-center justify-center overflow-hidden">
              {otherUser.avatar_url ? (
                <img src={resolveMediaUrl(otherUser.avatar_url) ?? otherUser.avatar_url} alt="" className="w-full h-full object-cover" />
              ) : (
                otherUser.name.charAt(0).toUpperCase()
              )}
            </div>
            <p className="text-base font-bold text-[#0F172A]">{otherUser.name}</p>
            <p className="text-xs text-slate-500">
              {searchQuery
                ? 'Không tìm thấy tin nhắn nào khớp từ khóa.'
                : 'Chạm nút 🏓 hoặc gửi lời chào để bắt đầu trò chuyện!'}
            </p>
          </div>
        ) : (
          visibleMessages.map((m, idx) => {
            const meta = groupMetas[idx]!;
            const isMine = m.sender_id === currentUserId;
            const bubbleRadius = getMessengerBubbleRadius(
              isMine,
              meta.isFirstInGroup,
              meta.isLastInGroup,
            );
            const isGiantEmoji = m.content.trim() === '🏓';
            const reactKey = localReactions[m.id];
            const dx = swipeOffset?.id === m.id ? swipeOffset.dx : 0;

            return (
              <div key={m.id} className={meta.isFirstInGroup ? 'mt-3' : 'mt-0.5'}>
                {meta.showTimeDivider && (
                  <div className="my-3 text-center text-[11px] font-medium text-slate-400">
                    {meta.dividerLabel}
                  </div>
                )}

                <div
                  className={cn(
                    'group flex items-end gap-2',
                    isMine ? 'justify-end' : 'justify-start',
                  )}
                >
                  {!isMine && (
                    <div className="w-7 shrink-0">
                      {meta.isLastInGroup ? (
                        <Link
                          href={`/members/${otherUser.id}`}
                          className="block w-7 h-7 rounded-full bg-[#ECFDF5] text-[#0F3D2E] font-bold text-[11px] overflow-hidden flex items-center justify-center"
                        >
                          {otherUser.avatar_url ? (
                            <img
                              src={resolveMediaUrl(otherUser.avatar_url) ?? otherUser.avatar_url}
                              alt=""
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            otherUser.name.charAt(0).toUpperCase()
                          )}
                        </Link>
                      ) : null}
                    </div>
                  )}

                  {isMine && (
                    <button
                      type="button"
                      onClick={() => setActionMsg(m)}
                      aria-label="Thao tác tin nhắn"
                      className="hidden lg:flex opacity-0 group-hover:opacity-100 focus:opacity-100 w-8 h-8 rounded-full hover:bg-slate-100 text-slate-400 hover:text-[#0F3D2E] items-center justify-center transition self-center shrink-0"
                    >
                      <MoreHorizontal className="w-4 h-4" />
                    </button>
                  )}

                  <div
                    style={dx ? { transform: `translateX(${dx}px)` } : undefined}
                    className={cn(
                      'max-w-[78%] transition-transform',
                      isMine ? 'flex flex-col items-end' : 'flex flex-col items-start',
                    )}
                    onTouchStart={(e) => {
                      startLongPress(m);
                      const touch = e.touches[0];
                      if (touch) {
                        swipeStartRef.current = { id: m.id, x: touch.clientX, y: touch.clientY };
                      }
                    }}
                    onTouchMove={(e) => {
                      cancelLongPress();
                      const start = swipeStartRef.current;
                      const touch = e.touches[0];
                      if (!start || start.id !== m.id || !touch) return;
                      const deltaX = touch.clientX - start.x;
                      const deltaY = Math.abs(touch.clientY - start.y);
                      if (deltaX > 12 && deltaY < 24) {
                        setSwipeOffset({ id: m.id, dx: Math.min(54, deltaX) });
                      }
                    }}
                    onTouchEnd={() => {
                      cancelLongPress();
                      if (swipeOffset?.id === m.id && swipeOffset.dx >= 40) {
                        setReplyTo(m);
                      }
                      setSwipeOffset(null);
                      swipeStartRef.current = null;
                    }}
                    onTouchCancel={() => {
                      cancelLongPress();
                      setSwipeOffset(null);
                      swipeStartRef.current = null;
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      setActionMsg(m);
                    }}
                  >
                    <div className="relative">
                      {isGiantEmoji ? (
                        <button
                          type="button"
                          onClick={() => handleBubbleTap(m)}
                          className="text-5xl leading-none py-1 select-none active:scale-110 transition-transform"
                        >
                          🏓
                        </button>
                      ) : (
                        <div
                          onClick={() => handleBubbleTap(m)}
                          className={cn(
                            'px-3.5 py-2 text-[15px] leading-snug select-none cursor-pointer transition whitespace-pre-wrap break-words',
                            bubbleRadius,
                            isMine
                              ? 'bg-[#0F3D2E] text-white'
                              : 'bg-[#F1F5F9] text-[#0F172A]',
                            heartBounceId === m.id && 'scale-[1.03]',
                          )}
                        >
                          {m.content}
                        </div>
                      )}

                      {heartBounceId === m.id && (
                        <span className="pointer-events-none absolute -top-4 right-2 text-2xl animate-bounce">
                          ❤️
                        </span>
                      )}

                      {reactKey && (
                        <span
                          className={cn(
                            'relative z-10 -mt-2 inline-flex items-center rounded-full bg-white shadow-sm border border-slate-100 px-1.5 py-0.5 text-xs',
                            isMine ? 'float-right mr-1' : 'float-left ml-1',
                          )}
                        >
                          {reactionIconForKey(reactKey)}
                        </span>
                      )}
                    </div>

                    {expandedTimeId === m.id && (
                      <span className="text-[11px] text-slate-400 px-2 pt-1">
                        {formatExactTimeVi(m.created_at)}
                        {isMine ? (m.is_read ? ' • Đã xem' : ' • Đã gửi') : ''}
                      </span>
                    )}
                  </div>

                  {!isMine && (
                    <button
                      type="button"
                      onClick={() => setActionMsg(m)}
                      aria-label="Thao tác tin nhắn"
                      className="hidden lg:flex opacity-0 group-hover:opacity-100 focus:opacity-100 w-8 h-8 rounded-full hover:bg-slate-100 text-slate-400 hover:text-[#0F3D2E] items-center justify-center transition self-center shrink-0"
                    >
                      <MoreHorizontal className="w-4 h-4" />
                    </button>
                  )}
                </div>

                {/* Read receipt: tiny 16x16px avatar of otherUser */}
                {lastReadMineId === m.id && (
                  <div className="mt-1 flex justify-end pr-1">
                    <div
                      title={`Đã xem bởi ${otherUser.name}`}
                      className="w-4 h-4 rounded-full overflow-hidden bg-[#ECFDF5] text-[#0F3D2E] text-[9px] font-bold flex items-center justify-center ring-1 ring-white"
                    >
                      {otherUser.avatar_url ? (
                        <img
                          src={resolveMediaUrl(otherUser.avatar_url) ?? otherUser.avatar_url}
                          alt=""
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        otherUser.name.charAt(0).toUpperCase()
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}

        <MessengerTypingBubble names={otherTyping ? [otherUser.name] : []} />

        <div ref={bottomRef} className="h-1" />
      </div>

      {/* Scroll-to-bottom button */}
      {showScrollDown && (
        <button
          type="button"
          onClick={() => {
            bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
            setUnseenNewCount(0);
          }}
          aria-label="Cuộn xuống cuối"
          className="absolute bottom-20 right-4 z-20 flex h-10 min-w-[40px] px-2.5 items-center justify-center gap-1 rounded-full bg-white text-[#0F3D2E] shadow-lg border border-slate-200 hover:bg-[#ECFDF5] transition"
        >
          <ArrowDown className="w-4 h-4" />
          {unseenNewCount > 0 && (
            <span className="rounded-full bg-[#C81E3A] text-white text-[10px] font-bold px-1.5 py-0.5 leading-none">
              {unseenNewCount}
            </span>
          )}
        </button>
      )}

      {toastMsg && (
        <div className="px-3.5 py-1.5 text-xs bg-slate-50 border-t border-slate-100 text-[#0F3D2E] font-medium shrink-0">
          {toastMsg}
        </div>
      )}

      {/* Reply preview */}
      {replyTo && (
        <div className="px-3.5 py-2 bg-slate-50 border-t border-slate-100 flex items-center justify-between gap-2 shrink-0">
          <div className="min-w-0 border-l-2 border-[#0F3D2E] pl-2.5">
            <p className="text-[11px] font-bold text-[#0F3D2E]">
              Đang trả lời {replyTo.sender_id === currentUserId ? 'chính mình' : otherUser.name}
            </p>
            <p className="text-xs text-slate-600 truncate">{replyTo.content}</p>
          </div>
          <button
            type="button"
            onClick={() => setReplyTo(null)}
            aria-label="Hủy trả lời"
            className="w-8 h-8 rounded-full hover:bg-slate-200 flex items-center justify-center text-slate-500 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Quick Emoji Tray */}
      {emojiOpen && !isClosed && (
        <div className="px-3 py-2 bg-white border-t border-slate-100 flex items-center justify-between gap-1 overflow-x-auto no-scrollbar shrink-0">
          {QUICK_EMOJIS.map((em) => (
            <button
              key={em}
              type="button"
              onClick={() => setText((prev) => `${prev}${em}`)}
              className="w-10 h-10 rounded-full hover:bg-slate-100 text-xl flex items-center justify-center shrink-0 active:scale-125 transition"
            >
              {em}
            </button>
          ))}
        </div>
      )}

      {/* 2.4 Messenger Composer Bar */}
      {isClosed ? (
        <div className="bg-slate-50 border-t border-slate-100 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] text-center text-xs font-semibold text-slate-500 shrink-0">
          Cuộc trò chuyện này đã bị từ chối hoặc chặn.
        </div>
      ) : (
        <form
          onSubmit={handleSend}
          className="bg-white border-t border-slate-100 px-2.5 py-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] flex items-end gap-1.5 shrink-0"
        >
          <div className="flex-1 min-w-0 bg-slate-100 rounded-[22px] px-3.5 py-1.5 flex items-end gap-1.5">
            <textarea
              ref={textareaRef}
              rows={1}
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                emitTyping();
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void handleSend();
                }
              }}
              placeholder="Nhắn tin..."
              className="block w-full resize-none bg-transparent py-1 text-base leading-snug text-[#0F172A] placeholder:text-slate-400 focus:outline-none max-h-[104px] overflow-y-auto"
            />
            <button
              type="button"
              onClick={() => setEmojiOpen((v) => !v)}
              aria-label="Chọn biểu tượng cảm xúc"
              className={cn(
                'w-8 h-8 rounded-full flex items-center justify-center shrink-0 transition',
                emojiOpen ? 'text-[#0F3D2E] bg-white' : 'text-slate-500 hover:text-[#0F3D2E]',
              )}
            >
              <Smile className="w-5 h-5" />
            </button>
          </div>

          {hasText ? (
            <button
              type="submit"
              disabled={sending}
              aria-label="Gửi tin nhắn"
              className="w-10 h-10 rounded-full bg-[#0F3D2E] hover:bg-[#165B43] text-white flex items-center justify-center shrink-0 transition disabled:opacity-50"
            >
              {sending ? (
                <Loader2 className="w-5 h-5 animate-spin" />
              ) : (
                <SendHorizontal className="w-5 h-5" />
              )}
            </button>
          ) : (
            <button
              type="button"
              disabled={sending}
              onClick={() => void sendMessageContent('🏓')}
              aria-label="Gửi nhanh biểu tượng Pickleball"
              className="w-10 h-10 rounded-full hover:bg-[#ECFDF5] flex items-center justify-center text-2xl shrink-0 active:scale-125 transition"
            >
              🏓
            </button>
          )}
        </form>
      )}

      {/* Long-press / Desktop ••• Messenger Action Overlay */}
      <MessengerActionOverlay
        open={Boolean(actionMsg)}
        previewText={actionMsg?.content ?? ''}
        myReactionKey={actionMsg ? localReactions[actionMsg.id] ?? null : null}
        canCopy={Boolean(actionMsg?.content)}
        onReact={(emojiKey) => {
          if (actionMsg) handleReact(actionMsg.id, emojiKey);
        }}
        onReply={() => {
          if (actionMsg) setReplyTo(actionMsg);
        }}
        onCopy={() => {
          if (actionMsg?.content && navigator.clipboard) {
            void navigator.clipboard.writeText(actionMsg.content);
            showToast('Đã sao chép tin nhắn');
          }
        }}
        onClose={() => setActionMsg(null)}
      />

      {/* DM Info Drawer (ⓘ) */}
      {infoOpen && (
        <div
          className="fixed inset-0 z-[60] flex justify-end bg-slate-950/50 backdrop-blur-xs"
          onClick={() => setInfoOpen(false)}
        >
          <div
            className="w-full max-w-sm bg-white h-full flex flex-col shadow-2xl pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
              <h3 className="font-bold text-base text-[#0F172A]">Thông tin đoạn chat</h3>
              <button
                type="button"
                onClick={() => setInfoOpen(false)}
                aria-label="Đóng"
                className="w-11 h-11 flex items-center justify-center rounded-full hover:bg-slate-100 text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="px-4 py-6 flex flex-col items-center text-center gap-3 border-b border-slate-100">
              <div className="w-20 h-20 rounded-full bg-[#ECFDF5] text-[#0F3D2E] font-extrabold text-2xl flex items-center justify-center overflow-hidden shadow-xs">
                {otherUser.avatar_url ? (
                  <img src={resolveMediaUrl(otherUser.avatar_url) ?? otherUser.avatar_url} alt="" className="w-full h-full object-cover" />
                ) : (
                  otherUser.name.charAt(0).toUpperCase()
                )}
              </div>
              <div>
                <h4 className="text-lg font-extrabold text-[#0F172A]">{otherUser.name}</h4>
                <p className="text-xs text-slate-500 mt-0.5">
                  {otherOnline ? 'Đang hoạt động' : 'Thành viên PickGo'}
                </p>
              </div>

              <div className="grid grid-cols-3 gap-2 w-full pt-2">
                <Link
                  href={`/members/${otherUser.id}`}
                  className="flex flex-col items-center gap-1.5 py-2 rounded-2xl hover:bg-slate-50 transition"
                >
                  <span className="w-11 h-11 rounded-full bg-[#ECFDF5] text-[#0F3D2E] flex items-center justify-center">
                    <User className="w-5 h-5" />
                  </span>
                  <span className="text-[11px] font-semibold text-slate-700">Trang cá nhân</span>
                </Link>

                <button
                  type="button"
                  onClick={() => {
                    setInfoOpen(false);
                    setSearchOpen(true);
                  }}
                  className="flex flex-col items-center gap-1.5 py-2 rounded-2xl hover:bg-slate-50 transition"
                >
                  <span className="w-11 h-11 rounded-full bg-slate-100 text-[#0F3D2E] flex items-center justify-center">
                    <Search className="w-5 h-5" />
                  </span>
                  <span className="text-[11px] font-semibold text-slate-700">Tìm tin nhắn</span>
                </button>

                <button
                  type="button"
                  onClick={() => void handleBlock()}
                  className="flex flex-col items-center gap-1.5 py-2 rounded-2xl hover:bg-red-50 transition"
                >
                  <span className="w-11 h-11 rounded-full bg-red-50 text-[#C81E3A] flex items-center justify-center">
                    <Ban className="w-5 h-5" />
                  </span>
                  <span className="text-[11px] font-semibold text-[#C81E3A]">Chặn</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
