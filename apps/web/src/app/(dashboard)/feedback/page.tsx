import { redirect } from 'next/navigation';
import { createClient, getServerUser } from '@/lib/supabase/server';
import { FeedbackHubClient } from '@/components/feedback/FeedbackHubClient';
import type { AppFeedbackItem } from '@/lib/feedback/feedback-types';

export const dynamic = 'force-dynamic';

export default async function FeedbackPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; tab?: string }>;
}) {
  const user = await getServerUser();
  if (!user) {
    redirect('/login?next=/feedback');
  }

  const sp = await searchParams;
  const fromPath = typeof sp.from === 'string' && sp.from.startsWith('/') ? sp.from : null;
  const initialTab = sp.tab === 'mine' ? 'mine' : 'community';

  const supabase = await createClient();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = supabase as any;

  const [communityRes, mineRes, upvotesRes, primaryClubRes] = await Promise.all([
    db
      .from('app_feedback')
      .select(
        'id, user_id, club_id, type, category, title, description, screenshots, device_context, status, priority, is_public_roadmap, upvote_count, admin_reply, admin_replied_by, admin_replied_at, created_at, updated_at, author:profiles!app_feedback_user_id_fkey(display_name, full_name, avatar_url)',
      )
      .eq('type', 'feature')
      .eq('is_public_roadmap', true)
      .order('upvote_count', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(50),
    db
      .from('app_feedback')
      .select(
        'id, user_id, club_id, type, category, title, description, screenshots, device_context, status, priority, is_public_roadmap, upvote_count, admin_reply, admin_replied_by, admin_replied_at, created_at, updated_at',
      )
      .eq('user_id', user.id)
      .order('created_at', { ascending: false })
      .limit(50),
    db
      .from('app_feedback_upvotes')
      .select('feedback_id')
      .eq('user_id', user.id),
    supabase
      .from('club_members')
      .select('club_id')
      .eq('user_id', user.id)
      .eq('status', 'active')
      .order('joined_at', { ascending: true })
      .limit(1)
      .maybeSingle(),
  ]);

  const upvotedSet = new Set<string>(
    ((upvotesRes.data ?? []) as Array<{ feedback_id: string }>).map((u) => u.feedback_id),
  );

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const normalizeItem = (row: any): AppFeedbackItem => ({
    id: row.id,
    user_id: row.user_id,
    club_id: row.club_id ?? null,
    type: row.type,
    category: row.category,
    title: row.title,
    description: row.description,
    screenshots: Array.isArray(row.screenshots) ? row.screenshots : [],
    device_context:
      row.device_context && typeof row.device_context === 'object' ? row.device_context : {},
    status: row.status,
    priority: row.priority,
    is_public_roadmap: Boolean(row.is_public_roadmap),
    upvote_count: Number(row.upvote_count ?? 0),
    admin_reply: row.admin_reply ?? null,
    admin_replied_by: row.admin_replied_by ?? null,
    admin_replied_at: row.admin_replied_at ?? null,
    created_at: row.created_at,
    updated_at: row.updated_at,
    author_name: row.author?.display_name || row.author?.full_name || null,
    author_avatar_url: row.author?.avatar_url ?? null,
    viewer_upvoted: upvotedSet.has(row.id),
  });

  const initialCommunityItems = ((communityRes.data ?? []) as unknown[]).map(normalizeItem);
  const initialMyItems = ((mineRes.data ?? []) as unknown[]).map(normalizeItem);

  return (
    <FeedbackHubClient
      userId={user.id}
      defaultClubId={primaryClubRes.data?.club_id ?? null}
      fromPath={fromPath}
      initialTab={initialTab}
      initialCommunityItems={initialCommunityItems}
      initialMyItems={initialMyItems}
    />
  );
}
