import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Newspaper, Users, Trophy } from 'lucide-react';
import { createClient } from '@/lib/supabase/server';

export default async function FeedRedirectPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect('/login');

  const { data: membership } = await supabase
    .from('club_members')
    .select('club_id')
    .eq('user_id', user.id)
    .eq('status', 'active')
    .order('joined_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (membership?.club_id) {
    redirect(`/clubs/${membership.club_id}/feed`);
  }

  return (
    <div className="mx-auto max-w-xl px-4 py-10">
      <div className="rounded-2xl border border-[#E5E7EB] bg-white p-8 text-center shadow-sm">
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-[#0F3D2E]/10 text-[#0F3D2E]">
          <Newspaper className="h-7 w-7" />
        </div>
        <h1 className="text-xl font-extrabold text-[#0F172A]">Tường nhà CLB</h1>
        <p className="mt-2 text-sm text-[#64748B]">
          Bạn chưa tham gia câu lạc bộ nào. Hãy khám phá và gia nhập CLB để xem bảng tin hoạt động, hoặc tham gia giải đấu độc lập ngay!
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
