'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Award, CheckCircle2, Clock, Loader2, Medal, Plus, ShieldAlert, Trophy, Upload } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { TitlesAndFramesSection } from '@/components/social/titles-and-frames-section';
import { CelebrationSettingsPanel } from '@/components/celebration/CelebrationSettingsPanel';
import { CelebrationHistoryPanel } from '@/components/celebration/CelebrationHistoryPanel';

interface PlayerOption {
  id: string;
  club_id: string;
  name: string;
}

interface ExternalAchievementItem {
  id: string;
  player_id: string;
  event_name: string;
  organizer: string | null;
  event_date: string;
  discipline: string | null;
  result: string;
  verification_status: 'pending' | 'needs_info' | 'verified' | 'rejected';
  verification_note: string | null;
  created_via: 'self' | 'admin';
}

interface AwardGrantItem {
  id: string;
  club_id: string;
  grant_status: 'planned' | 'granted' | 'revoked';
  granted_at: string | null;
  note: string | null;
  catalog: {
    name: string;
    award_type: 'trophy' | 'medal' | 'special_title';
  } | null;
  club: {
    name: string;
  } | null;
}

const STATUS_META: Record<
  ExternalAchievementItem['verification_status'],
  { label: string; variant: 'warning' | 'info' | 'success' | 'danger' }
> = {
  pending: { label: 'Chờ xác minh', variant: 'warning' },
  needs_info: { label: 'Cần bổ sung', variant: 'info' },
  verified: { label: 'Đã xác minh', variant: 'success' },
  rejected: { label: 'Từ chối', variant: 'danger' },
};

export function TrophyCabinetPanel({
  currentUserId,
  activeClubs = [],
}: {
  currentUserId: string;
  activeClubs?: Array<{ id: string; name: string; role: string }>;
}) {
  const supabase = createClient();
  const [players, setPlayers] = useState<PlayerOption[]>([]);
  const [achievements, setAchievements] = useState<ExternalAchievementItem[]>([]);
  const [grants, setGrants] = useState<AwardGrantItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [clubFilter, setClubFilter] = useState<string>('all');

  // Submit form
  const [showForm, setShowForm] = useState(false);
  const [selectedPlayerId, setSelectedPlayerId] = useState('');
  const [eventName, setEventName] = useState('');
  const [organizer, setOrganizer] = useState('');
  const [eventDate, setEventDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [discipline, setDiscipline] = useState('');
  const [result, setResult] = useState('');
  const [sourceUrl, setSourceUrl] = useState('');
  const [evidenceFile, setEvidenceFile] = useState<File | null>(null);
  const [evidenceVis, setEvidenceVis] = useState<'private' | 'club_only' | 'public'>('club_only');
  const [submitting, setSubmitting] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const loadCabinet = useCallback(async () => {
    const { data: myPlayers } = await supabase
      .from('players')
      .select('id, club_id, name')
      .eq('profile_id', currentUserId);

    const playerList = (myPlayers ?? []) as PlayerOption[];
    setPlayers(playerList);
    if (playerList.length > 0 && !selectedPlayerId) {
      setSelectedPlayerId(playerList[0]!.id);
    }

    if (playerList.length === 0) {
      setAchievements([]);
      setGrants([]);
      setLoading(false);
      return;
    }

    const playerIds = playerList.map((p) => p.id);
    const [{ data: achRows }, { data: grantRows }] = await Promise.all([
      supabase
        .from('external_achievements')
        .select('id, player_id, event_name, organizer, event_date, discipline, result, verification_status, verification_note, created_via')
        .in('player_id', playerIds)
        .order('event_date', { ascending: false }),
      supabase
        .from('club_award_grants')
        .select('id, club_id, grant_status, granted_at, note, club_award_catalog(name, award_type), clubs(name)')
        .in('player_id', playerIds)
        .neq('grant_status', 'revoked')
        .order('created_at', { ascending: false }),
    ]);

    const uniqueAchievements = Array.from(
      new Map(((achRows ?? []) as ExternalAchievementItem[]).map((a) => [a.id, a])).values(),
    );
    setAchievements(uniqueAchievements);

    const seenGrantIds = new Set<string>();
    const uniqueGrants: AwardGrantItem[] = [];
    for (const g of grantRows ?? []) {
      if (seenGrantIds.has(g.id)) continue;
      seenGrantIds.add(g.id);
      uniqueGrants.push({
        id: g.id,
        club_id: g.club_id,
        grant_status: g.grant_status,
        granted_at: g.granted_at,
        note: g.note,
        catalog: g.club_award_catalog as unknown as AwardGrantItem['catalog'],
        club: g.clubs as unknown as AwardGrantItem['club'],
      });
    }
    setGrants(uniqueGrants);
    setLoading(false);
  }, [currentUserId, selectedPlayerId, supabase]);

  useEffect(() => {
    void loadCabinet();
  }, [loadCabinet]);

  const handleSubmitAchievement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPlayerId || !eventName.trim() || !result.trim()) return;
    setSubmitting(true);
    setMsg(null);

    try {
      const { data: achId, error: rpcErr } = await supabase.rpc('submit_external_achievement', {
        p_player_id: selectedPlayerId,
        p_event_name: eventName.trim(),
        p_event_date: eventDate,
        p_result: result.trim(),
        p_organizer: organizer.trim() || null,
        p_discipline: discipline.trim() || null,
        p_source_url: sourceUrl.trim() || null,
        p_created_via: 'self',
      });

      if (rpcErr || !achId) {
        throw new Error(rpcErr?.message || 'Không thể gửi thành tích.');
      }

      if (evidenceFile) {
        const ext = evidenceFile.name.split('.').pop()?.toLowerCase() || 'jpg';
        const path = `${currentUserId}/${achId}-${Date.now()}.${ext}`;
        const { error: upErr } = await supabase.storage
          .from('achievement-evidence')
          .upload(path, evidenceFile, { upsert: false });

        if (!upErr) {
          await supabase.from('achievement_evidence').insert({
            achievement_id: achId,
            storage_bucket: 'achievement-evidence',
            storage_path: path,
            evidence_type: 'certificate',
            visibility: evidenceVis,
            uploaded_by: currentUserId,
          });
        }
      }

      setEventName('');
      setOrganizer('');
      setDiscipline('');
      setResult('');
      setSourceUrl('');
      setEvidenceFile(null);
      setShowForm(false);
      setMsg('Đã gửi thành tích chờ CLB xác minh!');
      await loadCabinet();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Lỗi gửi thành tích.');
    } finally {
      setSubmitting(false);
    }
  };

  const filteredGrants = useMemo(
    () => (clubFilter === 'all' ? grants : grants.filter((g) => g.club_id === clubFilter)),
    [grants, clubFilter],
  );

  return (
    <Card className="border-[#E5E7EB]">
      <CardContent className="p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-[#0F172A] flex items-center gap-1.5">
              <Trophy className="w-4 h-4 text-[#C9A227]" />
              Tủ Cúp &amp; Thành tích cá nhân (v1.2)
            </h3>
            <p className="text-[11px] text-slate-500">
              Khai báo thành tích giải ngoài &amp; lưu giữ Cup/Huy chương được CLB vinh danh
            </p>
          </div>
        </div>

        {msg && (
          <p className="rounded-xl bg-[#ECFDF5] px-3 py-2 text-xs font-semibold text-[#0F3D2E]">
            {msg}
          </p>
        )}

        <TitlesAndFramesSection
          currentUserId={currentUserId}
          playerIds={players.map((p) => p.id)}
        />

        {activeClubs.length > 1 && grants.length > 0 && (
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            <button
              type="button"
              onClick={() => setClubFilter('all')}
              className={`rounded-full px-3 py-1 text-xs font-semibold shrink-0 ${
                clubFilter === 'all' ? 'bg-[#0F3D2E] text-white' : 'bg-slate-100 text-slate-600'
              }`}
            >
              Tất cả CLB
            </button>
            {activeClubs.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setClubFilter(c.id)}
                className={`rounded-full px-3 py-1 text-xs font-semibold shrink-0 ${
                  clubFilter === c.id ? 'bg-[#0F3D2E] text-white' : 'bg-slate-100 text-slate-600'
                }`}
              >
                {c.name}
              </button>
            ))}
          </div>
        )}

        {loading ? (
          <div className="flex items-center py-4 text-xs text-slate-500">
            <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#0F3D2E]" />
            Đang tải tủ cúp...
          </div>
        ) : (
          <div className="space-y-3">
            {/* Cup & Huy chương được CLB trao */}
            {filteredGrants.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Cup &amp; Danh hiệu được CLB trao ({filteredGrants.length})
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {filteredGrants.map((g) => (
                    <div
                      key={g.id}
                      className="flex items-center gap-2.5 rounded-xl border border-[#C9A227]/40 bg-[#FEF3C7]/40 p-2.5"
                    >
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#0F3D2E] text-[#C9A227]">
                        {g.catalog?.award_type === 'medal' ? (
                          <Medal className="h-4 w-4" />
                        ) : g.catalog?.award_type === 'special_title' ? (
                          <Award className="h-4 w-4" />
                        ) : (
                          <Trophy className="h-4 w-4" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-bold text-[#0F172A]">
                          {g.catalog?.name ?? 'Danh hiệu CLB'}
                        </p>
                        <p className="truncate text-[11px] text-slate-600">
                          {g.club?.name ?? 'CLB'} •{' '}
                          {g.grant_status === 'granted' ? 'Đã trao' : 'Dự kiến trao'}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Thành tích tự khai báo / Ban quản trị tạo */}
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Thành tích giải đấu ngoài ({achievements.length})
                </p>
                {players.length > 0 && (
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => setShowForm((v) => !v)}
                    className="min-h-[44px] shrink-0 rounded-xl bg-[#0F3D2E] px-3.5 text-xs font-bold text-white hover:bg-[#165B43]"
                  >
                    <Plus className="w-4 h-4 mr-1 text-[#C9A227]" />
                    Khai báo thành tích
                  </Button>
                )}
              </div>
              {showForm && (
                <form onSubmit={handleSubmitAchievement} className="space-y-2.5 rounded-2xl border border-[#0F3D2E]/20 bg-[#F8F9FA] p-3">
                  <Input
                    placeholder="Tên giải đấu (VD: Giải Pickleball Mở rộng Q7) *"
                    value={eventName}
                    onChange={(e) => setEventName(e.target.value)}
                    required
                    className="h-10 rounded-xl bg-white"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <Input
                      placeholder="Kết quả (VD: Vô địch / Á quân) *"
                      value={result}
                      onChange={(e) => setResult(e.target.value)}
                      required
                      className="h-10 rounded-xl bg-white"
                    />
                    <Input
                      type="date"
                      value={eventDate}
                      onChange={(e) => setEventDate(e.target.value)}
                      required
                      className="h-10 rounded-xl bg-white"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <Input
                      placeholder="Đơn vị tổ chức"
                      value={organizer}
                      onChange={(e) => setOrganizer(e.target.value)}
                      className="h-10 rounded-xl bg-white"
                    />
                    <Input
                      placeholder="Nội dung (VD: Đôi Nam 6.0)"
                      value={discipline}
                      onChange={(e) => setDiscipline(e.target.value)}
                      className="h-10 rounded-xl bg-white"
                    />
                  </div>
                  <Input
                    placeholder="Link kết quả / bài viết (tùy chọn)"
                    value={sourceUrl}
                    onChange={(e) => setSourceUrl(e.target.value)}
                    className="h-10 rounded-xl bg-white"
                  />

                  <div className="flex flex-wrap items-center gap-2">
                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50">
                      <Upload className="w-3.5 h-3.5 text-[#0F3D2E]" />
                      {evidenceFile ? evidenceFile.name : 'Đính kèm ảnh minh chứng'}
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => setEvidenceFile(e.target.files?.[0] ?? null)}
                      />
                    </label>
                    <select
                      value={evidenceVis}
                      onChange={(e) => setEvidenceVis(e.target.value as typeof evidenceVis)}
                      className="h-9 rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700"
                    >
                      <option value="club_only">Minh chứng: Nội bộ CLB</option>
                      <option value="private">Minh chứng: Riêng tư</option>
                      <option value="public">Minh chứng: Công khai</option>
                    </select>
                  </div>

                  <div className="flex justify-end gap-2 pt-1">
                    <Button type="button" variant="outline" size="sm" onClick={() => setShowForm(false)}>
                      Hủy
                    </Button>
                    <Button
                      type="submit"
                      size="sm"
                      disabled={submitting}
                      className="bg-[#0F3D2E] text-white hover:bg-[#165B43]"
                    >
                      {submitting && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
                      Gửi xác minh
                    </Button>
                  </div>
                </form>
              )}
              {achievements.length === 0 ? (
                <p className="text-xs text-slate-500">
                  Chưa có thành tích nào được khai báo.
                </p>
              ) : (
                <div className="divide-y divide-slate-100">
                  {achievements.map((a) => {
                    const meta = STATUS_META[a.verification_status];
                    return (
                      <div key={a.id} className="py-2 flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-[#0F172A] truncate">
                            {a.event_name} — <span className="text-[#0F3D2E]">{a.result}</span>
                          </p>
                          <p className="text-[11px] text-slate-500">
                            {new Date(a.event_date).toLocaleDateString('vi-VN')}
                            {a.discipline ? ` • ${a.discipline}` : ''}
                            {a.organizer ? ` • ${a.organizer}` : ''}
                          </p>
                          {a.verification_note && (
                            <p className="text-[11px] text-amber-800 mt-0.5 flex items-center gap-1">
                              <ShieldAlert className="w-3 h-3 shrink-0" />
                              {a.verification_note}
                            </p>
                          )}
                        </div>
                        <Badge variant={meta.variant} className="shrink-0">
                          {a.verification_status === 'verified' ? (
                            <CheckCircle2 className="w-3 h-3 mr-1" />
                          ) : (
                            <Clock className="w-3 h-3 mr-1" />
                          )}
                          {meta.label}
                        </Badge>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}
        <CelebrationSettingsPanel currentUserId={currentUserId} />
        <CelebrationHistoryPanel currentUserId={currentUserId} />
      </CardContent>
    </Card>
  );
}
