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
  { key: 'fire', icon: '🔥' },
  { key: 'trophy', icon: '🏆' },
];

interface ChatMsg {
  id: string;
  channel_id: string;
  sender_user_id: string;
  reply_to_message_id: string | null;
  message_type: string;
  content: string | null;
  poll_id: string | null;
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
}: {
  clubId: string;
  isStaff: boolean;
  initialChannels?: Array<{ id: string; name: string; channel_type: string }>;
}) {
  const supabase = createClient();
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [channels, setChannels] = useState(initialChannels ?? []);
  const [activeChannelId, setActiveChannelId] = useState(initialChannels?.[0]?.id ?? '');
  const [members, setMembers] = useState<MentionMember[]>([]);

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
            .select('id, channel_id, sender_user_id, reply_to_message_id, message_type, content, poll_id, is_recalled, created_at')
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
    const myName =
      members.find((m) => m.user_id === currentUserId)?.display_name ?? 'Thành viên';

    const room = supabase.channel(`presence-chat-${activeChannelId}`, {
      config: { presence: { key: currentUserId } },
    });

    room
      .on('presence', { event: 'sync' }, () => {
        const state = room.presenceState();
        setOnlineUserIds(Object.keys(state));
      })
      .on('broadcast', { event: 'typing' }, ({ payload }) => {
        const name = (payload as { name?: string; userId?: string })?.name;
        const uid = (payload as { userId?: string })?.userId;
        if (name && uid !== currentUserId) {
          setTypingNames((prev) => (prev.includes(name) ? prev : [...prev, name]));
          setTimeout(() => {
            setTypingNames((prev) => prev.filter((n) => n !== name));
          }, 2500);
        }
      })
      .subscribe(async (status) => {
        if (status === 'SUBSCRIBED') {
          await room.track({ name: myName, online_at: new Date().toISOString() });
        }
      });

    return () => {
      void supabase.removeChannel(room);
    };
  }, [activeChannelId, currentUserId, members, supabase]);

  const emitTyping = () => {
    if (!activeChannelId || !currentUserId) return;
    const myName =
      members.find((m) => m.user_id === currentUserId)?.display_name ?? 'Thành viên';
    void supabase.channel(`presence-chat-${activeChannelId}`).send({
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
          .upload(path, webp, { contentType: 'image/webp' });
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

  const memberMap = new Map(members.map((m) => [m.user_id, m]));
  const msgMap = new Map(messages.map((m) => [m.id, m]));

  return (
    <div className="relative rounded-2xl border bg-white shadow-sm overflow-hidden flex flex-col h-[72vh] min-h-[520px]">
      {/* Channel Header + Group Info Drawer Trigger */}
      <div className="p-3 border-b bg-gray-50 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 overflow-x-auto">
          {channels.map((ch) => (
            <button
              key={ch.id}
              type="button"
              onClick={() => setActiveChannelId(ch.id)}
              className={`min-h-[40px] px-3 rounded-xl text-xs font-semibold whitespace-nowrap border transition ${
                activeChannelId === ch.id
                  ? 'bg-green-600 text-white border-green-600'
                  : 'bg-white text-gray-700 border-gray-200'
              }`}
            >
              # {ch.name}
            </button>
          ))}
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setDrawerOpen(true)}
          className="min-h-[40px] shrink-0"
        >
          <Info className="w-4 h-4" />
          <span className="hidden sm:inline">Thông tin</span>
        </Button>
      </div>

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

      {/* Messages Feed */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3 bg-slate-50">
        {messages.map((m) => {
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
                <div className="relative w-8 h-8 rounded-full bg-green-100 text-green-800 font-bold text-xs flex items-center justify-center shrink-0">
                  {sender?.avatar_url ? (
                    <img src={sender.avatar_url} alt="" className="w-8 h-8 rounded-full object-cover" />
                  ) : (
                    (sender?.display_name ?? 'T').charAt(0).toUpperCase()
                  )}
                  {isOnline && (
                    <span className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-green-500 border-2 border-white" />
                  )}
                </div>
              )}

              <div className={`max-w-[82%] space-y-1 ${isMine ? 'items-end flex flex-col' : ''}`}>
                {!isMine && (
                  <span className="text-[11px] font-semibold text-gray-600 px-1">
                    {sender?.display_name ?? 'Thành viên'}
                  </span>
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
                    className={`rounded-2xl px-3.5 py-2.5 text-sm shadow-sm space-y-2 ${
                      m.is_recalled
                        ? 'bg-gray-200 text-gray-500 italic'
                        : isMine
                          ? 'bg-green-600 text-white'
                          : 'bg-white text-gray-900 border'
                    }`}
                  >
                    {parentMsg && !m.is_recalled && (
                      <button
                        type="button"
                        onClick={() => scrollToOriginal(parentMsg.id)}
                        className="w-full text-left text-xs px-2.5 py-1.5 rounded-lg bg-black/10 border-l-2 border-emerald-400 truncate block"
                      >
                        Trả lời: {parentMsg.content ?? 'Tin nhắn'}
                      </button>
                    )}

                    {m.content && (
                      <div className="whitespace-pre-wrap break-words">
                        {m.is_recalled
                          ? 'Tin nhắn đã được thu hồi'
                          : isMine
                            ? m.content
                            : renderMentionText(m.content)}
                      </div>
                    )}

                    {/* Multi-image grid (1, 2, 3, 4+) */}
                    {!m.is_recalled && mediaList.length > 0 && (
                      <div
                        className={`grid gap-1 ${
                          mediaList.length === 1
                            ? 'grid-cols-1'
                            : mediaList.length === 2
                              ? 'grid-cols-2'
                              : 'grid-cols-2 sm:grid-cols-3'
                        }`}
                      >
                        {mediaList.slice(0, 4).map((item, idx) => (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => setLightbox({ items: mediaList, index: idx })}
                            className="relative aspect-square rounded-lg overflow-hidden bg-gray-200"
                          >
                            {item.signedUrl && (
                              <img src={item.signedUrl} alt="" className="w-full h-full object-cover" />
                            )}
                            {idx === 3 && mediaList.length > 4 && (
                              <div className="absolute inset-0 bg-black/60 text-white font-bold text-lg flex items-center justify-center">
                                +{mediaList.length - 4}
                              </div>
                            )}
                          </button>
                        ))}
                      </div>
                    )}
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

      {/* Composer Bar */}
      <form onSubmit={handleSendText} className="p-2.5 border-t bg-white flex items-end gap-2">
        <label className="min-w-[44px] min-h-[48px] rounded-xl border bg-gray-50 hover:bg-gray-100 flex items-center justify-center cursor-pointer shrink-0">
          {uploadingImgs ? (
            <Loader2 className="w-5 h-5 animate-spin text-green-600" />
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
          type="button"
          variant="outline"
          onClick={() => setPollModalOpen(true)}
          className="min-w-[44px] min-h-[48px] px-2.5 shrink-0"
          title="Tạo bình chọn"
        >
          <BarChart3 className="w-5 h-5 text-green-600" />
        </Button>

        <div className="flex-1 min-w-0" onKeyDown={emitTyping}>
          <MentionTextarea
            rows={1}
            value={text}
            onChange={setText}
            members={members}
            isStaff={isStaff}
            onMentionsChange={setMentions}
            placeholder="Nhắn tin... (gõ @ nhắc tên)"
          />
        </div>

        <Button
          type="submit"
          disabled={sending || !text.trim()}
          className="min-h-[48px] px-4 shrink-0"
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
                      href={`/clubs/${clubId}/members/${m.user_id}`}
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
