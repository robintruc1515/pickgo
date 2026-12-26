'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Users, ShieldAlert, CheckCircle2, Clock, Loader2, LogIn } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { resolveMediaUrl } from '@/lib/media/storage-adapter';
import { StandalonePageHeader } from '@/components/layout/standalone-page-header';

export interface InvitePreviewData {
  found: boolean;
  club?: {
    id: string;
    name: string;
    slug: string;
    logo_url: string | null;
    description: string | null;
    invite_link_enabled: boolean;
    require_member_approval: boolean;
    member_count: number;
  };
  my_status?: 'active' | 'pending' | 'blocked' | 'left' | null;
}

export function JoinClubClient({
  inviteCode,
  isLoggedIn,
  isPlatformAdmin = false,
  preview,
}: {
  inviteCode: string;
  isLoggedIn: boolean;
  isPlatformAdmin?: boolean;
  preview: InvitePreviewData;
}) {
  const supabase = createClient();
  const router = useRouter();
  const [joining, setJoining] = useState(false);
  const [status, setStatus] = useState(preview.my_status ?? null);
  const [welcomeMsg, setWelcomeMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  if (!preview.found || !preview.club) {
    return (
      <div className="min-h-[100dvh] bg-[#F8FAFC] flex flex-col">
        <StandalonePageHeader title="Tham gia CLB" fallbackHref="/clubs" />
        <div className="flex-1 flex items-center justify-center p-4 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
        <Card className="max-w-md w-full">
          <CardContent className="py-10 text-center space-y-3">
            <ShieldAlert className="w-12 h-12 text-red-500 mx-auto" />
            <h1 className="text-lg font-bold text-gray-900">Mã mời không hợp lệ</h1>
            <p className="text-sm text-gray-500">
              Link tham gia CLB này không tồn tại hoặc đã bị thay đổi bởi Ban điều hành.
            </p>
            <Link href="/dashboard">
              <Button className="min-h-[48px] bg-[#0F3D2E] hover:bg-[#165B43]">Về trang chủ</Button>
            </Link>
          </CardContent>
        </Card>
        </div>
      </div>
    );
  }

  const club = preview.club;

  const handleJoin = async () => {
    setJoining(true);
    setErrorMsg('');
    try {
      const { data, error } = await supabase.rpc('join_club_by_invite_code', {
        p_invite_code: inviteCode,
      });
      if (error) {
        if (
          error.message.includes('CLUB_MEMBER_BLOCKED') ||
          error.message.includes('USER_BLOCKED_FROM_CLUB')
        ) {
          setStatus('blocked');
          setErrorMsg('Bạn đã bị chặn khỏi CLB này.');
        } else if (error.message.includes('INVITE_LINK_DISABLED')) {
          setErrorMsg('Link tham gia CLB hiện đang tạm khóa.');
        } else {
          setErrorMsg(error.message);
        }
        return;
      }

      const res = data as { status?: string; club_id?: string } | null;
      if (res?.status === 'active') {
        setStatus('active');
        setWelcomeMsg(`Chào mừng bạn đã gia nhập ${club.name}!`);
        router.push(`/clubs/${club.id}`);
        router.refresh();
      } else if (res?.status === 'pending') {
        setStatus('pending');
      }
    } finally {
      setJoining(false);
    }
  };

  return (
    <div className="min-h-[100dvh] bg-[#F8FAFC] flex flex-col">
      <StandalonePageHeader title="Tham gia CLB" subtitle={club.name} fallbackHref="/clubs" />
      <div className="flex-1 flex items-center justify-center p-4 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
      <Card className="max-w-md w-full overflow-hidden shadow-lg">
        <div className="zalo-header-gradient p-6 text-white text-center space-y-2">
          <div className="w-16 h-16 rounded-2xl bg-white/20 mx-auto flex items-center justify-center text-2xl font-bold overflow-hidden">
            {club.logo_url ? (
              <img src={resolveMediaUrl(club.logo_url) ?? club.logo_url} alt={club.name} className="w-full h-full object-cover" />
            ) : (
              club.name.charAt(0).toUpperCase()
            )}
          </div>
          <h1 className="text-xl font-bold">{club.name}</h1>
          <p className="text-xs text-emerald-100 inline-flex items-center gap-1">
            <Users className="w-3.5 h-3.5" />
            {club.member_count} thành viên đang hoạt động
          </p>
        </div>

        <CardContent className="p-5 space-y-4">
          <div className="flex items-center justify-center">
            <span
              className={
                club.require_member_approval
                  ? 'rounded-full bg-[#FEF3C7] px-3 py-1 text-xs font-bold text-[#92400E]'
                  : 'rounded-full bg-[#ECFDF5] px-3 py-1 text-xs font-bold text-[#0F3D2E]'
              }
            >
              {club.require_member_approval ? '⏳ Cần duyệt' : '🟢 Vào tự do'}
            </span>
          </div>

          {club.description && (
            <p className="text-sm text-gray-700 bg-gray-50 rounded-xl p-3 border">
              {club.description}
            </p>
          )}

          {welcomeMsg && (
            <div className="rounded-xl bg-[#ECFDF5] border border-emerald-200 p-3 text-sm text-[#0F3D2E] font-semibold text-center">
              {welcomeMsg}
            </div>
          )}

          {errorMsg && (
            <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-sm text-red-700 font-medium">
              {errorMsg}
            </div>
          )}

          {isLoggedIn && isPlatformAdmin && status !== 'active' && (
            <Link href={`/clubs/${club.id}`} className="block">
              <Button className="w-full min-h-[50px] bg-[#0F3D2E] hover:bg-[#165B43] text-sm font-bold text-white">
                🛡️ Vào thẳng CLB (Super Admin)
              </Button>
            </Link>
          )}

          {!club.invite_link_enabled ? (
            <div className="text-center text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-xl p-4">
              Link tham gia CLB hiện đang được tắt bởi Trưởng/Phó nhóm.
            </div>
          ) : !isLoggedIn ? (
            <Link href={`/login?next=${encodeURIComponent(`/join/${inviteCode}`)}`}>
              <Button className="w-full min-h-[52px] bg-[#0F3D2E] hover:bg-[#165B43] text-base font-semibold">
                <LogIn className="w-5 h-5" />
                Đăng nhập để tham gia CLB
              </Button>
            </Link>
          ) : status === 'active' ? (
            <Link href={`/clubs/${club.id}/chat`}>
              <Button className="w-full min-h-[52px] bg-[#0F3D2E] hover:bg-[#165B43] text-sm sm:text-base font-semibold">
                <CheckCircle2 className="w-5 h-5 shrink-0" />
                <span className="truncate">Đã là thành viên • Mở Chat CLB</span>
              </Button>
            </Link>
          ) : status === 'pending' ? (
            <div className="rounded-xl bg-amber-50 border border-amber-200 p-4 text-center space-y-1">
              <Clock className="w-7 h-7 text-amber-600 mx-auto" />
              <p className="text-sm font-bold text-amber-900">Đang chờ phê duyệt</p>
              <p className="text-xs text-amber-700">
                Yêu cầu của bạn đã được gửi tới Trưởng/Phó nhóm CLB.
              </p>
            </div>
          ) : status === 'blocked' ? (
            <div className="rounded-xl bg-red-50 border border-red-200 p-4 text-center text-sm text-red-700 font-semibold">
              Bạn không thể tham gia CLB này.
            </div>
          ) : (
            <Button
              type="button"
              disabled={joining}
              onClick={() => void handleJoin()}
              className="w-full min-h-[52px] bg-[#0F3D2E] hover:bg-[#165B43] text-base font-semibold"
            >
              {joining && <Loader2 className="w-5 h-5 animate-spin" />}
              {club.require_member_approval ? 'Nộp đơn gia nhập' : 'Tham gia ngay →'}
            </Button>
          )}
        </CardContent>
      </Card>
      </div>
    </div>
  );
}
