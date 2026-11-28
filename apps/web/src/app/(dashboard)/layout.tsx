import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { Sidebar } from '@/components/layout/sidebar';

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect('/login');
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('name, avatar_url')
    .eq('id', user.id)
    .single();

  const { data: memberships } = await supabase
    .from('club_members')
    .select('role, clubs(id, name, slug)')
    .eq('user_id', user.id)
    .order('joined_at', { ascending: true });

  const clubs = (memberships ?? [])
    .map((m) => {
      const club = m.clubs as unknown as { id: string; name: string; slug: string } | null;
      if (!club) return null;
      return {
        id: club.id,
        name: club.name,
        slug: club.slug,
        role: m.role,
      };
    })
    .filter((c): c is NonNullable<typeof c> => c !== null);

  const userName =
    profile?.name ||
    (user.user_metadata?.full_name as string | undefined) ||
    user.email ||
    'Người dùng';

  return (
    <div className="flex min-h-screen bg-gray-50">
      <Sidebar
        userName={userName}
        userAvatar={profile?.avatar_url ?? null}
        clubs={clubs}
      />
      <main className="flex-1 min-w-0 p-4 pt-16 lg:pt-8 lg:p-8">
        <div className="mx-auto max-w-6xl">{children}</div>
      </main>
    </div>
  );
}
