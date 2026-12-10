import { CaptainClubBattleLineupForm } from '@/components/tournaments/captain-club-battle-lineup-form';

export const dynamic = 'force-dynamic';

export default async function CaptainClubBattleLineupPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;

  return (
    <div className="min-h-[100dvh] bg-[#F8F9FA] text-[#0F172A]">
      <main className="max-w-xl mx-auto px-3 sm:px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-6">
        <CaptainClubBattleLineupForm token={token} />
      </main>
    </div>
  );
}
