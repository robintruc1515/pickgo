'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import {
  ArrowDown,
  ArrowLeft,
  BarChart3,
  Bell,
  BellOff,
  CalendarDays,
  Image as ImageIcon,
  Info,
  Loader2,
  MoreHorizontal,
  Pin,
  PlusCircle,
  QrCode,
  Search,
  SendHorizontal,
  Smile,
  Trophy,
  Tv,
  Users,
  X,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { useRealtimeResync } from '@/hooks/use-realtime-resync';
import { useVisualViewportHeight } from '@/hooks/use-visual-viewport-height';
import { compressImageToWebP } from '@/lib/image-compress';
import {
  resolveClubMediaDisplayUrlsBatch,
  resolveMediaUrl,
  uploadMediaToR2,
} from '@/lib/media/storage-adapter';
import { Badge } from '@/components/ui/badge';
import { SmartImage } from '@/components/ui/smart-image';
import { PollCreatorModal } from './poll-creator-modal';
const UgcReportBlockModal = dynamic(
  () => import('./UgcReportBlockModal').then((m) => m.UgcReportBlockModal),
  { ssr: false },
);
import { PollCard } from './poll-card';
import {
  MentionTextarea,
  renderMentionText,
  type MentionMember,
  type MentionSelection,
} from './mention-textarea';
import { encodeMentionsInText } from '@/lib/social/mention-utils';
import {
  MessengerActionOverlay,
  MessengerImageLightbox,
  MessengerReactionsDetailSheet,
  MessengerTypingBubble,
  QUICK_EMOJIS,
  computeMessageGroupMeta,
  formatExactTimeVi,
  getMessengerBubbleRadius,
  reactionIconForKey,
  type ReactionDetailEntry,
} from './messenger-chat-primitives';
import { cn, ROLE_LABELS } from '@/lib/utils';
import { AvatarWithFrame, type AvatarFrameInfo } from '@/components/ui/avatar-with-frame';
import { fetchActiveFramesByUserIds } from '@/lib/prestige-frame-loader';
import { WaterFeedCard } from '@/components/water/water-feed-card';
import type { WaterMatchCardSharePayload } from '@/lib/water/types';

export interface ChatCardPayload {
  type?: 'live_match' | 'standings' | 'fund_qr' | 'activity' | 'water_match';
  waterMatchId?: string;
  title?: string;
  subtitle?: string;
  slug?: string;
  score?: string;
  items?: string[];
  label?: string;
  bankBin?: string | null;
  accountNo?: string | null;
  accountHolder?: string | null;
  momoLink?: string | null;
  activityHref?: string;
}

interface ChatMsg {
  id: string;
  channel_id: string;
  sender_user_id: string;
  reply_to_message_id: string | null;
  message_type: string;
  content: string | null;
  poll_id: string | null;
  card_payload: ChatCardPayload | null;
  is_recalled: boolean;
  created_at: string;
}

interface MediaItem {
  id: string;
  message_id: string;
  storage_path: string;
  signedUrl?: string;
}

interface ReactionItem {
  message_id: string;
  user_id: string;
  emoji: string;
}

interface PinItem {
  id: string;
  message_id: string | null;
  poll_id: string | null;
  created_at: string;
}

interface ReadStateRow {
  user_id: string;
  last_read_at: string | null;
}

interface PendingImage {
  id: string;
  file: File;
  previewUrl: string;
}

const PAGE_LIMIT = 60;

export function ZaloChatRoom({
  clubId,
  isStaff,
  initialChannels,
  initialChannelId,
  backHref,
}: {
  clubId: string;
  isStaff: boolean;
  initialChannels?: Array<{ id: string; name: string; channel_type: string }>;
  initialChannelId?: string;
  backHref?: string;
}) {
  const supabase = useMemo(() => createClient(), []);
  const instanceId = useId().replace(/:/g, '');
  const viewport = useVisualViewportHeight(true);

  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [channels, setChannels] = useState(initialChannels ?? []);
  const [activeChannelId, setActiveChannelId] = useState(
    initialChannelId || initialChannels?.[0]?.id || '',
  );
  const [members, setMembers] = useState<MentionMember[]>([]);
  const [memberFrames, setMemberFrames] = useState<Map<string, AvatarFrameInfo>>(() => new Map());
  const [readStates, setReadStates] = useState<ReadStateRow[]>([]);

  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [utilityOpen, setUtilityOpen] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [isPinnedConv, setIsPinnedConv] = useState(false);

  const presenceRoomRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const feedRef = useRef<HTMLDivElement | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const msgRefs = useRef<Record<string, HTMLDivElement | null>>({});

  // Gesture refs (long-press, double-tap, swipe-to-reply)
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTapRef = useRef<{ id: string; ts: number }>({ id: '', ts: 0 });
  const swipeStartRef = useRef<{ id: string; x: number; y: number } | null>(null);

  useEffect(() => {
    if (initialChannelId) {
      setActiveChannelId(initialChannelId);
    }
  }, [initialChannelId]);

  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [hasMoreOlder, setHasMoreOlder] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [mediaByMsg, setMediaByMsg] = useState<Record<string, MediaItem[]>>({});
  const [allChannelMedia, setAllChannelMedia] = useState<MediaItem[]>([]);
  const [reactionsByMsg, setReactionsByMsg] = useState<Record<string, ReactionItem[]>>({});
  const [pins, setPins] = useState<PinItem[]>([]);
  const [pinsExpanded, setPinsExpanded] = useState(false);

  const [text, setText] = useState('');
  const [mentions, setMentions] = useState<MentionSelection>({
    mentionedUserIds: [],
    isMentionAll: false,
  });
  const [replyTo, setReplyTo] = useState<ChatMsg | null>(null);
  const [pendingImages, setPendingImages] = useState<PendingImage[]>([]);
  const [sending, setSending] = useState(false);

  const [pollModalOpen, setPollModalOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<'media' | 'polls' | 'members'>('media');
  const [channelPolls, setChannelPolls] = useState<
    Array<{ id: string; question: string; closed_at: string | null }>
  >([]);

  // Interactive Messenger overlays
  const [actionMsg, setActionMsg] = useState<ChatMsg | null>(null);
  const [reportTarget, setReportTarget] = useState<{ id: string; senderId: string; senderName: string } | null>(null);
  const [reactionDetailEntries, setReactionDetailEntries] = useState<ReactionDetailEntry[] | null>(
    null,
  );
  const [lightbox, setLightbox] = useState<{ items: MediaItem[]; index: number } | null>(null);
  const [highlightMsgId, setHighlightMsgId] = useState<string | null>(null);
  const [expandedTimeId, setExpandedTimeId] = useState<string | null>(null);
  const [heartBounceId, setHeartBounceId] = useState<string | null>(null);
  const [swipeOffset, setSwipeOffset] = useState<{ id: string; dx: number } | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  // Scroll-to-bottom floating button
  const [showScrollDown, setShowScrollDown] = useState(false);
  const [unseenNewCount, setUnseenNewCount] = useState(0);
  const isAtBottomRef = useRef(true);
  const prevMsgCountRef = useRef(0);

  // Presence / Typing indicator
  const [onlineUserIds, setOnlineUserIds] = useState<string[]>([]);
  const [typingNames, setTypingNames] = useState<string[]>([]);
  const [errorMsg, setErrorMsg] = useState('');

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg((cur) => (cur === msg ? null : cur)), 2000);
  }, []);

  useEffect(() => {
    const initUserAndChannels = async () => {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      setCurrentUserId(user?.id ?? null);

      const [{ data: chData }, { data: mData }] = await Promise.all([
        supabase
          .from('club_chat_channels')
          .select('id, name, channel_type')
          .eq('club_id', clubId)
          .eq('is_archived', false)
          .order('created_at', { ascending: true }),
        supabase
          .from('v_club_member_profiles')
          .select('user_id, display_name, avatar_url, role')
          .eq('club_id', clubId),
      ]);

      const chList = chData ?? [];
      setChannels(chList);
      if (!activeChannelId && chList[0]) setActiveChannelId(chList[0].id);
      const memberList = (mData as MentionMember[]) ?? [];
      setMembers(memberList);
      if (memberList.length > 0) {
        const frameMap = await fetchActiveFramesByUserIds(
          supabase,
          memberList.map((m) => m.user_id),
        );
        setMemberFrames(frameMap);
      }
    };
    void initUserAndChannels();
  }, [clubId, supabase, activeChannelId]);

  const loadChannelData = useCallback(
    async (chId: string) => {
      if (!chId) return;
      const [
        { data: mData },
        { data: medData },
        { data: pinData },
        { data: pollData },
        { data: readData },
      ] = await Promise.all([
        supabase
          .from('club_chat_messages')
          .select(
            'id, channel_id, sender_user_id, reply_to_message_id, message_type, content, poll_id, card_payload, is_recalled, created_at',
          )
          .eq('channel_id', chId)
          .is('deleted_at', null)
          .order('created_at', { ascending: false })
          .limit(PAGE_LIMIT + 1),
        supabase
          .from('club_chat_message_media')
          .select('id, message_id, storage_path')
          .eq('channel_id', chId)
          .order('sort_order', { ascending: true }),
        supabase
          .from('club_chat_pins')
          .select('id, message_id, poll_id, created_at')
          .eq('channel_id', chId)
          .order('created_at', { ascending: false }),
        supabase
          .from('club_polls')
          .select('id, question, closed_at')
          .eq('channel_id', chId)
          .order('created_at', { ascending: false }),
        supabase
          .from('club_chat_read_states')
          .select('user_id, last_read_at')
          .eq('channel_id', chId),
      ]);

      const rawMsgs = (mData as ChatMsg[]) ?? [];
      setHasMoreOlder(rawMsgs.length > PAGE_LIMIT);
      const ordered = rawMsgs.slice(0, PAGE_LIMIT).reverse();
      setMessages(ordered);
      setPins((pinData as PinItem[]) ?? []);
      setChannelPolls(
        (pollData as Array<{ id: string; question: string; closed_at: string | null }>) ?? [],
      );
      setReadStates((readData as ReadStateRow[]) ?? []);

      const rawMedia = (medData as MediaItem[]) ?? [];
      const signedChatMediaMap = await resolveClubMediaDisplayUrlsBatch(
        supabase,
        rawMedia.map((item) => item.storage_path),
        3600,
      );
      const withUrls = rawMedia.map((item) => ({
        ...item,
        signedUrl: item.storage_path
          ? signedChatMediaMap.get(item.storage_path.trim()) ?? undefined
          : undefined,
      }));
      setAllChannelMedia(withUrls);
      const medMap: Record<string, MediaItem[]> = {};
      for (const m of withUrls) {
        medMap[m.message_id] = [...(medMap[m.message_id] ?? []), m];
      }
      setMediaByMsg(medMap);

      const msgIds = ordered.map((m) => m.id);
      if (msgIds.length > 0) {
        const { data: rData } = await supabase
          .from('club_chat_message_reactions')
          .select('message_id, user_id, emoji')
          .in('message_id', msgIds);
        const rMap: Record<string, ReactionItem[]> = {};
        for (const r of (rData as ReactionItem[]) ?? []) {
          rMap[r.message_id] = [...(rMap[r.message_id] ?? []), r];
        }
        setReactionsByMsg(rMap);
      } else {
        setReactionsByMsg({});
      }
    },
    [supabase],
  );

  const handleLoadOlder = async () => {
    if (!activeChannelId || loadingOlder || !hasMoreOlder || messages.length === 0) return;
    const container = feedRef.current;
    const prevScrollHeight = container?.scrollHeight ?? 0;
    const oldestCreatedAt = messages[0]?.created_at;
    setLoadingOlder(true);
    try {
      const { data: olderRows } = await supabase
        .from('club_chat_messages')
        .select(
          'id, channel_id, sender_user_id, reply_to_message_id, message_type, content, poll_id, card_payload, is_recalled, created_at',
        )
        .eq('channel_id', activeChannelId)
        .is('deleted_at', null)
        .lt('created_at', oldestCreatedAt)
        .order('created_at', { ascending: false })
        .limit(PAGE_LIMIT + 1);

      const list = (olderRows as ChatMsg[]) ?? [];
      setHasMoreOlder(list.length > PAGE_LIMIT);
      const olderOrdered = list.slice(0, PAGE_LIMIT).reverse();
      setMessages((prev) => {
        const seen = new Set(prev.map((m) => m.id));
        return [...olderOrdered.filter((m) => !seen.has(m.id)), ...prev];
      });

      requestAnimationFrame(() => {
        if (container) {
          const delta = container.scrollHeight - prevScrollHeight;
          container.scrollTop += delta;
        }
      });
    } finally {
      setLoadingOlder(false);
    }
  };

  useEffect(() => {
    if (activeChannelId) {
      prevMsgCountRef.current = 0;
      void loadChannelData(activeChannelId);
    }
  }, [activeChannelId, loadChannelData]);

  // Mark channel read whenever viewing bottom
  const markChannelRead = useCallback(() => {
    if (!currentUserId || !activeChannelId) return;
    void supabase.from('club_chat_read_states').upsert(
      {
        channel_id: activeChannelId,
        user_id: currentUserId,
        club_id: clubId,
        last_read_at: new Date().toISOString(),
      },
      { onConflict: 'channel_id,user_id' },
    );
  }, [activeChannelId, clubId, currentUserId, supabase]);

  useEffect(() => {
    if (messages.length > 0 && isAtBottomRef.current) {
      markChannelRead();
    }
  }, [messages.length, markChannelRead]);

  // Auto-scroll when new messages arrive and user is near bottom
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
      if (isAtBottomRef.current || latest?.sender_user_id === currentUserId) {
        requestAnimationFrame(() => {
          bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
        });
        setUnseenNewCount(0);
      } else {
        setUnseenNewCount((c) => c + (messages.length - prevCount));
      }
    }
  }, [messages, currentUserId]);

  // Keep pinned to bottom when iOS keyboard opens
  useEffect(() => {
    if (viewport.isKeyboardOpen && isAtBottomRef.current) {
      requestAnimationFrame(() => {
        bottomRef.current?.scrollIntoView({ behavior: 'auto' });
      });
    }
  }, [viewport.isKeyboardOpen, viewport.height]);

  // Auto-resync on iOS Safari unlock / reconnect with unique instanceId
  const realtimeFilters = useMemo(
    () =>
      activeChannelId
        ? [
            { event: '*' as const, table: 'club_chat_messages', filter: `channel_id=eq.${activeChannelId}` },
            { event: '*' as const, table: 'club_chat_pins', filter: `channel_id=eq.${activeChannelId}` },
            { event: '*' as const, table: 'club_chat_message_reactions' },
            { event: '*' as const, table: 'club_chat_read_states', filter: `channel_id=eq.${activeChannelId}` },
          ]
        : [],
    [activeChannelId],
  );

  useRealtimeResync(
    `messenger-chat-${clubId}-${activeChannelId}-${instanceId}`,
    () => {
      if (activeChannelId) void loadChannelData(activeChannelId);
    },
    realtimeFilters,
  );

  // Presence & Typing Broadcast (ZERO DB writes)
  useEffect(() => {
    if (!activeChannelId || !currentUserId) return;
    let isActive = true;
    const myName =
      members.find((m) => m.user_id === currentUserId)?.display_name ?? 'Thành viên';

    const room = supabase.channel(`presence-chat-${activeChannelId}-${instanceId}`, {
      config: { presence: { key: currentUserId } },
    });
    presenceRoomRef.current = room;

    room
      .on('presence', { event: 'sync' }, () => {
        if (!isActive) return;
        const state = room.presenceState();
        setOnlineUserIds(Object.keys(state));
      })
      .on('broadcast', { event: 'typing' }, ({ payload }) => {
        if (!isActive) return;
        const name = (payload as { name?: string; userId?: string })?.name;
        const uid = (payload as { userId?: string })?.userId;
        if (name && uid !== currentUserId) {
          setTypingNames((prev) => (prev.includes(name) ? prev : [...prev, name]));
          setTimeout(() => {
            if (isActive) {
              setTypingNames((prev) => prev.filter((n) => n !== name));
            }
          }, 2600);
        }
      })
      .subscribe(async (status) => {
        if (isActive && status === 'SUBSCRIBED') {
          await room.track({ name: myName, online_at: new Date().toISOString() });
        }
      });

    return () => {
      isActive = false;
      presenceRoomRef.current = null;
      void supabase.removeChannel(room);
    };
  }, [activeChannelId, currentUserId, instanceId, members, supabase]);

  const emitTyping = useCallback(() => {
    if (!activeChannelId || !currentUserId || !presenceRoomRef.current) return;
    const myName =
      members.find((m) => m.user_id === currentUserId)?.display_name ?? 'Thành viên';
    void presenceRoomRef.current.send({
      type: 'broadcast',
      event: 'typing',
      payload: { userId: currentUserId, name: myName },
    });
  }, [activeChannelId, currentUserId, members]);

  const saveMentions = async (
    sourceId: string,
    overrideUserIds?: string[],
    overrideMentionAll?: boolean,
  ) => {
    if (!currentUserId) return;
    const rows: Array<{
      club_id: string;
      source_type: string;
      source_id: string;
      mentioned_user_id: string | null;
      is_mention_all: boolean;
      created_by: string;
    }> = [];

    if ((overrideMentionAll || mentions.isMentionAll) && isStaff) {
      rows.push({
        club_id: clubId,
        source_type: 'chat',
        source_id: sourceId,
        mentioned_user_id: null,
        is_mention_all: true,
        created_by: currentUserId,
      });
    }
    const targetIds =
      overrideUserIds && overrideUserIds.length > 0
        ? overrideUserIds
        : mentions.mentionedUserIds;
    for (const uid of targetIds) {
      if (uid === currentUserId) continue;
      rows.push({
        club_id: clubId,
        source_type: 'chat',
        source_id: sourceId,
        mentioned_user_id: uid,
        is_mention_all: false,
        created_by: currentUserId,
      });
    }
    if (rows.length > 0) {
      await supabase.from('club_mentions').insert(rows);
    }
  };

  const handleSelectImages = (files: FileList) => {
    setErrorMsg('');
    const incoming = Array.from(files).slice(0, Math.max(0, 10 - pendingImages.length));
    if (incoming.length === 0) return;
    const valid: PendingImage[] = [];
    for (let idx = 0; idx < incoming.length; idx++) {
      const file = incoming[idx]!;
      if (file.size > 20 * 1024 * 1024) {
        setErrorMsg(`Ảnh gốc "${file.name}" vượt quá giới hạn 20MB.`);
        continue;
      }
      valid.push({
        id: `${Date.now()}-${idx}`,
        file,
        previewUrl: URL.createObjectURL(file),
      });
    }
    if (valid.length > 0) {
      setPendingImages((prev) => [...prev, ...valid]);
    }
  };

  const removePendingImage = (id: string) => {
    setPendingImages((prev) => {
      const target = prev.find((p) => p.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((p) => p.id !== id);
    });
  };

  const sendQuickPaddle = async () => {
    if (!activeChannelId || !currentUserId || sending) return;
    setSending(true);
    setErrorMsg('');
    const { error } = await supabase.from('club_chat_messages').insert({
      channel_id: activeChannelId,
      club_id: clubId,
      sender_user_id: currentUserId,
      reply_to_message_id: replyTo?.id ?? null,
      message_type: 'text',
      content: '🏓',
    });
    setSending(false);
    if (error) setErrorMsg(error.message);
    else {
      setReplyTo(null);
      void loadChannelData(activeChannelId);
    }
  };

  const handleSend = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!activeChannelId || !currentUserId || sending) return;
    const trimmed = text.trim();
    if (!trimmed && pendingImages.length === 0) return;

    setSending(true);
    setErrorMsg('');
    setEmojiOpen(false);
    setUtilityOpen(false);

    try {
      const { encodedText, activeUserIds, isMentionAll } = encodeMentionsInText(
        trimmed,
        mentions.mentionedUsers ?? [],
      );

      if (pendingImages.length > 0) {
        const selected = [...pendingImages];
        const { data: msgRow, error: msgErr } = await supabase
          .from('club_chat_messages')
          .insert({
            channel_id: activeChannelId,
            club_id: clubId,
            sender_user_id: currentUserId,
            reply_to_message_id: replyTo?.id ?? null,
            message_type: 'image',
            content: encodedText || null,
            metadata: { kind: 'media_group', count: selected.length },
          })
          .select('id')
          .single();

        if (msgErr || !msgRow) {
          setErrorMsg(msgErr?.message ?? 'Lỗi gửi ảnh');
          return;
        }

        const mediaRows: Array<{
          message_id: string;
          channel_id: string;
          club_id: string;
          storage_path: string;
          sort_order: number;
        }> = [];

        for (let i = 0; i < selected.length; i++) {
          try {
            const webp = await compressImageToWebP(selected[i]!.file);
            const uploaded = await uploadMediaToR2(webp, {
              scope: 'club-media',
              folder: `${clubId}/chat/${activeChannelId}`,
              clubId,
              fallbackPath: `${clubId}/chat/${activeChannelId}/${msgRow.id}-${i}.webp`,
            });
            mediaRows.push({
              message_id: msgRow.id,
              channel_id: activeChannelId,
              club_id: clubId,
              storage_path: uploaded.path,
              sort_order: i,
            });
          } catch (err) {
            console.error('[Chat Media Upload] failed:', err);
            setErrorMsg(err instanceof Error ? err.message : 'Lỗi tải ảnh lên khung chat.');
          }
          URL.revokeObjectURL(selected[i]!.previewUrl);
        }

        if (mediaRows.length > 0) {
          await supabase.from('club_chat_message_media').insert(mediaRows);
        }
        if (trimmed) await saveMentions(msgRow.id, activeUserIds, isMentionAll);
        setPendingImages([]);
      } else {
        const { data: inserted, error } = await supabase
          .from('club_chat_messages')
          .insert({
            channel_id: activeChannelId,
            club_id: clubId,
            sender_user_id: currentUserId,
            reply_to_message_id: replyTo?.id ?? null,
            message_type: 'text',
            content: encodedText,
          })
          .select('id')
          .single();

        if (error) {
          setErrorMsg(error.message);
          return;
        }
        if (inserted) await saveMentions(inserted.id, activeUserIds, isMentionAll);
      }

      setText('');
      setMentions({ mentionedUserIds: [], isMentionAll: false });
      setReplyTo(null);
      void loadChannelData(activeChannelId);
    } finally {
      setSending(false);
    }
  };

  const handleReact = async (messageId: string, emoji: string) => {
    if (!currentUserId) return;
    const existing = (reactionsByMsg[messageId] ?? []).find(
      (r) => r.user_id === currentUserId && r.emoji === emoji,
    );
    if (existing) {
      await supabase
        .from('club_chat_message_reactions')
        .delete()
        .eq('message_id', messageId)
        .eq('user_id', currentUserId);
    } else {
      await supabase.from('club_chat_message_reactions').upsert(
        { message_id: messageId, user_id: currentUserId, emoji },
        { onConflict: 'message_id,user_id' },
      );
    }
    void loadChannelData(activeChannelId);
  };

  const handleDoubleTapHeart = (messageId: string) => {
    setHeartBounceId(messageId);
    setTimeout(() => setHeartBounceId((cur) => (cur === messageId ? null : cur)), 500);
    void handleReact(messageId, 'love');
  };

  const handleRecall = async (messageId: string) => {
    const { error } = await supabase.rpc('recall_club_chat_message', {
      p_message_id: messageId,
    });
    if (error) setErrorMsg(error.message);
    else void loadChannelData(activeChannelId);
  };

  const handleTogglePinMessage = async (messageId: string) => {
    if (!currentUserId || !activeChannelId) return;
    const existingPin = pins.find((p) => p.message_id === messageId);
    if (existingPin) {
      await supabase.from('club_chat_pins').delete().eq('id', existingPin.id);
      showToast('Đã bỏ ghim tin nhắn');
      void loadChannelData(activeChannelId);
      return;
    }

    const { error } = await supabase.from('club_chat_pins').insert({
      channel_id: activeChannelId,
      club_id: clubId,
      message_id: messageId,
      pinned_by: currentUserId,
    });
    if (error) {
      setErrorMsg(
        error.message.includes('MAX_PINS_REACHED')
          ? 'Mỗi phòng chat chỉ được ghim tối đa 3 mục!'
          : error.message,
      );
    } else {
      showToast('Đã ghim tin nhắn');
      void loadChannelData(activeChannelId);
    }
  };

  const handlePinPoll = async (pollId: string) => {
    if (!currentUserId || !activeChannelId) return;
    const { error } = await supabase.from('club_chat_pins').insert({
      channel_id: activeChannelId,
      club_id: clubId,
      poll_id: pollId,
      pinned_by: currentUserId,
    });
    if (error) {
      setErrorMsg(
        error.message.includes('MAX_PINS_REACHED')
          ? 'Mỗi phòng chat chỉ được ghim tối đa 3 mục!'
          : error.message,
      );
    } else {
      void loadChannelData(activeChannelId);
    }
  };

  const scrollToOriginal = (targetId: string) => {
    const el = msgRefs.current[targetId];
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setHighlightMsgId(targetId);
      setTimeout(() => setHighlightMsgId(null), 1500);
    }
  };

  useEffect(() => {
    if (!currentUserId || !activeChannelId) return;
    void supabase
      .from('club_chat_read_states')
      .select('is_muted, is_pinned')
      .eq('channel_id', activeChannelId)
      .eq('user_id', currentUserId)
      .maybeSingle()
      .then(({ data }) => {
        setIsMuted(data?.is_muted ?? false);
        setIsPinnedConv(data?.is_pinned ?? false);
      });
  }, [activeChannelId, currentUserId, supabase]);

  const handleToggleChannelPref = async (field: 'is_muted' | 'is_pinned') => {
    if (!currentUserId || !activeChannelId) return;
    const nextMuted = field === 'is_muted' ? !isMuted : isMuted;
    const nextPinned = field === 'is_pinned' ? !isPinnedConv : isPinnedConv;
    if (field === 'is_muted') setIsMuted(nextMuted);
    if (field === 'is_pinned') setIsPinnedConv(nextPinned);
    await supabase.from('club_chat_read_states').upsert(
      {
        channel_id: activeChannelId,
        user_id: currentUserId,
        club_id: clubId,
        is_muted: nextMuted,
        is_pinned: nextPinned,
        last_read_at: new Date().toISOString(),
      },
      { onConflict: 'channel_id,user_id' },
    );
  };

  const handleSendLiveMatchCard = async () => {
    if (!currentUserId || !activeChannelId) return;
    setUtilityOpen(false);
    const { data: tour } = await supabase
      .from('tournaments')
      .select('id, name, slug')
      .eq('club_id', clubId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!tour) {
      setErrorMsg('CLB chưa có giải đấu nào để chia sẻ.');
      return;
    }

    const payload: ChatCardPayload = {
      type: 'live_match',
      title: tour.name,
      subtitle: 'Theo dõi tỷ số & bảng xếp hạng Live',
      slug: tour.slug,
      score: 'Đang diễn ra',
    };

    await supabase.from('club_chat_messages').insert({
      channel_id: activeChannelId,
      club_id: clubId,
      sender_user_id: currentUserId,
      message_type: 'text',
      content: `🏆 Xem Trận đấu & BXH Live: ${tour.name}`,
      card_payload: payload as unknown as Record<string, never>,
    });
    void loadChannelData(activeChannelId);
  };

  const handleSendFundQrCard = async () => {
    if (!currentUserId || !activeChannelId) return;
    setUtilityOpen(false);
    const { data: pay } = await supabase
      .from('club_payment_channels')
      .select('label, decoded_bank_bin, decoded_account_no, account_holder_name, momo_group_link')
      .eq('club_id', clubId)
      .eq('is_active', true)
      .order('is_default', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!pay) {
      setErrorMsg('CLB chưa cấu hình kênh QR Quỹ nhóm.');
      return;
    }

    const payload: ChatCardPayload = {
      type: 'fund_qr',
      label: pay.label,
      bankBin: pay.decoded_bank_bin,
      accountNo: pay.decoded_account_no,
      accountHolder: pay.account_holder_name,
      momoLink: pay.momo_group_link,
    };

    await supabase.from('club_chat_messages').insert({
      channel_id: activeChannelId,
      club_id: clubId,
      sender_user_id: currentUserId,
      message_type: 'text',
      content: `💰 Đóng quỹ CLB: ${pay.label}`,
      card_payload: payload as unknown as Record<string, never>,
    });
    void loadChannelData(activeChannelId);
  };

  const handleSendActivityCard = async () => {
    if (!currentUserId || !activeChannelId) return;
    setUtilityOpen(false);
    const { data: act } = await supabase
      .from('club_activities')
      .select('id, title, venue_name, start_at')
      .eq('club_id', clubId)
      .eq('status', 'open')
      .order('start_at', { ascending: true })
      .limit(1)
      .maybeSingle();

    const payload: ChatCardPayload = {
      type: 'activity',
      title: act?.title || 'Rủ kèo lên sân cùng CLB',
      subtitle: act?.venue_name
        ? `${act.venue_name}${act.start_at ? ` • ${new Date(act.start_at).toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}` : ''}`
        : 'Chạm để xem lịch sân & điểm danh',
      activityHref: `/clubs/${clubId}/activities`,
    };

    await supabase.from('club_chat_messages').insert({
      channel_id: activeChannelId,
      club_id: clubId,
      sender_user_id: currentUserId,
      message_type: 'text',
      content: `📅 ${payload.title}`,
      card_payload: payload as unknown as Record<string, never>,
    });
    void loadChannelData(activeChannelId);
  };

  const activeChannel = channels.find((c) => c.id === activeChannelId);
  const isReadOnlyChannel = activeChannel?.channel_type === 'announcements' && !isStaff;

  const visibleMessages = useMemo(
    () =>
      searchQuery.trim()
        ? messages.filter((m) =>
            (m.content ?? '').toLowerCase().includes(searchQuery.trim().toLowerCase()),
          )
        : messages,
    [messages, searchQuery],
  );

  const groupMetas = useMemo(
    () =>
      computeMessageGroupMeta(
        visibleMessages,
        (m) => m.sender_user_id,
        (m) => m.created_at,
      ),
    [visibleMessages],
  );

  const memberMap = useMemo(() => new Map(members.map((m) => [m.user_id, m])), [members]);
  const msgMap = useMemo(() => new Map(messages.map((m) => [m.id, m])), [messages]);

  // Read receipts: map each reader (excluding self) to the latest message they read
  const readersByMsgId = useMemo(() => {
    const result = new Map<string, MentionMember[]>();
    if (visibleMessages.length === 0) return result;
    for (const rs of readStates) {
      if (!rs.last_read_at || rs.user_id === currentUserId) continue;
      const readTs = new Date(rs.last_read_at).getTime();
      let lastReadMsgId: string | null = null;
      for (let i = visibleMessages.length - 1; i >= 0; i--) {
        const msg = visibleMessages[i]!;
        if (new Date(msg.created_at).getTime() <= readTs) {
          lastReadMsgId = msg.id;
          break;
        }
      }
      if (lastReadMsgId) {
        const member = memberMap.get(rs.user_id);
        if (member) {
          result.set(lastReadMsgId, [...(result.get(lastReadMsgId) ?? []), member]);
        }
      }
    }
    return result;
  }, [readStates, currentUserId, visibleMessages, memberMap]);

  const handleFeedScroll = () => {
    const el = feedRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const atBottom = distanceFromBottom < 90;
    isAtBottomRef.current = atBottom;
    setShowScrollDown(!atBottom);
    if (atBottom) {
      setUnseenNewCount(0);
    }
  };

  const handleBubbleTap = (m: ChatMsg) => {
    if (m.is_recalled) return;
    const now = Date.now();
    if (lastTapRef.current.id === m.id && now - lastTapRef.current.ts < 300) {
      lastTapRef.current = { id: '', ts: 0 };
      handleDoubleTapHeart(m.id);
      return;
    }
    lastTapRef.current = { id: m.id, ts: now };
    setExpandedTimeId((cur) => (cur === m.id ? null : m.id));
  };

  const startLongPress = (m: ChatMsg) => {
    if (m.is_recalled) return;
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

  const hasComposerContent = Boolean(text.trim()) || pendingImages.length > 0;
  const channelInitial = (activeChannel?.name || 'P').charAt(0).toUpperCase();

  return (
    <div
      style={mobileViewportStyle}
      className="fixed inset-0 z-50 h-[100dvh] lg:static lg:inset-auto lg:z-auto lg:h-[78vh] lg:min-h-[560px] lg:rounded-2xl lg:border lg:border-slate-200 lg:shadow-sm flex flex-col bg-white overflow-hidden"
    >
      {/* 2.1 Messenger Header */}
      <header className="bg-white/95 backdrop-blur border-b border-slate-100 pt-[max(0.5rem,env(safe-area-inset-top))] px-2 pb-2.5 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-1.5 min-w-0">
          {backHref && (
            <Link
              href={backHref}
              aria-label="Quay lại danh sách tin nhắn"
              className="lg:hidden min-w-[44px] min-h-[44px] rounded-full hover:bg-slate-100 active:bg-slate-200 flex items-center justify-center text-[#0F3D2E] shrink-0 transition"
            >
              <ArrowLeft className="w-5 h-5" />
            </Link>
          )}
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            className="flex items-center gap-2.5 min-w-0 text-left rounded-xl py-0.5 pr-2 hover:bg-slate-50 transition"
          >
            <div className="relative w-[38px] h-[38px] rounded-full bg-gradient-to-br from-[#0F3D2E] to-[#165B43] text-white font-bold text-sm flex items-center justify-center shrink-0 shadow-xs">
              <span>{channelInitial}</span>
              {onlineUserIds.length > 0 && (
                <span
                  aria-label="Đang hoạt động"
                  className="absolute bottom-0 right-0 w-3 h-3 rounded-full bg-[#22C55E] ring-2 ring-white"
                />
              )}
            </div>
            <div className="min-w-0">
              <h1 className="text-[16px] font-bold text-[#0F172A] leading-tight truncate">
                {activeChannel?.name || 'Phòng chat CLB'}
              </h1>
              <p className="text-[12px] text-slate-500 truncate">
                {members.length} thành viên
                {onlineUserIds.length > 0 ? ' • Đang hoạt động' : ''}
              </p>
            </div>
          </button>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setSearchOpen((v) => !v)}
            aria-label="Tìm tin nhắn"
            className={cn(
              'w-11 h-11 rounded-full flex items-center justify-center text-[#0F3D2E] transition',
              searchOpen ? 'bg-[#ECFDF5]' : 'hover:bg-slate-100 active:bg-slate-200',
            )}
          >
            <Search className="w-5 h-5" />
          </button>
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            aria-label="Thông tin phòng chat"
            className="w-11 h-11 rounded-full hover:bg-slate-100 active:bg-slate-200 flex items-center justify-center text-[#0F3D2E] transition"
          >
            <Info className="w-5 h-5" />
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
            placeholder="Tìm tin nhắn trong phòng..."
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

      {/* Pinned Bar (Compact Nordic Pine tint) */}
      {pins.length > 0 && (
        <div className="min-h-[42px] bg-[#ECFDF5]/80 border-b border-[#0F3D2E]/10 px-3.5 py-2 shrink-0">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                if (pins.length === 1 && pins[0]?.message_id) {
                  scrollToOriginal(pins[0].message_id);
                } else {
                  setPinsExpanded((p) => !p);
                }
              }}
              className="flex items-center gap-2 min-w-0 flex-1 text-left"
            >
              <span className="text-sm shrink-0">📌</span>
              <span className="text-xs font-semibold text-[#0F3D2E] truncate">
                {pins[0]?.message_id
                  ? msgMap.get(pins[0].message_id)?.content ?? 'Tin nhắn đã ghim'
                  : 'Bình chọn đã ghim'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setPinsExpanded((p) => !p)}
              className="text-[11px] font-bold text-[#0F3D2E] shrink-0 px-1.5 py-1 rounded-lg hover:bg-[#0F3D2E]/10"
            >
              {pinsExpanded ? 'Thu gọn' : `${pins.length}/3`}
            </button>
          </div>
          {pinsExpanded && (
            <div className="mt-2 space-y-1.5 border-t border-[#0F3D2E]/10 pt-2">
              {pins.map((pin) => (
                <div
                  key={pin.id}
                  className="flex items-center justify-between gap-2 bg-white px-3 py-2 rounded-xl border border-[#0F3D2E]/10"
                >
                  <button
                    type="button"
                    onClick={() => {
                      if (pin.message_id) {
                        scrollToOriginal(pin.message_id);
                        setPinsExpanded(false);
                      }
                    }}
                    className="truncate text-left text-xs font-medium text-[#0F172A] hover:underline flex-1"
                  >
                    {pin.message_id
                      ? msgMap.get(pin.message_id)?.content ?? 'Tin nhắn đã ghim'
                      : '📊 Bình chọn đã ghim'}
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await supabase.from('club_chat_pins').delete().eq('id', pin.id);
                      void loadChannelData(activeChannelId);
                    }}
                    className="text-[#C81E3A] hover:underline text-[11px] font-semibold shrink-0"
                  >
                    Bỏ ghim
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 2.2 Messages Feed (Pure white Messenger canvas) */}
      <div
        ref={feedRef}
        onScroll={handleFeedScroll}
        className="relative flex-1 overflow-y-auto px-3 py-3 bg-white"
      >
        {hasMoreOlder && !searchQuery && (
          <div className="flex justify-center pb-3">
            <button
              type="button"
              onClick={() => void handleLoadOlder()}
              disabled={loadingOlder}
              className="min-h-[36px] px-4 rounded-full bg-slate-100 hover:bg-slate-200 text-xs font-semibold text-slate-600 inline-flex items-center gap-1.5 transition"
            >
              {loadingOlder && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>{loadingOlder ? 'Đang tải...' : 'Tải tin nhắn cũ hơn'}</span>
            </button>
          </div>
        )}

        {visibleMessages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center px-6 py-12 space-y-2">
            <div className="w-14 h-14 rounded-full bg-[#ECFDF5] text-[#0F3D2E] flex items-center justify-center text-2xl">
              🏓
            </div>
            <p className="text-sm font-bold text-[#0F172A]">
              {searchQuery ? 'Không tìm thấy tin nhắn phù hợp' : 'Chưa có tin nhắn nào'}
            </p>
            <p className="text-xs text-slate-500">
              {searchQuery
                ? 'Thử tìm với từ khóa ngắn hơn.'
                : 'Chạm nút 🏓 hoặc gửi lời chào để mở đầu cuộc trò chuyện!'}
            </p>
          </div>
        ) : (
          visibleMessages.map((m, idx) => {
            const meta = groupMetas[idx]!;
            const sender = memberMap.get(m.sender_user_id);
            const isMine = m.sender_user_id === currentUserId;
            const isOnline = onlineUserIds.includes(m.sender_user_id);
            const mediaList = mediaByMsg[m.id] ?? [];
            const reacts = reactionsByMsg[m.id] ?? [];
            const parentMsg = m.reply_to_message_id ? msgMap.get(m.reply_to_message_id) : null;
            const readers = readersByMsgId.get(m.id) ?? [];

            const reactCounts = new Map<string, number>();
            for (const r of reacts) {
              reactCounts.set(r.emoji, (reactCounts.get(r.emoji) ?? 0) + 1);
            }
            const totalReacts = reacts.length;

            const isGiantEmoji =
              !m.is_recalled &&
              !m.poll_id &&
              !m.card_payload &&
              mediaList.length === 0 &&
              m.content?.trim() === '🏓';

            const bubbleRadius = getMessengerBubbleRadius(
              isMine,
              meta.isFirstInGroup,
              meta.isLastInGroup,
            );

            const dx = swipeOffset?.id === m.id ? swipeOffset.dx : 0;

            return (
              <div
                key={m.id}
                ref={(el) => {
                  msgRefs.current[m.id] = el;
                }}
                className={cn(
                  meta.isFirstInGroup ? 'mt-3' : 'mt-0.5',
                  highlightMsgId === m.id &&
                    'ring-2 ring-[#C9A227] rounded-2xl bg-amber-50/70 p-1 transition',
                )}
              >
                {/* Centered Time Divider (> 15 mins gap) */}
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
                  {/* Other sender 28px avatar at last message of group */}
                  {!isMine && (
                    <div className="w-8 shrink-0 overflow-visible flex justify-center">
                      {meta.isLastInGroup ? (
                        <Link
                          href={`/members/${m.sender_user_id}`}
                          className="relative inline-flex items-center justify-center overflow-visible hover:opacity-90"
                        >
                          <AvatarWithFrame
                            src={sender?.avatar_url}
                            name={sender?.display_name ?? 'T'}
                            size="xs"
                            frame={memberFrames.get(m.sender_user_id) ?? null}
                          />
                          {isOnline && (
                            <span className="absolute -bottom-0.5 -right-0.5 z-30 h-2.5 w-2.5 rounded-full bg-[#22C55E] ring-2 ring-white" />
                          )}
                        </Link>
                      ) : null}
                    </div>
                  )}

                  {/* Desktop hover ••• button (left of own message) */}
                  {isMine && !m.is_recalled && (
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
                      if (touch && !m.is_recalled) {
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
                      if (!m.is_recalled) {
                        e.preventDefault();
                        setActionMsg(m);
                      }
                    }}
                  >
                    {/* Sender name on first message of group (group chat) */}
                    {!isMine && meta.isFirstInGroup && (
                      <Link
                        href={`/members/${m.sender_user_id}`}
                        className="text-[12px] font-medium text-slate-500 px-3 pb-1 hover:underline"
                      >
                        {sender?.display_name ?? 'Thành viên'}
                      </Link>
                    )}

                    {/* Reply preview pill attached above bubble */}
                    {parentMsg && !m.is_recalled && (
                      <button
                        type="button"
                        onClick={() => scrollToOriginal(parentMsg.id)}
                        className={cn(
                          'mb-1 max-w-full rounded-2xl px-3 py-1.5 text-left text-xs text-slate-600 bg-slate-100/90 border-l-2 border-[#0F3D2E] hover:bg-slate-200/70 transition truncate',
                        )}
                      >
                        <span className="font-semibold text-[#0F3D2E]">
                          {memberMap.get(parentMsg.sender_user_id)?.display_name ?? 'Tin nhắn'}:{' '}
                        </span>
                        <span>{parentMsg.is_recalled ? 'Tin nhắn đã thu hồi' : parentMsg.content ?? 'Ảnh'}</span>
                      </button>
                    )}

                    {/* Poll Card */}
                    {m.poll_id ? (
                      <div className="w-full max-w-full sm:min-w-[320px]">
                        <PollCard
                          pollId={m.poll_id}
                          currentUserId={currentUserId}
                          isStaff={isStaff}
                          onPinPoll={handlePinPoll}
                        />
                      </div>
                    ) : (
                      <div className="relative">
                        {/* Image Grid (borderless rounded-2xl) */}
                        {!m.is_recalled && mediaList.length > 0 && (
                          <div
                            className={cn(
                              'grid gap-1 overflow-hidden rounded-2xl mb-1',
                              mediaList.length === 1
                                ? 'grid-cols-1 max-w-[250px]'
                                : mediaList.length === 2
                                  ? 'grid-cols-2 max-w-[260px]'
                                  : 'grid-cols-3 max-w-[270px]',
                            )}
                          >
                            {mediaList.slice(0, 9).map((item, mediaIdx) => (
                              <button
                                key={item.id}
                                type="button"
                                onClick={() => setLightbox({ items: mediaList, index: mediaIdx })}
                                className={cn(
                                  'relative overflow-hidden bg-slate-100 block',
                                  mediaList.length === 1 ? 'aspect-[4/3] w-[240px]' : 'aspect-square',
                                )}
                              >
                                {item.signedUrl && (
                                  <SmartImage
                                    src={item.signedUrl}
                                    alt=""
                                    className="w-full h-full"
                                  />
                                )}
                                {mediaIdx === 8 && mediaList.length > 9 && (
                                  <span className="absolute inset-0 bg-black/55 text-white font-bold text-base flex items-center justify-center">
                                    +{mediaList.length - 9}
                                  </span>
                                )}
                              </button>
                            ))}
                          </div>
                        )}

                        {/* Giant 🏓 quick emoji */}
                        {isGiantEmoji ? (
                          <button
                            type="button"
                            onClick={() => handleBubbleTap(m)}
                            className="text-5xl leading-none py-1 select-none active:scale-110 transition-transform"
                          >
                            🏓
                          </button>
                        ) : (m.content || m.is_recalled || m.card_payload) ? (
                          <div
                            onClick={() => handleBubbleTap(m)}
                            className={cn(
                              'px-3.5 py-2 text-[15px] leading-snug select-none cursor-pointer transition',
                              bubbleRadius,
                              m.is_recalled
                                ? 'bg-slate-100 text-slate-400 italic text-sm'
                                : isMine
                                  ? 'bg-[#0F3D2E] text-white'
                                  : 'bg-[#F1F5F9] text-[#0F172A]',
                              heartBounceId === m.id && 'scale-[1.03]',
                            )}
                          >
                            {m.is_recalled ? (
                              <span>Tin nhắn đã được thu hồi</span>
                            ) : (
                              <>
                                {m.content && (
                                  <div className="whitespace-pre-wrap break-words">
                                    {renderMentionText(m.content, isMine, members)}
                                  </div>
                                )}

                                {/* Pickleball Interactive Card */}
                                {m.card_payload &&
                                (m.message_type === 'water_match_card' ||
                                  Boolean(m.card_payload.waterMatchId)) ? (
                                  <div className="mt-2 min-w-[240px]">
                                    <WaterFeedCard
                                      payload={m.card_payload as unknown as WaterMatchCardSharePayload}
                                    />
                                  </div>
                                ) : m.card_payload && (
                                  <div className="mt-2 rounded-2xl border border-slate-200/90 bg-white p-3 text-[#0F172A] space-y-2 shadow-xs">
                                    {m.card_payload.type === 'live_match' && (
                                      <>
                                        <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-[#0F3D2E]">
                                          <Tv className="w-3.5 h-3.5 text-[#C9A227]" />
                                          <span>Trận đấu &amp; BXH Live</span>
                                        </div>
                                        <p className="font-bold text-sm">{m.card_payload.title}</p>
                                        {m.card_payload.subtitle && (
                                          <p className="text-xs text-slate-500">
                                            {m.card_payload.subtitle}
                                          </p>
                                        )}
                                        {m.card_payload.slug && (
                                          <Link
                                            href={`/live/${m.card_payload.slug}`}
                                            onClick={(e) => e.stopPropagation()}
                                            className="inline-flex items-center justify-center w-full min-h-[40px] rounded-xl bg-[#0F3D2E] text-white text-xs font-bold hover:bg-[#165B43]"
                                          >
                                            Xem sân Live &amp; BXH →
                                          </Link>
                                        )}
                                      </>
                                    )}
                                    {m.card_payload.type === 'standings' && (
                                      <>
                                        <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-[#C9A227]">
                                          <Trophy className="w-3.5 h-3.5" />
                                          <span>Bảng xếp hạng</span>
                                        </div>
                                        <p className="font-bold text-sm">{m.card_payload.title}</p>
                                        <ul className="text-xs text-slate-700 space-y-1">
                                          {(m.card_payload.items ?? []).map((it, i) => (
                                            <li key={i}>{it}</li>
                                          ))}
                                        </ul>
                                      </>
                                    )}
                                    {m.card_payload.type === 'fund_qr' && (
                                      <>
                                        <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-[#0F3D2E]">
                                          <QrCode className="w-3.5 h-3.5 text-[#C9A227]" />
                                          <span>Mã QR Quỹ CLB</span>
                                        </div>
                                        <p className="font-bold text-sm">{m.card_payload.label}</p>
                                        {m.card_payload.bankBin && m.card_payload.accountNo && (
                                          <img
                                            src={`https://img.vietqr.io/image/${m.card_payload.bankBin}-${m.card_payload.accountNo}-compact2.png`}
                                            alt="QR Quỹ CLB"
                                            className="w-40 h-40 mx-auto rounded-xl border border-slate-100 bg-white object-contain"
                                          />
                                        )}
                                        {m.card_payload.momoLink && (
                                          <a
                                            href={m.card_payload.momoLink}
                                            target="_blank"
                                            rel="noreferrer"
                                            onClick={(e) => e.stopPropagation()}
                                            className="inline-flex items-center justify-center w-full min-h-[40px] rounded-xl bg-[#A50064] text-white text-xs font-bold"
                                          >
                                            Mở Quỹ MoMo
                                          </a>
                                        )}
                                      </>
                                    )}
                                    {m.card_payload.type === 'activity' && (
                                      <>
                                        <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-[#0F3D2E]">
                                          <CalendarDays className="w-3.5 h-3.5 text-[#C9A227]" />
                                          <span>Rủ kèo / Lịch sân</span>
                                        </div>
                                        <p className="font-bold text-sm">{m.card_payload.title}</p>
                                        {m.card_payload.subtitle && (
                                          <p className="text-xs text-slate-500">
                                            {m.card_payload.subtitle}
                                          </p>
                                        )}
                                        <Link
                                          href={
                                            m.card_payload.activityHref ||
                                            `/clubs/${clubId}/activities`
                                          }
                                          onClick={(e) => e.stopPropagation()}
                                          className="inline-flex items-center justify-center w-full min-h-[40px] rounded-xl bg-[#0F3D2E] text-white text-xs font-bold hover:bg-[#165B43]"
                                        >
                                          Xem lịch &amp; Điểm danh →
                                        </Link>
                                      </>
                                    )}
                                  </div>
                                )}
                              </>
                            )}
                          </div>
                        ) : null}

                        {/* Floating Heart Bounce on Double-Tap */}
                        {heartBounceId === m.id && (
                          <span className="pointer-events-none absolute -top-4 right-2 text-2xl animate-bounce">
                            ❤️
                          </span>
                        )}

                        {/* Hugging Reaction Pill at bottom corner */}
                        {!m.is_recalled && totalReacts > 0 && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setReactionDetailEntries(
                                reacts.map((r) => {
                                  const mem = memberMap.get(r.user_id);
                                  return {
                                    userId: r.user_id,
                                    name: mem?.display_name ?? 'Thành viên',
                                    avatarUrl: mem?.avatar_url ?? null,
                                    emoji: r.emoji,
                                  };
                                }),
                              );
                            }}
                            className={cn(
                              'relative z-10 -mt-2 inline-flex items-center gap-0.5 rounded-full bg-white shadow-sm border border-slate-100 px-1.5 py-0.5 text-xs hover:scale-105 transition',
                              isMine ? 'self-end mr-1' : 'self-start ml-1',
                            )}
                          >
                            {Array.from(reactCounts.keys())
                              .slice(0, 3)
                              .map((key) => (
                                <span key={key}>{reactionIconForKey(key)}</span>
                              ))}
                            {totalReacts > 1 && (
                              <span className="text-[11px] font-semibold text-slate-600 pl-0.5">
                                {totalReacts}
                              </span>
                            )}
                          </button>
                        )}
                      </div>
                    )}

                    {/* Expandable Exact Timestamp on Bubble Tap */}
                    {expandedTimeId === m.id && (
                      <span className="text-[11px] text-slate-400 px-2 pt-1">
                        {formatExactTimeVi(m.created_at)}
                        {isMine && !m.is_recalled ? ' • Đã gửi' : ''}
                      </span>
                    )}
                  </div>

                  {/* Desktop hover ••• button (right of other's message) */}
                  {!isMine && !m.is_recalled && (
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

                {/* Read Receipts: tiny 16x16px avatars below latest read message */}
                {readers.length > 0 && (
                  <div className="mt-1 flex items-center justify-end gap-0.5 pr-1">
                    {readers.slice(0, 4).map((r) => (
                      <div
                        key={r.user_id}
                        title={`Đã xem: ${r.display_name}`}
                        className="w-4 h-4 rounded-full overflow-hidden bg-[#ECFDF5] text-[#0F3D2E] text-[9px] font-bold flex items-center justify-center ring-1 ring-white"
                      >
                        {r.avatar_url ? (
                          <img src={resolveMediaUrl(r.avatar_url) ?? r.avatar_url} alt="" className="w-full h-full object-cover" />
                        ) : (
                          r.display_name.charAt(0).toUpperCase()
                        )}
                      </div>
                    ))}
                    {readers.length > 4 && (
                      <span className="text-[10px] font-semibold text-slate-400 pl-0.5">
                        +{readers.length - 4}
                      </span>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}

        {/* Typing Indicator Bubble */}
        <MessengerTypingBubble names={typingNames} />

        <div ref={bottomRef} className="h-1" />
      </div>

      {/* Scroll-to-bottom Floating Button */}
      {showScrollDown && (
        <button
          type="button"
          onClick={() => {
            bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
            setUnseenNewCount(0);
          }}
          aria-label="Cuộn xuống tin nhắn mới nhất"
          className="absolute bottom-[calc(5.25rem+env(safe-area-inset-bottom))] right-4 z-20 flex min-h-[44px] min-w-[44px] px-2.5 items-center justify-center gap-1 rounded-full bg-white text-[#0F3D2E] shadow-lg border border-slate-200 hover:bg-[#ECFDF5] transition"
        >
          <ArrowDown className="w-4 h-4" />
          {unseenNewCount > 0 && (
            <span className="rounded-full bg-[#C81E3A] text-white text-[10px] font-bold px-1.5 py-0.5 leading-none">
              {unseenNewCount}
            </span>
          )}
        </button>
      )}

      {/* Toast / Error Banner */}
      {(toastMsg || errorMsg) && (
        <div className="px-3.5 py-1.5 text-xs bg-slate-50 border-t border-slate-100 flex items-center justify-between shrink-0">
          <span className={errorMsg ? 'text-[#C81E3A] font-medium' : 'text-[#0F3D2E] font-medium'}>
            {errorMsg || toastMsg}
          </span>
          <button
            type="button"
            onClick={() => {
              setErrorMsg('');
              setToastMsg(null);
            }}
            className="text-slate-400 hover:text-slate-600 p-1"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Reply Preview Banner */}
      {replyTo && (
        <div className="px-3.5 py-2 bg-slate-50 border-t border-slate-100 flex items-center justify-between gap-2 shrink-0">
          <div className="min-w-0 border-l-2 border-[#0F3D2E] pl-2.5">
            <p className="text-[11px] font-bold text-[#0F3D2E]">
              Đang trả lời {memberMap.get(replyTo.sender_user_id)?.display_name ?? 'thành viên'}
            </p>
            <p className="text-xs text-slate-600 truncate">
              {replyTo.content || 'Hình ảnh'}
            </p>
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

      {/* Pending Multi-Image Preview Strip (1-10 images) */}
      {pendingImages.length > 0 && (
        <div className="px-3 py-2 bg-white border-t border-slate-100 flex items-center gap-2 overflow-x-auto no-scrollbar shrink-0">
          {pendingImages.map((img) => (
            <div key={img.id} className="relative w-16 h-16 rounded-xl overflow-hidden shrink-0 border border-slate-200">
              <img src={img.previewUrl} alt="" className="w-full h-full object-cover" />
              <button
                type="button"
                onClick={() => removePendingImage(img.id)}
                aria-label="Xóa ảnh"
                className="absolute top-1 right-1 w-5 h-5 rounded-full bg-black/70 text-white flex items-center justify-center"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Quick Emoji Tray */}
      {emojiOpen && (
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

      {/* 2.4 Utility Tray [+] (4 large Pickleball actions) */}
      {utilityOpen && !isReadOnlyChannel && (
        <div className="px-3 py-3 bg-slate-50/80 border-t border-slate-100 grid grid-cols-2 gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              setUtilityOpen(false);
              setPollModalOpen(true);
            }}
            className="min-h-[52px] rounded-2xl bg-white border border-slate-200/80 hover:border-[#0F3D2E]/30 hover:bg-[#ECFDF5]/40 px-3.5 flex items-center gap-2.5 text-left transition"
          >
            <span className="w-9 h-9 rounded-xl bg-[#ECFDF5] text-[#0F3D2E] flex items-center justify-center shrink-0">
              <BarChart3 className="w-4 h-4" />
            </span>
            <span className="text-xs font-bold text-[#0F172A]">Tạo Bình chọn</span>
          </button>

          <button
            type="button"
            onClick={() => void handleSendLiveMatchCard()}
            className="min-h-[52px] rounded-2xl bg-white border border-slate-200/80 hover:border-[#C9A227]/40 hover:bg-amber-50/40 px-3.5 flex items-center gap-2.5 text-left transition"
          >
            <span className="w-9 h-9 rounded-xl bg-amber-50 text-[#C9A227] flex items-center justify-center shrink-0">
              <Trophy className="w-4 h-4" />
            </span>
            <span className="text-xs font-bold text-[#0F172A]">Chia sẻ Trận / BXH</span>
          </button>

          <button
            type="button"
            onClick={() => void handleSendFundQrCard()}
            className="min-h-[52px] rounded-2xl bg-white border border-slate-200/80 hover:border-[#0F3D2E]/30 hover:bg-[#ECFDF5]/40 px-3.5 flex items-center gap-2.5 text-left transition"
          >
            <span className="w-9 h-9 rounded-xl bg-[#ECFDF5] text-[#0F3D2E] flex items-center justify-center shrink-0">
              <QrCode className="w-4 h-4" />
            </span>
            <span className="text-xs font-bold text-[#0F172A]">Gửi Mã QR Quỹ</span>
          </button>

          <button
            type="button"
            onClick={() => void handleSendActivityCard()}
            className="min-h-[52px] rounded-2xl bg-white border border-slate-200/80 hover:border-[#0F3D2E]/30 hover:bg-[#ECFDF5]/40 px-3.5 flex items-center gap-2.5 text-left transition"
          >
            <span className="w-9 h-9 rounded-xl bg-[#ECFDF5] text-[#0F3D2E] flex items-center justify-center shrink-0">
              <CalendarDays className="w-4 h-4" />
            </span>
            <span className="text-xs font-bold text-[#0F172A]">Rủ kèo / Lịch sân</span>
          </button>
        </div>
      )}

      {/* 2.4 Messenger Composer Bar */}
      {isReadOnlyChannel ? (
        <div className="bg-slate-50 border-t border-slate-100 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] text-center text-xs font-semibold text-slate-600 shrink-0">
          📌 Chỉ Ban Quản trị mới có thể gửi thông báo vào kênh này
        </div>
      ) : (
        <form
          onSubmit={handleSend}
          className="bg-white border-t border-slate-100 px-2.5 py-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] flex items-end gap-1.5 shrink-0"
        >
          <button
            type="button"
            onClick={() => {
              setEmojiOpen(false);
              setUtilityOpen((v) => !v);
            }}
            aria-label="Mở tiện ích"
            className={cn(
              'w-11 h-11 rounded-full flex items-center justify-center text-[#0F3D2E] shrink-0 transition',
              utilityOpen ? 'bg-[#ECFDF5] rotate-45' : 'hover:bg-slate-100',
            )}
          >
            <PlusCircle className="w-6 h-6" />
          </button>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            aria-label="Chọn ảnh"
            className="w-11 h-11 rounded-full hover:bg-slate-100 flex items-center justify-center text-[#0F3D2E] shrink-0 transition"
          >
            <ImageIcon className="w-5 h-5" />
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files) handleSelectImages(e.target.files);
              e.target.value = '';
            }}
          />

          {/* Pill input container */}
          <div className="flex-1 min-w-0 bg-slate-100 rounded-[22px] px-3.5 py-1.5 flex items-end gap-1.5">
            <div className="flex-1 min-w-0">
              <MentionTextarea
                variant="messenger"
                dropdownPlacement="top"
                clubId={clubId}
                value={text}
                onChange={setText}
                members={members}
                isStaff={isStaff}
                onMentionsChange={setMentions}
                onTyping={emitTyping}
                onEnterSubmit={() => void handleSend()}
                placeholder="Nhắn tin..."
              />
            </div>
            <button
              type="button"
              onClick={() => {
                setUtilityOpen(false);
                setEmojiOpen((v) => !v);
              }}
              aria-label="Chọn biểu tượng cảm xúc"
              className={cn(
                'min-w-[44px] min-h-[44px] -my-1.5 -mr-1.5 rounded-full flex items-center justify-center shrink-0 transition',
                emojiOpen ? 'text-[#0F3D2E] bg-white' : 'text-slate-500 hover:text-[#0F3D2E]',
              )}
            >
              <Smile className="w-5 h-5" />
            </button>
          </div>

          {/* Right action: Send or Quick 🏓 */}
          {hasComposerContent ? (
            <button
              type="submit"
              disabled={sending}
              aria-label="Gửi tin nhắn"
              className="w-11 h-11 rounded-full bg-[#0F3D2E] hover:bg-[#165B43] text-white flex items-center justify-center shrink-0 transition disabled:opacity-50"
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
              onClick={() => void sendQuickPaddle()}
              aria-label="Gửi nhanh biểu tượng Pickleball"
              className="w-11 h-11 rounded-full hover:bg-[#ECFDF5] flex items-center justify-center text-2xl shrink-0 active:scale-125 transition"
            >
              🏓
            </button>
          )}
        </form>
      )}

      {/* Long-press / Desktop ••• Messenger Action Overlay */}
      <MessengerActionOverlay
        open={Boolean(actionMsg)}
        previewText={actionMsg?.content || 'Hình ảnh'}
        myReactionKey={
          actionMsg
            ? (reactionsByMsg[actionMsg.id] ?? []).find((r) => r.user_id === currentUserId)
                ?.emoji ?? null
            : null
        }
        canCopy={Boolean(actionMsg?.content)}
        canPin={Boolean(actionMsg)}
        isPinned={Boolean(actionMsg && pins.some((p) => p.message_id === actionMsg.id))}
        canRecall={Boolean(
          actionMsg && (actionMsg.sender_user_id === currentUserId || isStaff),
        )}
        onReact={(emojiKey) => {
          if (actionMsg) void handleReact(actionMsg.id, emojiKey);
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
        onTogglePin={() => {
          if (actionMsg) void handleTogglePinMessage(actionMsg.id);
        }}
        onRecall={() => {
          if (actionMsg) void handleRecall(actionMsg.id);
        }}
        onReport={
          actionMsg && actionMsg.sender_user_id !== currentUserId
            ? () =>
                setReportTarget({
                  id: actionMsg.id,
                  senderId: actionMsg.sender_user_id,
                  senderName:
                    members.find((m) => m.user_id === actionMsg.sender_user_id)?.display_name ??
                    'Thành viên',
                })
            : undefined
        }
        onClose={() => setActionMsg(null)}
      />

      {reportTarget && (
        <UgcReportBlockModal
          open={Boolean(reportTarget)}
          onClose={() => setReportTarget(null)}
          targetType="club_chat_message"
          targetId={reportTarget.id}
          reportedUserId={reportTarget.senderId}
          reportedUserName={reportTarget.senderName}
        />
      )}

      {/* Reaction Detail Sheet */}
      <MessengerReactionsDetailSheet
        open={Boolean(reactionDetailEntries)}
        entries={reactionDetailEntries ?? []}
        onClose={() => setReactionDetailEntries(null)}
      />

      {/* Poll Creator Modal */}
      <PollCreatorModal
        open={pollModalOpen}
        clubId={clubId}
        channelId={activeChannelId}
        onClose={() => setPollModalOpen(false)}
        onCreated={async (pollId, question) => {
          if (!currentUserId || !activeChannelId) return;
          await supabase.from('club_chat_messages').insert({
            channel_id: activeChannelId,
            club_id: clubId,
            sender_user_id: currentUserId,
            message_type: 'text',
            poll_id: pollId,
            content: `📊 Bình chọn: ${question}`,
          });
          void loadChannelData(activeChannelId);
        }}
      />

      {/* 2.6 Room Info Drawer (ⓘ) */}
      {drawerOpen && (
        <div
          className="fixed inset-0 z-[60] flex justify-end bg-slate-950/50 backdrop-blur-xs"
          onClick={() => setDrawerOpen(false)}
        >
          <div
            className="w-full max-w-sm bg-white h-full flex flex-col shadow-2xl pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
              <h3 className="font-bold text-base text-[#0F172A]">Thông tin phòng chat</h3>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                aria-label="Đóng thông tin phòng chat"
                className="w-11 h-11 flex items-center justify-center rounded-full hover:bg-slate-100 text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Avatar + Name + 3 Quick Actions */}
            <div className="px-4 py-5 border-b border-slate-100 flex flex-col items-center text-center gap-3">
              <div className="w-16 h-16 rounded-full bg-gradient-to-br from-[#0F3D2E] to-[#165B43] text-white text-2xl font-extrabold flex items-center justify-center shadow-sm">
                {channelInitial}
              </div>
              <div>
                <h4 className="text-base font-extrabold text-[#0F172A]">
                  {activeChannel?.name || 'Phòng chat CLB'}
                </h4>
                <p className="text-xs text-slate-500 mt-0.5">
                  {members.length} thành viên
                  {onlineUserIds.length > 0 ? ` • ${onlineUserIds.length} đang hoạt động` : ''}
                </p>
              </div>

              <div className="grid grid-cols-3 gap-2 w-full pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setDrawerOpen(false);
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
                  onClick={() => void handleToggleChannelPref('is_muted')}
                  className="flex flex-col items-center gap-1.5 py-2 rounded-2xl hover:bg-slate-50 transition"
                >
                  <span
                    className={cn(
                      'w-11 h-11 rounded-full flex items-center justify-center',
                      isMuted ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-[#0F3D2E]',
                    )}
                  >
                    {isMuted ? <BellOff className="w-5 h-5" /> : <Bell className="w-5 h-5" />}
                  </span>
                  <span className="text-[11px] font-semibold text-slate-700">
                    {isMuted ? 'Bật thông báo' : 'Tắt thông báo'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setDrawerOpen(false);
                    setPollModalOpen(true);
                  }}
                  className="flex flex-col items-center gap-1.5 py-2 rounded-2xl hover:bg-slate-50 transition"
                >
                  <span className="w-11 h-11 rounded-full bg-[#ECFDF5] text-[#0F3D2E] flex items-center justify-center">
                    <BarChart3 className="w-5 h-5" />
                  </span>
                  <span className="text-[11px] font-semibold text-slate-700">Tạo bình chọn</span>
                </button>
              </div>
            </div>

            {/* 3 Archive Tabs */}
            <div className="grid grid-cols-3 border-b border-slate-100 text-xs font-bold">
              {[
                { id: 'media', label: `Ảnh (${allChannelMedia.length})` },
                { id: 'polls', label: `Bình chọn (${channelPolls.length})` },
                { id: 'members', label: `Thành viên (${members.length})` },
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setDrawerTab(t.id as typeof drawerTab)}
                  className={cn(
                    'min-h-[44px] border-b-2 transition',
                    drawerTab === t.id
                      ? 'border-[#0F3D2E] text-[#0F3D2E]'
                      : 'border-transparent text-slate-500 hover:text-slate-700',
                  )}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="flex-1 overflow-y-auto p-3">
              {drawerTab === 'media' &&
                (allChannelMedia.length === 0 ? (
                  <p className="py-10 text-center text-xs text-slate-400">
                    Chưa có ảnh nào được gửi trong phòng này.
                  </p>
                ) : (
                  <div className="grid grid-cols-3 gap-1.5">
                    {allChannelMedia.map((item, idx) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setLightbox({ items: allChannelMedia, index: idx })}
                        className="aspect-square rounded-xl overflow-hidden bg-slate-100"
                      >
                        {item.signedUrl && (
                          <SmartImage src={item.signedUrl} alt="" className="w-full h-full" />
                        )}
                      </button>
                    ))}
                  </div>
                ))}

              {drawerTab === 'polls' &&
                (channelPolls.length === 0 ? (
                  <p className="py-10 text-center text-xs text-slate-400">
                    Chưa có bình chọn nào.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {channelPolls.map((p) => (
                      <div
                        key={p.id}
                        className="p-3 rounded-2xl border border-slate-200/80 bg-slate-50/70 text-sm"
                      >
                        <div className="font-semibold text-[#0F172A]">{p.question}</div>
                        <Badge variant={p.closed_at ? 'warning' : 'success'} className="mt-1.5">
                          {p.closed_at ? 'Đã chốt' : 'Đang mở'}
                        </Badge>
                      </div>
                    ))}
                  </div>
                ))}

              {drawerTab === 'members' && (
                <div className="divide-y divide-slate-100">
                  {members.map((m) => (
                    <Link
                      key={m.user_id}
                      href={`/members/${m.user_id}`}
                      className="py-2.5 flex items-center justify-between gap-2 hover:bg-slate-50 px-1.5 rounded-xl"
                    >
                      <span className="flex items-center gap-3 min-w-0">
                        <span className="p-0.5 overflow-visible shrink-0">
                          <AvatarWithFrame
                            src={m.avatar_url}
                            name={m.display_name}
                            size="sm"
                            frame={memberFrames.get(m.user_id) ?? null}
                          />
                        </span>
                        <span className="text-sm font-semibold text-[#0F172A] truncate">
                          {m.display_name}
                        </span>
                      </span>
                      <Badge variant="default" className="shrink-0">
                        {ROLE_LABELS[m.role] ?? m.role}
                      </Badge>
                    </Link>
                  ))}
                </div>
              )}
            </div>

            <div className="p-3 border-t border-slate-100 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => void handleToggleChannelPref('is_pinned')}
                className={cn(
                  'flex-1 min-h-[44px] rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5',
                  isPinnedConv
                    ? 'bg-[#ECFDF5] border-[#0F3D2E] text-[#0F3D2E]'
                    : 'bg-white border-slate-200 text-slate-700',
                )}
              >
                <Pin className="w-4 h-4" />
                {isPinnedConv ? 'Đã ghim phòng' : 'Ghim phòng chat'}
              </button>
              <Link
                href={`/clubs/${clubId}/settings`}
                className="min-h-[44px] px-3.5 rounded-xl border border-slate-200 bg-white text-slate-700 text-xs font-semibold flex items-center justify-center gap-1.5 hover:bg-slate-50"
              >
                <Users className="w-4 h-4 text-[#0F3D2E]" />
                CLB
              </Link>
            </div>
          </div>
        </div>
      )}

      {/* Fullscreen Lightbox */}
      {lightbox && (
        <MessengerImageLightbox
          items={lightbox.items}
          index={lightbox.index}
          onChangeIndex={(nextIdx) =>
            setLightbox((prev) => (prev ? { ...prev, index: nextIdx } : null))
          }
          onClose={() => setLightbox(null)}
        />
      )}
    </div>
  );
}
