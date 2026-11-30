'use client';

import { useEffect, useState, useCallback, useRef } from 'react';
import { BarChart3, Lock, Pin, Plus, CheckCircle2, EyeOff } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { UserProfileLink } from '@/components/UserProfileLink';
import { Badge } from '@/components/ui/badge';

interface PollSummary {
  poll: {
    id: string;
    club_id: string;
    created_by: string;
    question: string;
    is_anonymous: boolean;
    allow_multiple_choices: boolean;
    allow_add_options: boolean;
    hide_results_before_vote: boolean;
    closes_at: string | null;
    closed_at: string | null;
    is_closed: boolean;
  };
  has_voted: boolean;
  my_choice_ids: string[];
  choices: Array<{
    id: string;
    label: string;
    vote_count: number | null;
    voters: Array<{ user_id: string; display_name: string; avatar_url: string | null }>;
  }>;
}

export function PollCard({
  pollId,
  currentUserId,
  isStaff,
  onPinPoll,
}: {
  pollId: string;
  currentUserId: string | null;
  isStaff: boolean;
  onPinPoll?: (pollId: string) => void | Promise<void>;
}) {
  const supabase = createClient();
  const [summary, setSummary] = useState<PollSummary | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [newOption, setNewOption] = useState('');
  const [busy, setBusy] = useState(false);
  const broadcastChRef = useRef<ReturnType<typeof supabase.channel> | null>(null);

  const loadSummary = useCallback(async () => {
    const { data } = await supabase.rpc('get_club_poll_summary', { p_poll_id: pollId });
    if (data) {
      const parsed = data as unknown as PollSummary;
      setSummary(parsed);
      setSelectedIds(parsed.my_choice_ids ?? []);
    }
  }, [supabase, pollId]);

  useEffect(() => {
    let isActive = true;
    void loadSummary();
    // Lightweight Realtime Broadcast (NO club_poll_ballots DB subscription!)
    const ch = supabase
      .channel(`poll-broadcast-${pollId}`)
      .on('broadcast', { event: 'poll_updated' }, () => {
        if (isActive) {
          void loadSummary();
        }
      })
      .subscribe();
    broadcastChRef.current = ch;

    return () => {
      isActive = false;
      broadcastChRef.current = null;
      void supabase.removeChannel(ch);
    };
  }, [loadSummary, supabase, pollId]);

  const broadcastUpdate = async () => {
    if (!broadcastChRef.current) return;
    await broadcastChRef.current.send({
      type: 'broadcast',
      event: 'poll_updated',
      payload: { pollId },
    });
  };

  const handleToggleChoice = async (choiceId: string) => {
    if (!summary || summary.poll.is_closed) return;
    const next = summary.poll.allow_multiple_choices
      ? selectedIds.includes(choiceId)
        ? selectedIds.filter((id) => id !== choiceId)
        : [...selectedIds, choiceId]
      : [choiceId];

    setSelectedIds(next);
    setBusy(true);
    const { data } = await supabase.rpc('cast_club_poll_vote', {
      p_poll_id: pollId,
      p_choice_ids: next,
    });
    setBusy(false);
    if (data) {
      setSummary(data as unknown as PollSummary);
      void broadcastUpdate();
    }
  };

  const handleAddOption = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newOption.trim() || !summary) return;
    setBusy(true);
    await supabase.from('club_poll_choices').insert({
      poll_id: pollId,
      label: newOption.trim(),
      created_by: currentUserId,
      sort_order: summary.choices.length,
    });
    setNewOption('');
    setBusy(false);
    await loadSummary();
    void broadcastUpdate();
  };

  const handleCloseNow = async () => {
    setBusy(true);
    await supabase
      .from('club_polls')
      .update({ closed_at: new Date().toISOString() })
      .eq('id', pollId);
    setBusy(false);
    await loadSummary();
    void broadcastUpdate();
  };

  if (!summary) {
    return (
      <div className="p-3 rounded-xl border bg-gray-50 text-xs text-gray-500">
        Đang tải bình chọn...
      </div>
    );
  }

  const { poll, choices } = summary;
  const totalVotes = choices.reduce((s, c) => s + (c.vote_count ?? 0), 0);
  const canManage = isStaff || poll.created_by === currentUserId;

  return (
    <div className="rounded-2xl border border-green-200 bg-white p-4 space-y-3 shadow-sm">
      <div className="flex items-start justify-between gap-2">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant="success">
              <BarChart3 className="w-3 h-3 mr-1" />
              Bình chọn
            </Badge>
            {poll.is_anonymous && <Badge variant="purple">Bình chọn ẩn danh</Badge>}
            {poll.allow_multiple_choices && <Badge variant="info">Chọn nhiều</Badge>}
            {poll.is_closed && (
              <Badge variant="warning">
                <Lock className="w-3 h-3 mr-1" />
                Đã khóa
              </Badge>
            )}
          </div>
          <h4 className="font-bold text-gray-900 text-base">{poll.question}</h4>
        </div>
      </div>

      {poll.hide_results_before_vote && !summary.has_voted && !poll.is_closed && (
        <div className="text-xs text-gray-500 flex items-center gap-1">
          <EyeOff className="w-3.5 h-3.5" />
          Kết quả sẽ hiển thị sau khi bạn bình chọn.
        </div>
      )}

      <div className="space-y-2">
        {choices.map((c) => {
          const isMine = selectedIds.includes(c.id);
          const pct =
            c.vote_count !== null && totalVotes > 0
              ? Math.round((c.vote_count / totalVotes) * 100)
              : 0;

          return (
            <button
              key={c.id}
              type="button"
              disabled={busy || poll.is_closed}
              onClick={() => void handleToggleChoice(c.id)}
              className={`w-full text-left relative overflow-hidden rounded-xl border p-3 min-h-[48px] transition ${
                isMine ? 'border-green-600 ring-1 ring-green-600 bg-green-50/40' : 'border-gray-200 bg-white hover:bg-gray-50'
              }`}
            >
              {c.vote_count !== null && (
                <div
                  className="absolute inset-y-0 left-0 bg-green-100/70 transition-all"
                  style={{ width: `${pct}%` }}
                />
              )}
              <div className="relative flex items-center justify-between gap-2">
                <span className="font-medium text-sm text-gray-900 flex items-center gap-1.5">
                  {isMine && <CheckCircle2 className="w-4 h-4 text-green-600 shrink-0" />}
                  {c.label}
                </span>
                {c.vote_count !== null && (
                  <span className="text-xs font-bold text-gray-700 shrink-0">
                    {c.vote_count} ({pct}%)
                  </span>
                )}
              </div>

              {!poll.is_anonymous && c.voters.length > 0 && (
                <div className="relative flex flex-wrap gap-1 mt-1.5">
                  {c.voters.slice(0, 6).map((v) => (
                    <UserProfileLink
                      key={v.user_id}
                      userId={v.user_id}
                      stopPropagation
                      className="inline-flex items-center gap-1 text-[11px] bg-white/90 border rounded-full px-2 py-0.5 text-gray-700 hover:border-[#0F3D2E] hover:text-[#0F3D2E]"
                    >
                      {v.display_name}
                    </UserProfileLink>
                  ))}
                  {c.voters.length > 6 && (
                    <span className="text-[11px] text-gray-500">+{c.voters.length - 6}</span>
                  )}
                </div>
              )}
            </button>
          );
        })}
      </div>

      {poll.allow_add_options && !poll.is_closed && (
        <form onSubmit={handleAddOption} className="flex gap-2">
          <Input
            value={newOption}
            onChange={(e) => setNewOption(e.target.value)}
            placeholder="+ Thêm phương án..."
            className="min-h-[44px]"
          />
          <Button type="submit" variant="outline" disabled={busy || !newOption.trim()} className="min-h-[44px]">
            <Plus className="w-4 h-4" />
            Thêm
          </Button>
        </form>
      )}

      {canManage && (
        <div className="flex flex-wrap gap-2 pt-1 border-t">
          {!poll.is_closed && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void handleCloseNow()}
              className="min-h-[40px] text-xs"
            >
              <Lock className="w-3.5 h-3.5" />
              Khóa bình chọn ngay
            </Button>
          )}
          {onPinPoll && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void onPinPoll(poll.id)}
              className="min-h-[40px] text-xs"
            >
              <Pin className="w-3.5 h-3.5" />
              Ghim lên đầu kênh
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
