'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Search,
  QrCode,
  Plus,
  Pin,
  BellOff,
  Megaphone,
  Trophy,
  Users,
  MessageCircle,
  X,
  CalendarPlus,
  Loader2,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { useRealtimeResync } from '@/hooks/use-realtime-resync';
import {
  formatRelativeTimeVi,
  formatUnreadBadge,
  sortChannelsZaloStyle,
  type ChannelSummaryInput,
} from '@/lib/zalo-chat-helpers';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

interface ZaloChatListProps {
  clubId: string;
  clubName: string;
  isStaff: boolean;
  activeChannelId?: string | null;
}

export function ZaloChatList({
  clubId,
  clubName,
  isStaff,
  activeChannelId,
}: ZaloChatListProps) {
  const supabase = createClient();
  const router = useRouter();
  const [channels, setChannels] = useState<ChannelSummaryInput[]>([]);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);

  const [qrOpen, setQrOpen] = useState(false);
  const [qrInput, setQrInput] = useState('');

  const [plusOpen, setPlusOpen] = useState(false);
  const [newChannelOpen, setNewChannelOpen] = useState(false);
  const [newChannelName, setNewChannelName] = useState('');
  const [creatingChannel, setCreatingChannel] = useState(false);

  const loadChannels = useCallback(async () => {
    const [
      {
        data: { session },
      },
      { data: chRows },
    ] = await Promise.all([
      supabase.auth.getSession(),
      supabase
        .from('club_chat_channels')
        .select('id, club_id, name, channel_type, last_message_at, last_message_preview, is_pinned_default, created_at')
        .eq('club_id', clubId)
        .eq('is_archived', false),
    ]);
    const user = session?.user ?? null;

    const baseChannels = (chRows ?? []) as Array<
      ChannelSummaryInput & { created_at: string }
    >;

    if (!user || baseChannels.length === 0) {
      setChannels(sortChannelsZaloStyle(baseChannels));
      setLoading(false);
      return;
    }

    const [{ data: readRows }, { data: recentMsgs }, { data: unreadMentions }] = await Promise.all([
      supabase
        .from('club_chat_read_states')
        .select('channel_id, last_read_at, is_muted, is_pinned')
        .eq('club_id', clubId)
        .eq('user_id', user.id),
      supabase
        .from('club_chat_messages')
        .select('id, channel_id, created_at, sender_user_id')
        .eq('club_id', clubId)
        .is('deleted_at', null)
        .order('created_at', { ascending: false })
        .limit(200),
      supabase
        .from('club_mentions')
        .select('source_id')
        .eq('club_id', clubId)
        .eq('source_type', 'chat')
        .eq('is_read', false)
        .or(`mentioned_user_id.eq.${user.id},is_mention_all.eq.true`),
    ]);

    const readMap = new Map(
      (readRows ?? []).map((r) => [r.channel_id, r]),
    );
    const mentionMsgIds = new Set((unreadMentions ?? []).map((m) => m.source_id));

    const enriched: ChannelSummaryInput[] = baseChannels.map((ch) => {
      const state = readMap.get(ch.id);
      const lastReadMs = state?.last_read_at ? new Date(state.last_read_at).getTime() : 0;
      const chMsgs = (recentMsgs ?? []).filter((m) => m.channel_id === ch.id);
      const unread = chMsgs.filter(
        (m) =>
          m.sender_user_id !== user.id &&
          new Date(m.created_at).getTime() > lastReadMs,
      ).length;
      const hasMention = chMsgs.some((m) => mentionMsgIds.has(m.id));

      return {
        ...ch,
        is_muted: state?.is_muted ?? false,
        is_pinned: state?.is_pinned ?? ch.is_pinned_default ?? false,
        unread_count: unread,
        has_mention: hasMention,
      };
    });

    setChannels(sortChannelsZaloStyle(enriched));
    setLoading(false);
  }, [clubId, supabase]);

  useEffect(() => {
    void loadChannels();
  }, [loadChannels]);

  useRealtimeResync(`zalo-chat-list-${clubId}`, loadChannels, [
    { event: '*', table: 'club_chat_channels', filter: `club_id=eq.${clubId}` },
    { event: 'INSERT', table: 'club_chat_messages', filter: `club_id=eq.${clubId}` },
  ]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return channels;
    return channels.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        (c.last_message_preview ?? '').toLowerCase().includes(q),
    );
  }, [channels, query]);

  const handleOpenChannel = async (channelId: string) => {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (user) {
      await supabase.from('club_chat_read_states').upsert(
        {
          channel_id: channelId,
          user_id: user.id,
          club_id: clubId,
          last_read_at: new Date().toISOString(),
        },
        { onConflict: 'channel_id,user_id' },
      );
    }
    router.push(`/clubs/${clubId}/chat?channel=${channelId}`);
  };

  const handleQrNavigate = (e: React.FormEvent) => {
    e.preventDefault();
    const val = qrInput.trim();
    if (!val) return;
    if (val.startsWith('http://') || val.startsWith('https://')) {
      window.location.href = val;
      return;
    }
    if (val.startsWith('/')) {
      router.push(val);
      return;
    }
    // Assume referee token or live slug
    router.push(`/live/${val}`);
  };

  const handleCreateChannel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newChannelName.trim()) return;
    setCreatingChannel(true);
    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      const { data: created } = await supabase
        .from('club_chat_channels')
        .insert({
          club_id: clubId,
          name: newChannelName.trim(),
          channel_type: 'general',
          created_by: user?.id ?? null,
        })
        .select('id')
        .single();
      setNewChannelName('');
      setNewChannelOpen(false);
      await loadChannels();
      if (created?.id) {
        router.push(`/clubs/${clubId}/chat?channel=${created.id}`);
      }
    } finally {
      setCreatingChannel(false);
    }
  };

  const getChannelIcon = (type: string) => {
    if (type === 'announcement') return <Megaphone className="w-5 h-5 text-amber-600" />;
    if (type === 'tournament') return <Trophy className="w-5 h-5 text-[#0068FF]" />;
    return <Users className="w-5 h-5 text-emerald-600" />;
  };

  return (
    <div className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden flex flex-col">
      {/* Zalo Blue Header */}
      <div className="zalo-header-gradient px-3 py-2.5 text-white space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-[11px] text-blue-100 truncate">{clubName}</p>
            <h1 className="text-base font-bold leading-tight">Tin nhắn</h1>
          </div>
          <div className="flex items-center gap-1 relative">
            <button
              type="button"
              onClick={() => setQrOpen(true)}
              className="min-w-[48px] min-h-[48px] rounded-xl hover:bg-white/15 flex items-center justify-center"
              title="Quét / Nhập mã QR"
            >
              <QrCode className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={() => setPlusOpen((v) => !v)}
              className="min-w-[48px] min-h-[48px] rounded-xl hover:bg-white/15 flex items-center justify-center"
              title="Tạo nhanh"
            >
              <Plus className="w-6 h-6" />
            </button>

            {plusOpen && (
              <div className="absolute right-0 top-12 z-30 w-56 rounded-xl bg-white text-gray-800 shadow-xl border py-1.5 text-sm">
                {isStaff && (
                  <button
                    type="button"
                    onClick={() => {
                      setPlusOpen(false);
                      setNewChannelOpen(true);
                    }}
                    className="w-full px-4 min-h-[44px] flex items-center gap-2.5 hover:bg-gray-50 text-left font-medium"
                  >
                    <MessageCircle className="w-4 h-4 text-[#0068FF]" />
                    Tạo phòng chat mới
                  </button>
                )}
                <Link
                  href={`/clubs/${clubId}/activities`}
                  onClick={() => setPlusOpen(false)}
                  className="w-full px-4 min-h-[44px] flex items-center gap-2.5 hover:bg-gray-50 font-medium"
                >
                  <CalendarPlus className="w-4 h-4 text-green-600" />
                  Mở Lịch đánh CLB
                </Link>
                {isStaff && (
                  <Link
                    href={`/clubs/${clubId}/tournaments/new`}
                    onClick={() => setPlusOpen(false)}
                    className="w-full px-4 min-h-[44px] flex items-center gap-2.5 hover:bg-gray-50 font-medium"
                  >
                    <Trophy className="w-4 h-4 text-amber-600" />
                    Tạo giải đấu mới
                  </Link>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Search input */}
        <div className="relative">
          <Search className="w-4 h-4 text-white/80 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Tìm kiếm nhóm, tin nhắn..."
            className="w-full h-10 pl-9 pr-3 rounded-xl bg-white/20 text-white placeholder:text-white/80 text-sm focus:outline-none focus:bg-white/30"
          />
        </div>
      </div>

      {/* Conversation List */}
      <div className="divide-y divide-gray-100">
        {loading ? (
          <div className="py-12 flex justify-center text-gray-500 gap-2 text-sm">
            <Loader2 className="w-5 h-5 animate-spin" />
            Đang tải danh sách chat...
          </div>
        ) : filtered.length === 0 ? (
          <div className="py-12 text-center text-sm text-gray-500">
            Không tìm thấy kênh chat nào.
          </div>
        ) : (
          filtered.map((ch) => {
            const badgeText = formatUnreadBadge(ch.unread_count ?? 0);
            const isSelected = activeChannelId === ch.id;
            return (
              <button
                key={ch.id}
                type="button"
                onClick={() => void handleOpenChannel(ch.id)}
                className={`w-full px-3.5 py-3 min-h-[72px] flex items-center gap-3 text-left transition-colors ${
                  isSelected ? 'bg-[#E5F1FF]' : 'hover:bg-gray-50 active:bg-gray-100'
                }`}
              >
                <div className="w-12 h-12 rounded-full bg-blue-50 border border-blue-100 flex items-center justify-center shrink-0">
                  {getChannelIcon(ch.channel_type)}
                </div>

                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      {(ch.is_pinned || ch.is_pinned_default) && (
                        <Pin className="w-3.5 h-3.5 text-[#0068FF] shrink-0" />
                      )}
                      <span className="font-semibold text-[15px] text-gray-900 truncate">
                        {ch.name}
                      </span>
                    </div>
                    <span className="text-[11px] text-gray-400 shrink-0">
                      {formatRelativeTimeVi(ch.last_message_at)}
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-2 mt-1">
                    <p className="text-xs text-gray-500 truncate">
                      {ch.last_message_preview || 'Chạm để bắt đầu trò chuyện'}
                    </p>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {ch.is_muted && (
                        <BellOff className="w-3.5 h-3.5 text-gray-400" />
                      )}
                      {ch.has_mention && (
                        <span className="px-1.5 py-0.5 rounded-full bg-[#0068FF] text-white text-[10px] font-bold leading-none">
                          @
                        </span>
                      )}
                      {badgeText && (
                        <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-[#EF4444] text-white text-[11px] font-bold flex items-center justify-center leading-none">
                          {badgeText}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              </button>
            );
          })
        )}
      </div>

      {/* QR Jump Modal */}
      {qrOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-sm w-full p-5 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-gray-900">Mở nhanh link / mã QR</h3>
              <button
                type="button"
                onClick={() => setQrOpen(false)}
                className="min-w-[40px] min-h-[40px] rounded-full hover:bg-gray-100 flex items-center justify-center"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleQrNavigate} className="space-y-3">
              <Input
                placeholder="Dán link giải, mã slug hoặc đường dẫn (/live/...)"
                value={qrInput}
                onChange={(e) => setQrInput(e.target.value)}
                required
              />
              <Button type="submit" className="w-full min-h-[48px] bg-[#0068FF] hover:bg-[#0057D9]">
                Mở ngay
              </Button>
            </form>
          </div>
        </div>
      )}

      {/* New Channel Modal */}
      {newChannelOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-sm w-full p-5 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-gray-900">Tạo phòng chat mới</h3>
              <button
                type="button"
                onClick={() => setNewChannelOpen(false)}
                className="min-w-[40px] min-h-[40px] rounded-full hover:bg-gray-100 flex items-center justify-center"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleCreateChannel} className="space-y-3">
              <Input
                placeholder="VD: Kèo Tối Thứ 5, Hội Đánh Đôi..."
                value={newChannelName}
                onChange={(e) => setNewChannelName(e.target.value)}
                required
              />
              <Button
                type="submit"
                disabled={creatingChannel}
                className="w-full min-h-[48px] bg-[#0068FF] hover:bg-[#0057D9]"
              >
                {creatingChannel && <Loader2 className="w-4 h-4 animate-spin" />}
                Tạo phòng chat
              </Button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
