'use client';

import { useState } from 'react';
import { BarChart3, Plus, Trash2, X, Loader2 } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

import {
  ChristmasFairyLights,
  FestiveSnowflakeBadge,
} from '@/components/festive/christmas-decorations';

export function PollCreatorModal({
  open,
  clubId,
  channelId,
  postId,
  onClose,
  onCreated,
}: {
  open: boolean;
  clubId: string;
  channelId?: string | null;
  postId?: string | null;
  onClose: () => void;
  onCreated: (pollId: string, question: string) => void | Promise<void>;
}) {
  const supabase = createClient();
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState(['', '']);
  const [isAnonymous, setIsAnonymous] = useState(false);
  const [allowMultiple, setAllowMultiple] = useState(false);
  const [allowAddOptions, setAllowAddOptions] = useState(false);
  const [hideBeforeVote, setHideBeforeVote] = useState(false);
  const [closesAt, setClosesAt] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  if (!open) return null;

  const handleAddOption = () => setOptions((prev) => [...prev, '']);
  const handleRemoveOption = (idx: number) => {
    if (options.length <= 2) return;
    setOptions((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanOptions = options.map((o) => o.trim()).filter(Boolean);
    if (!question.trim() || cleanOptions.length < 2) {
      setError('Vui lòng nhập câu hỏi và ít nhất 2 phương án.');
      return;
    }

    setSaving(true);
    setError('');

    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      setError('Phiên đăng nhập đã hết hạn.');
      setSaving(false);
      return;
    }

    const { data: poll, error: pollErr } = await supabase
      .from('club_polls')
      .insert({
        club_id: clubId,
        channel_id: channelId ?? null,
        post_id: postId ?? null,
        created_by: user.id,
        question: question.trim(),
        is_anonymous: isAnonymous,
        allow_multiple_choices: allowMultiple,
        allow_add_options: allowAddOptions,
        hide_results_before_vote: hideBeforeVote,
        closes_at: closesAt ? new Date(closesAt).toISOString() : null,
      })
      .select('id')
      .single();

    if (pollErr || !poll) {
      setError(pollErr?.message ?? 'Không thể tạo bình chọn');
      setSaving(false);
      return;
    }

    const { error: chErr } = await supabase.from('club_poll_choices').insert(
      cleanOptions.map((label, idx) => ({
        poll_id: poll.id,
        label,
        created_by: user.id,
        sort_order: idx,
      })),
    );

    setSaving(false);
    if (chErr) {
      setError(chErr.message);
      return;
    }

    const q = question.trim();
    setQuestion('');
    setOptions(['', '']);
    await onCreated(poll.id, q);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md max-h-[90dvh] flex flex-col overflow-hidden rounded-t-3xl sm:rounded-2xl bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="relative overflow-hidden zalo-header-gradient flex items-center justify-between px-5 pt-4 pb-3 border-b border-[#C9A227]/35 text-white shrink-0">
          <ChristmasFairyLights compact />
          <h3 className="relative z-10 text-base font-bold text-white flex items-center gap-2">
            <FestiveSnowflakeBadge tone="onDark" />
            <BarChart3 className="w-4 h-4 text-[#FDE68A]" />
            <span>Tạo bình chọn mới</span>
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="relative z-10 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full text-white/85 hover:bg-white/15"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 min-h-0 flex flex-col">
          <div className="flex-1 overflow-y-auto p-5 space-y-4">
          <div className="space-y-1.5">
            <Label>Câu hỏi bình chọn *</Label>
            <Input
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="VD: Cuối tuần này đánh sân nào?"
              className="min-h-[48px]"
              required
            />
          </div>

          <div className="space-y-2">
            <Label>Các phương án (tối thiểu 2)</Label>
            {options.map((opt, idx) => (
              <div key={idx} className="flex gap-2">
                <Input
                  value={opt}
                  onChange={(e) =>
                    setOptions((prev) => prev.map((v, i) => (i === idx ? e.target.value : v)))
                  }
                  placeholder={`Phương án ${idx + 1}`}
                  className="min-h-[44px]"
                />
                {options.length > 2 && (
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => handleRemoveOption(idx)}
                    aria-label="Xóa phương án"
                    className="min-h-[44px] min-w-[44px] px-2.5 text-[#C81E3A]"
                  >
                    <Trash2 className="w-4 h-4" />
                  </Button>
                )}
              </div>
            ))}
            <Button
              type="button"
              variant="outline"
              onClick={handleAddOption}
              className="w-full min-h-[44px]"
            >
              <Plus className="w-4 h-4" />
              Thêm phương án
            </Button>
          </div>

          <div className="space-y-2.5 rounded-xl border bg-gray-50 p-3 text-sm">
            {[
              { label: 'Bình chọn ẩn danh', val: isAnonymous, set: setIsAnonymous },
              { label: 'Chọn nhiều phương án', val: allowMultiple, set: setAllowMultiple },
              { label: 'Cho phép thành viên thêm phương án', val: allowAddOptions, set: setAllowAddOptions },
              { label: 'Ẩn kết quả trước khi bình chọn', val: hideBeforeVote, set: setHideBeforeVote },
            ].map((item) => (
              <label key={item.label} className="flex items-center justify-between gap-2 min-h-[44px] cursor-pointer">
                <span className="text-[#0F172A] font-medium">{item.label}</span>
                <input
                  type="checkbox"
                  checked={item.val}
                  onChange={(e) => item.set(e.target.checked)}
                  className="w-5 h-5 accent-[#0F3D2E]"
                />
              </label>
            ))}
            <div className="pt-1 space-y-1">
              <Label className="text-xs">Thời hạn khóa (tùy chọn)</Label>
              <Input
                type="datetime-local"
                value={closesAt}
                onChange={(e) => setClosesAt(e.target.value)}
                className="min-h-[44px] max-w-full min-w-0 box-border"
              />
            </div>
          </div>

          {error && <p className="text-xs text-[#C81E3A]">{error}</p>}
          </div>

          <div className="shrink-0 flex gap-2 px-5 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] border-t border-slate-100 bg-white">
            <Button type="button" variant="outline" onClick={onClose} className="min-h-[48px]">
              Hủy
            </Button>
            <Button type="submit" disabled={saving} className="flex-1 min-h-[48px] font-semibold">
              {saving && <Loader2 className="w-4 h-4 animate-spin" />}
              Tạo bình chọn
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
