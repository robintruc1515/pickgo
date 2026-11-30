'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Award, CheckCircle2, Loader2, Plus, RotateCcw, ShieldCheck, Trophy, XCircle } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';

interface CatalogAward {
  id: string;
  award_type: 'trophy' | 'medal' | 'special_title';
  name: string;
  description: string | null;
  visibility: 'club_only' | 'public';
}

interface ClubAchievementRow {
  id: string;
  player_id: string;
  event_name: string;
  event_date: string;
  result: string;
  verification_status: 'pending' | 'needs_info' | 'verified' | 'rejected';
  player: { name: string } | null;
}

interface ClubGrantRow {
  id: string;
  grant_status: 'planned' | 'granted' | 'revoked';
  granted_at: string | null;
  note: string | null;
  player: { name: string } | null;
  catalog: { name: string; award_type: string } | null;
}

interface ClubPlayerOption {
  id: string;
  name: string;
  profile_id: string | null;
}

interface RecipientOption {
  key: string;
  playerId: string | null;
  profileId: string | null;
  name: string;
  isGhost: boolean;
}

export function ClubAwardsManager({
  clubId,
  isStaff,
}: {
  clubId: string;
  isStaff: boolean;
}) {
  const supabase = createClient();
  const [catalog, setCatalog] = useState<CatalogAward[]>([]);
  const [achievements, setAchievements] = useState<ClubAchievementRow[]>([]);
  const [grants, setGrants] = useState<ClubGrantRow[]>([]);
  const [recipients, setRecipients] = useState<RecipientOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submitLockRef = useRef(false);
  const [msg, setMsg] = useState<string | null>(null);

  // Add catalog award form
  const [showAddCatalog, setShowAddCatalog] = useState(false);
  const [awardName, setAwardName] = useState('');
  const [awardType, setAwardType] = useState<'trophy' | 'medal' | 'special_title'>('trophy');

  // Create achievement on behalf of member / Ghost Player
  const [showAdminAch, setShowAdminAch] = useState(false);
  const [targetPlayerId, setTargetPlayerId] = useState('');
  const [achEvent, setAchEvent] = useState('');
  const [achResult, setAchResult] = useState('');
  const [achDate, setAchDate] = useState(() => new Date().toISOString().slice(0, 10));

  // Direct grant Cup / Danh hiệu for external tournament participation
  const [showDirectGrant, setShowDirectGrant] = useState(false);
  const [grantPlayerId, setGrantPlayerId] = useState('');
  const [grantCatalogId, setGrantCatalogId] = useState('');
  const [grantEventName, setGrantEventName] = useState('');
  const [grantResult, setGrantResult] = useState('');
  const [grantEventDate, setGrantEventDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [grantReason, setGrantReason] = useState('');
  const [selectedCatalogByAch, setSelectedCatalogByAch] = useState<Record<string, string>>({});

  const loadAll = useCallback(async () => {
    const [{ data: catRows }, { data: playerRows }, { data: memberRows }, { data: grantRows }] = await Promise.all([
      supabase
        .from('club_award_catalog')
        .select('id, award_type, name, description, visibility')
        .eq('club_id', clubId)
        .eq('active', true)
        .order('created_at', { ascending: false }),
      supabase
        .from('players')
        .select('id, name, profile_id')
        .eq('club_id', clubId)
        .order('name', { ascending: true }),
      supabase
        .from('club_members')
        .select('user_id, profiles!club_members_user_id_fkey(display_name, name)')
        .eq('club_id', clubId)
        .eq('status', 'active'),
      supabase
        .from('club_award_grants')
        .select('id, grant_status, granted_at, note, players(name), club_award_catalog(name, award_type)')
        .eq('club_id', clubId)
        .order('created_at', { ascending: false })
        .limit(30),
    ]);

    const pList = (playerRows ?? []) as ClubPlayerOption[];
    const linkedProfileIds = new Set(
      pList.map((p) => p.profile_id).filter((id): id is string => Boolean(id)),
    );

    const mergedRecipients: RecipientOption[] = pList.map((p) => ({
      key: `player:${p.id}`,
      playerId: p.id,
      profileId: p.profile_id,
      name: p.name,
      isGhost: !p.profile_id,
    }));

    for (const m of memberRows ?? []) {
      if (linkedProfileIds.has(m.user_id)) continue;
      const prof = m.profiles as unknown as { display_name: string | null; name: string } | null;
      const displayName = prof?.display_name || prof?.name || 'Thành viên CLB';
      mergedRecipients.push({
        key: `member:${m.user_id}`,
        playerId: null,
        profileId: m.user_id,
        name: displayName,
        isGhost: false,
      });
    }

    mergedRecipients.sort((a, b) => a.name.localeCompare(b.name, 'vi'));
    setRecipients(mergedRecipients);
    if (mergedRecipients.length > 0) {
      if (!targetPlayerId) setTargetPlayerId(mergedRecipients[0]!.key);
      if (!grantPlayerId) setGrantPlayerId(mergedRecipients[0]!.key);
    }

    const cList = (catRows ?? []) as CatalogAward[];
    setCatalog(cList);
    if (cList.length > 0 && !grantCatalogId) {
      setGrantCatalogId(cList[0]!.id);
    }
    setGrants(
      (grantRows ?? []).map((g) => ({
        id: g.id,
        grant_status: g.grant_status,
        granted_at: g.granted_at,
        note: g.note,
        player: g.players as unknown as ClubGrantRow['player'],
        catalog: g.club_award_catalog as unknown as ClubGrantRow['catalog'],
      })),
    );

    if (pList.length > 0) {
      const { data: achRows } = await supabase
        .from('external_achievements')
        .select('id, player_id, event_name, event_date, result, verification_status, players(name)')
        .in('player_id', pList.map((p) => p.id))
        .order('created_at', { ascending: false })
        .limit(20);

      setAchievements(
        (achRows ?? []).map((a) => ({
          id: a.id,
          player_id: a.player_id,
          event_name: a.event_name,
          event_date: a.event_date,
          result: a.result,
          verification_status: a.verification_status,
          player: a.players as unknown as ClubAchievementRow['player'],
        })),
      );
    } else {
      setAchievements([]);
    }

    setLoading(false);
  }, [clubId, targetPlayerId, grantPlayerId, grantCatalogId, supabase]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleCreateCatalog = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!awardName.trim()) return;
    setBusyId('catalog');
    setMsg(null);
    const { error } = await supabase.from('club_award_catalog').insert({
      club_id: clubId,
      award_type: awardType,
      name: awardName.trim(),
      visibility: 'club_only',
    });
    setBusyId(null);
    if (error) {
      setMsg(`Không thể tạo danh mục: ${error.message}`);
    } else {
      setAwardName('');
      setShowAddCatalog(false);
      setMsg('Đã thêm phần thưởng mới vào danh mục CLB!');
      await loadAll();
    }
  };

  const resolveOrCreatePlayerId = async (recipientKey: string): Promise<string | null> => {
    const recipient = recipients.find((r) => r.key === recipientKey);
    if (!recipient) return null;
    if (recipient.playerId) return recipient.playerId;
    if (!recipient.profileId) return null;

    const { data: existing } = await supabase
      .from('players')
      .select('id')
      .eq('club_id', clubId)
      .eq('profile_id', recipient.profileId)
      .maybeSingle();

    if (existing?.id) return existing.id;

    const { data: created, error } = await supabase
      .from('players')
      .insert({
        club_id: clubId,
        profile_id: recipient.profileId,
        name: recipient.name,
      })
      .select('id')
      .single();

    if (error || !created?.id) {
      setMsg(`Không thể khởi tạo hồ sơ VĐV trong CLB: ${error?.message ?? 'Không rõ lỗi'}`);
      return null;
    }
    return created.id;
  };

  const handleAdminCreateAch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetPlayerId || !achEvent.trim() || !achResult.trim()) return;
    setBusyId('admin-ach');
    setMsg(null);
    const resolvedPlayerId = await resolveOrCreatePlayerId(targetPlayerId);
    if (!resolvedPlayerId) {
      setBusyId(null);
      return;
    }
    const { error } = await supabase.rpc('submit_external_achievement', {
      p_player_id: resolvedPlayerId,
      p_event_name: achEvent.trim(),
      p_event_date: achDate,
      p_result: achResult.trim(),
      p_club_id: clubId,
      p_created_via: 'admin',
    });
    setBusyId(null);
    if (error) {
      setMsg(`Lỗi tạo thành tích thay VĐV: ${error.message}`);
    } else {
      setAchEvent('');
      setAchResult('');
      setShowAdminAch(false);
      setMsg('Đã tạo hồ sơ thành tích cho VĐV!');
      await loadAll();
    }
  };

  const handleVerify = async (achId: string, status: 'verified' | 'rejected') => {
    setBusyId(achId);
    setMsg(null);
    const { error } = await supabase.rpc('verify_external_achievement', {
      p_achievement_id: achId,
      p_club_id: clubId,
      p_status: status,
    });
    setBusyId(null);
    if (error) {
      setMsg(`Không thể xác minh: ${error.message}`);
    } else {
      setMsg(status === 'verified' ? 'Đã xác minh thành tích!' : 'Đã từ chối thành tích.');
      await loadAll();
    }
  };

  const handleRecognizeAndGrant = async (achId: string) => {
    if (submitLockRef.current || isSubmitting || busyId !== null) return;
    const selectedId = selectedCatalogByAch[achId] || catalog[0]?.id;
    const chosenCatalog = catalog.find((c) => c.id === selectedId) ?? catalog[0];
    if (!chosenCatalog) {
      setMsg('Vui lòng tạo ít nhất 1 Cup/Huy chương trong Danh mục CLB trước.');
      return;
    }
    submitLockRef.current = true;
    setIsSubmitting(true);
    setBusyId(achId);
    setMsg(null);
    try {
      const { error } = await supabase.rpc('create_club_recognition', {
        p_club_id: clubId,
        p_achievement_id: achId,
        p_catalog_award_id: chosenCatalog.id,
        p_reason: 'Vinh danh thành tích giải ngoài cùng CLB',
        p_grant_immediately: true,
      });
      if (error) {
        setMsg(`Lỗi vinh danh: ${error.message}`);
      } else {
        setMsg(`Đã vinh danh & trao "${chosenCatalog.name}" thành công!`);
        await loadAll();
      }
    } finally {
      submitLockRef.current = false;
      setIsSubmitting(false);
      setBusyId(null);
    }
  };

  const handleDirectExternalGrant = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitLockRef.current || isSubmitting || busyId !== null) return;
    if (!grantPlayerId || !grantCatalogId || !grantEventName.trim() || !grantResult.trim()) return;
    submitLockRef.current = true;
    setIsSubmitting(true);
    setBusyId('direct-grant');
    setMsg(null);

    try {
      const resolvedPlayerId = await resolveOrCreatePlayerId(grantPlayerId);
      if (!resolvedPlayerId) return;

      // 1. Tạo hồ sơ thành tích giải ngoài CLB thay VĐV
      const { data: achId, error: achErr } = await supabase.rpc('submit_external_achievement', {
        p_player_id: resolvedPlayerId,
        p_event_name: grantEventName.trim(),
        p_event_date: grantEventDate,
        p_result: grantResult.trim(),
        p_club_id: clubId,
        p_created_via: 'admin',
      });
      if (achErr || !achId) {
        setMsg(`Lỗi tạo thành tích giải ngoài CLB: ${achErr?.message ?? 'Không rõ lỗi'}`);
        return;
      }

      // 2. Xác minh tự động bởi Chủ CLB / Quản trị viên
      const { error: verErr } = await supabase.rpc('verify_external_achievement', {
        p_achievement_id: achId,
        p_club_id: clubId,
        p_status: 'verified',
        p_note: 'Chủ CLB xác nhận thành tích tham gia giải ngoài CLB',
      });
      if (verErr) {
        setMsg(`Lỗi xác minh thành tích: ${verErr.message}`);
        return;
      }

      // 3. Tạo vinh danh & trao Cup/Danh hiệu ngay
      const chosenCatalog = catalog.find((c) => c.id === grantCatalogId);
      const { error: grantErr } = await supabase.rpc('create_club_recognition', {
        p_club_id: clubId,
        p_achievement_id: achId,
        p_catalog_award_id: grantCatalogId,
        p_reason:
          grantReason.trim() ||
          `Vinh danh thành tích tại ${grantEventName.trim()} (${grantResult.trim()})`,
        p_grant_immediately: true,
      });

      if (grantErr) {
        setMsg(`Lỗi trao thưởng: ${grantErr.message}`);
      } else {
        setGrantEventName('');
        setGrantResult('');
        setGrantReason('');
        setShowDirectGrant(false);
        setMsg(`Đã trao "${chosenCatalog?.name ?? 'Cup / Danh hiệu'}" cho thành viên thành công!`);
        await loadAll();
      }
    } finally {
      submitLockRef.current = false;
      setIsSubmitting(false);
      setBusyId(null);
    }
  };

  const handleConfirmPlannedGrant = async (grantId: string) => {
    if (submitLockRef.current || isSubmitting || busyId !== null) return;
    submitLockRef.current = true;
    setIsSubmitting(true);
    setBusyId(grantId);
    setMsg(null);
    try {
      const { error } = await supabase.rpc('confirm_award_grant', {
        p_grant_id: grantId,
      });
      if (error) {
        setMsg(`Lỗi xác nhận trao thưởng: ${error.message}`);
      } else {
        setMsg('Đã xác nhận trao phần thưởng!');
        await loadAll();
      }
    } finally {
      submitLockRef.current = false;
      setIsSubmitting(false);
      setBusyId(null);
    }
  };

  const handleRevokeGrant = async (grantId: string) => {
    const reason = window.prompt('Lý do thu hồi/đính chính phần thưởng:');
    if (!reason || !reason.trim()) return;
    setBusyId(grantId);
    const { error } = await supabase.rpc('revoke_award_grant', {
      p_grant_id: grantId,
      p_reason: reason.trim(),
    });
    setBusyId(null);
    if (error) setMsg(`Lỗi thu hồi: ${error.message}`);
    else await loadAll();
  };

  return (
    <Card className="border-[#E5E7EB]">
      <CardHeader className="pb-2 flex flex-wrap flex-row items-center justify-between gap-2">
        <CardTitle className="text-base flex items-center gap-2 text-[#0F172A]">
          <Award className="w-4 h-4 text-[#C9A227]" />
          Vinh danh &amp; Cup CLB (v1.2)
        </CardTitle>
        {isStaff && (
          <div className="flex flex-wrap gap-1.5">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setShowAddCatalog((v) => !v)}
              className="min-h-[36px] rounded-xl text-xs font-semibold"
            >
              <Plus className="w-3.5 h-3.5 mr-1" />
              Thêm Cup/Danh hiệu
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setShowAdminAch((v) => !v)}
              className="min-h-[36px] rounded-xl text-xs font-semibold"
            >
              <Plus className="w-3.5 h-3.5 mr-1" />
              Tạo thành tích VĐV
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => setShowDirectGrant((v) => !v)}
              className="min-h-[36px] rounded-xl bg-[#0F3D2E] text-xs font-bold text-white hover:bg-[#165B43]"
            >
              <Trophy className="w-3.5 h-3.5 mr-1 text-[#C9A227]" />
              Trao Cup / Danh hiệu
            </Button>
          </div>
        )}
      </CardHeader>

      <CardContent className="space-y-4">
        {msg && (
          <p className="rounded-xl bg-[#ECFDF5] px-3 py-2 text-xs font-semibold text-[#0F3D2E]">
            {msg}
          </p>
        )}

        {showAddCatalog && isStaff && (
          <form onSubmit={handleCreateCatalog} className="space-y-2 rounded-2xl border border-slate-200 bg-[#F8F9FA] p-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <Input
                placeholder="Tên Cup / Huy chương / Danh hiệu..."
                value={awardName}
                onChange={(e) => setAwardName(e.target.value)}
                required
                className="h-10 rounded-xl bg-white"
              />
              <select
                value={awardType}
                onChange={(e) => setAwardType(e.target.value as typeof awardType)}
                className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700"
              >
                <option value="trophy">Cup (Trophy)</option>
                <option value="medal">Huy chương (Medal)</option>
                <option value="special_title">Danh hiệu đặc biệt</option>
              </select>
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" size="sm" variant="outline" onClick={() => setShowAddCatalog(false)}>
                Hủy
              </Button>
              <Button type="submit" size="sm" disabled={busyId === 'catalog'} className="bg-[#0F3D2E] text-white">
                Lưu danh mục
              </Button>
            </div>
          </form>
        )}

        {showAdminAch && isStaff && (
          <form onSubmit={handleAdminCreateAch} className="space-y-2 rounded-2xl border border-slate-200 bg-[#F8F9FA] p-3">
            <p className="text-xs font-bold text-[#0F3D2E]">
              Tạo thành tích thay VĐV (hỗ trợ cả Ghost Player)
            </p>
            <select
              value={targetPlayerId}
              onChange={(e) => setTargetPlayerId(e.target.value)}
              className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold"
            >
              {recipients.map((r) => (
                <option key={r.key} value={r.key}>
                  {r.name} {r.isGhost ? '(Ghost Player)' : ''}
                </option>
              ))}
            </select>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <Input
                placeholder="Tên giải đấu *"
                value={achEvent}
                onChange={(e) => setAchEvent(e.target.value)}
                required
                className="h-10 rounded-xl bg-white"
              />
              <Input
                placeholder="Kết quả *"
                value={achResult}
                onChange={(e) => setAchResult(e.target.value)}
                required
                className="h-10 rounded-xl bg-white"
              />
              <Input
                type="date"
                value={achDate}
                onChange={(e) => setAchDate(e.target.value)}
                required
                className="h-10 rounded-xl bg-white"
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" size="sm" variant="outline" onClick={() => setShowAdminAch(false)}>
                Hủy
              </Button>
              <Button type="submit" size="sm" disabled={busyId === 'admin-ach'} className="bg-[#0F3D2E] text-white">
                Lưu thành tích
              </Button>
            </div>
          </form>
        )}

        {showDirectGrant && isStaff && (
          <form onSubmit={handleDirectExternalGrant} className="space-y-2.5 rounded-2xl border border-[#C9A227]/50 bg-[#FFFDF5] p-3">
            <p className="text-xs font-bold text-[#0F3D2E] flex items-center gap-1.5">
              <Trophy className="w-3.5 h-3.5 text-[#C9A227]" />
              Trao Cup / Danh hiệu cho thành viên tham gia giải ngoài CLB
            </p>
            {catalog.length === 0 ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-800">
                <span>CLB chưa có Cup / Danh hiệu nào trong danh mục. Hãy tạo ít nhất 1 mục trước khi trao.</span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setShowDirectGrant(false);
                    setShowAddCatalog(true);
                  }}
                  className="h-8 rounded-lg border-amber-300 bg-white text-xs font-semibold text-amber-900"
                >
                  + Thêm Cup/Danh hiệu
                </Button>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <select
                    value={grantPlayerId}
                    onChange={(e) => setGrantPlayerId(e.target.value)}
                    className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold"
                    required
                  >
                    {recipients.map((r) => (
                      <option key={r.key} value={r.key}>
                        {r.name} {r.isGhost ? '(Ghost Player)' : ''}
                      </option>
                    ))}
                  </select>
                  <select
                    value={grantCatalogId}
                    onChange={(e) => setGrantCatalogId(e.target.value)}
                    className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold"
                    required
                  >
                    {catalog.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.award_type === 'trophy' ? 'Cup' : c.award_type === 'medal' ? 'Huy chương' : 'Danh hiệu'})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <Input
                    placeholder="Tên giải ngoài CLB *"
                    value={grantEventName}
                    onChange={(e) => setGrantEventName(e.target.value)}
                    required
                    className="h-10 rounded-xl bg-white"
                  />
                  <Input
                    placeholder="Thành tích / Kết quả *"
                    value={grantResult}
                    onChange={(e) => setGrantResult(e.target.value)}
                    required
                    className="h-10 rounded-xl bg-white"
                  />
                  <Input
                    type="date"
                    value={grantEventDate}
                    onChange={(e) => setGrantEventDate(e.target.value)}
                    required
                    className="h-10 rounded-xl bg-white"
                  />
                </div>
                <Input
                  placeholder="Lời chúc / Ghi chú vinh danh (không bắt buộc)"
                  value={grantReason}
                  onChange={(e) => setGrantReason(e.target.value)}
                  className="h-10 rounded-xl bg-white"
                />
                <div className="flex justify-end gap-2">
                  <Button type="button" size="sm" variant="outline" onClick={() => setShowDirectGrant(false)}>
                    Hủy
                  </Button>
                  <Button
                    type="submit"
                    size="sm"
                    disabled={busyId === 'direct-grant'}
                    className="bg-[#0F3D2E] text-white hover:bg-[#165B43]"
                  >
                    {busyId === 'direct-grant' ? 'Đang trao...' : 'Xác nhận trao ngay'}
                  </Button>
                </div>
              </>
            )}
          </form>
        )}

        {loading ? (
          <div className="flex items-center justify-center py-4 text-xs text-slate-500">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Đang tải dữ liệu vinh danh...
          </div>
        ) : (
          <div className="space-y-4">
            {/* Danh mục Cup/Huy chương CLB */}
            {catalog.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {catalog.map((c) => (
                  <span
                    key={c.id}
                    className="inline-flex items-center gap-1 rounded-full border border-[#C9A227]/40 bg-[#FEF3C7]/40 px-2.5 py-1 text-xs font-semibold text-[#0F3D2E]"
                  >
                    <Trophy className="w-3 h-3 text-[#C9A227]" />
                    {c.name}
                  </span>
                ))}
              </div>
            )}

            {/* Hàng chờ xác minh & Vinh danh */}
            {isStaff && achievements.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Hồ sơ thành tích VĐV ({achievements.length})
                </p>
                <div className="divide-y divide-slate-100">
                  {achievements.map((a) => (
                    <div key={a.id} className="py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <p className="font-bold text-[#0F172A]">
                          {a.player?.name ?? 'VĐV'} — {a.event_name} ({a.result})
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {new Date(a.event_date).toLocaleDateString('vi-VN')} • Trạng thái:{' '}
                          <strong>{a.verification_status}</strong>
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        {(a.verification_status === 'pending' || a.verification_status === 'needs_info') && (
                          <>
                            <Button
                              type="button"
                              size="sm"
                              disabled={busyId === a.id}
                              onClick={() => void handleVerify(a.id, 'verified')}
                              className="h-8 rounded-lg bg-[#0F3D2E] px-2.5 text-[11px] font-bold text-white"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5 mr-1" />
                              Xác minh
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={busyId === a.id}
                              onClick={() => void handleVerify(a.id, 'rejected')}
                              className="h-8 rounded-lg border-red-200 px-2 text-[11px] text-red-600"
                            >
                              <XCircle className="w-3.5 h-3.5" />
                            </Button>
                          </>
                        )}
                        {a.verification_status === 'rejected' && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={busyId === a.id}
                            onClick={() => void handleVerify(a.id, 'verified')}
                            className="h-8 rounded-lg border-slate-200 px-2.5 text-[11px] font-semibold text-[#0F3D2E]"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5 mr-1" />
                            Xác minh lại
                          </Button>
                        )}
                        {a.verification_status === 'verified' && (
                          <>
                            {catalog.length > 0 && (
                              <select
                                value={selectedCatalogByAch[a.id] ?? catalog[0]?.id ?? ''}
                                onChange={(e) =>
                                  setSelectedCatalogByAch((prev) => ({
                                    ...prev,
                                    [a.id]: e.target.value,
                                  }))
                                }
                                className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-semibold text-slate-700"
                              >
                                {catalog.map((c) => (
                                  <option key={c.id} value={c.id}>
                                    {c.name}
                                  </option>
                                ))}
                              </select>
                            )}
                            <Button
                              type="button"
                              size="sm"
                              disabled={busyId === a.id}
                              onClick={() => void handleRecognizeAndGrant(a.id)}
                              className="h-8 rounded-lg bg-[#C9A227] px-2.5 text-[11px] font-bold text-[#0F172A] hover:bg-[#b5901f]"
                            >
                              <ShieldCheck className="w-3.5 h-3.5 mr-1" />
                              Vinh danh &amp; Trao
                            </Button>
                          </>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Danh sách Cup/Danh hiệu đã trao */}
            <div className="space-y-2">
              <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Lịch sử trao thưởng CLB ({grants.length})
              </p>
              {grants.length === 0 ? (
                <p className="text-xs text-slate-500">Chưa có phần thưởng nào được trao.</p>
              ) : (
                <div className="divide-y divide-slate-100">
                  {grants.map((g) => (
                    <div key={g.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <p className="font-bold text-[#0F172A] truncate">
                          {g.player?.name ?? 'VĐV'} — {g.catalog?.name ?? 'Danh hiệu'}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {g.granted_at ? new Date(g.granted_at).toLocaleDateString('vi-VN') : 'Dự kiến'}
                          {g.note ? ` • ${g.note}` : ''}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <Badge
                          variant={
                            g.grant_status === 'granted'
                              ? 'success'
                              : g.grant_status === 'revoked'
                                ? 'danger'
                                : 'warning'
                          }
                        >
                          {g.grant_status === 'granted' ? 'Đã trao' : g.grant_status === 'revoked' ? 'Đã thu hồi' : 'Dự kiến'}
                        </Badge>
                        {isStaff && g.grant_status === 'planned' && (
                          <Button
                            type="button"
                            size="sm"
                            disabled={busyId === g.id}
                            onClick={() => void handleConfirmPlannedGrant(g.id)}
                            className="h-7 rounded-lg bg-[#0F3D2E] px-2 text-[11px] font-bold text-white"
                          >
                            Xác nhận trao
                          </Button>
                        )}
                        {isStaff && g.grant_status === 'granted' && (
                          <button
                            type="button"
                            onClick={() => void handleRevokeGrant(g.id)}
                            title="Thu hồi phần thưởng"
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
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
