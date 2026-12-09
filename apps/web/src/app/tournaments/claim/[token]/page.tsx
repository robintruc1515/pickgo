import { redirect } from 'next/navigation';

export default async function TournamentClaimAliasPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  redirect(`/claim-player/${encodeURIComponent(token)}`);
}
