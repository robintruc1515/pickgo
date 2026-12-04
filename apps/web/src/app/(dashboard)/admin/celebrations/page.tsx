import Link from 'next/link';
import { redirect } from 'next/navigation';
import { createClient, getServerUser } from '@/lib/supabase/server';
import { Card, CardContent } from '@/components/ui/card';
import { CelebrationAdminPanel } from '@/components/celebration/CelebrationAdminPanel';

export default async function CelebrationAdminPage() {
  const user = await getServerUser();
  if (!user) redirect('/login');

  const supabase = await createClient();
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

  if (!isAdmin) {
    return (
      <Card>
        <CardContent className="p-6 space-y-2">
          <h2 className="font-bold text-gray-900">Không có quyền Super Admin</h2>
          <p className="text-sm text-gray-500">Trang này chỉ dành cho Super Admin hệ thống PickGo.</p>
          <Link href="/dashboard" className="text-sm text-[#0F3D2E] hover:underline inline-block">
            ← Quay lại
          </Link>
        </CardContent>
      </Card>
    );
  }

  return <CelebrationAdminPanel currentUserId={user.id} />;
}
