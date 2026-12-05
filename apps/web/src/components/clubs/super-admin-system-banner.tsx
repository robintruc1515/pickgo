'use client';

import Link from 'next/link';
import { ArrowLeft, Shield } from 'lucide-react';
import { SUPER_ADMIN_SYSTEM_MODE_BADGE } from '@/lib/clubs/club-access';
import { SuperAdminClubBypassToggle } from './super-admin-club-bypass-toggle';

export function SuperAdminSystemBanner({
  clubId,
  clubName,
  bypassEnabled = true,
}: {
  clubId: string;
  clubName?: string;
  bypassEnabled?: boolean;
}) {
  return (
    <div className="mb-3 space-y-2 rounded-2xl border border-[#C9A227]/45 bg-[#FFFBEB] px-3.5 py-2.5 text-xs text-[#0F3D2E] shadow-2xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-start gap-2 sm:items-center">
          <Shield className="mt-0.5 h-4 w-4 shrink-0 text-[#C9A227] sm:mt-0" />
          <div className="min-w-0 leading-snug">
            <span className="font-extrabold">{SUPER_ADMIN_SYSTEM_MODE_BADGE}</span>
            {clubName && (
              <span className="ml-1.5 hidden text-slate-600 sm:inline">
                ({clubName})
              </span>
            )}
          </div>
        </div>
        <Link
          href={`/clubs/${clubId}`}
          className="inline-flex shrink-0 items-center gap-1 font-bold text-[#0F3D2E] hover:underline"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>Tổng quan CLB</span>
        </Link>
      </div>
      <div className="border-t border-[#C9A227]/25 pt-2">
        <SuperAdminClubBypassToggle
          variant="inline"
          initialEnabled={bypassEnabled}
        />
      </div>
    </div>
  );
}
