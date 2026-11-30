import { redirect } from 'next/navigation';

export default async function ClubMemberProfileRedirectPage({
  params,
}: {
  params: Promise<{ clubId: string; userId: string }>;
}) {
  const { userId } = await params;
  redirect(`/members/${userId}`);
}
