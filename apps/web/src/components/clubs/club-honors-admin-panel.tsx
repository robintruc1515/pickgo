'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Award, Shield, Sparkles, Trophy, Trash2, Loader2, Check } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { ClubFeatureGate } from '@/components/clubs/club-feature-gate';
import type { ClubEffectiveEntitlements } from '@/lib/clubs/club-entitlements';

interface ClubHonorsAdminPanelProps {
  clubId: string;
  initialMotto: string | null;
  myRole: string;
  members: Array<{
    user_id: string;
    display_name: string;
    role: string;
    functional_role: string;
  }>;
  players: Array<{ id: string; name: string }>;
  badges: Array<{ id: string; name: string; icon: string }>;
  recentAwards: Array<{
    id: string;
    player_name: string;
    badge_name: string;
    badge_icon: string;
    note: string | null;
  }>;
  completedTournaments: Array<{ id: string; name: string }>;
  initialEntitlements?: ClubEffectiveEntitlements | null;
}

const FUNCTIONAL_ROLES = [
  { value: 'admin', label: 'Admin CLB' },
  { value: 'organizer', label: 'Tournament Organizer' },
  { value: 'moderator', label: 'Moderator Tường nhà' },
  { value: 'member', label: 'Thành viên' },
];

export function ClubHonorsAdminPanel({
  clubId,
  initialMotto,
  myRole,
  members,
  players,
  badges,
  recentAwards,
  completedTournaments,
  initialEntitlements = null,
}: ClubHonorsAdminPanelProps) {
  const supabase = createClient();
  const router = useRouter();

  const [motto, setMotto] = useState(initialMotto ?? '');
  const [savingMotto, setSavingMotto] = useState(false);

  const [selectedPlayerId, setSelectedPlayerId] = useState(players[0]?.id ?? '');
  const [selectedBadgeId, setSelectedBadgeId] = useState(badges[0]?.id ?? '');
  const [awardNote, setAwardNote] = useState('');
  const [awarding, setAwarding] = useState(false);

  const [selectedTourId, setSelectedTourId] = useState(completedTournaments[0]?.id ?? '');
  const [syncingTrophies, setSyncingTrophies] = useState(false);

  const [updatingMemberId, setUpdatingMemberId] = useState<string | null>(null);
  const [notice, setNotice] = useState('');

  const isAdminOrOwner = myRole === 'owner' || myRole === 'admin';
  if (!isAdminOrOwner) return null;

  const handleSaveMotto = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingMotto(true);
    setNotice('');
    try {
      const { error } = await supabase
        .from('clubs')
        .update({ motto: motto.trim() || null })
        .eq('id', clubId);
      setNotice(error ? `Lỗi: ${error.message}` : 'Đã lưu khẩu hiệu Hero Wall!');
      router.refresh();
    } finally {
      setSavingMotto(false);
    }
  };

  const handleAwardBadge = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPlayerId || !selectedBadgeId) return;
    setAwarding(true);
    setNotice('');
    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      const { error } = await supabase.from('player_badges').insert({
        club_id: clubId,
        player_id: selectedPlayerId,
        badge_id: selectedBadgeId,
        source_type: 'manual',
        note: awardNote.trim() || null,
        awarded_by: user?.id ?? null,
      });
      if (error) {
        setNotice(
          error.code === '23505'
            ? 'VĐV này đã nhận huy hiệu này rồi.'
            : `Lỗi trao huy hiệu: ${error.message}`,
        );
      } else {
        setAwardNote('');
        setNotice('Đã trao huy hiệu cho VĐV!');
        router.refresh();
      }
    } finally {
      setAwarding(false);
    }
  };

  const handleRevokeAward = async (awardId: string) => {
    await supabase.from('player_badges').delete().eq('id', awardId);
    setNotice('Đã thu hồi huy hiệu.');
    router.refresh();
  };

  const handleRoleChange = async (userId: string, newFunctionalRole: string) => {
    setUpdatingMemberId(userId);
    setNotice('');
    try {
      const { error } = await supabase
        .from('club_members')
        .update({ functional_role: newFunctionalRole })
        .eq('club_id', clubId)
        .eq('user_id', userId);
      setNotice(error ? `Lỗi phân quyền: ${error.message}` : 'Đã cập nhật vai trò thành viên.');
      router.refresh();
    } finally {
      setUpdatingMemberId(null);
    }
  };

  const handleSyncTrophies = async () => {
    if (!selectedTourId) return;
    setSyncingTrophies(true);
    setNotice('');
    try {
      const { data, error } = await supabase.rpc('finalize_tournament_honors', {
        p_tournament_id: selectedTourId,
      });
      if (error) {
        setNotice(`Lỗi đồng bộ: ${error.message}`);
      } else {
        const res = data as { trophies_count?: number } | null;
        setNotice(`Đã đồng bộ lại ${res?.trophies_count ?? 0} cúp/huy chương vào Tủ Cúp!`);
        router.refresh();
      }
    } finally {
      setSyncingTrophies(false);
    }
  };

  return (
    <ClubFeatureGate
      clubId={clubId}
      feature="awards_titles_custom"
      initialEntitlements={initialEntitlements}
      allowReadOnlyHistory={recentAwards.length > 0}
    >
    <div className="max-w-3xl mx-auto mt-6 space-y-4">
      {notice && (
        <div className="rounded-xl bg-[#ECFDF5] border border-[#0F3D2E]/20 px-3.5 py-2.5 text-xs font-semibold text-[#0F3D2E] flex items-center gap-2">
          <Check className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {/* 1. Hero Wall Motto */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-[#0F3D2E]" />
            Khẩu hiệu Hero Wall CLB
          </CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSaveMotto} className="flex flex-col sm:flex-row gap-2">
            <Input
              placeholder="VD: Đánh hết mình • Kết nối bền lâu"
              value={motto}
              onChange={(e) => setMotto(e.target.value)}
            />
            <Button type="submit" disabled={savingMotto} className="min-h-[48px] bg-[#0F3D2E] hover:bg-[#165B43]">
              {savingMotto && <Loader2 className="w-4 h-4 animate-spin" />}
              Lưu khẩu hiệu
            </Button>
          </form>
        </CardContent>
      </Card>

      {/* 2. Trao & Thu hồi Huy hiệu */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base flex items-center gap-2">
            <Award className="w-4 h-4 text-purple-600" />
            Trao & Quản lý Huy hiệu Thành tích
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <form onSubmit={handleAwardBadge} className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <select
              value={selectedPlayerId}
              onChange={(e) => setSelectedPlayerId(e.target.value)}
              className="min-h-[48px] rounded-xl border border-slate-200 bg-white px-3 text-base font-medium"
            >
              {players.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <select
              value={selectedBadgeId}
              onChange={(e) => setSelectedBadgeId(e.target.value)}
              className="min-h-[48px] rounded-xl border border-slate-200 bg-white px-3 text-base font-medium"
            >
              {badges.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.icon} {b.name}
                </option>
              ))}
            </select>
            <Input
              placeholder="Ghi chú (tuỳ chọn)"
              value={awardNote}
              onChange={(e) => setAwardNote(e.target.value)}
            />
            <Button
              type="submit"
              disabled={awarding || !selectedPlayerId || !selectedBadgeId}
              className="sm:col-span-3 min-h-[48px] bg-[#0F3D2E] hover:bg-[#165B43]"
            >
              {awarding && <Loader2 className="w-4 h-4 animate-spin" />}
              Trao Huy hiệu
            </Button>
          </form>

          {recentAwards.length > 0 && (
            <div className="divide-y divide-slate-100 border rounded-xl">
              {recentAwards.map((a) => (
                <div key={a.id} className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <span className="font-bold text-slate-900">{a.player_name}</span>
                    <span className="text-slate-500">
                      {' '}• {a.badge_icon} {a.badge_name}
                    </span>
                    {a.note && <span className="text-slate-400"> ({a.note})</span>}
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleRevokeAward(a.id)}
                    aria-label="Thu hồi"
                    className="min-w-[36px] min-h-[36px] rounded-lg text-red-500 hover:bg-red-50 flex items-center justify-center shrink-0"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* 3. Phân quyền 5 vai trò */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base flex items-center gap-2">
            <Shield className="w-4 h-4 text-emerald-600" />
            Phân quyền 5 vai trò CLB
          </CardTitle>
        </CardHeader>
        <CardContent className="divide-y divide-slate-100">
          {members.map((m) => (
            <div key={m.user_id} className="py-2.5 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-xs font-bold text-slate-900 truncate">{m.display_name}</p>
                <p className="text-[11px] text-slate-500">
                  {m.role === 'owner' ? 'Club Owner' : m.functional_role}
                </p>
              </div>
              {m.role === 'owner' ? (
                <span className="px-2.5 py-1 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-[11px] font-bold">
                  Club Owner
                </span>
              ) : (
                <select
                  value={m.functional_role}
                  disabled={updatingMemberId === m.user_id}
                  onChange={(e) => void handleRoleChange(m.user_id, e.target.value)}
                  className="min-h-[40px] rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-medium"
                >
                  {FUNCTIONAL_ROLES.map((r) => (
                    <option key={r.value} value={r.value}>
                      {r.label}
                    </option>
                  ))}
                </select>
              )}
            </div>
          ))}
        </CardContent>
      </Card>

      {/* 4. Đồng bộ lại Tủ Cúp Giải đấu */}
      {completedTournaments.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base flex items-center gap-2">
              <Trophy className="w-4 h-4 text-amber-500" />
              Đồng bộ lại Tủ Cúp Giải đã chốt
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col sm:flex-row gap-2">
            <select
              value={selectedTourId}
              onChange={(e) => setSelectedTourId(e.target.value)}
              className="flex-1 min-h-[48px] rounded-xl border border-slate-200 bg-white px-3 text-xs font-medium"
            >
              {completedTournaments.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
            <Button
              type="button"
              disabled={syncingTrophies}
              onClick={handleSyncTrophies}
              className="min-h-[48px] bg-[#0F3D2E] hover:bg-[#165B43]"
            >
              {syncingTrophies && <Loader2 className="w-4 h-4 animate-spin" />}
              Đồng bộ Tủ Cúp
            </Button>
          </CardContent>
        </Card>
      )}
    </div>
    </ClubFeatureGate>
  );
}
