import Link from 'next/link';
import { ShieldAlert, ArrowLeft } from 'lucide-react';
import { createClient } from '@/lib/supabase/server';
import { getCachedUserContext } from '@/lib/supabase/server-cache';
import {
  PlatformAdminConsole,
  type AdminClubsPage,
  type AdminGhostsPage,
  type AdminMembersPage,
  type AdminTournamentsPage,
  type PlatformOverviewData,
} from '@/components/admin/platform-admin-console';
import type { DuplicatePhoneGroupsPayload } from '@/components/admin/duplicate-phone-merge-panel';

export const dynamic = 'force-dynamic';

export default async function PlatformSuperAdminPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; id?: string }>;
}) {
  const [supabase, ctx, sp] = await Promise.all([
    createClient(),
    getCachedUserContext(),
    searchParams,
  ]);

  if (!ctx) {
    return null;
  }

  const callRpc = (fn: string, args?: Record<string, unknown>) =>
    (
      supabase as unknown as {
        rpc: (
          name: string,
          params?: Record<string, unknown>,
        ) => Promise<{ data: unknown; error: { message: string } | null }>;
      }
    ).rpc(fn, args);

  const { data: isAdmin, error: adminCheckError } = await callRpc('is_platform_admin');

  if (adminCheckError || !isAdmin) {
    return (
      <div className="mx-auto max-w-lg py-10">
        <div className="rounded-3xl bg-white border border-slate-200/80 p-6 sm:p-8 text-center shadow-sm space-y-4">
          <div className="mx-auto w-14 h-14 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center border border-rose-100">
            <ShieldAlert className="w-7 h-7" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-lg font-extrabold text-slate-900">
              Không có quyền Super Admin
            </h1>
            <p className="text-sm text-slate-500">
              Phân khu <span className="font-semibold text-slate-700">/admin</span> chỉ dành riêng cho Quản trị viên Toàn Hệ Thống PickGo.
            </p>
          </div>
          <Link
            href="/dashboard"
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#0F3D2E] px-5 text-sm font-bold text-white hover:bg-[#165B43] transition"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Quay lại Bảng điều khiển</span>
          </Link>
        </div>
      </div>
    );
  }

  const [overviewRes, membersRes, clubsRes, ghostsRes, dupPhonesRes, toursRes, feedbackCountRes] = await Promise.all([
    callRpc('admin_get_platform_overview'),
    callRpc('admin_list_members', {
      p_search: null,
      p_status: 'all',
      p_limit: 25,
      p_offset: 0,
    }),
    callRpc('admin_list_clubs', {
      p_search: null,
      p_plan: 'all',
      p_limit: 25,
      p_offset: 0,
    }),
    callRpc('admin_list_all_ghost_players', {
      p_scope: 'all',
      p_search: null,
      p_limit: 25,
      p_offset: 0,
      p_club_id: null,
    }),
    callRpc('admin_list_duplicate_phone_profiles'),
    callRpc('admin_list_tournaments_for_cleanup', {
      p_filter: 'all',
      p_search: null,
      p_limit: 25,
      p_offset: 0,
    }),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (supabase as any)
      .from('app_feedback')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'new'),
  ]);

  const fallbackOverview: PlatformOverviewData = {
    totals: {
      total_users: 0,
      new_users_7d: 0,
      active_users_7d: 0,
      suspended_users: 0,
      platform_admins: 0,
      total_clubs: 0,
      pro_clubs: 0,
      total_tournaments: 0,
      active_tournaments: 0,
      completed_tournaments: 0,
      total_matches: 0,
      completed_matches: 0,
      total_players: 0,
      ghost_players: 0,
      total_posts: 0,
      total_messages: 0,
    },
    growth_7d: [],
    recent_audit_logs: [],
  };

  const initialOverview = (overviewRes.data as PlatformOverviewData | null) ?? fallbackOverview;
  const initialMembers = (membersRes.data as AdminMembersPage | null) ?? {
    items: [],
    total: 0,
    limit: 25,
    offset: 0,
  };
  const initialClubs = (clubsRes.data as AdminClubsPage | null) ?? {
    items: [],
    total: 0,
    limit: 25,
    offset: 0,
  };
  const initialGhosts = (ghostsRes.data as AdminGhostsPage | null) ?? {
    items: [],
    total: 0,
    limit: 25,
    offset: 0,
    counts: { all: 0, standalone: 0, club: 0 },
  };
  const initialDuplicatePhones = (dupPhonesRes.data as DuplicatePhoneGroupsPayload | null) ?? {
    groups: [],
    total_groups: 0,
  };
  const initialTournaments = (toursRes.data as AdminTournamentsPage | null) ?? {
    items: [],
    total: 0,
    limit: 25,
    offset: 0,
    counts: { all: 0, junk: 0, archived: 0, independent: 0, club: 0 },
  };
  const rawTab = sp.tab;
  const initialTab =
    rawTab === 'members' ||
    rawTab === 'clubs' ||
    rawTab === 'tournaments' ||
    rawTab === 'plans' ||
    rawTab === 'entitlements' ||
    rawTab === 'ghosts' ||
    rawTab === 'news' ||
    rawTab === 'rankings' ||
    rawTab === 'feedback' ||
    rawTab === 'overview'
      ? rawTab === 'entitlements'
        ? 'plans'
        : rawTab
      : 'overview';

  const initialNewFeedbackCount = Number(feedbackCountRes?.count ?? 0);
  const initialFeedbackId = typeof sp.id === 'string' && sp.id.trim() ? sp.id.trim() : null;

  return (
    <PlatformAdminConsole
      initialOverview={initialOverview}
      initialMembers={initialMembers}
      initialClubs={initialClubs}
      initialGhosts={initialGhosts}
      initialTournaments={initialTournaments}
      initialDuplicatePhones={initialDuplicatePhones}
      initialTab={initialTab}
      initialNewFeedbackCount={initialNewFeedbackCount}
      initialFeedbackId={initialFeedbackId}
      currentUserId={ctx.user.id}
      initialClubBypassEnabled={ctx.superAdminClubBypassEnabled}
    />
  );
}
