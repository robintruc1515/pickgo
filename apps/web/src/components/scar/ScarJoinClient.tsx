'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { CalendarClock, CheckCircle2, Loader2, MapPin, ShieldCheck, Swords, Users } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';

export interface ScarInvitePreview {
  id: string;
  invite_code: string;
  title: string;
  location: string | null;
  scheduled_at: string;
  min_players: number;
  status: string;
  club_id: string | null;
  club_name: string | null;
  host_name: string;
  accepted_count: number;
  total_invited: number;
}

export function ScarJoinClient({ preview }: { preview: ScarInvitePreview | null }) {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const [joining, setJoining] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!preview) {
    return (
      <div className="max-w-md mx-auto py-8 px-4 text-center space-y-4">
        <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm space-y-3">
          <Swords className="w-10 h-10 text-slate-400 mx-auto" />
          <h1 className="text-lg font-extrabold text-[#0F172A]">
            Không tìm thấy lời mời Kiếm Sẹo
          </h1>
          <p className="text-sm text-slate-500">
            Mã mời có thể không hợp lệ hoặc buổi giao lưu đã bị hủy.
          </p>
          <Link
            href="/scar-sessions"
            className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-[#0F3D2E] px-5 text-sm font-bold text-white"
          >
            Về danh sách Kèo Kiếm Sẹo
          </Link>
        </div>
      </div>
    );
  }

  const handleJoin = async () => {
    if (joining) return;
    setJoining(true);
    setErrorMsg(null);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error } = await (supabase as any).rpc('respond_scar_invite', {
      p_session_id: preview.id,
      p_rsvp_status: 'checked_in',
      p_invite_code: preview.invite_code,
    });

    if (error || !data?.session_id) {
      setErrorMsg(error?.message || 'Không thể tham gia buổi này. Vui lòng thử lại.');
      setJoining(false);
      return;
    }

    router.push(`/scar-sessions/${data.session_id}`);
  };

  const dateText = new Date(preview.scheduled_at).toLocaleString('vi-VN', {
    weekday: 'short',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });

  return (
    <div className="max-w-md mx-auto py-6 px-2 space-y-4">
      <div className="rounded-3xl border border-slate-200/80 bg-white overflow-hidden shadow-sm">
        <div className="bg-gradient-to-br from-[#0F3D2E] via-[#134E3A] to-[#0A2B20] p-5 text-white space-y-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-[11px] font-bold text-[#F4D77B]">
            <Swords className="w-3.5 h-3.5" />
            LỜI MỜI GIAO LƯU KIẾM SẸO
          </span>
          <h1 className="text-xl font-extrabold leading-snug">{preview.title}</h1>
          <p className="text-xs text-emerald-100/90">
            Host: <strong>{preview.host_name}</strong>
            {preview.club_name ? ` • ${preview.club_name}` : ' • Liên CLB / Bạn bè'}
          </p>
        </div>

        <div className="p-5 space-y-4">
          <div className="space-y-2 text-sm text-slate-700">
            <div className="flex items-center gap-2">
              <CalendarClock className="w-4 h-4 text-[#0F3D2E] shrink-0" />
              <span>{dateText}</span>
            </div>
            {preview.location && (
              <div className="flex items-center gap-2">
                <MapPin className="w-4 h-4 text-[#0F3D2E] shrink-0" />
                <span>{preview.location}</span>
              </div>
            )}
            <div className="flex items-center gap-2">
              <Users className="w-4 h-4 text-[#0F3D2E] shrink-0" />
              <span>
                <strong>{preview.accepted_count}</strong> người đã nhận kèo (tối thiểu {preview.min_players} người)
              </span>
            </div>
          </div>

          <div className="rounded-xl border border-emerald-200 bg-[#ECFDF5]/60 p-3 flex items-start gap-2 text-xs text-[#0F3D2E]">
            <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              Giao lưu Kiếm Sẹo — Chia chi phí sân bóng theo trận. Không ảnh hưởng điểm Rank hay BXH giải đấu.
            </span>
          </div>

          {errorMsg && (
            <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs font-semibold text-[#C81E3A]">
              {errorMsg}
            </div>
          )}

          <button
            type="button"
            onClick={handleJoin}
            disabled={joining || preview.status === 'cancelled'}
            className="w-full min-h-[50px] rounded-2xl bg-[#0F3D2E] hover:bg-[#165B43] text-white font-bold text-sm flex items-center justify-center gap-2 shadow-sm transition disabled:opacity-50"
          >
            {joining ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-[#F4D77B]" />
            )}
            <span>✓ Nhận kèo &amp; Vào sân</span>
          </button>
        </div>
      </div>
    </div>
  );
}
