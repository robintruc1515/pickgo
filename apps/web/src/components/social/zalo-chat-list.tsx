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
  X,
  ChevronDown,
  ChevronUp,
  BarChart3,
  Handshake,
  Share2,
  Copy,
  Check,
  CalendarDays,
  Newspaper,
  ArrowRight,
  Loader2,
  Wallet,
  Smartphone,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { useRealtimeResync } from '@/hooks/use-realtime-resync';
import {
  formatRelativeTimeVi,
  formatUnreadBadge,
  partitionChatChannels,
  sortChannelsZaloStyle,
  type ChannelSummaryInput,
} from '@/lib/zalo-chat-helpers';
import { getClientBrowserEnvironment } from '@/lib/in-app-browser';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { PollCreatorModal } from '@/components/social/poll-creator-modal';
import { PwaInstallGuide } from '@/components/pwa/pwa-install-guide';
import { HeaderSnowfall } from '@/components/layout/header-snowfall';
import {
  ActiveClubProvider,
  type ActiveClubSummary,
} from '@/components/clubs/active-club-context';
import { ClubSwitcherSheet } from '@/components/clubs/club-switcher-sheet';

interface ClubOption {
  id: string;
  name: string;
  role: string;
}

interface PaymentChannelSummary {
  id: string;
  label: string;
  channel_type: string;
  momo_group_link: string | null;
  decoded_bank_bin: string | null;
  decoded_account_no: string | null;
  account_holder_name: string | null;
}

interface QuickFeedProps {
  nextActivity: { id: string; title: string; venue_name: string | null; start_at: string } | null;
  activeTournament: {
    id: string;
    name: string;
    slug: string;
    status: string;
    start_date: string;
    location: string;
    registered_count: number;
  } | null;
  latestPost: { id: string; content: string; created_at: string } | null;
  paymentChannel: PaymentChannelSummary | null;
}

interface ZaloChatListProps {
  clubId: string;
  clubName: string;
  inviteCode?: string | null;
  memberCount?: number;
  myClubs?: ClubOption[];
  activeClubs?: ActiveClubSummary[];
  isStaff: boolean;
  activeChannelId?: string | null;
  quickFeed?: QuickFeedProps;
}

const PWA_INLINE_SNOOZE_KEY = 'pickgo_inline_pwa_snooze_until';

export function ZaloChatList({
  clubId,
  clubName,
  inviteCode,
  memberCount = 1,
  myClubs = [],
  activeClubs,
  isStaff,
  activeChannelId,
  quickFeed,
}: ZaloChatListProps) {
  const supabase = createClient();
  const router = useRouter();
  const [channels, setChannels] = useState<ChannelSummaryInput[]>([]);

  useEffect(() => {
    try {
      localStorage.setItem('pickgo_last_chat_club_id', clubId);
    } catch {
      // ignore
    }
  }, [clubId]);

  const resolvedActiveClubs: ActiveClubSummary[] = useMemo(() => {
    if (activeClubs && activeClubs.length > 0) return activeClubs;
    return myClubs.map((c) => ({
      id: c.id,
      name: c.name,
      slug: c.id,
      logo_url: null,
      role: c.role,
      member_count: c.id === clubId ? memberCount : 1,
      pending_count: 0,
    }));
  }, [activeClubs, myClubs, clubId, memberCount]);
  const [query, setQuery] = useState('');
  const [isPastTournamentsExpanded, setIsPastTournamentsExpanded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);

  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [plusOpen, setPlusOpen] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);
  const [qrInput, setQrInput] = useState('');
  const [inviteModalOpen, setInviteModalOpen] = useState(false);
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [pollModalOpen, setPollModalOpen] = useState(false);
  const [fundQrOpen, setFundQrOpen] = useState(false);
  const [tourInviteOpen, setTourInviteOpen] = useState(false);
  const [copiedTourInvite, setCopiedTourInvite] = useState(false);
  const [showInlinePwa, setShowInlinePwa] = useState(false);
  const [pwaForceSignal, setPwaForceSignal] = useState(0);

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
        .select(
          'id, club_id, name, channel_type, tournament_id, last_message_at, last_message_preview, is_pinned_default, created_at, tournaments(status, start_date)',
        )
        .eq('club_id', clubId)
        .eq('is_archived', false),
    ]);
    const user = session?.user ?? null;
    if (user) setCurrentUserId(user.id);

    const baseChannels: ChannelSummaryInput[] = (chRows ?? []).map((row) => {
      const tour = row.tournaments as unknown as { status: string; start_date?: string | null } | null;
      return {
        id: row.id,
        club_id: row.club_id,
        name: row.name,
        channel_type: row.channel_type,
        tournament_id: row.tournament_id,
        tournament_status: tour?.status ?? null,
        tournament_start_date: tour?.start_date ?? null,
        created_at: row.created_at,
        last_message_at: row.last_message_at,
        last_message_preview: row.last_message_preview,
        is_pinned_default: row.is_pinned_default,
      };
    });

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

    const readMap = new Map((readRows ?? []).map((r) => [r.channel_id, r]));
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

    const sorted = sortChannelsZaloStyle(enriched);
    setChannels(sorted);
    const totalUnread = sorted.reduce((acc, c) => acc + (c.unread_count ?? 0), 0);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('pickgo:unread-count', { detail: totalUnread }));
    }
    setLoading(false);
  }, [clubId, supabase]);

  useEffect(() => {
    const env = getClientBrowserEnvironment();
    if (env.isStandalonePwa || env.isInAppBrowser) {
      setShowInlinePwa(false);
      return;
    }
    const snoozeUntil = Number(localStorage.getItem(PWA_INLINE_SNOOZE_KEY) || '0');
    setShowInlinePwa(Date.now() >= snoozeUntil);
  }, []);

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

  const { primary: primaryChannels, pastTournaments: pastTournamentChannels } = useMemo(
    () => partitionChatChannels(filtered),
    [filtered],
  );

  const isSearching = query.trim().length > 0;
  const effectivePastExpanded =
    (isSearching && pastTournamentChannels.length > 0) || isPastTournamentsExpanded;

  const generalChannelId =
    channels.find((c) => c.channel_type === 'general')?.id ?? channels[0]?.id ?? '';

  const handleOpenChannel = async (channelId: string) => {
    if (currentUserId) {
      void supabase.from('club_chat_read_states').upsert(
        {
          channel_id: channelId,
          user_id: currentUserId,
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
    router.push(`/live/${val}`);
  };

  const inviteUrl =
    typeof window !== 'undefined' && inviteCode
      ? `${window.location.origin}/join/${inviteCode}`
      : inviteCode
        ? `/join/${inviteCode}`
        : '';

  const handleCopyInvite = async () => {
    if (!inviteUrl || typeof navigator === 'undefined') return;
    await navigator.clipboard.writeText(inviteUrl);
    setCopiedInvite(true);
    setTimeout(() => setCopiedInvite(false), 2000);
  };

  const getChannelIcon = (type: string) => {
    if (type === 'announcement') return <Megaphone className="w-5 h-5 text-amber-600" />;
    if (type === 'tournament') return <Trophy className="w-5 h-5 text-[#0F3D2E]" />;
    return <Users className="w-5 h-5 text-emerald-600" />;
  };

  const getTournamentBadge = (status?: string | null) => {
    if (status === 'registration' || status === 'registration_open') {
      return (
        <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold shrink-0">
          Đang mở ĐK
        </span>
      );
    }
    if (status === 'in_progress') {
      return (
        <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-bold shrink-0">
          Đang đấu
        </span>
      );
    }
    return null;
  };

  return (
    <div className="bg-white lg:rounded-2xl lg:border lg:border-gray-200 lg:shadow-sm overflow-hidden flex flex-col">
      {/* Native Edge-to-Edge Nordic Pine Header */}
      <div className="relative overflow-hidden zalo-header-gradient px-3.5 pt-[max(0.75rem,env(safe-area-inset-top))] pb-3 text-white space-y-2.5">
        <HeaderSnowfall />
        <div className="relative z-10 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setSwitcherOpen(true)}
            className="min-h-[48px] text-left min-w-0 flex-1 pr-2 active:opacity-80"
          >
            <div className="flex items-center gap-1">
              <span className="text-[16px] font-bold leading-tight truncate">{clubName}</span>
              <ChevronDown className="w-4 h-4 shrink-0 text-blue-100" />
            </div>
            <p className="text-[11px] text-blue-100/95 truncate mt-0.5">
              {memberCount} thành viên • Đang hoạt động
            </p>
          </button>

          <div className="flex items-center gap-1 relative shrink-0">
            <Link
              href="/chat/dm"
              className="min-h-[40px] rounded-xl bg-white/15 px-2.5 text-xs font-bold text-white hover:bg-white/25 flex items-center gap-1"
              title="Tin nhắn riêng 1-1 & Bạn bè"
            >
              <Users className="w-4 h-4" />
              <span>Tin riêng</span>
            </Link>
            <button
              type="button"
              onClick={() => setQrOpen(true)}
              className="min-w-[48px] min-h-[48px] rounded-xl hover:bg-white/15 active:bg-white/25 flex items-center justify-center"
              title="Quét / Nhập mã QR"
            >
              <QrCode className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={() => setPlusOpen((v) => !v)}
              className="min-w-[48px] min-h-[48px] rounded-xl hover:bg-white/15 active:bg-white/25 flex items-center justify-center"
              title="Tạo nhanh"
            >
              <Plus className="w-6 h-6" />
            </button>

            {plusOpen && (
              <div className="absolute right-0 top-12 z-30 w-60 rounded-2xl bg-white text-gray-800 shadow-xl border py-1.5 text-sm">
                <button
                  type="button"
                  onClick={() => {
                    setPlusOpen(false);
                    setPollModalOpen(true);
                  }}
                  className="w-full px-4 min-h-[48px] flex items-center gap-2.5 hover:bg-gray-50 text-left font-semibold"
                >
                  <BarChart3 className="w-4 h-4 text-[#0F3D2E] shrink-0" />
                  <span>📊 Tạo bình chọn nhanh</span>
                </button>
                <Link
                  href={`/clubs/${clubId}/activities`}
                  onClick={() => setPlusOpen(false)}
                  className="w-full px-4 min-h-[48px] flex items-center gap-2.5 hover:bg-gray-50 font-semibold"
                >
                  <Handshake className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>🤝 Rủ kèo đánh sân</span>
                </Link>
                <button
                  type="button"
                  onClick={() => {
                    setPlusOpen(false);
                    setInviteModalOpen(true);
                  }}
                  className="w-full px-4 min-h-[48px] flex items-center gap-2.5 hover:bg-gray-50 text-left font-semibold"
                >
                  <Share2 className="w-4 h-4 text-amber-600 shrink-0" />
                  <span>📲 Mã QR mời vào CLB</span>
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Search input */}
        <div className="relative">
          <Search className="w-4 h-4 text-white/85 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Tìm kiếm nhóm, tin nhắn..."
            className="w-full h-10 pl-9 pr-3 rounded-xl bg-white/20 text-white placeholder:text-white/85 text-sm focus:outline-none focus:bg-white/30"
          />
        </div>
      </div>

      {/* Conversation List */}
      <div className="divide-y divide-slate-100 bg-white">
        {loading ? (
          <div className="py-10 flex justify-center text-gray-500 gap-2 text-sm">
            <Loader2 className="w-5 h-5 animate-spin" />
            Đang tải danh sách chat...
          </div>
        ) : filtered.length === 0 ? (
          <div className="py-10 text-center text-sm text-gray-500">
            Không tìm thấy kênh chat nào.
          </div>
        ) : (
          <>
            {primaryChannels.map((ch) => {
              const unreadCount = ch.unread_count ?? 0;
              const badgeText = formatUnreadBadge(unreadCount);
              const isSelected = activeChannelId === ch.id;
              const isAnnouncement = ch.channel_type === 'announcement';
              const previewText =
                ch.last_message_preview ||
                (isAnnouncement
                  ? 'Kênh thông báo từ Ban Quản trị'
                  : 'Chạm để bắt đầu trò chuyện');

              return (
                <button
                  key={ch.id}
                  type="button"
                  onClick={() => void handleOpenChannel(ch.id)}
                  className={`w-full px-3.5 py-3 min-h-[72px] flex items-center gap-3 text-left transition-colors bg-white hover:bg-slate-50 active:bg-slate-100 ${
                    isSelected ? 'lg:bg-[#E5F1FF]' : ''
                  }`}
                >
                  <div className="w-12 h-12 rounded-full bg-blue-50 border border-blue-100 flex items-center justify-center shrink-0">
                    {getChannelIcon(ch.channel_type)}
                  </div>

                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        {(isAnnouncement || ch.is_pinned || ch.is_pinned_default) && (
                          <Pin className="w-3.5 h-3.5 text-[#0F3D2E] shrink-0" />
                        )}
                        <span
                          className={`text-[15px] truncate ${
                            unreadCount > 0
                              ? 'font-bold text-slate-900'
                              : 'font-semibold text-slate-800'
                          }`}
                        >
                          {ch.name}
                        </span>
                        {ch.tournament_id && getTournamentBadge(ch.tournament_status)}
                      </div>
                      <span className="text-[11px] text-slate-400 shrink-0">
                        {formatRelativeTimeVi(ch.last_message_at)}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2 mt-1">
                      <p
                        className={`text-xs truncate ${
                          unreadCount > 0 ? 'font-semibold text-slate-800' : 'text-slate-500'
                        }`}
                      >
                        {previewText}
                      </p>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {ch.is_muted && <BellOff className="w-3.5 h-3.5 text-slate-400" />}
                        {ch.has_mention && (
                          <span className="px-1.5 py-0.5 rounded-full bg-[#0F3D2E] text-white text-[10px] font-bold leading-none">
                            @
                          </span>
                        )}
                        {badgeText && (
                          <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-[#C81E3A] text-white text-xs font-bold flex items-center justify-center leading-none">
                            {badgeText}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                </button>
              );
            })}

            {pastTournamentChannels.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={() => setIsPastTournamentsExpanded((v) => !v)}
                  aria-expanded={effectivePastExpanded}
                  className="w-full min-h-[58px] px-4 py-3 flex items-center justify-between gap-2 bg-slate-50/80 border-y border-slate-100 cursor-pointer hover:bg-slate-100/70 transition text-left"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="w-10 h-10 rounded-full bg-[#ECFDF5] border border-[#0F3D2E]/15 text-[#0F3D2E] flex items-center justify-center shrink-0">
                      <Trophy className="w-4 h-4 text-[#C9A227]" />
                    </span>
                    <div className="min-w-0">
                      <p className="text-[15px] font-semibold text-[#0F172A] truncate">
                        Kênh giải đấu đã kết thúc ({pastTournamentChannels.length})
                      </p>
                      <p className="text-xs text-slate-500 truncate">
                        Chạm để xem hoặc thu gọn
                      </p>
                    </div>
                  </div>
                  <span className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-end gap-1 text-xs font-bold text-[#0F3D2E]">
                    <span>{effectivePastExpanded ? 'Thu gọn' : 'Mở'}</span>
                    {effectivePastExpanded ? (
                      <ChevronUp className="w-4 h-4 shrink-0" />
                    ) : (
                      <ChevronDown className="w-4 h-4 shrink-0" />
                    )}
                  </span>
                </button>

                {effectivePastExpanded &&
                  pastTournamentChannels.map((ch) => {
                    const unreadCount = ch.unread_count ?? 0;
                    const badgeText = formatUnreadBadge(unreadCount);
                    const isSelected = activeChannelId === ch.id;
                    const previewText =
                      ch.last_message_preview || 'Giải đấu đã kết thúc • Chạm để xem lại';

                    return (
                      <button
                        key={ch.id}
                        type="button"
                        onClick={() => void handleOpenChannel(ch.id)}
                        className={`w-full px-3.5 py-3 min-h-[68px] flex items-center gap-3 text-left transition-colors bg-white hover:bg-slate-50 active:bg-slate-100 ${
                          isSelected ? 'lg:bg-[#E5F1FF]' : ''
                        }`}
                      >
                        <div className="w-11 h-11 rounded-full bg-[#ECFDF5] border border-[#C9A227]/30 flex items-center justify-center shrink-0">
                          <Trophy className="w-4 h-4 text-[#0F3D2E]" />
                        </div>

                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[14px] font-semibold text-slate-800 truncate">
                              {ch.name}
                            </span>
                            <span className="text-[11px] text-slate-400 shrink-0">
                              {formatRelativeTimeVi(ch.last_message_at)}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2 mt-0.5">
                            <p className="text-xs text-slate-500 truncate">{previewText}</p>
                            {badgeText && (
                              <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-[#C81E3A] text-white text-xs font-bold flex items-center justify-center leading-none">
                                {badgeText}
                              </span>
                            )}
                          </div>
                        </div>
                      </button>
                    );
                  })}
              </>
            )}
          </>
        )}
      </div>

      {/* Khối Hoạt động nhanh của CLB (lấp đầy khoảng trống nửa dưới tự nhiên) */}
      {quickFeed && (
        <div className="bg-slate-50/80 border-t border-slate-100 p-3.5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Hoạt động nhanh của CLB
            </h2>
            <Link
              href={`/clubs/${clubId}/feed`}
              className="text-xs font-semibold text-[#0F3D2E] inline-flex items-center gap-1 min-h-[36px]"
            >
              Xem Tường nhà <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>

          {/* 1. Thẻ Giải đấu đang mở / đang đấu */}
          {quickFeed.activeTournament && (
            <div className="rounded-xl bg-white border border-slate-200/80 p-3.5 space-y-3 shadow-xs">
              <div className="flex items-start justify-between gap-2.5">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-blue-50 text-[#0F3D2E] flex items-center justify-center shrink-0">
                    <Trophy className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-slate-900 truncate">
                      🏆 {quickFeed.activeTournament.name}
                    </p>
                    <p className="text-xs text-slate-500 truncate">
                      {new Date(quickFeed.activeTournament.start_date).toLocaleDateString('vi-VN', {
                        day: '2-digit',
                        month: '2-digit',
                        year: 'numeric',
                      })}
                      {' • '}
                      <span className="font-semibold text-slate-700">
                        {quickFeed.activeTournament.registered_count} suất đã ĐK
                      </span>
                    </p>
                  </div>
                </div>
                <span
                  className={`shrink-0 px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                    quickFeed.activeTournament.status === 'in_progress'
                      ? 'bg-amber-100 text-amber-800'
                      : 'bg-emerald-100 text-emerald-700'
                  }`}
                >
                  {quickFeed.activeTournament.status === 'in_progress' ? 'Đang đấu' : 'Đang mở ĐK'}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <Link
                  href={
                    quickFeed.activeTournament.status === 'in_progress'
                      ? `/live/${quickFeed.activeTournament.slug}`
                      : `/register/${quickFeed.activeTournament.slug}`
                  }
                  className="min-h-[48px] px-3 rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white text-xs font-bold flex items-center justify-center text-center transition active:scale-[0.98]"
                >
                  {quickFeed.activeTournament.status === 'in_progress' ? 'Xem tỷ số Live' : 'Đăng ký ngay'}
                </Link>
                <button
                  type="button"
                  onClick={() => setTourInviteOpen(true)}
                  className="min-h-[48px] px-3 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-800 text-xs font-bold flex items-center justify-center gap-1.5 transition active:scale-[0.98]"
                >
                  <Share2 className="w-4 h-4 text-[#0F3D2E]" />
                  Mời đồng đội
                </button>
              </div>
            </div>
          )}

          {/* 2. Lưới 2 lối tắt sinh hoạt CLB */}
          <div className="grid grid-cols-2 gap-3">
            <Link
              href={`/clubs/${clubId}/activities`}
              className="min-h-[52px] px-3 py-2.5 rounded-xl bg-white border border-slate-200/80 hover:bg-slate-50 flex items-center gap-2.5 transition active:scale-[0.98]"
            >
              <div className="w-9 h-9 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
                <CalendarDays className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-bold text-slate-900 leading-tight">Điểm danh sân</p>
                <p className="text-[11px] text-slate-500 truncate">
                  {quickFeed.nextActivity ? quickFeed.nextActivity.title : 'Xem lịch sinh hoạt'}
                </p>
              </div>
            </Link>

            <button
              type="button"
              onClick={() => setFundQrOpen(true)}
              className="min-h-[52px] px-3 py-2.5 rounded-xl bg-white border border-slate-200/80 hover:bg-slate-50 flex items-center gap-2.5 text-left transition active:scale-[0.98]"
            >
              <div className="w-9 h-9 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center shrink-0">
                <Wallet className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-bold text-slate-900 leading-tight">QR Quỹ CLB</p>
                <p className="text-[11px] text-slate-500 truncate">
                  {quickFeed.paymentChannel ? quickFeed.paymentChannel.label : 'Đóng quỹ 1 chạm'}
                </p>
              </div>
            </button>
          </div>

          {quickFeed.latestPost && (
            <Link
              href={`/clubs/${clubId}/feed`}
              className="flex items-start gap-3 rounded-xl bg-white border border-slate-200/80 p-3 hover:bg-slate-50 transition"
            >
              <div className="w-9 h-9 rounded-lg bg-blue-50 text-[#0F3D2E] flex items-center justify-center shrink-0">
                <Newspaper className="w-4 h-4" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold text-slate-800 line-clamp-2">
                  {quickFeed.latestPost.content}
                </p>
                <p className="text-[10px] text-slate-400 mt-0.5">
                  Bài viết mới nhất • {formatRelativeTimeVi(quickFeed.latestPost.created_at)} trước
                </p>
              </div>
            </Link>
          )}

          {/* 3. Banner gợi ý cài App gọn phía trên thanh Tab đáy */}
          {showInlinePwa && (
            <div className="rounded-xl bg-blue-50/90 border border-blue-200/80 px-3 py-2.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Smartphone className="w-4 h-4 text-[#0F3D2E] shrink-0" />
                <p className="text-xs text-slate-700 leading-snug line-clamp-2">
                  Cài PickGo ra Màn hình chính để mở toàn màn hình & nhận thông báo
                </p>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => setPwaForceSignal((n) => n + 1)}
                  className="min-h-[36px] px-2.5 rounded-lg bg-[#0F3D2E] text-white text-xs font-semibold hover:bg-[#165B43]"
                >
                  Hướng dẫn
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowInlinePwa(false);
                    localStorage.setItem(
                      PWA_INLINE_SNOOZE_KEY,
                      String(Date.now() + 7 * 24 * 60 * 60 * 1000),
                    );
                  }}
                  className="min-h-[36px] px-2 rounded-lg text-xs font-medium text-slate-500 hover:bg-blue-100/70"
                >
                  Để sau
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Shared Club Switcher Bottom Sheet (Chat mode: anchored to 1 specific club) */}
      <ActiveClubProvider clubs={resolvedActiveClubs}>
        <ClubSwitcherSheet
          open={switcherOpen}
          onClose={() => setSwitcherOpen(false)}
          mode="chat"
          selectedScope={clubId}
          onSelectScope={(scope) => {
            if (scope !== 'all' && scope !== clubId) {
              router.push(`/clubs/${scope}/chat`);
            }
          }}
        />
      </ActiveClubProvider>

      {/* Invite QR Modal */}
      {inviteModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-sm w-full p-5 space-y-4 shadow-xl text-center">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-gray-900">Mời thành viên vào {clubName}</h3>
              <button
                type="button"
                onClick={() => setInviteModalOpen(false)}
                className="min-w-[44px] min-h-[44px] rounded-full hover:bg-gray-100 flex items-center justify-center"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {inviteUrl ? (
              <>
                <img
                  src={`https://api.qrserver.com/v1/create-qr-code/?size=220x220&data=${encodeURIComponent(inviteUrl)}`}
                  alt="QR Mời CLB"
                  className="w-48 h-48 mx-auto rounded-xl border p-2 bg-white"
                />
                <div className="flex gap-2">
                  <Input readOnly value={inviteUrl} className="text-xs bg-gray-50" />
                  <Button
                    type="button"
                    onClick={() => void handleCopyInvite()}
                    className="min-h-[48px] bg-[#0F3D2E] shrink-0"
                  >
                    {copiedInvite ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                  </Button>
                </div>
              </>
            ) : (
              <p className="text-sm text-gray-500">
                Vào Tuỳ chọn CLB để bật mã mời tham gia.
              </p>
            )}
          </div>
        </div>
      )}

      {/* QR Jump Modal */}
      {qrOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-sm w-full p-5 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-gray-900">Mở nhanh link / mã QR</h3>
              <button
                type="button"
                onClick={() => setQrOpen(false)}
                className="min-w-[44px] min-h-[44px] rounded-full hover:bg-gray-100 flex items-center justify-center"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleQrNavigate} className="space-y-3">
              <Input
                placeholder="Dán link giải, mã slug hoặc /join/..."
                value={qrInput}
                onChange={(e) => setQrInput(e.target.value)}
                required
              />
              <Button type="submit" className="w-full min-h-[48px] bg-[#0F3D2E] hover:bg-[#165B43]">
                Mở ngay
              </Button>
            </form>
          </div>
        </div>
      )}

      {/* Quick Poll Creator Modal */}
      <PollCreatorModal
        open={pollModalOpen}
        clubId={clubId}
        channelId={generalChannelId}
        onClose={() => setPollModalOpen(false)}
        onCreated={async (pollId, question) => {
          if (!currentUserId || !generalChannelId) return;
          await supabase.from('club_chat_messages').insert({
            channel_id: generalChannelId,
            club_id: clubId,
            sender_user_id: currentUserId,
            message_type: 'text',
            poll_id: pollId,
            content: `📊 Bình chọn: ${question}`,
          });
          router.push(`/clubs/${clubId}/chat?channel=${generalChannelId}`);
        }}
      />

      {/* Modal Mời đồng đội tham gia giải */}
      {tourInviteOpen && quickFeed?.activeTournament && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-sm w-full p-5 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-gray-900">Mời đồng đội tham gia giải</h3>
              <button
                type="button"
                onClick={() => setTourInviteOpen(false)}
                className="min-w-[44px] min-h-[44px] rounded-full hover:bg-gray-100 flex items-center justify-center"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-slate-600">
              Sao chép bản tin chuẩn Zalo để gửi nhanh vào nhóm hoặc cho bạn đánh cặp:
            </p>
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 text-xs text-slate-800 whitespace-pre-line">
              {`🏆 Mời tham gia giải ${quickFeed.activeTournament.name}!\n📅 Ngày: ${new Date(quickFeed.activeTournament.start_date).toLocaleDateString('vi-VN')}\n👉 Đăng ký tại: ${typeof window !== 'undefined' ? `${window.location.origin}/register/${quickFeed.activeTournament.slug}` : `/register/${quickFeed.activeTournament.slug}`}`}
            </div>
            <Button
              type="button"
              onClick={async () => {
                const t = quickFeed.activeTournament!;
                const url = `${window.location.origin}/register/${t.slug}`;
                const text = `🏆 Mời tham gia giải ${t.name}!\n📅 Ngày: ${new Date(t.start_date).toLocaleDateString('vi-VN')}\n👉 Đăng ký tại: ${url}`;
                await navigator.clipboard.writeText(text);
                setCopiedTourInvite(true);
                setTimeout(() => setCopiedTourInvite(false), 2000);
              }}
              className="w-full min-h-[48px] bg-[#0F3D2E] hover:bg-[#165B43]"
            >
              {copiedTourInvite ? (
                <>
                  <Check className="w-4 h-4 mr-1.5" /> Đã sao chép bản tin Zalo
                </>
              ) : (
                <>
                  <Copy className="w-4 h-4 mr-1.5" /> Copy bản tin mời chuẩn Zalo
                </>
              )}
            </Button>
          </div>
        </div>
      )}

      {/* Modal QR Quỹ CLB */}
      {fundQrOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-sm w-full p-5 space-y-4 shadow-xl text-center">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-gray-900">QR Quỹ CLB</h3>
              <button
                type="button"
                onClick={() => setFundQrOpen(false)}
                className="min-w-[44px] min-h-[44px] rounded-full hover:bg-gray-100 flex items-center justify-center"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {!quickFeed?.paymentChannel ? (
              <div className="space-y-3 py-2">
                <p className="text-sm text-slate-600">
                  CLB chưa cấu hình mã QR nhận quỹ. Ban quản trị có thể thiết lập tại mục Lịch sân & Quỹ CLB.
                </p>
                <Link
                  href={`/clubs/${clubId}/activities`}
                  onClick={() => setFundQrOpen(false)}
                  className="inline-flex items-center justify-center w-full min-h-[48px] rounded-xl bg-[#0F3D2E] text-white text-sm font-semibold"
                >
                  Mở Lịch sân & Quỹ CLB
                </Link>
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-sm font-semibold text-[#0F3D2E]">{quickFeed.paymentChannel.label}</p>
                {quickFeed.paymentChannel.decoded_bank_bin &&
                  quickFeed.paymentChannel.decoded_account_no && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={`https://img.vietqr.io/image/${quickFeed.paymentChannel.decoded_bank_bin}-${quickFeed.paymentChannel.decoded_account_no}-compact2.png?addInfo=${encodeURIComponent(`Quy ${clubName}`)}`}
                      alt="QR Quỹ CLB"
                      className="w-56 h-56 mx-auto rounded-xl border bg-white object-contain p-2"
                    />
                  )}
                {quickFeed.paymentChannel.account_holder_name && (
                  <p className="text-xs text-slate-600">
                    Chủ TK:{' '}
                    <span className="font-semibold text-slate-900">
                      {quickFeed.paymentChannel.account_holder_name}
                    </span>
                  </p>
                )}
                {quickFeed.paymentChannel.momo_group_link && (
                  <a
                    href={quickFeed.paymentChannel.momo_group_link}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center justify-center w-full min-h-[48px] rounded-xl bg-pink-600 text-white text-sm font-semibold"
                  >
                    Mở Quỹ Nhóm MoMo
                  </a>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* PWA Install Bottom Sheet (chỉ bật khi bấm nút Hướng dẫn) */}
      {pwaForceSignal > 0 && (
        <PwaInstallGuide forceOpenSignal={pwaForceSignal} hideFloatingBanner />
      )}
    </div>
  );
}
