'use client';

import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Crown, Loader2, Plus, RotateCcw, ShieldCheck, XCircle } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';

interface TitleDefOption {
  id: string;
  key: string;
  name: string;
  rarity: string;
  scope_type: 'global' | 'club';
  icon_asset: string | null;
}

interface TitleAwardRow {
  id: string;
  status: 'pending' | 'needs_evidence' | 'approved' | 'rejected' | 'revoked' | 'superseded';
  reason: string | null;
  awarded_at: string | null;
  player: { name: string } | null;
  title_definition: { name: string; rarity: string; icon_asset: string | null } | null;
}

interface RecipientOption {
  key: string;
  playerId: string | null;
  profileId: string | null;
  name: string;
}

export function ClubTitlesPanel({
  clubId,
  isStaff,
}: {
  clubId: string;
  isStaff: boolean;
}) {
  const supabase = createClient();
  const [defs, setDefs] = useState<TitleDefOption[]>([]);
  const [frames, setFrames] = useState<Array<{ id: string; name: string; rarity: string }>>([]);
  const [recipients, setRecipients] = useState<RecipientOption[]>([]);
  const [awards, setAwards] = useState<TitleAwardRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  // Create Club Title Definition
  const [showCreateDef, setShowCreateDef] = useState(false);
  const [newTitleName, setNewTitleName] = useState('');
  const [newTitleRarity, setNewTitleRarity] = useState<'common' | 'uncommon' | 'rare' | 'epic' | 'legendary' | 'mythic'>('rare');
  const [newTitleFrameId, setNewTitleFrameId] = useState('');

  // Nominate / Award Club Title
  const [showNominate, setShowNominate] = useState(false);
  const [targetRecipientKey, setTargetRecipientKey] = useState('');
  const [targetDefId, setTargetDefId] = useState('');
  const [nomReason, setNomReason] = useState('');
  const [grantImmediately, setGrantImmediately] = useState(true);

  const loadAll = useCallback(async () => {
    const [{ data: defRows }, { data: frameRows }, { data: playerRows }, { data: memberRows }, { data: awardRows }] =
      await Promise.all([
        supabase
          .from('title_definitions')
          .select('id, key, name, rarity, scope_type, icon_asset')
          .or(`club_id.eq.${clubId},scope_type.eq.global`)
          .eq('active', true)
          .order('scope_type', { ascending: false })
          .order('created_at', { ascending: false }),
        supabase
          .from('avatar_frame_definitions')
          .select('id, name, rarity')
          .eq('active', true)
          .order('created_at', { ascending: true }),
        supabase
          .from('players')
          .select('id, name, profile_id')
          .eq('club_id', clubId),
        supabase
          .from('club_members')
          .select('user_id, profiles!club_members_user_id_fkey(display_name, name)')
          .eq('club_id', clubId)
          .eq('status', 'active'),
        supabase
          .from('title_awards')
          .select('id, status, reason, awarded_at, players(name), title_definitions(name, rarity, icon_asset)')
          .eq('club_id', clubId)
          .order('created_at', { ascending: false })
          .limit(30),
      ]);

    const dList = (defRows ?? []) as TitleDefOption[];
    setDefs(dList);
    if (dList.length > 0 && !targetDefId) setTargetDefId(dList[0]!.id);

    const fList = (frameRows ?? []) as Array<{ id: string; name: string; rarity: string }>;
    setFrames(fList);
    if (fList.length > 0 && !newTitleFrameId) setNewTitleFrameId(fList[0]!.id);

    const linked = new Set((playerRows ?? []).map((p) => p.profile_id).filter(Boolean));
    const merged: RecipientOption[] = (playerRows ?? []).map((p) => ({
      key: `player:${p.id}`,
      playerId: p.id,
      profileId: p.profile_id,
      name: p.name,
    }));
    for (const m of memberRows ?? []) {
      if (linked.has(m.user_id)) continue;
      const prof = m.profiles as unknown as { display_name: string | null; name: string } | null;
      merged.push({
        key: `member:${m.user_id}`,
        playerId: null,
        profileId: m.user_id,
        name: prof?.display_name || prof?.name || 'Thành viên CLB',
      });
    }
    merged.sort((a, b) => a.name.localeCompare(b.name, 'vi'));
    setRecipients(merged);
    if (merged.length > 0 && !targetRecipientKey) setTargetRecipientKey(merged[0]!.key);

    setAwards(
      (awardRows ?? []).map((a) => ({
        id: a.id,
        status: a.status,
        reason: a.reason,
        awarded_at: a.awarded_at,
        player: a.players as unknown as TitleAwardRow['player'],
        title_definition: a.title_definitions as unknown as TitleAwardRow['title_definition'],
      })),
    );
    setLoading(false);
  }, [clubId, newTitleFrameId, targetDefId, targetRecipientKey, supabase]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const resolveOrCreatePlayerId = async (recipientKey: string): Promise<string | null> => {
    const r = recipients.find((x) => x.key === recipientKey);
    if (!r) return null;
    if (r.playerId) return r.playerId;
    if (!r.profileId) return null;

    const { data: existing } = await supabase
      .from('players')
      .select('id')
      .eq('club_id', clubId)
      .eq('profile_id', r.profileId)
      .maybeSingle();
    if (existing?.id) return existing.id;

    const { data: created, error } = await supabase
      .from('players')
      .insert({ club_id: clubId, profile_id: r.profileId, name: r.name })
      .select('id')
      .single();
    if (error || !created?.id) {
      setMsg(`Lỗi tạo hồ sơ VĐV: ${error?.message ?? 'Không rõ'}`);
      return null;
    }
    return created.id;
  };

  const handleCreateTitleDef = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitleName.trim()) return;
    setBusyId('create-def');
    setMsg(null);
    const keySlug = `club_${Date.now()}`;
    const { error } = await supabase.from('title_definitions').insert({
      key: keySlug,
      club_id: clubId,
      scope_type: 'club',
      name: newTitleName.trim(),
      category: 'social_club',
      rarity: newTitleRarity,
      progression_type: 'unique',
      unlock_mode: 'manual',
      icon_asset: '👑',
      reward_frame_id: newTitleFrameId || null,
    });
    setBusyId(null);
    if (error) {
      setMsg(`Lỗi tạo danh hiệu CLB: ${error.message}`);
    } else {
      setNewTitleName('');
      setShowCreateDef(false);
      setMsg('Đã tạo danh hiệu CLB mới!');
      await loadAll();
    }
  };

  const handleNominate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetRecipientKey || !targetDefId) return;
    setBusyId('nominate');
    setMsg(null);
    const playerId = await resolveOrCreatePlayerId(targetRecipientKey);
    if (!playerId) {
      setBusyId(null);
      return;
    }
    const { error } = await supabase.rpc('nominate_club_title', {
      p_club_id: clubId,
      p_player_id: playerId,
      p_title_definition_id: targetDefId,
      p_reason: nomReason.trim() || null,
      p_grant_immediately: grantImmediately,
    });
    setBusyId(null);
    if (error) {
      setMsg(`Lỗi đề cử/trao danh hiệu: ${error.message}`);
    } else {
      setNomReason('');
      setShowNominate(false);
      setMsg(grantImmediately ? 'Đã trao danh hiệu & mở khóa khung Avatar!' : 'Đã tạo đề cử chờ duyệt!');
      await loadAll();
    }
  };

  const handleVerify = async (awardId: string, status: 'approved' | 'rejected') => {
    setBusyId(awardId);
    const { error } = await supabase.rpc('verify_title_award', {
      p_award_id: awardId,
      p_status: status,
    });
    setBusyId(null);
    if (error) setMsg(`Lỗi duyệt: ${error.message}`);
    else await loadAll();
  };

  const handleRevoke = async (awardId: string) => {
    const reason = window.prompt('Nhập lý do thu hồi danh hiệu:');
    if (!reason || !reason.trim()) return;
    setBusyId(awardId);
    const { error } = await supabase.rpc('revoke_title_award', {
      p_award_id: awardId,
      p_reason: reason.trim(),
    });
    setBusyId(null);
    if (error) setMsg(`Lỗi thu hồi: ${error.message}`);
    else {
      setMsg('Đã thu hồi danh hiệu & tự động cập nhật khung Avatar.');
      await loadAll();
    }
  };

  return (
    <Card className="border-[#E5E7EB]">
      <CardHeader className="pb-2 flex flex-wrap flex-row items-center justify-between gap-2">
        <CardTitle className="text-base flex items-center gap-2 text-[#0F172A]">
          <Crown className="w-4 h-4 text-[#C9A227]" />
          Danh hiệu PickGo Titles CLB (v1.0)
        </CardTitle>
        {isStaff && (
          <div className="flex flex-wrap gap-1.5">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setShowCreateDef((v) => !v)}
              className="min-h-[36px] rounded-xl text-xs font-semibold"
            >
              <Plus className="w-3.5 h-3.5 mr-1" />
              Tạo Danh hiệu CLB
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => setShowNominate((v) => !v)}
              className="min-h-[36px] rounded-xl bg-[#0F3D2E] text-xs font-bold text-white hover:bg-[#165B43]"
            >
              <ShieldCheck className="w-3.5 h-3.5 mr-1 text-[#C9A227]" />
              Đề cử / Trao Danh hiệu
            </Button>
          </div>
        )}
      </CardHeader>

      <CardContent className="space-y-4">
        {msg && <p className="rounded-xl bg-[#ECFDF5] px-3 py-2 text-xs font-semibold text-[#0F3D2E]">{msg}</p>}

        {showCreateDef && isStaff && (
          <form onSubmit={handleCreateTitleDef} className="space-y-2 rounded-2xl border border-slate-200 bg-[#F8F9FA] p-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <Input
                placeholder="Tên danh hiệu CLB *"
                value={newTitleName}
                onChange={(e) => setNewTitleName(e.target.value)}
                required
                className="h-10 rounded-xl bg-white"
              />
              <select
                value={newTitleRarity}
                onChange={(e) => setNewTitleRarity(e.target.value as typeof newTitleRarity)}
                className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold"
              >
                <option value="common">Phổ thông</option>
                <option value="uncommon">Nổi bật</option>
                <option value="rare">Hiếm</option>
                <option value="epic">Đẳng cấp</option>
                <option value="legendary">Huyền thoại</option>
                <option value="mythic">Độc tôn</option>
              </select>
              <select
                value={newTitleFrameId}
                onChange={(e) => setNewTitleFrameId(e.target.value)}
                className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold"
              >
                {frames.map((f) => (
                  <option key={f.id} value={f.id}>
                    Khung: {f.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" size="sm" variant="outline" onClick={() => setShowCreateDef(false)}>
                Hủy
              </Button>
              <Button type="submit" size="sm" disabled={busyId === 'create-def'} className="bg-[#0F3D2E] text-white">
                Lưu danh hiệu
              </Button>
            </div>
          </form>
        )}

        {showNominate && isStaff && (
          <form onSubmit={handleNominate} className="space-y-2.5 rounded-2xl border border-[#C9A227]/40 bg-[#FFFDF5] p-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <select
                value={targetRecipientKey}
                onChange={(e) => setTargetRecipientKey(e.target.value)}
                className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold"
              >
                {recipients.map((r) => (
                  <option key={r.key} value={r.key}>
                    {r.name}
                  </option>
                ))}
              </select>
              <select
                value={targetDefId}
                onChange={(e) => setTargetDefId(e.target.value)}
                className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold"
              >
                {defs.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name} ({d.scope_type === 'global' ? 'Toàn hệ thống' : 'Theo CLB'})
                  </option>
                ))}
              </select>
            </div>
            <Input
              placeholder="Lý do vinh danh..."
              value={nomReason}
              onChange={(e) => setNomReason(e.target.value)}
              className="h-10 rounded-xl bg-white"
            />
            <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
              <input
                type="checkbox"
                checked={grantImmediately}
                onChange={(e) => setGrantImmediately(e.target.checked)}
              />
              Duyệt &amp; trao ngay (mở khóa khung Avatar đi kèm)
            </label>
            <div className="flex justify-end gap-2">
              <Button type="button" size="sm" variant="outline" onClick={() => setShowNominate(false)}>
                Hủy
              </Button>
              <Button type="submit" size="sm" disabled={busyId === 'nominate'} className="bg-[#0F3D2E] text-white">
                {grantImmediately ? 'Trao danh hiệu' : 'Gửi đề cử'}
              </Button>
            </div>
          </form>
        )}

        {loading ? (
          <div className="flex items-center justify-center py-4 text-xs text-slate-500">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Đang tải danh hiệu CLB...
          </div>
        ) : awards.length === 0 ? (
          <p className="text-xs text-slate-500">Chưa có danh hiệu PickGo Titles nào được cấp trong CLB.</p>
        ) : (
          <div className="divide-y divide-slate-100">
            {awards.map((a) => (
              <div key={a.id} className="py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <p className="font-bold text-[#0F172A]">
                    {a.title_definition?.icon_asset || '👑'} {a.player?.name ?? 'VĐV'} — {a.title_definition?.name ?? 'Danh hiệu'}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    {a.title_definition?.rarity ?? 'common'}
                    {a.reason ? ` • ${a.reason}` : ''}
                  </p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <Badge variant={a.status === 'approved' ? 'success' : a.status === 'revoked' ? 'danger' : 'warning'}>
                    {a.status === 'approved' ? 'Đã trao' : a.status === 'revoked' ? 'Đã thu hồi' : a.status}
                  </Badge>
                  {isStaff && (a.status === 'pending' || a.status === 'needs_evidence') && (
                    <>
                      <Button
                        type="button"
                        size="sm"
                        disabled={busyId === a.id}
                        onClick={() => void handleVerify(a.id, 'approved')}
                        className="h-7 rounded-lg bg-[#0F3D2E] px-2 text-[11px] text-white"
                      >
                        <CheckCircle2 className="w-3 h-3 mr-1" /> Duyệt
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={busyId === a.id}
                        onClick={() => void handleVerify(a.id, 'rejected')}
                        className="h-7 rounded-lg border-red-200 px-2 text-[11px] text-red-600"
                      >
                        <XCircle className="w-3 h-3" />
                      </Button>
                    </>
                  )}
                  {isStaff && a.status === 'approved' && (
                    <button
                      type="button"
                      onClick={() => void handleRevoke(a.id)}
                      title="Thu hồi danh hiệu"
                      className="p-1.5 text-slate-400 hover:text-red-600"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
