'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Plus,
  Trophy,
  Users,
  Calendar,
  MapPin,
  Settings,
  Loader2,
  UserPlus,
  MessageSquare,
  Wallet,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { ClubCommunityPanel } from './club-community-panel';
import { ClubFundPanel } from './club-fund-panel';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge, statusVariant } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ROLE_LABELS, STATUS_LABELS } from '@/lib/utils';

interface ClubInfo {
  id: string;
  name: string;
  slug: string;
  logo_url: string | null;
}

interface TournamentItem {
  id: string;
  name: string;
  slug: string;
  status: string;
  start_date: string;
  end_date: string | null;
  location: string;
  court_count: number;
}

interface MemberItem {
  membershipId: string;
  role: string;
  joinedAt: string;
  playerId: string;
  name: string;
  gender: 'male' | 'female' | null;
  phone: string | null;
}

export function ClubDetailClient({
  club,
  myRole,
  tournaments,
  members,
}: {
  club: ClubInfo;
  myRole: string;
  tournaments: TournamentItem[];
  members: MemberItem[];
}) {
  const router = useRouter();
  const supabase = createClient();
  const isAdmin = myRole === 'owner' || myRole === 'admin';

  const [tab, setTab] = useState<'tournaments' | 'community' | 'fund' | 'members' | 'settings'>('tournaments');
  const [clubName, setClubName] = useState(club.name);
  const [savingClub, setSavingClub] = useState(false);
  const [saveMsg, setSaveMsg] = useState('');

  // Invite existing user by UUID
  const [inviteUserId, setInviteUserId] = useState('');
  const [inviteRole, setInviteRole] = useState<'admin' | 'member'>('member');
  const [inviting, setInviting] = useState(false);
  const [inviteMsg, setInviteMsg] = useState('');

  const handleSaveClub = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingClub(true);
    setSaveMsg('');
    const { error } = await supabase
      .from('clubs')
      .update({ name: clubName.trim() })
      .eq('id', club.id);
    setSavingClub(false);
    if (error) {
      setSaveMsg(`Lỗi: ${error.message}`);
    } else {
      setSaveMsg('Đã lưu thông tin CLB.');
      router.refresh();
    }
  };

  const handleInviteMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteUserId.trim()) return;
    setInviting(true);
    setInviteMsg('');

    const { error } = await supabase.from('club_members').insert({
      club_id: club.id,
      user_id: inviteUserId.trim(),
      role: inviteRole,
    });

    setInviting(false);
    if (error) {
      setInviteMsg(`Không thể thêm thành viên: ${error.message}`);
    } else {
      setInviteUserId('');
      setInviteMsg('Đã thêm thành viên vào CLB.');
      router.refresh();
    }
  };

  const handleChangeRole = async (membershipId: string, newRole: 'admin' | 'member') => {
    await supabase
      .from('club_members')
      .update({ role: newRole })
      .eq('id', membershipId);
    router.refresh();
  };

  return (
    <div className="space-y-6">
      {/* Club Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold text-gray-900">{club.name}</h1>
            <Badge variant="success">{ROLE_LABELS[myRole] ?? myRole}</Badge>
          </div>
          <p className="text-sm text-gray-500 mt-1">Slug: /{club.slug}</p>
        </div>

        {isAdmin && (
          <div className="flex flex-wrap gap-2">
            <Link href={`/clubs/${club.id}/stats`}>
              <Button variant="outline">Thống kê Xuyên mùa</Button>
            </Link>
            <Link href={`/clubs/${club.id}/tournaments/new`}>
              <Button>
                <Plus className="w-4 h-4" />
                Tạo giải đấu mới
              </Button>
            </Link>
          </div>
        )}
      </div>

      {/* Tabs */}
      <div className="flex gap-2 border-b border-gray-200">
        <button
          onClick={() => setTab('tournaments')}
          className={`px-4 py-2.5 text-sm font-medium border-b-2 transition-colors flex items-center gap-2 ${
            tab === 'tournaments'
              ? 'border-green-600 text-green-700'
              : 'border-transparent text-gray-500 hover:text-gray-900'
          }`}
        >
          <Trophy className="w-4 h-4" />
          Giải đấu ({tournaments.length})
        </button>
        <button
          onClick={() => setTab('community')}
          className={`px-4 py-2.5 text-sm font-medium border-b-2 transition-colors flex items-center gap-2 ${
            tab === 'community'
              ? 'border-green-600 text-green-700'
              : 'border-transparent text-gray-500 hover:text-gray-900'
          }`}
        >
          <MessageSquare className="w-4 h-4" />
          Bảng tin &amp; Chat
        </button>
        <button
          onClick={() => setTab('fund')}
          className={`px-4 py-2.5 text-sm font-medium border-b-2 transition-colors flex items-center gap-2 ${
            tab === 'fund'
              ? 'border-green-600 text-green-700'
              : 'border-transparent text-gray-500 hover:text-gray-900'
          }`}
        >
          <Wallet className="w-4 h-4" />
          Quỹ CLB &amp; MoMo
        </button>
        <button
          onClick={() => setTab('members')}
          className={`px-4 py-2.5 text-sm font-medium border-b-2 transition-colors flex items-center gap-2 ${
            tab === 'members'
              ? 'border-green-600 text-green-700'
              : 'border-transparent text-gray-500 hover:text-gray-900'
          }`}
        >
          <Users className="w-4 h-4" />
          Thành viên & VĐV ({members.length})
        </button>
        {isAdmin && (
          <button
            onClick={() => setTab('settings')}
            className={`px-4 py-2.5 text-sm font-medium border-b-2 transition-colors flex items-center gap-2 ${
              tab === 'settings'
                ? 'border-green-600 text-green-700'
                : 'border-transparent text-gray-500 hover:text-gray-900'
            }`}
          >
            <Settings className="w-4 h-4" />
            Cài đặt CLB
          </button>
        )}
      </div>

      {/* Tab: Giải đấu */}
      {tab === 'tournaments' && (
        <div className="space-y-4">
          {tournaments.length === 0 ? (
            <Card>
              <CardContent className="py-12 text-center space-y-4">
                <Trophy className="w-10 h-10 text-gray-300 mx-auto" />
                <div>
                  <p className="font-medium text-gray-900">CLB chưa có giải đấu nào</p>
                  <p className="text-sm text-gray-500">
                    Tạo giải đấu đầu tiên để mở đăng ký, bốc thăm và xếp lịch sân.
                  </p>
                </div>
                {isAdmin && (
                  <Link href={`/clubs/${club.id}/tournaments/new`}>
                    <Button>
                      <Plus className="w-4 h-4" />
                      Tạo giải đấu
                    </Button>
                  </Link>
                )}
              </CardContent>
            </Card>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {tournaments.map((t) => (
                <Link key={t.id} href={`/tournaments/${t.id}`}>
                  <Card className="hover:border-green-300 hover:shadow-md transition-all cursor-pointer h-full">
                    <CardHeader className="pb-3">
                      <div className="flex items-start justify-between gap-2">
                        <CardTitle className="text-base">{t.name}</CardTitle>
                        <Badge variant={statusVariant(t.status)}>
                          {STATUS_LABELS[t.status] ?? t.status}
                        </Badge>
                      </div>
                      <CardDescription>/{t.slug}</CardDescription>
                    </CardHeader>
                    <CardContent className="text-sm text-gray-500 space-y-1.5">
                      <div className="flex items-center gap-2">
                        <Calendar className="w-4 h-4 text-gray-400" />
                        <span>
                          {t.start_date}
                          {t.end_date ? ` → ${t.end_date}` : ''}
                        </span>
                        <span className="text-gray-300">•</span>
                        <span>{t.court_count} sân</span>
                      </div>
                      {t.location && (
                        <div className="flex items-center gap-2">
                          <MapPin className="w-4 h-4 text-gray-400" />
                          <span className="truncate">{t.location}</span>
                        </div>
                      )}
                    </CardContent>
                  </Card>
                </Link>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Tab: Cộng đồng, Chat, Sinh hoạt & Kỷ niệm */}
      {tab === 'community' && <ClubCommunityPanel clubId={club.id} isAdmin={isAdmin} />}

      {/* Tab: Quỹ Sinh Hoạt CLB & MoMo */}
      {tab === 'fund' && <ClubFundPanel clubId={club.id} isAdmin={isAdmin} />}

      {/* Tab: Thành viên & VĐV */}
      {tab === 'members' && (
        <div className="space-y-6">
          {isAdmin && (
            <Card>
              <CardHeader>
                <CardTitle className="text-base flex items-center gap-2">
                  <UserPlus className="w-4 h-4 text-green-600" />
                  Thêm thành viên vào CLB
                </CardTitle>
                <CardDescription>
                  Nhập UUID tài khoản của thành viên/quản trị viên đã đăng ký TournamentOS.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <form onSubmit={handleInviteMember} className="flex flex-col sm:flex-row gap-3">
                  <Input
                    value={inviteUserId}
                    onChange={(e) => setInviteUserId(e.target.value)}
                    placeholder="UUID tài khoản (vd: 550e8400-e29b-41d4-...)"
                    className="flex-1"
                    disabled={inviting}
                  />
                  <select
                    value={inviteRole}
                    onChange={(e) => setInviteRole(e.target.value as 'admin' | 'member')}
                    className="h-10 rounded-lg border border-gray-300 bg-white px-3 text-sm"
                    disabled={inviting}
                  >
                    <option value="member">Thành viên</option>
                    <option value="admin">Quản trị viên</option>
                  </select>
                  <Button type="submit" disabled={inviting || !inviteUserId.trim()}>
                    {inviting && <Loader2 className="w-4 h-4 animate-spin" />}
                    Thêm thành viên
                  </Button>
                </form>
                {inviteMsg && (
                  <p className="text-sm mt-2 text-gray-600">{inviteMsg}</p>
                )}
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Danh sách thành viên</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="divide-y divide-gray-100">
                {members.map((m) => (
                  <div
                    key={m.membershipId}
                    className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                  >
                    <div>
                      <p className="font-medium text-gray-900">{m.name}</p>
                      <p className="text-xs text-gray-500">
                        UUID: {m.playerId}
                        {m.phone ? ` • SĐT: ${m.phone}` : ''}
                        {m.gender ? ` • ${m.gender === 'male' ? 'Nam' : 'Nữ'}` : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {isAdmin && m.role !== 'owner' ? (
                        <select
                          value={m.role}
                          onChange={(e) =>
                            handleChangeRole(m.membershipId, e.target.value as 'admin' | 'member')
                          }
                          className="h-8 rounded-md border border-gray-300 bg-white px-2 text-xs"
                        >
                          <option value="member">Thành viên</option>
                          <option value="admin">Quản trị viên</option>
                        </select>
                      ) : (
                        <Badge variant={m.role === 'owner' ? 'success' : 'default'}>
                          {ROLE_LABELS[m.role] ?? m.role}
                        </Badge>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Tab: Cài đặt CLB */}
      {tab === 'settings' && isAdmin && (
        <Card className="max-w-xl">
          <CardHeader>
            <CardTitle className="text-base">Thông tin câu lạc bộ</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSaveClub} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="edit-club-name">Tên câu lạc bộ</Label>
                <Input
                  id="edit-club-name"
                  value={clubName}
                  onChange={(e) => setClubName(e.target.value)}
                  required
                />
              </div>
              {saveMsg && <p className="text-sm text-green-700">{saveMsg}</p>}
              <Button type="submit" disabled={savingClub}>
                {savingClub && <Loader2 className="w-4 h-4 animate-spin" />}
                Lưu thay đổi
              </Button>
            </form>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
