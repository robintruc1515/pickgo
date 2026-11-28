'use client';

import { useEffect, useState, useCallback } from 'react';
import { MessageSquare, Newspaper, CalendarCheck, Image as ImageIcon, Send, Loader2, Upload, Check } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { useRealtimeResync } from '@/hooks/use-realtime-resync';
import { compressImageToWebP } from '@/lib/image-compress';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';

interface PostRow {
  id: string;
  post_type: string;
  title: string | null;
  content: string;
  is_pinned: boolean;
  created_at: string;
}

interface ChannelRow {
  id: string;
  name: string;
  channel_type: string;
}

interface MessageRow {
  id: string;
  content: string | null;
  sender_user_id: string;
  created_at: string;
}

interface ActivityRow {
  id: string;
  activity_type: string;
  title: string;
  venue_name: string | null;
  start_at: string;
  estimated_fee: number | null;
  status: string;
}

interface AlbumRow {
  id: string;
  title: string;
  season_label: string | null;
  event_date: string | null;
}

export function ClubCommunityPanel({
  clubId,
  isAdmin,
}: {
  clubId: string;
  isAdmin: boolean;
}) {
  const supabase = createClient();
  const [subTab, setSubTab] = useState<'feed' | 'chat' | 'activities' | 'memories'>('feed');

  const [posts, setPosts] = useState<PostRow[]>([]);
  const [postContent, setPostContent] = useState('');
  const [posting, setPosting] = useState(false);

  const [channels, setChannels] = useState<ChannelRow[]>([]);
  const [activeChannelId, setActiveChannelId] = useState('');
  const [messages, setMessages] = useState<MessageRow[]>([]);
  const [chatText, setChatText] = useState('');
  const [sendingChat, setSendingChat] = useState(false);

  const [activities, setActivities] = useState<ActivityRow[]>([]);
  const [actTitle, setActTitle] = useState('');
  const [actVenue, setActVenue] = useState('');

  const [albums, setAlbums] = useState<AlbumRow[]>([]);
  const [albumTitle, setAlbumTitle] = useState('');
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [rsvpMsg, setRsvpMsg] = useState('');

  const loadAll = useCallback(async () => {
    const [{ data: pData }, { data: cData }, { data: aData }, { data: alData }] = await Promise.all([
      supabase.from('club_posts').select('id, post_type, title, content, is_pinned, created_at').eq('club_id', clubId).is('deleted_at', null).order('is_pinned', { ascending: false }).order('created_at', { ascending: false }).limit(20),
      supabase.from('club_chat_channels').select('id, name, channel_type').eq('club_id', clubId).eq('is_archived', false).order('created_at', { ascending: true }),
      supabase.from('club_activities').select('id, activity_type, title, venue_name, start_at, estimated_fee, status').eq('club_id', clubId).order('start_at', { ascending: false }).limit(20),
      supabase.from('memory_albums').select('id, title, season_label, event_date').eq('club_id', clubId).order('created_at', { ascending: false }).limit(20),
    ]);
    setPosts((pData as PostRow[]) ?? []);
    const chList = (cData as ChannelRow[]) ?? [];
    setChannels(chList);
    if (!activeChannelId && chList[0]) setActiveChannelId(chList[0].id);
    setActivities((aData as ActivityRow[]) ?? []);
    setAlbums((alData as AlbumRow[]) ?? []);
  }, [supabase, clubId, activeChannelId]);

  const loadMessages = useCallback(async (chId: string) => {
    if (!chId) return;
    const { data } = await supabase
      .from('club_chat_messages')
      .select('id, content, sender_user_id, created_at')
      .eq('channel_id', chId)
      .is('deleted_at', null)
      .order('created_at', { ascending: true })
      .limit(50);
    setMessages((data as MessageRow[]) ?? []);
  }, [supabase]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (activeChannelId) void loadMessages(activeChannelId);
  }, [activeChannelId, loadMessages]);

  useRealtimeResync(
    `club-chat-${clubId}`,
    () => {
      if (activeChannelId) void loadMessages(activeChannelId);
    },
    [{ event: 'INSERT', table: 'club_chat_messages', filter: `club_id=eq.${clubId}` }],
  );

  const handleCreatePost = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!postContent.trim()) return;
    setPosting(true);
    const { data: { user } } = await supabase.auth.getUser();
    if (user) {
      await supabase.from('club_posts').insert({
        club_id: clubId,
        author_user_id: user.id,
        content: postContent.trim(),
      });
    }
    setPostContent('');
    setPosting(false);
    void loadAll();
  };

  const handleSendChat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!chatText.trim() || !activeChannelId) return;
    setSendingChat(true);
    const { data: { user } } = await supabase.auth.getUser();
    if (user) {
      await supabase.from('club_chat_messages').insert({
        channel_id: activeChannelId,
        club_id: clubId,
        sender_user_id: user.id,
        content: chatText.trim(),
      });
    }
    setChatText('');
    setSendingChat(false);
    void loadMessages(activeChannelId);
  };

  const handleCreateActivity = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actTitle.trim()) return;
    const { data: { user } } = await supabase.auth.getUser();
    if (user) {
      await supabase.from('club_activities').insert({
        club_id: clubId,
        title: actTitle.trim(),
        venue_name: actVenue.trim() || null,
        start_at: new Date(Date.now() + 86400000).toISOString(),
        created_by: user.id,
      });
    }
    setActTitle('');
    setActVenue('');
    void loadAll();
  };

  const handleCreateAlbum = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!albumTitle.trim()) return;
    const { data: { user } } = await supabase.auth.getUser();
    if (user) {
      await supabase.from('memory_albums').insert({
        club_id: clubId,
        title: albumTitle.trim(),
        season_label: String(new Date().getFullYear()),
        created_by: user.id,
      });
    }
    setAlbumTitle('');
    void loadAll();
  };

  const handleRsvp = async (activityId: string, status: 'going' | 'waitlist' | 'declined') => {
    setRsvpMsg('');
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;

    // Resolve or auto-create a club player entry for this user
    let { data: player } = await supabase
      .from('players')
      .select('id')
      .eq('club_id', clubId)
      .eq('profile_id', user.id)
      .maybeSingle();

    if (!player) {
      const { data: profile } = await supabase
        .from('profiles')
        .select('name')
        .eq('id', user.id)
        .maybeSingle();
      const { data: created } = await supabase
        .from('players')
        .insert({
          club_id: clubId,
          profile_id: user.id,
          name: profile?.name || user.email || 'Thành viên CLB',
        })
        .select('id')
        .single();
      player = created;
    }

    if (!player) return;

    const { error } = await supabase.from('club_activity_rsvps').upsert(
      {
        activity_id: activityId,
        player_id: player.id,
        user_id: user.id,
        status,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'activity_id,player_id' },
    );

    if (error) {
      setRsvpMsg(`Lỗi RSVP: ${error.message}`);
    } else {
      const label = status === 'going' ? 'Tham gia' : status === 'waitlist' ? 'Dự bị' : 'Bận';
      setRsvpMsg(`Đã cập nhật RSVP: ${label}`);
    }
  };

  const handleUploadMemoryPhoto = async (albumId: string, file: File) => {
    setUploadingPhoto(true);
    setRsvpMsg('');
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;

      const webpBlob = await compressImageToWebP(file);
      const storagePath = `${clubId}/${albumId}/${crypto.randomUUID()}.webp`;

      const { error: upErr } = await supabase.storage
        .from('club-media')
        .upload(storagePath, webpBlob, { contentType: 'image/webp' });

      if (upErr) {
        setRsvpMsg(`Lỗi upload ảnh: ${upErr.message}`);
        return;
      }

      await supabase.from('memory_photos').insert({
        album_id: albumId,
        club_id: clubId,
        uploaded_by: user.id,
        storage_path: storagePath,
        category: 'general',
      });
      setRsvpMsg('Đã nén WebP và tải ảnh lên album thành công!');
    } finally {
      setUploadingPhoto(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {[
          { id: 'feed', label: 'Bảng tin CLB', icon: Newspaper },
          { id: 'chat', label: 'Chat nhóm (Realtime)', icon: MessageSquare },
          { id: 'activities', label: 'Sinh hoạt & RSVP', icon: CalendarCheck },
          { id: 'memories', label: 'Bảo tàng Kỷ niệm', icon: ImageIcon },
        ].map((t) => (
          <Button
            key={t.id}
            type="button"
            size="sm"
            variant={subTab === t.id ? 'default' : 'outline'}
            onClick={() => setSubTab(t.id as typeof subTab)}
          >
            <t.icon className="w-4 h-4" />
            {t.label}
          </Button>
        ))}
      </div>

      {subTab === 'feed' && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Bảng tin CLB</CardTitle>
            <CardDescription>Thông báo nội bộ, kết quả giải đấu và chia sẻ cộng đồng.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <form onSubmit={handleCreatePost} className="flex gap-2">
              <Input
                placeholder="Chia sẻ tin tức hoặc thông báo với CLB..."
                value={postContent}
                onChange={(e) => setPostContent(e.target.value)}
              />
              <Button type="submit" disabled={posting}>
                {posting && <Loader2 className="w-4 h-4 animate-spin" />}
                Đăng bài
              </Button>
            </form>
            <div className="space-y-2">
              {posts.length === 0 ? (
                <p className="text-sm text-gray-500">Chưa có bài viết nào.</p>
              ) : (
                posts.map((p) => (
                  <div key={p.id} className="p-3 rounded-xl border bg-white space-y-1">
                    <div className="flex items-center gap-2">
                      <Badge variant="info">{p.post_type}</Badge>
                      {p.is_pinned && <Badge variant="warning">Ghim</Badge>}
                    </div>
                    <p className="text-sm text-gray-900 whitespace-pre-wrap">{p.content}</p>
                  </div>
                ))
              )}
            </div>
          </CardContent>
        </Card>
      )}

      {subTab === 'chat' && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Chat nhóm theo kênh</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex flex-wrap gap-1.5">
              {channels.map((ch) => (
                <button
                  key={ch.id}
                  type="button"
                  onClick={() => setActiveChannelId(ch.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium border ${
                    activeChannelId === ch.id
                      ? 'bg-green-600 text-white border-green-600'
                      : 'bg-gray-50 text-gray-700 border-gray-200'
                  }`}
                >
                  # {ch.name}
                </button>
              ))}
            </div>
            <div className="h-64 overflow-y-auto border rounded-xl p-3 bg-gray-50 space-y-2">
              {messages.length === 0 ? (
                <p className="text-xs text-gray-500">Chưa có tin nhắn trong kênh này.</p>
              ) : (
                messages.map((m) => (
                  <div key={m.id} className="p-2 rounded-lg bg-white border text-sm">
                    {m.content}
                  </div>
                ))
              )}
            </div>
            <form onSubmit={handleSendChat} className="flex gap-2">
              <Input
                placeholder="Nhập tin nhắn..."
                value={chatText}
                onChange={(e) => setChatText(e.target.value)}
              />
              <Button type="submit" disabled={sendingChat || !activeChannelId}>
                <Send className="w-4 h-4" />
                Gửi
              </Button>
            </form>
          </CardContent>
        </Card>
      )}

      {subTab === 'activities' && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Lịch sinh hoạt CLB</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {isAdmin && (
              <form onSubmit={handleCreateActivity} className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <Input placeholder="Tên buổi giao lưu / tập luyện" value={actTitle} onChange={(e) => setActTitle(e.target.value)} required />
                <Input placeholder="Địa điểm sân" value={actVenue} onChange={(e) => setActVenue(e.target.value)} />
                <Button type="submit">Tạo lịch sinh hoạt</Button>
              </form>
            )}
            <div className="space-y-2">
              {rsvpMsg && (
                <div className="p-2.5 rounded-lg bg-green-50 border border-green-200 text-green-800 text-xs">
                  {rsvpMsg}
                </div>
              )}
              {activities.length === 0 ? (
                <p className="text-sm text-gray-500">Chưa có lịch sinh hoạt nào.</p>
              ) : (
                activities.map((a) => (
                  <div key={a.id} className="p-3 rounded-xl border bg-white flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="font-semibold text-sm">{a.title}</div>
                      <div className="text-xs text-gray-500">{a.venue_name || 'Sân CLB'}</div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Button type="button" size="sm" onClick={() => handleRsvp(a.id, 'going')}>
                        <Check className="w-3.5 h-3.5" />
                        Tham gia
                      </Button>
                      <Button type="button" size="sm" variant="outline" onClick={() => handleRsvp(a.id, 'waitlist')}>
                        Dự bị
                      </Button>
                      <Button type="button" size="sm" variant="ghost" onClick={() => handleRsvp(a.id, 'declined')}>
                        Bận
                      </Button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </CardContent>
        </Card>
      )}

      {subTab === 'memories' && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Bảo tàng Kỷ niệm &amp; Album ảnh</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {isAdmin && (
              <form onSubmit={handleCreateAlbum} className="flex gap-2">
                <Input placeholder="Tên album kỷ niệm mới..." value={albumTitle} onChange={(e) => setAlbumTitle(e.target.value)} required />
                <Button type="submit">Tạo Album</Button>
              </form>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {albums.length === 0 ? (
                <p className="text-sm text-gray-500">Chưa có album kỷ niệm nào.</p>
              ) : (
                albums.map((al) => (
                  <div key={al.id} className="p-3 rounded-xl border bg-white space-y-2">
                    <div className="font-semibold text-sm">{al.title}</div>
                    <div className="text-xs text-gray-500">Mùa {al.season_label || '2026'}</div>
                    <label className="inline-flex items-center gap-1.5 text-xs font-medium text-green-700 cursor-pointer hover:underline">
                      <Upload className="w-3.5 h-3.5" />
                      {uploadingPhoto ? 'Đang nén WebP & tải lên...' : 'Tải ảnh (nén WebP → club-media)'}
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        disabled={uploadingPhoto}
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) void handleUploadMemoryPhoto(al.id, f);
                        }}
                      />
                    </label>
                  </div>
                ))
              )}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
