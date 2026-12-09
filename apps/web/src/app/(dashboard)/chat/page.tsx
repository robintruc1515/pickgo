import Link from 'next/link';
import { redirect } from 'next/navigation';
import { MessageCircle, Users, Trophy } from 'lucide-react';
import { getCachedUserContext } from '@/lib/supabase/server-cache';
import { ChatClubRedirector } from '@/components/social/chat-club-redirector';

export default async function ChatRedirectPage() {
  const ctx = await getCachedUserContext();
  if (!ctx) redirect('/login?reauth=1');

  const activeClubs = ctx.clubs.map((c) => ({
    id: c.id,
    name: c.name,
    slug: c.slug,
    logo_url: c.logo_url,
    role: c.role,
    member_count: 0,
    pending_count: 0,
  }));

  if (activeClubs.length > 0) {
    return <ChatClubRedirector clubs={activeClubs} />;
  }

  return (
    <div className="mx-auto max-w-xl px-4 py-10">
      <div className="rounded-2xl border border-[#E5E7EB] bg-white p-8 text-center shadow-sm">
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-[#0F3D2E]/10 text-[#0F3D2E]">
          <MessageCircle className="h-7 w-7" />
        </div>
        <h1 className="text-xl font-extrabold text-[#0F172A]">Tin nhắn CLB</h1>
        <p className="mt-2 text-sm text-[#64748B]">
          Tham gia một câu lạc bộ để trò chuyện cùng thành viên và nhận thông báo lịch sân.
        </p>
        <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:justify-center">
          <Link
            href="/clubs"
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#0F3D2E] px-5 py-2.5 text-sm font-bold text-white hover:bg-[#165B43]"
          >
            <Users className="h-4 w-4" />
            Khám phá CLB
          </Link>
          <Link
            href="/tournaments"
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#C9A227] px-5 py-2.5 text-sm font-bold text-[#0F172A] hover:bg-[#b5901f]"
          >
            <Trophy className="h-4 w-4" />
            Trung tâm Giải đấu
          </Link>
        </div>
      </div>
    </div>
  );
}
