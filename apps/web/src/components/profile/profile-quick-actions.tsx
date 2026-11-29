'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Wallet, ArrowRightLeft, LogOut, ChevronRight } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { PwaInstallGuide, PwaInstallTriggerButton } from '@/components/pwa/pwa-install-guide';

interface ClubItem {
  id: string;
  name: string;
  role: string;
}

export function ProfileQuickActions({ clubs }: { clubs: ClubItem[] }) {
  const [pwaSignal, setPwaSignal] = useState(0);
  const router = useRouter();
  const supabase = createClient();

  const primaryClub = clubs[0] ?? null;

  const handleSignOut = async () => {
    await supabase.auth.signOut();
    router.push('/login');
  };

  return (
    <div className="space-y-4">
      {/* Tiện ích nhanh chuẩn Zalo */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Tiện ích & Cài đặt nhanh</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2.5">
          {primaryClub && (
            <Link
              href={`/clubs/${primaryClub.id}?tab=fund`}
              className="flex items-center justify-between rounded-xl border border-blue-100 bg-blue-50/60 px-4 min-h-[52px] hover:bg-blue-50 transition-colors"
            >
              <div className="flex items-center gap-3">
                <Wallet className="w-5 h-5 text-[#0068FF]" />
                <div>
                  <p className="text-sm font-semibold text-gray-900">
                    Quỹ Nhóm MoMo QR / Sổ quỹ CLB
                  </p>
                  <p className="text-xs text-gray-500">{primaryClub.name}</p>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-gray-400" />
            </Link>
          )}

          <PwaInstallTriggerButton
            onClick={() => setPwaSignal((n) => n + 1)}
            className="w-full min-h-[48px] justify-center"
          />

          <Button
            type="button"
            variant="outline"
            className="w-full min-h-[48px] text-red-600 border-red-200 hover:bg-red-50"
            onClick={handleSignOut}
          >
            <LogOut className="w-4 h-4" />
            Đăng xuất tài khoản
          </Button>
        </CardContent>
      </Card>

      {/* Club Switcher */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base flex items-center gap-2">
            <ArrowRightLeft className="w-4 h-4 text-[#0068FF]" />
            Chuyển CLB ({clubs.length})
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {clubs.length === 0 ? (
            <div className="text-sm text-gray-500 space-y-2">
              <p>Bạn chưa tham gia CLB nào.</p>
              <Link href="/clubs/new">
                <Button className="min-h-[48px] bg-[#0068FF] hover:bg-[#0057D9]">
                  Tạo CLB mới
                </Button>
              </Link>
            </div>
          ) : (
            clubs.map((c) => (
              <div
                key={c.id}
                className="flex items-center justify-between gap-2 rounded-xl border p-3 bg-white"
              >
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-gray-900 truncate">{c.name}</p>
                  <Badge variant="info" className="mt-0.5 text-[10px]">
                    {c.role}
                  </Badge>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <Link href={`/clubs/${c.id}/chat`}>
                    <Button size="sm" className="min-h-[44px] bg-[#0068FF] hover:bg-[#0057D9]">
                      Mở Chat
                    </Button>
                  </Link>
                  <Link href={`/clubs/${c.id}`}>
                    <Button size="sm" variant="outline" className="min-h-[44px]">
                      Quản lý
                    </Button>
                  </Link>
                </div>
              </div>
            ))
          )}
        </CardContent>
      </Card>

      <PwaInstallGuide forceOpenSignal={pwaSignal} hideFloatingBanner />
    </div>
  );
}
