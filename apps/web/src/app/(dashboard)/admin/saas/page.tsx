import Link from 'next/link';
import { createClient } from '@/lib/supabase/server';
import { SaasAdminClient } from '@/components/admin/saas-admin-client';
import { Card, CardContent } from '@/components/ui/card';

export default async function SuperAdminSaasPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const callRpc = (fn: string, args?: Record<string, unknown>) =>
    (
      supabase as unknown as {
        rpc: (
          name: string,
          params?: Record<string, unknown>,
        ) => Promise<{ data: unknown; error: { message: string } | null }>;
      }
    ).rpc(fn, args);

  let isAdmin = false;
  if (user) {
    const { data: rpcAdmin, error: rpcErr } = await callRpc('is_platform_admin');
    if (!rpcErr && typeof rpcAdmin === 'boolean') {
      isAdmin = rpcAdmin;
    } else {
      const { data: sa } = await supabase
        .from('super_admins')
        .select('user_id')
        .eq('user_id', user.id)
        .maybeSingle();
      isAdmin = Boolean(sa);
    }
  }

  if (!isAdmin) {
    return (
      <Card>
        <CardContent className="p-6 space-y-2">
          <h2 className="font-bold text-gray-900">Không có quyền Super Admin</h2>
          <p className="text-sm text-gray-500">
            Trang này chỉ dành cho Super Admin hệ thống PickGo.
          </p>
          <Link href="/dashboard" className="text-sm text-green-600 hover:underline inline-block">
            ← Quay lại Dashboard
          </Link>
        </CardContent>
      </Card>
    );
  }

  const [{ data: clubs }, { data: ents }, { data: tours }, { data: passes }] = await Promise.all([
    supabase
      .from('clubs')
      .select('id, name, slug')
      .is('deleted_at', null)
      .neq('status', 'archived')
      .order('created_at', { ascending: false }),
    (
      supabase as unknown as {
        from: (table: string) => {
          select: (cols: string) => Promise<{
            data: Array<{
              club_id: string;
              plan_code: string | null;
              status: string | null;
              is_trial: boolean | null;
              expires_at: string | null;
            }> | null;
          }>;
        };
      }
    )
      .from('club_entitlements')
      .select('club_id, plan_code, status, is_trial, expires_at'),
    supabase
      .from('tournaments')
      .select('id, name, club_id, clubs!tournaments_club_id_fkey(name)')
      .order('created_at', { ascending: false }),
    supabase.from('tournament_passes').select('tournament_id, is_active'),
  ]);

  const nowMs = Date.now();
  const entMap = new Map((ents ?? []).map((e) => [e.club_id, e]));
  const passSet = new Set((passes ?? []).filter((p) => p.is_active).map((p) => p.tournament_id));

  const clubItems = (clubs ?? []).map((c) => {
    const ent = entMap.get(c.id);
    const rawPlan = (ent?.plan_code ?? 'free').trim().toLowerCase();
    const planCode = rawPlan === 'club_pro' ? 'pro' : rawPlan;
    const status = (ent?.status ?? 'active').trim().toLowerCase();
    const isTrial = Boolean(ent?.is_trial);
    const expiresAt = ent?.expires_at ?? null;
    const isExpired =
      planCode !== 'free' &&
      (status === 'expired' ||
        status === 'suspended' ||
        (expiresAt !== null && new Date(expiresAt).getTime() <= nowMs));
    const trialExpired = isTrial && isExpired;
    const effectivePlan = status === 'suspended' || isExpired ? 'free' : planCode;
    return {
      id: c.id,
      name: c.name,
      slug: c.slug,
      plan: (effectivePlan === 'pro' || effectivePlan === 'enterprise' ? 'club_pro' : 'free') as
        | 'free'
        | 'club_pro',
      plan_code: planCode,
      effective_plan: effectivePlan,
      is_expired: isExpired,
      is_trial: isTrial,
      trial_expired: trialExpired,
      expires_at: expiresAt,
      status,
    };
  });

  const tourItems = (tours ?? []).map((t) => ({
    id: t.id,
    name: t.name,
    club_id: t.club_id,
    club_name: (t.clubs as unknown as { name: string } | null)?.name ?? 'CLB',
    has_pass: passSet.has(t.id),
  }));

  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <Link
          href="/admin/celebrations"
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#0F3D2E] px-4 text-xs font-bold text-white hover:bg-[#165B43]"
        >
          ✨ Trung tâm Hiệu ứng Vinh danh
        </Link>
      </div>
      <SaasAdminClient clubs={clubItems} tournaments={tourItems} />
    </div>
  );
}
