'use client';

import dynamic from 'next/dynamic';
import { Loader2 } from 'lucide-react';
import type { VenueHostClubWorkspaceProps } from './VenueHostClubWorkspace';

const LazyVenueHostClubWorkspace = dynamic(
  () => import('./VenueHostClubWorkspace').then((m) => m.VenueHostClubWorkspace),
  {
    ssr: false,
    loading: () => (
      <div className="mx-3 mt-3 md:mx-0 rounded-3xl border border-slate-200 bg-white p-10 text-center space-y-2">
        <Loader2 className="h-6 w-6 animate-spin mx-auto text-[#0F3D2E]" />
        <p className="text-xs font-bold text-slate-500">Đang mở không gian vận hành Cụm Sân...</p>
      </div>
    ),
  },
);

export function VenueHostClubShell(props: VenueHostClubWorkspaceProps) {
  return <LazyVenueHostClubWorkspace {...props} />;
}
