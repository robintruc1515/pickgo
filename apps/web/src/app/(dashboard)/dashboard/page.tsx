import { redirect } from 'next/navigation';
import { getCachedUserContext } from '@/lib/supabase/server-cache';

export default async function DashboardRedirectPage() {
  const ctx = await getCachedUserContext();
  if (!ctx) {
    redirect('/login?reauth=1');
  }
  if (ctx.profile && !ctx.profile.onboarding_completed_at) {
    redirect('/onboarding/profile');
  }
  redirect('/clubs');
}
