'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import {
  ActiveClubProvider,
  useActiveClub,
  type ActiveClubSummary,
} from '@/components/clubs/active-club-context';

function RedirectorInner() {
  const router = useRouter();
  const { isHydrated, resolveDefaultChatClubId } = useActiveClub();

  useEffect(() => {
    if (!isHydrated) return;
    const targetId = resolveDefaultChatClubId();
    if (targetId) {
      router.replace(`/clubs/${targetId}/chat`);
    }
  }, [isHydrated, resolveDefaultChatClubId, router]);

  return (
    <div className="flex min-h-[50vh] items-center justify-center gap-2 text-sm text-slate-600">
      <Loader2 className="h-5 w-5 animate-spin text-[#0F3D2E]" />
      <span>Đang mở phòng chat CLB...</span>
    </div>
  );
}

export function ChatClubRedirector({ clubs }: { clubs: ActiveClubSummary[] }) {
  return (
    <ActiveClubProvider clubs={clubs}>
      <RedirectorInner />
    </ActiveClubProvider>
  );
}
