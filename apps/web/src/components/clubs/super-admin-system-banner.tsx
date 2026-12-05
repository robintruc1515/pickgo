import Link from 'next/link';
import { ArrowLeft, Shield } from 'lucide-react';

export function SuperAdminSystemBanner({
  clubId,
  clubName,
}: {
  clubId: string;
  clubName?: string;
}) {
  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#C9A227]/45 bg-[#FFFBEB] px-3.5 py-2.5 text-xs text-[#0F3D2E] shadow-2xs">
      <div className="flex items-center gap-2 min-w-0">
        <Shield className="h-4 w-4 shrink-0 text-[#C9A227]" />
        <span className="font-extrabold">🛡️ Super Admin • Chế độ hệ thống</span>
        {clubName && (
          <span className="hidden sm:inline text-slate-600 truncate">
            ({clubName})
          </span>
        )}
      </div>
      <Link
        href={`/clubs/${clubId}`}
        className="inline-flex items-center gap-1 font-bold text-[#0F3D2E] hover:underline shrink-0"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        <span>Tổng quan CLB</span>
      </Link>
    </div>
  );
}
