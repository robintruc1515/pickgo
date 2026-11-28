'use client';

import { useEffect, useState, useCallback } from 'react';
import { Vote, Trophy, Lock, CheckCircle2, Loader2 } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';

interface VoteRow {
  id: string;
  team_id: string;
  voter_name: string;
  voter_phone: string | null;
  voter_fingerprint: string;
}

function getOrCreateFingerprint(): string {
  if (typeof window === 'undefined') return 'ssr';
  const key = 'tournamentos_voter_fp';
  let fp = localStorage.getItem(key);
  if (!fp) {
    fp = crypto.randomUUID();
    localStorage.setItem(key, fp);
  }
  return fp;
}

export function ChampionVoteWidget({
  tournamentId,
  tournamentStatus,
  votingLocksAt,
  teams,
  championTeamId,
}: {
  tournamentId: string;
  tournamentStatus: string;
  votingLocksAt: string | null;
  teams: Array<{ id: string; name: string }>;
  championTeamId: string | null;
}) {
  const supabase = createClient();
  const [votes, setVotes] = useState<VoteRow[]>([]);
  const [selectedTeamId, setSelectedTeamId] = useState(teams[0]?.id ?? '');
  const [voterName, setVoterName] = useState('');
  const [voterPhone, setVoterPhone] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [msg, setMsg] = useState('');
  const [myVoteTeamId, setMyVoteTeamId] = useState<string | null>(null);

  const isLocked =
    tournamentStatus === 'in_progress' ||
    tournamentStatus === 'completed' ||
    tournamentStatus === 'cancelled' ||
    (votingLocksAt ? new Date(votingLocksAt).getTime() <= Date.now() : false);

  const loadVotes = useCallback(async () => {
    const { data } = await supabase
      .from('champion_votes')
      .select('id, team_id, voter_name, voter_phone, voter_fingerprint')
      .eq('tournament_id', tournamentId);
    const rows = (data as VoteRow[]) ?? [];
    setVotes(rows);

    const fp = getOrCreateFingerprint();
    const mine = rows.find((r) => r.voter_fingerprint === fp);
    if (mine) setMyVoteTeamId(mine.team_id);
  }, [supabase, tournamentId]);

  useEffect(() => {
    void loadVotes();
  }, [loadVotes]);

  const handleVote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isLocked || !selectedTeamId || !voterName.trim()) return;
    setSubmitting(true);
    setMsg('');

    const fp = getOrCreateFingerprint();
    const { error } = await supabase.from('champion_votes').insert({
      tournament_id: tournamentId,
      team_id: selectedTeamId,
      voter_name: voterName.trim(),
      voter_phone: voterPhone.trim() || null,
      voter_fingerprint: fp,
    });

    setSubmitting(false);
    if (error) {
      if (error.code === '23505') {
        setMsg('Thiết bị này đã bình chọn trước đó!');
      } else {
        setMsg(`Không thể gửi bình chọn: ${error.message}`);
      }
    } else {
      setMsg('Đã ghi nhận dự đoán của bạn! Chúc bạn may mắn.');
      void loadVotes();
    }
  };

  const teamMap = new Map(teams.map((t) => [t.id, t.name]));
  const voteCounts = new Map<string, number>();
  for (const v of votes) {
    voteCounts.set(v.team_id, (voteCounts.get(v.team_id) ?? 0) + 1);
  }

  const winners =
    tournamentStatus === 'completed' && championTeamId
      ? votes.filter((v) => v.team_id === championTeamId)
      : [];

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base flex items-center justify-between">
          <span className="flex items-center gap-2">
            <Vote className="w-4 h-4 text-green-600" />
            Mini-game: Bình chọn Đội Vô Địch ({votes.length} lượt)
          </span>
          {isLocked ? (
            <Badge variant="warning">
              <Lock className="w-3 h-3 mr-1" />
              Đã khóa bình chọn
            </Badge>
          ) : (
            <Badge variant="success">Đang mở bình chọn</Badge>
          )}
        </CardTitle>
        <CardDescription>
          Mỗi người chỉ được bình chọn 1 lần. Tự động khóa khi giải bắt đầu và lọc người đoán đúng khi kết thúc.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {!isLocked && !myVoteTeamId && teams.length > 0 && (
          <form onSubmit={handleVote} className="grid grid-cols-1 sm:grid-cols-4 gap-2">
            <select
              value={selectedTeamId}
              onChange={(e) => setSelectedTeamId(e.target.value)}
              className="h-10 rounded-lg border border-gray-300 bg-white px-2 text-sm"
            >
              {teams.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} ({voteCounts.get(t.id) ?? 0} phiếu)
                </option>
              ))}
            </select>
            <Input
              placeholder="Tên của bạn *"
              value={voterName}
              onChange={(e) => setVoterName(e.target.value)}
              required
            />
            <Input
              placeholder="SĐT nhận quà (tùy chọn)"
              value={voterPhone}
              onChange={(e) => setVoterPhone(e.target.value)}
            />
            <Button type="submit" disabled={submitting}>
              {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
              Bình chọn ngay
            </Button>
          </form>
        )}

        {myVoteTeamId && (
          <div className="flex items-center gap-2 text-xs p-2.5 rounded-lg bg-green-50 border border-green-200 text-green-800">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            Bạn đã bình chọn cho: <strong>{teamMap.get(myVoteTeamId) ?? 'Đội đã chọn'}</strong>
          </div>
        )}

        {msg && (
          <p className="text-xs text-gray-700 bg-gray-50 border rounded-lg px-3 py-2">{msg}</p>
        )}

        {tournamentStatus === 'completed' && championTeamId && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 space-y-1.5">
            <div className="text-xs font-semibold text-amber-900 flex items-center gap-1.5">
              <Trophy className="w-4 h-4 text-amber-600" />
              Danh sách đoán đúng Nhà vô địch ({teamMap.get(championTeamId)}): {winners.length} người
            </div>
            {winners.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {winners.map((w) => (
                  <Badge key={w.id} variant="warning">
                    {w.voter_name}
                  </Badge>
                ))}
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
