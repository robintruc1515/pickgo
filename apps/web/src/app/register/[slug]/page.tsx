import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { RegistrationForm } from '@/components/register/registration-form';
import { InAppBrowserGuard } from '@/components/pwa/in-app-browser-guard';
import { PwaInstallGuide } from '@/components/pwa/pwa-install-guide';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const supabase = await createClient();
  const { data: t } = await supabase
    .from('tournaments')
    .select('name, location, clubs!tournaments_club_id_fkey(name)')
    .eq('slug', slug)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  const title = t?.name ? `Đăng ký: ${t.name}` : 'Đăng ký giải đấu Pickleball';
  const club = (t?.clubs as unknown as { name: string } | null)?.name ?? 'PickGo';
  const ogUrl = `/api/og?title=${encodeURIComponent(title)}&club=${encodeURIComponent(club)}&subtitle=${encodeURIComponent(t?.location || 'Đăng ký thi đấu trực tuyến')}`;

  return {
    title,
    openGraph: {
      title,
      description: `Đăng ký tham gia ${t?.name ?? 'giải Pickleball'} tại ${club}`,
      images: [{ url: ogUrl, width: 1200, height: 630 }],
    },
  };
}

export default async function PublicRegisterPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const supabase = await createClient();

  const { data: tournament } = await supabase
    .from('tournaments')
    .select('id, name, slug, status, start_date, end_date, location, clubs!tournaments_club_id_fkey(name)')
    .eq('slug', slug)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!tournament) {
    notFound();
  }

  const { data: categories } = await supabase
    .from('categories')
    .select('id, name, type, format, draw_rules')
    .eq('tournament_id', tournament.id)
    .order('created_at', { ascending: true });

  const clubName =
    (tournament.clubs as unknown as { name: string } | null)?.name ?? 'CLB';

  return (
    <>
      <InAppBrowserGuard />
      <RegistrationForm
        tournament={{
          id: tournament.id,
          name: tournament.name,
          slug: tournament.slug,
          status: tournament.status,
          startDate: tournament.start_date,
          endDate: tournament.end_date,
          location: tournament.location,
          clubName,
        }}
        categories={categories ?? []}
      />
      <PwaInstallGuide />
    </>
  );
}
