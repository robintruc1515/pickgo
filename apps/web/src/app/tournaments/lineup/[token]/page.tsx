import { CaptainClubBattleLineupForm } from '@/components/tournaments/captain-club-battle-lineup-form';
import { StandalonePageHeader } from '@/components/layout/standalone-page-header';

export const dynamic = 'force-dynamic';

export default async function CaptainClubBattleLineupPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;

  return (
    <div className="min-h-[100dvh] bg-[#F8F9FA] text-[#0F172A] flex flex-col">
      <StandalonePageHeader title="Xếp đội hình thi đấu" fallbackHref="/tournaments" />
      <main className="max-w-xl w-full mx-auto px-3 sm:px-4 pt-4 pb-8 flex-1">
        <CaptainClubBattleLineupForm token={token} />
      </main>
    </div>
  );
}
