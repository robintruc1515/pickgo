'use client';

import { useEffect, useState } from 'react';
import { Handshake, Swords } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { Card, CardContent } from '@/components/ui/card';

interface H2HSummary {
  h2h_matches: number;
  my_wins: number;
  target_wins: number;
  coop_matches: number;
  coop_wins: number;
  recent_h2h: Array<{
    match_id: string;
    tournament_name: string | null;
    completed_at: string | null;
    won_by_me: boolean;
  }>;
}

export function MemberH2HCard({
  targetUserId,
  targetName,
}: {
  targetUserId: string;
  targetName: string;
}) {
  const supabase = createClient();
  const [h2h, setH2H] = useState<H2HSummary | null>(null);

  useEffect(() => {
    let mounted = true;
    const load = async () => {
      const { data } = await supabase.rpc('get_player_h2h_summary', {
        p_target_user_id: targetUserId,
      });
      if (mounted && data) {
        setH2H(data as unknown as H2HSummary);
      }
    };
    void load();
    return () => {
      mounted = false;
    };
  }, [supabase, targetUserId]);

  if (!h2h) return null;

  const coopWinRate =
    h2h.coop_matches > 0 ? Math.round((h2h.coop_wins / h2h.coop_matches) * 100) : 0;

  return (
    <Card className="border-[#E5E7EB]">
      <CardContent className="p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-[#0F172A] flex items-center gap-1.5">
            <Swords className="h-4 w-4 text-[#C81E3A]" />
            Đối đầu (H2H) &amp; Đồng đội ăn ý
          </h3>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Đối đầu trực tiếp
            </p>
            <p className="mt-1 text-lg font-extrabold text-[#0F172A]">
              {h2h.my_wins} – {h2h.target_wins}
            </p>
            <p className="text-xs text-slate-500">
              Bạn vs {targetName} ({h2h.h2h_matches} trận)
            </p>
          </div>

          <div className="rounded-xl border border-emerald-200 bg-[#ECFDF5]/60 p-3">
            <p className="text-[11px] font-bold uppercase tracking-wider text-[#0F3D2E] flex items-center gap-1">
              <Handshake className="h-3.5 w-3.5 text-[#165B43]" />
              Đồng đội ăn ý
            </p>
            <p className="mt-1 text-lg font-extrabold text-[#0F3D2E]">
              {h2h.coop_wins}/{h2h.coop_matches} trận
            </p>
            <p className="text-xs text-[#165B43]">
              Tỷ lệ thắng cùng cặp: {coopWinRate}%
            </p>
          </div>
        </div>

        {h2h.recent_h2h.length > 0 && (
          <div className="space-y-1.5 pt-1 border-t border-slate-100">
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
              Các lần đối đầu gần nhất
            </p>
            {h2h.recent_h2h.map((m) => (
              <div
                key={m.match_id}
                className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-2.5 py-1.5 text-xs"
              >
                <span className="truncate text-slate-700 font-medium">
                  {m.tournament_name || 'Giải đấu PickGo'}
                </span>
                <span
                  className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold ${
                    m.won_by_me ? 'bg-emerald-100 text-[#0F3D2E]' : 'bg-red-100 text-[#C81E3A]'
                  }`}
                >
                  {m.won_by_me ? 'Bạn thắng' : `${targetName} thắng`}
                </span>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
