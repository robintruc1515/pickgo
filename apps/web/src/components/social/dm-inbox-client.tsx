'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Check, Inbox, Loader2, MessageCircle, UserCheck, Users, X } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { UserProfileLink } from '@/components/UserProfileLink';
import { SparseStateActionCard } from '@/components/ui/sparse-state-action-card';
import { AvatarWithFrame, type AvatarFrameInfo } from '@/components/ui/avatar-with-frame';
import { fetchActiveFramesByUserIds } from '@/lib/prestige-frame-loader';

interface DmThreadItem {
  id: string;
  otherUserId: string;
  otherName: string;
  otherAvatar: string | null;
  status: 'active' | 'request' | 'declined' | 'blocked';
  initiatedBy: string;
  lastMessageAt: string | null;
  lastMessagePreview: string | null;
}

interface FriendItem {
  userId: string;
  name: string;
  avatarUrl: string | null;
  status: 'accepted' | 'pending';
  requesterId: string;
}

export function DmInboxClient({ currentUserId }: { currentUserId: string }) {
  const supabase = createClient();
  const router = useRouter();
  const [tab, setTab] = useState<'inbox' | 'requests' | 'friends'>('inbox');
  const [threads, setThreads] = useState<DmThreadItem[]>([]);
  const [friends, setFriends] = useState<FriendItem[]>([]);
  const [frameByUserId, setFrameByUserId] = useState<Map<string, AvatarFrameInfo>>(() => new Map());
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    const [{ data: threadRows }, { data: friendRows }] = await Promise.all([
      supabase
        .from('dm_threads')
        .select('id, user_a_id, user_b_id, status, initiated_by, last_message_at, last_message_preview')
        .or(`user_a_id.eq.${currentUserId},user_b_id.eq.${currentUserId}`)
        .in('status', ['active', 'request'])
        .order('last_message_at', { ascending: false, nullsFirst: false }),
      supabase
        .from('user_friendships')
        .select('user_a_id, user_b_id, status, requester_id')
        .or(`user_a_id.eq.${currentUserId},user_b_id.eq.${currentUserId}`)
        .in('status', ['accepted', 'pending']),
    ]);

    const otherIds = new Set<string>();
    for (const t of threadRows ?? []) {
      otherIds.add(t.user_a_id === currentUserId ? t.user_b_id : t.user_a_id);
    }
    for (const f of friendRows ?? []) {
      otherIds.add(f.user_a_id === currentUserId ? f.user_b_id : f.user_a_id);
    }

    const profMap = new Map<string, { name: string; avatar: string | null }>();
    if (otherIds.size > 0) {
      const [{ data: profs }, frameMap] = await Promise.all([
        supabase
          .from('profiles')
          .select('id, display_name, full_name, name, avatar_url')
          .in('id', [...otherIds]),
        fetchActiveFramesByUserIds(supabase, [...otherIds]),
      ]);
      for (const p of profs ?? []) {
        profMap.set(p.id, {
          name: p.display_name || p.full_name || p.name || 'VĐV PickGo',
          avatar: p.avatar_url,
        });
      }
      setFrameByUserId(frameMap);
    }

    setThreads(
      (threadRows ?? []).map((t) => {
        const oid = t.user_a_id === currentUserId ? t.user_b_id : t.user_a_id;
        const p = profMap.get(oid);
        return {
          id: t.id,
          otherUserId: oid,
          otherName: p?.name ?? 'VĐV PickGo',
          otherAvatar: p?.avatar ?? null,
          status: t.status,
          initiatedBy: t.initiated_by,
          lastMessageAt: t.last_message_at,
          lastMessagePreview: t.last_message_preview,
        };
      }),
    );

    setFriends(
      (friendRows ?? []).map((f) => {
        const oid = f.user_a_id === currentUserId ? f.user_b_id : f.user_a_id;
        const p = profMap.get(oid);
        return {
          userId: oid,
          name: p?.name ?? 'VĐV PickGo',
          avatarUrl: p?.avatar ?? null,
          status: f.status as 'accepted' | 'pending',
          requesterId: f.requester_id,
        };
      }),
    );

    setLoading(false);
  }, [currentUserId, supabase]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const activeThreads = threads.filter((t) => t.status === 'active' || t.initiatedBy === currentUserId);
  const requestThreads = threads.filter((t) => t.status === 'request' && t.initiatedBy !== currentUserId);
  const acceptedFriends = friends.filter((f) => f.status === 'accepted');
  const incomingRequests = friends.filter((f) => f.status === 'pending' && f.requesterId !== currentUserId);

  const handleOpenDm = async (otherUserId: string) => {
    setBusyId(otherUserId);
    const { data: threadId } = await supabase.rpc('get_or_create_dm_thread', {
      p_other_user_id: otherUserId,
    });
    setBusyId(null);
    if (threadId) router.push(`/chat/dm/${threadId}`);
  };

  const handleRespondFriend = async (otherUserId: string, accept: boolean) => {
    setBusyId(otherUserId);
    await supabase.rpc('respond_friend_request', {
      p_target_user_id: otherUserId,
      p_accept: accept,
    });
    setBusyId(null);
    await loadAll();
  };

  return (
    <div className="w-full md:max-w-xl md:mx-auto space-y-0 md:space-y-4 pb-10">
      <div className="flex w-full items-center justify-between gap-2 rounded-none md:rounded-2xl bg-gradient-to-br from-[#0F3D2E] to-[#165B43] p-4 text-white md:shadow-sm">
        <div className="flex items-center gap-2.5">
          <Link
            href="/chat"
            className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/15 hover:bg-white/25"
          >
            <ArrowLeft className="h-5 w-5" />
          </Link>
          <div>
            <h1 className="text-lg font-extrabold">Tin nhắn riêng &amp; Bạn bè</h1>
            <p className="text-xs text-emerald-100">Trò chuyện 1–1 &amp; kết nối đồng đội Pickleball</p>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-1 rounded-none border-b border-[#E5E7EB] bg-white px-3 py-2 md:rounded-2xl md:border md:p-1">
        {([
          { id: 'inbox', label: `Tin nhắn (${activeThreads.length})`, icon: MessageCircle },
          { id: 'requests', label: `Tin chờ (${requestThreads.length})`, icon: Inbox },
          { id: 'friends', label: `Bạn bè (${acceptedFriends.length})`, icon: Users },
        ] as const).map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`min-h-[44px] flex items-center justify-center gap-1 rounded-xl px-2 text-xs sm:text-sm font-semibold transition ${
                tab === t.id ? 'bg-[#0F3D2E] text-white' : 'text-slate-600 hover:bg-slate-50'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span className="truncate">{t.label}</span>
            </button>
          );
        })}
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-10 text-sm text-slate-500">
          <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Đang tải...
        </div>
      ) : tab === 'friends' ? (
        <div className="space-y-0 md:space-y-3">
          {incomingRequests.length > 0 && (
            <Card className="w-full rounded-none border-x-0 border-b border-amber-200 bg-amber-50/40 md:rounded-2xl md:border">
              <CardContent className="p-3 space-y-2">
                <p className="text-xs font-bold text-amber-900 flex items-center gap-1.5">
                  <UserCheck className="h-4 w-4 text-amber-600" />
                  Lời mời kết bạn ({incomingRequests.length})
                </p>
                {incomingRequests.map((f) => (
                  <div key={f.userId} className="flex items-center justify-between gap-2 rounded-xl bg-white p-2.5 border">
                    <UserProfileLink userId={f.userId} className="flex items-center gap-2.5 min-w-0 flex-1 overflow-visible">
                      <span className="p-0.5 overflow-visible shrink-0">
                        <AvatarWithFrame
                          src={f.avatarUrl}
                          name={f.name}
                          size="sm"
                          frame={frameByUserId.get(f.userId) ?? null}
                        />
                      </span>
                      <span className="text-sm font-bold text-[#0F172A] truncate hover:underline">{f.name}</span>
                    </UserProfileLink>
                    <div className="flex gap-1.5 shrink-0">
                      <Button
                        type="button"
                        size="sm"
                        disabled={busyId === f.userId}
                        onClick={() => void handleRespondFriend(f.userId, true)}
                        className="h-8 bg-[#0F3D2E] text-white text-xs"
                      >
                        <Check className="w-3.5 h-3.5 mr-1" /> Chấp nhận
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={busyId === f.userId}
                        onClick={() => void handleRespondFriend(f.userId, false)}
                        className="h-8 border-red-200 text-red-600 text-xs"
                      >
                        <X className="w-3.5 h-3.5" />
                      </Button>
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}

          <Card className="w-full rounded-none border-x-0 border-b border-[#E5E7EB] md:rounded-2xl md:border">
            <CardContent className="p-0 divide-y divide-slate-100">
              {acceptedFriends.length === 0 ? (
                <p className="p-8 text-center text-sm text-slate-500">
                  Bạn chưa kết bạn với ai. Bấm vào Profile thành viên CLB để gửi lời mời kết bạn!
                </p>
              ) : (
                acceptedFriends.map((f) => (
                  <div key={f.userId} className="p-3.5 flex items-center justify-between gap-3">
                    <UserProfileLink userId={f.userId} className="flex items-center gap-3 min-w-0 flex-1 overflow-visible">
                      <span className="p-0.5 overflow-visible shrink-0">
                        <AvatarWithFrame
                          src={f.avatarUrl}
                          name={f.name}
                          size="md"
                          frame={frameByUserId.get(f.userId) ?? null}
                        />
                      </span>
                      <span className="text-sm font-bold text-[#0F172A] truncate hover:underline">{f.name}</span>
                    </UserProfileLink>
                    <Button
                      type="button"
                      size="sm"
                      disabled={busyId === f.userId}
                      onClick={() => void handleOpenDm(f.userId)}
                      className="h-9 rounded-xl bg-[#0F3D2E] text-xs font-semibold text-white"
                    >
                      <MessageCircle className="w-3.5 h-3.5 mr-1" />
                      Nhắn tin
                    </Button>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </div>
      ) : (
        <Card className="w-full rounded-none border-x-0 border-b border-[#E5E7EB] md:rounded-2xl md:border">
          <CardContent className="p-0 divide-y divide-slate-100">
            {(tab === 'inbox' ? activeThreads : requestThreads).length === 0 ? (
              <p className="p-8 text-center text-sm text-slate-500">
                {tab === 'inbox' ? 'Chưa có cuộc trò chuyện riêng nào.' : 'Không có tin nhắn chờ.'}
              </p>
            ) : (
              (tab === 'inbox' ? activeThreads : requestThreads).map((t) => (
                <Link
                  key={t.id}
                  href={`/chat/dm/${t.id}`}
                  className="flex items-center gap-3 p-3.5 hover:bg-slate-50 transition"
                >
                  <div className="p-0.5 overflow-visible shrink-0">
                    <AvatarWithFrame
                      src={t.otherAvatar}
                      name={t.otherName}
                      size="md"
                      frame={frameByUserId.get(t.otherUserId) ?? null}
                    />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-sm font-bold text-[#0F172A] truncate">{t.otherName}</p>
                      {t.lastMessageAt && (
                        <span className="text-[11px] text-slate-400 shrink-0">
                          {new Date(t.lastMessageAt).toLocaleDateString('vi-VN')}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-500 truncate">
                      {t.lastMessagePreview || 'Bắt đầu cuộc trò chuyện...'}
                    </p>
                  </div>
                </Link>
              ))
            )}
          </CardContent>
        </Card>
      )}

      {!loading && activeThreads.length < 3 && (
        <div className="px-3 pt-3 md:p-0">
          <SparseStateActionCard
            title="Kết nối cùng đồng đội"
            actions={[
              {
                label: 'Vào kênh chat CLB',
                description: 'Trao đổi trực tiếp trong phòng chat nhóm CLB',
                href: '/chat',
                icon: <MessageCircle className="w-4 h-4" />,
                accent: 'primary',
              },
              {
                label: 'Khám phá thành viên CLB',
                description: 'Chạm vào hồ sơ đồng đội để kết bạn và nhắn riêng',
                href: '/clubs',
                icon: <Users className="w-4 h-4" />,
              },
            ]}
          />
        </div>
      )}
    </div>
  );
}
