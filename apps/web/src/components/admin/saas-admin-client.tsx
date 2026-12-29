'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Crown, Ticket, CheckCircle2, Loader2, ShieldCheck } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { invalidateClubEntitlements } from '@/hooks/use-club-entitlements';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';

interface ClubSubItem {
  id: string;
  name: string;
  slug: string;
  plan: 'free' | 'club_pro';
  plan_code?: string;
  effective_plan?: string;
  is_expired?: boolean;
  is_trial?: boolean;
  trial_expired?: boolean;
  expires_at?: string | null;
  status: string;
}

interface TourPassItem {
  id: string;
  name: string;
  club_id: string | null;
  club_name: string;
  has_pass: boolean;
}

export function SaasAdminClient({
  clubs,
  tournaments,
}: {
  clubs: ClubSubItem[];
  tournaments: TourPassItem[];
}) {
  const router = useRouter();
  const supabase = createClient();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [msg, setMsg] = useState('');

  const handleToggleClubPro = async (club: ClubSubItem) => {
    setBusyId(club.id);
    setMsg('');
    const nextPlan = club.plan === 'club_pro' ? 'free' : 'club_pro';

    const { error } = await (
      supabase as unknown as {
        rpc: (
          fn: string,
          args: Record<string, unknown>,
        ) => Promise<{ data: unknown; error: { message: string } | null }>;
      }
    ).rpc('admin_set_club_entitlement', {
      p_club_id: club.id,
      p_plan_code: nextPlan === 'club_pro' ? 'pro' : 'free',
      p_status: 'active',
      p_expires_at: null,
      p_feature_overrides: {},
    });

    setBusyId(null);
    if (error) {
      setMsg(`Lỗi: ${error.message}`);
    } else {
      invalidateClubEntitlements(club.id);
      setMsg(`Đã cập nhật ${club.name} sang gói ${nextPlan === 'club_pro' ? 'Club Pro' : 'Free'}.`);
      router.refresh();
    }
  };

  const handleToggleTournamentPass = async (tour: TourPassItem) => {
    if (!tour.club_id) {
      setMsg('Giải độc lập không thuộc CLB nên không áp dụng Club Tournament Pass.');
      return;
    }
    setBusyId(tour.id);
    setMsg('');
    const nextActive = !tour.has_pass;

    const { error } = await supabase.from('tournament_passes').upsert(
      {
        tournament_id: tour.id,
        club_id: tour.club_id,
        is_active: nextActive,
      },
      { onConflict: 'tournament_id' },
    );

    setBusyId(null);
    if (error) {
      setMsg(`Lỗi: ${error.message}`);
    } else {
      setMsg(`Đã ${nextActive ? 'kích hoạt' : 'tắt'} Tournament Pass cho giải ${tour.name}.`);
      router.refresh();
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-2">
        <ShieldCheck className="w-6 h-6 text-green-600" />
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Super Admin — Quản trị SaaS</h1>
          <p className="text-sm text-gray-500">
            Kích hoạt gói Club Pro (mở khóa &gt;16 VĐV, King&apos;s Court nhiều sân, Sponsor Branding, Voting) hoặc Tournament Pass lẻ từng giải.
          </p>
        </div>
      </div>

      {msg && (
        <div className="flex items-center gap-2 text-xs p-3 rounded-lg bg-green-50 border border-green-200 text-green-800">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          {msg}
        </div>
      )}

      {/* Club Pro Subscriptions */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Crown className="w-4 h-4 text-amber-500" />
            Gói Câu lạc bộ (Free vs Club Pro)
          </CardTitle>
          <CardDescription>
            Gói Free giới hạn tối đa 16 VĐV/giải. Club Pro mở khóa toàn bộ tính năng thương mại.
          </CardDescription>
        </CardHeader>
        <CardContent className="divide-y">
          {clubs.map((club) => (
            <div key={club.id} className="py-3 flex items-center justify-between gap-3">
              <div>
                <div className="font-semibold text-sm text-gray-900">{club.name}</div>
                <div className="text-xs text-gray-500">/{club.slug}</div>
              </div>
              <div className="flex items-center gap-3">
                <Badge
                  variant={
                    club.plan === 'club_pro'
                      ? 'success'
                      : club.is_expired || club.trial_expired
                        ? 'danger'
                        : 'default'
                  }
                >
                  {club.is_trial && !club.is_expired
                    ? 'DÙNG THỬ'
                    : club.plan === 'club_pro'
                      ? 'CLUB PRO'
                      : club.is_expired || club.trial_expired
                        ? 'PRO • HẾT HẠN'
                        : 'FREE (≤16 VĐV)'}
                </Badge>
                <Button
                  type="button"
                  size="sm"
                  variant={club.plan === 'club_pro' ? 'outline' : 'default'}
                  disabled={busyId === club.id}
                  onClick={() => handleToggleClubPro(club)}
                >
                  {busyId === club.id && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {club.plan === 'club_pro' ? 'Hạ về Free' : 'Kích hoạt Club Pro'}
                </Button>
              </div>
            </div>
          ))}
        </CardContent>
      </Card>

      {/* Tournament Passes */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Ticket className="w-4 h-4 text-purple-600" />
            Tournament Pass (Mở khóa lẻ theo giải)
          </CardTitle>
        </CardHeader>
        <CardContent className="divide-y">
          {tournaments.length === 0 ? (
            <p className="text-sm text-gray-500 py-4">Chưa có giải đấu nào.</p>
          ) : (
            tournaments.map((t) => (
              <div key={t.id} className="py-3 flex items-center justify-between gap-3">
                <div>
                  <div className="font-semibold text-sm text-gray-900">{t.name}</div>
                  <div className="text-xs text-gray-500">{t.club_name}</div>
                </div>
                <div className="flex items-center gap-3">
                  <Badge variant={t.has_pass ? 'purple' : 'default'}>
                    {t.has_pass ? 'Pass Active' : 'Chưa có Pass'}
                  </Badge>
                  <Button
                    type="button"
                    size="sm"
                    variant={t.has_pass ? 'outline' : 'default'}
                    disabled={busyId === t.id}
                    onClick={() => handleToggleTournamentPass(t)}
                  >
                    {busyId === t.id && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    {t.has_pass ? 'Thu hồi Pass' : 'Cấp Tournament Pass'}
                  </Button>
                </div>
              </div>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  );
}
