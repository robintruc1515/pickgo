'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Bell,
  BarChart3,
  Loader2,
  Pin,
  Send,
  ExternalLink,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { useRealtimeResync } from '@/hooks/use-realtime-resync';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { MentionTextarea, renderMentionText } from '@/components/social/mention-textarea';
import { PollCreatorModal } from '@/components/social/poll-creator-modal';
import { PollCard } from '@/components/social/poll-card';

interface MemberProfile {
  user_id: string;
  display_name: string | null;
  full_name: string | null;
  avatar_url: string | null;
  role: string;
}

interface PostRow {
  id: string;
  author_user_id: string;
  post_type: string;
  title: string | null;
  content: string;
  is_pinned: boolean;
  created_at: string;
  metadata: Record<string, unknown> | null;
}

interface MentionRow {
  id: string;
  source_id: string;
  is_mention_all: boolean;
  is_read: boolean;
  created_at: string;
}

export function ZaloFeedPanel({
  clubId,
  isStaff,
  showFullPageLink = false,
}: {
  clubId: string;
  isStaff: boolean;
  showFullPageLink?: boolean;
}) {
  const supabase = createClient();
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [members, setMembers] = useState<MemberProfile[]>([]);
  const [posts, setPosts] = useState<PostRow[]>([]);
  const [pollByPostId, setPollByPostId] = useState<Record<string, string>>({});
  const [unreadMentions, setUnreadMentions] = useState<MentionRow[]>([]);
  const [postContent, setPostContent] = useState('');
  const [mentionedIds, setMentionedIds] = useState<string[]>([]);
  const [mentionAll, setMentionAll] = useState(false);
  const [posting, setPosting] = useState(false);
  const [showPollModal, setShowPollModal] = useState(false);
  const [loading, setLoading] = useState(true);

  const loadFeed = useCallback(async () => {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (user) setCurrentUserId(user.id);

    const [{ data: memberRows }, { data: postRows }, { data: pollRows }] = await Promise.all([
      supabase
        .from('v_club_member_profiles')
        .select('user_id, display_name, full_name, avatar_url, role')
        .eq('club_id', clubId),
      supabase
        .from('club_posts')
        .select('id, author_user_id, post_type, title, content, is_pinned, created_at, metadata')
        .eq('club_id', clubId)
        .is('deleted_at', null)
        .order('is_pinned', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(40),
      supabase
        .from('club_polls')
        .select('id, post_id')
        .eq('club_id', clubId)
        .not('post_id', 'is', null),
    ]);

    setMembers((memberRows ?? []) as MemberProfile[]);
    setPosts((postRows ?? []) as PostRow[]);

    const pMap: Record<string, string> = {};
    for (const pr of pollRows ?? []) {
      if (pr.post_id) pMap[pr.post_id] = pr.id;
    }
    setPollByPostId(pMap);

    if (user) {
      const { data: mRows } = await supabase
        .from('club_mentions')
        .select('id, source_id, is_mention_all, is_read, created_at')
        .eq('club_id', clubId)
        .eq('source_type', 'post')
        .eq('is_read', false)
        .or(`mentioned_user_id.eq.${user.id},is_mention_all.eq.true`)
        .order('created_at', { ascending: false });
      setUnreadMentions((mRows ?? []) as MentionRow[]);
    }

    setLoading(false);
  }, [clubId, supabase]);

  useEffect(() => {
    void loadFeed();
  }, [loadFeed]);

  useRealtimeResync(`zalo-feed-${clubId}`, loadFeed, [
    { event: '*', table: 'club_posts', filter: `club_id=eq.${clubId}` },
    { event: '*', table: 'club_mentions', filter: `club_id=eq.${clubId}` },
  ]);

  const memberById = new Map(members.map((m) => [m.user_id, m]));

  const handleCreatePost = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!postContent.trim() || !currentUserId) return;
    setPosting(true);
    try {
      const { data: inserted, error } = await supabase
        .from('club_posts')
        .insert({
          club_id: clubId,
          author_user_id: currentUserId,
          post_type: 'announcement',
          content: postContent.trim(),
        })
        .select('id')
        .single();

      if (!error && inserted) {
        const mentionInserts: Array<{
          club_id: string;
          source_type: string;
          source_id: string;
          mentioned_user_id: string | null;
          is_mention_all: boolean;
          created_by: string;
        }> = [];
        if (mentionAll && isStaff) {
          mentionInserts.push({
            club_id: clubId,
            source_type: 'post',
            source_id: inserted.id,
            mentioned_user_id: null,
            is_mention_all: true,
            created_by: currentUserId,
          });
        }
        for (const uid of mentionedIds) {
          mentionInserts.push({
            club_id: clubId,
            source_type: 'post',
            source_id: inserted.id,
            mentioned_user_id: uid,
            is_mention_all: false,
            created_by: currentUserId,
          });
        }
        if (mentionInserts.length > 0) {
          await supabase.from('club_mentions').insert(mentionInserts);
        }
      }

      setPostContent('');
      setMentionedIds([]);
      setMentionAll(false);
      await loadFeed();
    } finally {
      setPosting(false);
    }
  };

  const handlePollCreated = async (pollId: string, question: string) => {
    if (!currentUserId) return;
    const { data: newPost } = await supabase
      .from('club_posts')
      .insert({
        club_id: clubId,
        author_user_id: currentUserId,
        post_type: 'poll',
        content: `📊 Bình chọn: ${question}`,
        metadata: { poll_id: pollId },
      })
      .select('id')
      .single();

    if (newPost) {
      await supabase.from('club_polls').update({ post_id: newPost.id }).eq('id', pollId);
    }
    await loadFeed();
  };

  const handleTogglePin = async (post: PostRow) => {
    if (!isStaff) return;
    await supabase
      .from('club_posts')
      .update({ is_pinned: !post.is_pinned })
      .eq('id', post.id);
    await loadFeed();
  };

  const handleMarkMentionsRead = async () => {
    if (unreadMentions.length === 0) return;
    const ids = unreadMentions.map((m) => m.id);
    await supabase.from('club_mentions').update({ is_read: true }).in('id', ids);
    setUnreadMentions([]);
  };

  const unreadPostIds = new Set(unreadMentions.map((m) => m.source_id));

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="text-base">Bảng tin CLB</CardTitle>
            <CardDescription>
              Thông báo nội bộ, bình chọn ý kiến và nhắc tên thành viên (@).
            </CardDescription>
          </div>
          <div className="flex items-center gap-2">
            {unreadMentions.length > 0 && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="min-h-[40px] border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100"
                onClick={handleMarkMentionsRead}
              >
                <Bell className="w-4 h-4" />
                Nhắc đến bạn ({unreadMentions.length})
              </Button>
            )}
            {showFullPageLink && (
              <Link href={`/clubs/${clubId}/feed`}>
                <Button type="button" variant="outline" size="sm" className="min-h-[40px]">
                  <ExternalLink className="w-4 h-4" />
                  Mở toàn màn hình
                </Button>
              </Link>
            )}
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        <form onSubmit={handleCreatePost} className="space-y-2 rounded-2xl border bg-gray-50/70 p-3">
          <MentionTextarea
            value={postContent}
            onChange={setPostContent}
            members={members.map((m) => ({
              user_id: m.user_id,
              display_name: m.display_name || m.full_name || 'Thành viên',
              avatar_url: m.avatar_url,
              role: m.role,
            }))}
            isStaff={isStaff}
            placeholder="Chia sẻ tin tức, lịch giao lưu... Gõ @ để nhắc tên"
            rows={3}
            onMentionsChange={(sel) => {
              setMentionedIds(sel.mentionedUserIds);
              setMentionAll(sel.isMentionAll);
            }}
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button
              type="button"
              variant="outline"
              className="min-h-[48px]"
              onClick={() => setShowPollModal(true)}
            >
              <BarChart3 className="w-4 h-4 text-green-600" />
              Tạo bình chọn
            </Button>
            <Button type="submit" disabled={posting || !postContent.trim()} className="min-h-[48px] px-5">
              {posting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              Đăng bài
            </Button>
          </div>
        </form>

        {loading ? (
          <div className="flex items-center justify-center py-8 text-gray-500 gap-2 text-sm">
            <Loader2 className="w-4 h-4 animate-spin" />
            Đang tải bảng tin...
          </div>
        ) : posts.length === 0 ? (
          <p className="text-sm text-gray-500 text-center py-6">Chưa có bài viết nào.</p>
        ) : (
          <div className="space-y-3">
            {posts.map((p) => {
              const author = memberById.get(p.author_user_id);
              const authorName = author?.display_name || author?.full_name || 'Thành viên CLB';
              const pollId =
                pollByPostId[p.id] ||
                (p.metadata && typeof p.metadata.poll_id === 'string' ? p.metadata.poll_id : null);
              const isMentionedHere = unreadPostIds.has(p.id);

              return (
                <div
                  key={p.id}
                  className={`p-3.5 rounded-2xl border bg-white space-y-2.5 ${
                    isMentionedHere ? 'ring-2 ring-amber-400 border-amber-300' : ''
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Link
                        href={`/clubs/${clubId}/members/${p.author_user_id}`}
                        className="w-9 h-9 rounded-full bg-green-100 text-green-700 font-semibold flex items-center justify-center shrink-0 overflow-hidden"
                      >
                        {author?.avatar_url ? (
                          <img src={author.avatar_url} alt="" className="w-9 h-9 object-cover" />
                        ) : (
                          authorName.charAt(0).toUpperCase()
                        )}
                      </Link>
                      <div className="min-w-0">
                        <Link
                          href={`/clubs/${clubId}/members/${p.author_user_id}`}
                          className="text-sm font-semibold text-gray-900 hover:underline block truncate"
                        >
                          {authorName}
                        </Link>
                        <p className="text-[11px] text-gray-400">
                          {new Date(p.created_at).toLocaleString('vi-VN')}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {isMentionedHere && <Badge variant="warning">Nhắc đến bạn</Badge>}
                      {p.is_pinned && <Badge variant="warning">Đã ghim</Badge>}
                      {isStaff && (
                        <button
                          type="button"
                          onClick={() => handleTogglePin(p)}
                          className="min-h-[36px] min-w-[36px] rounded-lg hover:bg-gray-100 flex items-center justify-center text-gray-500"
                          title={p.is_pinned ? 'Bỏ ghim' : 'Ghim bài viết'}
                        >
                          <Pin className={`w-4 h-4 ${p.is_pinned ? 'text-amber-600' : ''}`} />
                        </button>
                      )}
                    </div>
                  </div>

                  <p className="text-sm text-gray-900 whitespace-pre-wrap leading-relaxed">
                    {renderMentionText(p.content)}
                  </p>

                  {pollId && <PollCard pollId={pollId} currentUserId={currentUserId} isStaff={isStaff} />}
                </div>
              );
            })}
          </div>
        )}
      </CardContent>

      <PollCreatorModal
        open={showPollModal}
        clubId={clubId}
        onClose={() => setShowPollModal(false)}
        onCreated={handlePollCreated}
      />
    </Card>
  );
}
