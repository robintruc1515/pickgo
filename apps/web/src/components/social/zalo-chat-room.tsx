'use client';

import { useEffect, useState, useCallback, useRef } from 'react';
import Link from 'next/link';
import {
  Send,
  ImagePlus,
  BarChart3,
  Pin,
  Reply,
  RotateCcw,
  Info,
  X,
  Download,
  ChevronLeft,
  ChevronRight,
  Smile,
  Loader2,
  Users,
  Menu,
  Search,
  MoreHorizontal,
  Trophy,
  QrCode,
  Heart,
  BellOff,
  Bell,
  Copy,
  Tv,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { useRealtimeResync } from '@/hooks/use-realtime-resync';
import { compressImageToWebP } from '@/lib/image-compress';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { PollCreatorModal } from './poll-creator-modal';
import { PollCard } from './poll-card';
import { MentionTextarea, renderMentionText, type MentionMember, type MentionSelection } from './mention-textarea';

const REACTIONS: Array<{ key: string; icon: string }> = [
  { key: 'like', icon: '👍' },
  { key: 'love', icon: '❤️' },
  { key: 'haha', icon: '😂' },
  { key: 'wow', icon: '😮' },
  { key: 'sad', icon: '😢' },
  { key: 'angry', icon: '😠' },
  { key: 'fire', icon: '🔥' },
  { key: 'trophy', icon: '🏆' },
];

export interface ChatCardPayload {
  type: 'live_match' | 'standings' | 'fund_qr';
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
  const supabase = createClient();
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [channels, setChannels] = useState(initialChannels ?? []);
  const [activeChannelId, setActiveChannelId] = useState(
    initialChannelId || initialChannels?.[0]?.id || '',
  );
  const [members, setMembers] = useState<MentionMember[]>([]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [utilityOpen, setUtilityOpen] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [isPinnedConv, setIsPinnedConv] = useState(false);
  const [copiedNotice, setCopiedNotice] = useState(false);
  const presenceRoomRef = useRef<ReturnType<typeof supabase.channel> | null>(null);

  useEffect(() => {
    if (initialChannelId) {
      setActiveChannelId(initialChannelId);
    }
  }, [initialChannelId]);

  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [mediaByMsg, setMediaByMsg] = useState<Record<string, MediaItem[]>>({});
  const [allChannelMedia, setAllChannelMedia] = useState<MediaItem[]>([]);
  const [reactionsByMsg, setReactionsByMsg] = useState<Record<string, ReactionItem[]>>({});
  const [pins, setPins] = useState<PinItem[]>([]);
  const [pinsExpanded, setPinsExpanded] = useState(false);

  const [text, setText] = useState('');
  const [mentions, setMentions] = useState<MentionSelection>({ mentionedUserIds: [], isMentionAll: false });
  const [replyTo, setReplyTo] = useState<ChatMsg | null>(null);
  const [sending, setSending] = useState(false);
  const [uploadingImgs, setUploadingImgs] = useState(false);

  const [pollModalOpen, setPollModalOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<'media' | 'polls' | 'members'>('media');
  const [channelPolls, setChannelPolls] = useState<Array<{ id: string; question: string; closed_at: string | null }>>([]);

  // Reaction picker & Lightbox & Highlighted original message
  const [reactionTargetId, setReactionTargetId] = useState<string | null>(null);
  const [lightbox, setLightbox] = useState<{ items: MediaItem[]; index: number } | null>(null);
  const [highlightMsgId, setHighlightMsgId] = useState<string | null>(null);

  // Presence / Typing indicator
  const [onlineUserIds, setOnlineUserIds] = useState<string[]>([]);
  const [typingNames, setTypingNames] = useState<string[]>([]);
  const [errorMsg, setErrorMsg] = useState('');

  const msgRefs = useRef<Record<string, HTMLDivElement | null>>({});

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
      setMembers((mData as MentionMember[]) ?? []);
    };
    void initUserAndChannels();
  }, [clubId, supabase, activeChannelId]);

  const loadChannelData = useCallback(
    async (chId: string) => {
      if (!chId) return;
      const [{ data: mData }, { data: medData }, { data: pinData }, { data: pollData }] =
        await Promise.all([
          supabase
            .from('club_chat_messages')
            .select('id, channel_id, sender_user_id, reply_to_message_id, message_type, content, poll_id, card_payload, is_recalled, created_at')
            .eq('channel_id', chId)
            .is('deleted_at', null)
            .order('created_at', { ascending: true })
            .limit(80),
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
        ]);

      const msgs = (mData as ChatMsg[]) ?? [];
      setMessages(msgs);
      setPins((pinData as PinItem[]) ?? []);
      setChannelPolls((pollData as Array<{ id: string; question: string; closed_at: string | null }>) ?? []);

      // Resolve signed URLs for club-media
      const rawMedia = (medData as MediaItem[]) ?? [];
      const withUrls = await Promise.all(
        rawMedia.map(async (item) => {
          const { data } = await supabase.storage
            .from('club-media')
            .createSignedUrl(item.storage_path, 3600);
          return { ...item, signedUrl: data?.signedUrl };
        }),
      );
      setAllChannelMedia(withUrls);
      const medMap: Record<string, MediaItem[]> = {};
      for (const m of withUrls) {
        medMap[m.message_id] = [...(medMap[m.message_id] ?? []), m];
      }
      setMediaByMsg(medMap);

      // Load reactions for visible messages
      const msgIds = msgs.map((m) => m.id);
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

  useEffect(() => {
    if (activeChannelId) void loadChannelData(activeChannelId);
  }, [activeChannelId, loadChannelData]);

  // Auto-resync on iOS Safari unlock / online
  useRealtimeResync(
    `zalo-chat-${clubId}-${activeChannelId}`,
    () => {
      if (activeChannelId) void loadChannelData(activeChannelId);
    },
    activeChannelId
      ? [
          { event: '*', table: 'club_chat_messages', filter: `channel_id=eq.${activeChannelId}` },
          { event: '*', table: 'club_chat_pins', filter: `channel_id=eq.${activeChannelId}` },
        ]
      : undefined,
  );

  // Presence & Typing channel (no DB writes)
  useEffect(() => {
    if (!activeChannelId || !currentUserId) return;
    let isActive = true;
    const myName =
      members.find((m) => m.user_id === currentUserId)?.display_name ?? 'Thành viên';

    const room = supabase.channel(`presence-chat-${activeChannelId}`, {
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
          }, 2500);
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
  }, [activeChannelId, currentUserId, members, supabase]);

  const emitTyping = () => {
    if (!activeChannelId || !currentUserId || !presenceRoomRef.current) return;
    const myName =
      members.find((m) => m.user_id === currentUserId)?.display_name ?? 'Thành viên';
    void presenceRoomRef.current.send({
      type: 'broadcast',
      event: 'typing',
      payload: { userId: currentUserId, name: myName },
    });
  };

  const saveMentions = async (sourceId: string) => {
    if (!currentUserId) return;
    const rows: Array<{
      club_id: string;
      source_type: string;
      source_id: string;
      mentioned_user_id: string | null;
      is_mention_all: boolean;
      created_by: string;
    }> = [];

    if (mentions.isMentionAll && isStaff) {
      rows.push({
        club_id: clubId,
        source_type: 'chat',
        source_id: sourceId,
        mentioned_user_id: null,
        is_mention_all: true,
        created_by: currentUserId,
      });
    }
    for (const uid of mentions.mentionedUserIds) {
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

  const handleSendText = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!text.trim() || !activeChannelId || !currentUserId) return;
    setSending(true);
    setErrorMsg('');

    const { data: inserted, error } = await supabase
      .from('club_chat_messages')
      .insert({
        channel_id: activeChannelId,
        club_id: clubId,
        sender_user_id: currentUserId,
        reply_to_message_id: replyTo?.id ?? null,
        message_type: 'text',
        content: text.trim(),
      })
      .select('id')
      .single();

    setSending(false);
    if (error) {
      setErrorMsg(error.message);
      return;
    }

    if (inserted) {
      await saveMentions(inserted.id);
    }
    setText('');
    setMentions({ mentionedUserIds: [], isMentionAll: false });
    setReplyTo(null);
    void loadChannelData(activeChannelId);
  };

  const handleMultiImageUpload = async (files: FileList) => {
    if (!activeChannelId || !currentUserId) return;
    const selected = Array.from(files).slice(0, 10);
    if (selected.length === 0) return;

    setUploadingImgs(true);
    setErrorMsg('');
    try {
      const { data: msgRow, error: msgErr } = await supabase
        .from('club_chat_messages')
        .insert({
          channel_id: activeChannelId,
          club_id: clubId,
          sender_user_id: currentUserId,
          message_type: 'image',
          content: `Đã gửi ${selected.length} ảnh`,
          metadata: { kind: 'media_group', count: selected.length },
        })
        .select('id')
        .single();

      if (msgErr || !msgRow) {
        setErrorMsg(msgErr?.message ?? 'Lỗi tạo tin nhắn ảnh');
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
        const webp = await compressImageToWebP(selected[i]!, 1600, 0.8);
        const path = `${clubId}/chat/${activeChannelId}/${msgRow.id}-${i}.webp`;
        const { error: upErr } = await supabase.storage
          .from('club-media')
          .upload(path, webp, { contentType: 'image/webp', cacheControl: '31536000' });
        if (!upErr) {
          mediaRows.push({
            message_id: msgRow.id,
            channel_id: activeChannelId,
            club_id: clubId,
            storage_path: path,
            sort_order: i,
          });
        }
      }

      if (mediaRows.length > 0) {
        await supabase.from('club_chat_message_media').insert(mediaRows);
      }
      void loadChannelData(activeChannelId);
    } finally {
      setUploadingImgs(false);
    }
  };

  const handleReact = async (messageId: string, emoji: string) => {
    if (!currentUserId) return;
    await supabase.from('club_chat_message_reactions').upsert(
      { message_id: messageId, user_id: currentUserId, emoji },
      { onConflict: 'message_id,user_id' },
    );
    setReactionTargetId(null);
    void loadChannelData(activeChannelId);
  };

  const handleRecall = async (messageId: string) => {
    const { error } = await supabase.rpc('recall_club_chat_message', {
      p_message_id: messageId,
    });
    if (error) setErrorMsg(error.message);
    else void loadChannelData(activeChannelId);
  };

  const handlePinMessage = async (messageId: string) => {
    if (!currentUserId || !activeChannelId) return;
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
      setErrorMsg('CLB chưa có giải đấu nào để gửi thẻ Trận đấu.');
      return;
    }

    const payload: ChatCardPayload = {
      type: 'live_match',
      title: tour.name,
      subtitle: 'Theo dõi tỷ số & thứ tự sân Live',
      slug: tour.slug,
      score: 'Đang diễn ra',
    };

    await supabase.from('club_chat_messages').insert({
      channel_id: activeChannelId,
      club_id: clubId,
      sender_user_id: currentUserId,
      message_type: 'text',
      content: `🏓 Xem bảng sân Live: ${tour.name}`,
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
      content: `💳 Đóng quỹ CLB: ${pay.label}`,
      card_payload: payload as unknown as Record<string, never>,
    });
    void loadChannelData(activeChannelId);
  };

  const handleCopyZaloInvite = async () => {
    setUtilityOpen(false);
    const url = typeof window !== 'undefined' ? window.location.href : '';
    const msg = `🏓 Mời cả nhà vào nhóm chat CLB trên PickGo!\n👉 Bấm xem trực tiếp: ${url}`;
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      await navigator.clipboard.writeText(msg);
      setCopiedNotice(true);
      setTimeout(() => setCopiedNotice(false), 2000);
    }
  };

  const activeChannel = channels.find((c) => c.id === activeChannelId);
  const visibleMessages = searchQuery.trim()
    ? messages.filter((m) =>
        (m.content ?? '').toLowerCase().includes(searchQuery.trim().toLowerCase()),
      )
    : messages;

  const memberMap = new Map(members.map((m) => [m.user_id, m]));
  const msgMap = new Map(messages.map((m) => [m.id, m]));

  return (
    <div className="relative rounded-2xl border border-gray-200 bg-white shadow-sm overflow-hidden flex flex-col h-[calc(100dvh-2rem)] lg:h-[78vh] min-h-[540px]">
      {/* Zalo Blue Header */}
      <div className="zalo-header-gradient px-3 py-2.5 text-white flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          {backHref && (
            <Link
              href={backHref}
              className="lg:hidden min-w-[44px] min-h-[44px] rounded-xl hover:bg-white/15 flex items-center justify-center shrink-0"
              title="Quay lại danh sách tin nhắn"
            >
              <ChevronLeft className="w-6 h-6" />
            </Link>
          )}
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            className="text-left min-w-0"
          >
            <div className="font-bold text-[15px] leading-tight truncate">
              {activeChannel?.name || 'Phòng chat CLB'}
            </div>
            <div className="text-[11px] text-emerald-100 truncate">
              Bấm để xem thông tin • {members.length} thành viên
            </div>
          </button>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setSearchOpen((v) => !v)}
            className="min-w-[44px] min-h-[44px] rounded-xl hover:bg-white/15 flex items-center justify-center"
            title="Tìm kiếm tin nhắn"
          >
            <Search className="w-5 h-5" />
          </button>
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            className="min-w-[44px] min-h-[44px] rounded-xl hover:bg-white/15 flex items-center justify-center"
            title="Thông tin nhóm"
          >
            <Menu className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* Inline Search Bar */}
      {searchOpen && (
        <div className="px-3 py-2 bg-white border-b flex items-center gap-2">
          <Search className="w-4 h-4 text-gray-400 shrink-0" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Tìm tin nhắn trong phòng..."
            className="flex-1 text-sm focus:outline-none"
            autoFocus
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="text-xs text-[#0F3D2E] font-semibold"
            >
              Xóa
            </button>
          )}
        </div>
      )}

      {/* Pinned Bar (Max 3 items, Zalo-style collapsible) */}
      {pins.length > 0 && (
        <div className="bg-amber-50 border-b border-amber-200 px-3 py-2 text-xs">
          <button
            type="button"
            onClick={() => setPinsExpanded((p) => !p)}
            className="w-full flex items-center justify-between gap-2 text-amber-950 font-semibold"
          >
            <span className="flex items-center gap-1.5 truncate">
              <Pin className="w-3.5 h-3.5 text-amber-600 shrink-0" />
              Đang ghim ({pins.length}/3):{' '}
              {pins[0]?.message_id
                ? msgMap.get(pins[0].message_id)?.content ?? 'Tin nhắn đã ghim'
                : 'Bình chọn đã ghim'}
            </span>
            <span className="text-[11px] text-amber-700 shrink-0">
              {pinsExpanded ? 'Thu gọn' : 'Xem tất cả'}
            </span>
          </button>
          {pinsExpanded && (
            <div className="mt-2 space-y-1 border-t border-amber-200 pt-2">
              {pins.map((pin) => (
                <div key={pin.id} className="flex items-center justify-between gap-2 bg-white px-2.5 py-1.5 rounded border">
                  <button
                    type="button"
                    onClick={() => pin.message_id && scrollToOriginal(pin.message_id)}
                    className="truncate text-left text-gray-800 hover:underline flex-1"
                  >
                    {pin.message_id
                      ? msgMap.get(pin.message_id)?.content ?? 'Tin nhắn'
                      : 'Bình chọn'}
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await supabase.from('club_chat_pins').delete().eq('id', pin.id);
                      void loadChannelData(activeChannelId);
                    }}
                    className="text-red-500 hover:underline text-[11px] shrink-0"
                  >
                    Bỏ ghim
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Messages Feed (Nền xanh xám Zalo #E4EBF1) */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3 zalo-chat-surface">
        {visibleMessages.map((m) => {
          const sender = memberMap.get(m.sender_user_id);
          const isMine = m.sender_user_id === currentUserId;
          const isOnline = onlineUserIds.includes(m.sender_user_id);
          const mediaList = mediaByMsg[m.id] ?? [];
          const reacts = reactionsByMsg[m.id] ?? [];
          const parentMsg = m.reply_to_message_id ? msgMap.get(m.reply_to_message_id) : null;

          // Group reaction counts
          const reactCounts = new Map<string, number>();
          for (const r of reacts) {
            reactCounts.set(r.emoji, (reactCounts.get(r.emoji) ?? 0) + 1);
          }

          return (
            <div
              key={m.id}
              ref={(el) => {
                msgRefs.current[m.id] = el;
              }}
              className={`flex gap-2 ${isMine ? 'justify-end' : 'justify-start'} ${
                highlightMsgId === m.id ? 'ring-2 ring-amber-400 rounded-xl p-1 bg-amber-50 transition' : ''
              }`}
            >
              {!isMine && (
                <Link
                  href={`/members/${m.sender_user_id}`}
                  className="relative w-8 h-8 rounded-full bg-green-100 text-green-800 font-bold text-xs flex items-center justify-center shrink-0 hover:opacity-80"
                >
                  {sender?.avatar_url ? (
                    <img src={sender.avatar_url} alt="" className="w-8 h-8 rounded-full object-cover" />
                  ) : (
                    (sender?.display_name ?? 'T').charAt(0).toUpperCase()
                  )}
                  {isOnline && (
                    <span className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-green-500 border-2 border-white" />
                  )}
                </Link>
              )}

              <div className={`max-w-[82%] space-y-1 ${isMine ? 'items-end flex flex-col' : ''}`}>
                {!isMine && (
                  <Link
                    href={`/members/${m.sender_user_id}`}
                    className="text-[11px] font-semibold text-gray-600 px-1 hover:underline hover:text-[#0F3D2E]"
                  >
                    {sender?.display_name ?? 'Thành viên'}
                  </Link>
                )}

                {m.poll_id ? (
                  <div className="w-full min-w-[260px] sm:min-w-[320px]">
                    <PollCard
                      pollId={m.poll_id}
                      currentUserId={currentUserId}
                      isStaff={isStaff}
                      onPinPoll={handlePinPoll}
                    />
                  </div>
                ) : (
                  <div
                    className={`rounded-[14px] px-3.5 py-2.5 text-sm shadow-sm space-y-2 ${
                      m.is_recalled
                        ? 'bg-gray-200 text-gray-500 italic'
                        : isMine
                          ? 'bg-[#ECFDF5] text-slate-900 border border-[#0F3D2E]/20'
                          : 'bg-white text-gray-900 border border-[#D7E2EC]'
                    }`}
                  >
                    {parentMsg && !m.is_recalled && (
                      <button
                        type="button"
                        onClick={() => scrollToOriginal(parentMsg.id)}
                        className="w-full text-left text-xs px-2.5 py-1.5 rounded-lg bg-black/5 border-l-2 border-[#0F3D2E] truncate block"
                      >
                        Trả lời: {parentMsg.content ?? 'Tin nhắn'}
                      </button>
                    )}

                    {m.content && (
                      <div className="whitespace-pre-wrap break-words">
                        {m.is_recalled
                          ? 'Tin nhắn đã được thu hồi'
                          : renderMentionText(m.content)}
                      </div>
                    )}

                    {/* Pickleball Interactive Card (Live Match / Standings / QR Quỹ) */}
                    {!m.is_recalled && m.card_payload && (
                      <div className="rounded-xl border border-[#0F3D2E]/20 bg-white p-3 space-y-2 shadow-sm">
                        {m.card_payload.type === 'live_match' && (
                          <>
                            <div className="flex items-center gap-2 text-xs font-bold text-[#0F3D2E]">
                              <Tv className="w-4 h-4" />
                              TRẬN ĐẤU LIVE
                            </div>
                            <p className="font-bold text-gray-900 text-sm">{m.card_payload.title}</p>
                            {m.card_payload.subtitle && (
                              <p className="text-xs text-gray-500">{m.card_payload.subtitle}</p>
                            )}
                            {m.card_payload.slug && (
                              <Link
                                href={`/live/${m.card_payload.slug}`}
                                className="inline-flex items-center justify-center w-full min-h-[44px] rounded-lg bg-[#0F3D2E] text-white text-xs font-semibold hover:bg-[#165B43]"
                              >
                                Xem sân Live & BXH →
                              </Link>
                            )}
                          </>
                        )}
                        {m.card_payload.type === 'standings' && (
                          <>
                            <div className="flex items-center gap-2 text-xs font-bold text-amber-600">
                              <Trophy className="w-4 h-4" />
                              BẢNG XẾP HẠNG / TOP 3
                            </div>
                            <p className="font-bold text-gray-900 text-sm">{m.card_payload.title}</p>
                            <ul className="text-xs text-gray-700 space-y-1">
                              {(m.card_payload.items ?? []).map((it, idx) => (
                                <li key={idx}>{it}</li>
                              ))}
                            </ul>
                          </>
                        )}
                        {m.card_payload.type === 'fund_qr' && (
                          <>
                            <div className="flex items-center gap-2 text-xs font-bold text-[#A50064]">
                              <QrCode className="w-4 h-4" />
                              QR QUỸ NHÓM CLB
                            </div>
                            <p className="font-bold text-gray-900 text-sm">{m.card_payload.label}</p>
                            {m.card_payload.bankBin && m.card_payload.accountNo && (
                              <img
                                src={`https://img.vietqr.io/image/${m.card_payload.bankBin}-${m.card_payload.accountNo}-compact2.png`}
                                alt="QR Quỹ"
                                className="w-40 h-40 mx-auto rounded-lg border bg-white object-contain"
                              />
                            )}
                            {m.card_payload.momoLink && (
                              <a
                                href={m.card_payload.momoLink}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center justify-center w-full min-h-[44px] rounded-lg bg-[#A50064] text-white text-xs font-semibold"
                              >
                                Mở Quỹ MoMo
                              </a>
                            )}
                          </>
                        )}
                      </div>
                    )}

                    {/* Multi-image grid chuẩn Zalo (nhãn HD góc trên trái + tim góc dưới phải) */}
                    {!m.is_recalled && mediaList.length > 0 && (
                      <div
                        className={`grid gap-1.5 ${
                          mediaList.length === 1
                            ? 'grid-cols-1'
                            : mediaList.length === 2
                              ? 'grid-cols-2'
                              : 'grid-cols-2 sm:grid-cols-3'
                        }`}
                      >
                        {mediaList.slice(0, 4).map((item, idx) => (
                          <div
                            key={item.id}
                            className="relative aspect-square rounded-xl overflow-hidden bg-gray-200"
                          >
                            <button
                              type="button"
                              onClick={() => setLightbox({ items: mediaList, index: idx })}
                              className="w-full h-full block"
                            >
                              {item.signedUrl && (
                                <img src={item.signedUrl} alt="" className="w-full h-full object-cover" />
                              )}
                            </button>
                            <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-black/60 text-white text-[10px] font-bold">
                              HD
                            </span>
                            <button
                              type="button"
                              onClick={() => void handleReact(m.id, 'love')}
                              className="absolute bottom-1.5 right-1.5 w-7 h-7 rounded-full bg-white/90 text-rose-500 flex items-center justify-center shadow hover:scale-110 transition"
                              title="Thả tim ảnh"
                            >
                              <Heart className="w-3.5 h-3.5" />
                            </button>
                            {idx === 3 && mediaList.length > 4 && (
                              <button
                                type="button"
                                onClick={() => setLightbox({ items: mediaList, index: idx })}
                                className="absolute inset-0 bg-black/60 text-white font-bold text-lg flex items-center justify-center"
                              >
                                +{mediaList.length - 4}
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="flex items-center justify-end gap-1.5 text-[10px] text-gray-400">
                      <span>
                        {new Date(m.created_at).toLocaleTimeString('vi-VN', {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                      {isMine && !m.is_recalled && <span>• Đã gửi</span>}
                    </div>
                  </div>
                )}

                {/* Reactions + Quick Actions */}
                {!m.is_recalled && (
                  <div className="flex flex-wrap items-center gap-1 px-1">
                    {Array.from(reactCounts.entries()).map(([emojiKey, count]) => {
                      const icon = REACTIONS.find((r) => r.key === emojiKey)?.icon ?? '👍';
                      return (
                        <span
                          key={emojiKey}
                          className="text-[11px] bg-white border rounded-full px-1.5 py-0.5 shadow-sm"
                        >
                          {icon} {count}
                        </span>
                      );
                    })}

                    <button
                      type="button"
                      onClick={() =>
                        setReactionTargetId((cur) => (cur === m.id ? null : m.id))
                      }
                      className="text-gray-400 hover:text-gray-700 p-1"
                      title="Thả cảm xúc"
                    >
                      <Smile className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setReplyTo(m)}
                      className="text-gray-400 hover:text-gray-700 p-1"
                      title="Trả lời"
                    >
                      <Reply className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handlePinMessage(m.id)}
                      className="text-gray-400 hover:text-amber-600 p-1"
                      title="Ghim tin nhắn"
                    >
                      <Pin className="w-3.5 h-3.5" />
                    </button>
                    {(isMine || isStaff) && (
                      <button
                        type="button"
                        onClick={() => void handleRecall(m.id)}
                        className="text-gray-400 hover:text-red-600 p-1"
                        title="Thu hồi"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                )}

                {reactionTargetId === m.id && (
                  <div className="flex gap-1 bg-white border rounded-full px-2 py-1 shadow-md">
                    {REACTIONS.map((r) => (
                      <button
                        key={r.key}
                        type="button"
                        onClick={() => void handleReact(m.id, r.key)}
                        className="text-base hover:scale-125 transition px-1"
                      >
                        {r.icon}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Typing Indicator + Error */}
      {(typingNames.length > 0 || errorMsg) && (
        <div className="px-3 py-1.5 text-xs bg-white border-t flex items-center justify-between">
          <span className="text-green-700 italic">
            {typingNames.length > 0 ? `${typingNames.join(', ')} đang nhập tin nhắn...` : ''}
          </span>
          {errorMsg && <span className="text-red-600 font-medium">{errorMsg}</span>}
        </div>
      )}

      {/* Reply preview */}
      {replyTo && (
        <div className="px-3 py-2 bg-green-50 border-t flex items-center justify-between text-xs">
          <span className="truncate text-green-900">
            Đang trả lời: <strong>{replyTo.content}</strong>
          </span>
          <button type="button" onClick={() => setReplyTo(null)} className="text-gray-500">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Khay Tiện ích (•••) */}
      {utilityOpen && (
        <div className="px-3 py-2.5 bg-white border-t grid grid-cols-2 sm:grid-cols-4 gap-2">
          <button
            type="button"
            onClick={() => {
              setUtilityOpen(false);
              setPollModalOpen(true);
            }}
            className="min-h-[48px] rounded-xl border border-slate-200 bg-[#ECFDF5]/60 hover:bg-[#ECFDF5] px-3 flex items-center gap-2 text-xs font-semibold text-[#0F3D2E]"
          >
            <BarChart3 className="w-4 h-4 shrink-0" />
            Tạo Bình chọn
          </button>
          <button
            type="button"
            onClick={() => void handleSendLiveMatchCard()}
            className="min-h-[48px] rounded-xl border bg-emerald-50/60 hover:bg-emerald-50 px-3 flex items-center gap-2 text-xs font-semibold text-emerald-700"
          >
            <Tv className="w-4 h-4 shrink-0" />
            Gửi Thẻ Trận đấu
          </button>
          <button
            type="button"
            onClick={() => void handleSendFundQrCard()}
            className="min-h-[48px] rounded-xl border bg-pink-50/60 hover:bg-pink-50 px-3 flex items-center gap-2 text-xs font-semibold text-[#A50064]"
          >
            <QrCode className="w-4 h-4 shrink-0" />
            Gửi QR Quỹ MoMo
          </button>
          <button
            type="button"
            onClick={() => void handleCopyZaloInvite()}
            className="min-h-[48px] rounded-xl border bg-gray-50 hover:bg-gray-100 px-3 flex items-center gap-2 text-xs font-semibold text-gray-800"
          >
            <Copy className="w-4 h-4 shrink-0" />
            {copiedNotice ? 'Đã chép!' : 'Copy tin Zalo'}
          </button>
        </div>
      )}

      {/* Composer Bar chuẩn Zalo */}
      <form onSubmit={handleSendText} className="p-2 border-t bg-white flex items-end gap-1.5">
        <Button
          type="button"
          variant="outline"
          onClick={() => setUtilityOpen((v) => !v)}
          className={`min-w-[44px] min-h-[48px] px-2.5 shrink-0 ${
            utilityOpen ? 'bg-[#ECFDF5] border-[#0F3D2E] text-[#0F3D2E]' : ''
          }`}
          title="Khay tiện ích"
        >
          <MoreHorizontal className="w-5 h-5" />
        </Button>

        <div className="flex-1 min-w-0" onKeyDown={emitTyping}>
          <MentionTextarea
            rows={1}
            value={text}
            onChange={setText}
            members={members}
            isStaff={isStaff}
            onMentionsChange={setMentions}
            placeholder="Tin nhắn... (gõ @ nhắc tên)"
          />
        </div>

        <label className="min-w-[44px] min-h-[48px] rounded-xl border bg-gray-50 hover:bg-gray-100 flex items-center justify-center cursor-pointer shrink-0">
          {uploadingImgs ? (
            <Loader2 className="w-5 h-5 animate-spin text-[#0F3D2E]" />
          ) : (
            <ImagePlus className="w-5 h-5 text-gray-700" />
          )}
          <input
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            disabled={uploadingImgs}
            onChange={(e) => {
              if (e.target.files) void handleMultiImageUpload(e.target.files);
            }}
          />
        </label>

        <Button
          type="submit"
          disabled={sending || !text.trim()}
          className="min-h-[48px] px-4 shrink-0 bg-[#0F3D2E] hover:bg-[#165B43] text-white"
        >
          <Send className="w-4 h-4" />
        </Button>
      </form>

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

      {/* Group Info Drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/50">
          <div className="w-full max-w-sm bg-white h-full flex flex-col shadow-2xl">
            <div className="p-4 border-b flex items-center justify-between">
              <h3 className="font-bold text-gray-900">Thông tin nhóm</h3>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg hover:bg-gray-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2 p-3 border-b bg-gray-50">
              <button
                type="button"
                onClick={() => void handleToggleChannelPref('is_muted')}
                className={`min-h-[44px] rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 ${
                  isMuted ? 'bg-amber-50 border-amber-300 text-amber-800' : 'bg-white text-gray-700'
                }`}
              >
                {isMuted ? <BellOff className="w-4 h-4" /> : <Bell className="w-4 h-4" />}
                {isMuted ? 'Đã tắt TB' : 'Tắt thông báo'}
              </button>
              <button
                type="button"
                onClick={() => void handleToggleChannelPref('is_pinned')}
                className={`min-h-[44px] rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 ${
                  isPinnedConv ? 'bg-[#ECFDF5] border-[#0F3D2E] text-[#0F3D2E]' : 'bg-white text-gray-700'
                }`}
              >
                <Pin className="w-4 h-4" />
                {isPinnedConv ? 'Đã ghim nhóm' : 'Ghim hội thoại'}
              </button>
              <Link
                href={`/clubs/${clubId}/members`}
                className="min-h-[44px] rounded-xl border bg-white text-gray-700 text-xs font-semibold flex items-center justify-center gap-1.5 hover:bg-gray-50"
              >
                <Users className="w-4 h-4 text-[#0F3D2E]" />
                Thành viên
              </Link>
              <Link
                href={`/clubs/${clubId}/settings`}
                className="min-h-[44px] rounded-xl border bg-white text-gray-700 text-xs font-semibold flex items-center justify-center gap-1.5 hover:bg-gray-50"
              >
                <MoreHorizontal className="w-4 h-4 text-[#0F3D2E]" />
                Tuỳ chọn CLB
              </Link>
            </div>
            <div className="grid grid-cols-3 border-b text-xs font-semibold">
              {[
                { id: 'media', label: `Ảnh (${allChannelMedia.length})` },
                { id: 'polls', label: `Bình chọn (${channelPolls.length})` },
                { id: 'members', label: `Thành viên (${members.length})` },
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setDrawerTab(t.id as typeof drawerTab)}
                  className={`py-3 border-b-2 ${
                    drawerTab === t.id ? 'border-green-600 text-green-700' : 'border-transparent text-gray-500'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <div className="flex-1 overflow-y-auto p-3">
              {drawerTab === 'media' && (
                <div className="grid grid-cols-3 gap-1.5">
                  {allChannelMedia.map((item, idx) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setLightbox({ items: allChannelMedia, index: idx })}
                      className="aspect-square rounded-lg overflow-hidden bg-gray-100"
                    >
                      {item.signedUrl && (
                        <img src={item.signedUrl} alt="" className="w-full h-full object-cover" />
                      )}
                    </button>
                  ))}
                </div>
              )}
              {drawerTab === 'polls' && (
                <div className="space-y-2">
                  {channelPolls.map((p) => (
                    <div key={p.id} className="p-3 rounded-xl border bg-gray-50 text-sm">
                      <div className="font-semibold text-gray-900">{p.question}</div>
                      <Badge variant={p.closed_at ? 'warning' : 'success'} className="mt-1">
                        {p.closed_at ? 'Đã đóng' : 'Đang mở'}
                      </Badge>
                    </div>
                  ))}
                </div>
              )}
              {drawerTab === 'members' && (
                <div className="divide-y">
                  {members.map((m) => (
                    <Link
                      key={m.user_id}
                      href={`/members/${m.user_id}`}
                      className="py-2.5 flex items-center justify-between hover:bg-gray-50 px-1 rounded"
                    >
                      <span className="text-sm font-medium text-gray-900 flex items-center gap-2">
                        <Users className="w-4 h-4 text-gray-400" />
                        {m.display_name}
                      </span>
                      <Badge variant="default">{m.role}</Badge>
                    </Link>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Fullscreen Lightbox */}
      {lightbox && (
        <div className="fixed inset-0 z-50 bg-black/95 flex flex-col justify-between p-4 text-white">
          <div className="flex items-center justify-between">
            <span className="text-sm">
              {lightbox.index + 1} / {lightbox.items.length}
            </span>
            <div className="flex items-center gap-2">
              {lightbox.items[lightbox.index]?.signedUrl && (
                <a
                  href={lightbox.items[lightbox.index]!.signedUrl}
                  download={`chat-photo-${lightbox.index + 1}.webp`}
                  target="_blank"
                  rel="noreferrer"
                  className="min-h-[44px] px-3 rounded-xl bg-white/15 hover:bg-white/25 inline-flex items-center gap-1.5 text-xs font-semibold"
                >
                  <Download className="w-4 h-4" />
                  Tải ảnh
                </a>
              )}
              <button
                type="button"
                onClick={() => setLightbox(null)}
                className="min-w-[44px] min-h-[44px] rounded-xl bg-white/15 flex items-center justify-center"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          <div className="flex-1 flex items-center justify-center gap-2 overflow-hidden">
            <button
              type="button"
              disabled={lightbox.index === 0}
              onClick={() =>
                setLightbox((prev) =>
                  prev ? { ...prev, index: Math.max(0, prev.index - 1) } : null,
                )
              }
              className="min-w-[44px] min-h-[44px] rounded-full bg-white/15 disabled:opacity-30 flex items-center justify-center"
            >
              <ChevronLeft className="w-6 h-6" />
            </button>
            {lightbox.items[lightbox.index]?.signedUrl && (
              <img
                src={lightbox.items[lightbox.index]!.signedUrl}
                alt=""
                className="max-h-[75vh] max-w-full object-contain rounded-lg"
              />
            )}
            <button
              type="button"
              disabled={lightbox.index >= lightbox.items.length - 1}
              onClick={() =>
                setLightbox((prev) =>
                  prev ? { ...prev, index: Math.min(prev.items.length - 1, prev.index + 1) } : null,
                )
              }
              className="min-w-[44px] min-h-[44px] rounded-full bg-white/15 disabled:opacity-30 flex items-center justify-center"
            >
              <ChevronRight className="w-6 h-6" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
