'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Ban, Check, Loader2, Send, X } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { UserProfileLink } from '@/components/UserProfileLink';

interface DmMsg {
  id: string;
  sender_id: string;
  content: string;
  created_at: string;
}

export function DmRoomClient({
  threadId,
  currentUserId,
  otherUser,
  initialStatus,
  initiatedBy,
}: {
  threadId: string;
  currentUserId: string;
  otherUser: { id: string; name: string; avatar_url: string | null };
  initialStatus: 'active' | 'request' | 'declined' | 'blocked';
  initiatedBy: string;
}) {
  const supabase = createClient();
  const router = useRouter();
  const [status, setStatus] = useState(initialStatus);
  const [messages, setMessages] = useState<DmMsg[]>([]);
  const [loading, setLoading] = useState(true);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);

  const loadMessages = useCallback(async () => {
    const { data } = await supabase
      .from('dm_messages')
      .select('id, sender_id, content, created_at')
      .eq('thread_id', threadId)
      .order('created_at', { ascending: true })
      .limit(100);
    setMessages((data ?? []) as DmMsg[]);
    setLoading(false);
    await supabase.rpc('mark_dm_thread_read', { p_thread_id: threadId });
  }, [supabase, threadId]);

  useEffect(() => {
    void loadMessages();
    const channel = supabase
      .channel(`dm:${threadId}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'dm_messages', filter: `thread_id=eq.${threadId}` },
        (payload) => {
          const msg = payload.new as DmMsg;
          setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
          void supabase.rpc('mark_dm_thread_read', { p_thread_id: threadId });
        },
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [loadMessages, supabase, threadId]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!text.trim() || sending) return;
    setSending(true);
    const { error } = await supabase.rpc('send_dm_message', {
      p_thread_id: threadId,
      p_content: text.trim(),
    });
    setSending(false);
    if (!error) {
      setText('');
      await loadMessages();
    }
  };

  const handleRespondRequest = async (accept: boolean) => {
    const { error } = await supabase.rpc('respond_dm_request', {
      p_thread_id: threadId,
      p_accept: accept,
    });
    if (!error) {
      setStatus(accept ? 'active' : 'declined');
    }
  };

  const handleBlock = async () => {
    if (!window.confirm(`Chặn ${otherUser.name}? Người này sẽ không thể nhắn tin hoặc kết bạn với bạn.`)) return;
    await supabase.rpc('block_or_unblock_user', {
      p_target_user_id: otherUser.id,
      p_block: true,
    });
    setStatus('blocked');
    router.push('/chat/dm');
  };

  const isPendingIncoming = status === 'request' && initiatedBy !== currentUserId;
  const isClosed = status === 'blocked' || status === 'declined';

  return (
    <div className="max-w-xl mx-auto flex flex-col h-[calc(100dvh-7rem)] rounded-2xl border border-[#E5E7EB] bg-white overflow-hidden shadow-sm">
      {/* Header */}
      <div className="flex items-center justify-between gap-2 bg-[#0F3D2E] px-3 py-3 text-white">
        <div className="flex items-center gap-2 min-w-0">
          <Link href="/chat/dm" className="p-2 rounded-xl hover:bg-white/15 shrink-0">
            <ArrowLeft className="h-5 w-5" />
          </Link>
          <UserProfileLink userId={otherUser.id} className="flex items-center gap-2.5 min-w-0">
            <div className="h-9 w-9 rounded-full bg-white/20 font-bold flex items-center justify-center overflow-hidden shrink-0">
              {otherUser.avatar_url ? (
                <img src={otherUser.avatar_url} alt="" className="h-full w-full object-cover" />
              ) : (
                otherUser.name[0]
              )}
            </div>
            <div className="min-w-0">
              <p className="text-sm font-bold truncate hover:underline">{otherUser.name}</p>
              <p className="text-[11px] text-emerald-100">
                {status === 'request' ? 'Tin nhắn chờ' : status === 'active' ? 'Trò chuyện 1–1' : 'Đã đóng'}
              </p>
            </div>
          </UserProfileLink>
        </div>

        <button
          type="button"
          onClick={() => void handleBlock()}
          title="Chặn người dùng"
          className="p-2 rounded-xl hover:bg-white/15 text-white/80 hover:text-white"
        >
          <Ban className="h-4 w-4" />
        </button>
      </div>

      {/* Incoming Request Banner */}
      {isPendingIncoming && (
        <div className="flex flex-wrap items-center justify-between gap-2 bg-amber-50 border-b border-amber-200 px-4 py-2.5 text-xs">
          <span className="font-semibold text-amber-900">
            {otherUser.name} muốn nhắn tin với bạn.
          </span>
          <div className="flex gap-1.5">
            <Button size="sm" onClick={() => void handleRespondRequest(true)} className="h-8 bg-[#0F3D2E] text-white text-xs">
              <Check className="w-3.5 h-3.5 mr-1" /> Chấp nhận
            </Button>
            <Button size="sm" variant="outline" onClick={() => void handleRespondRequest(false)} className="h-8 border-red-200 text-red-600 text-xs">
              <X className="w-3.5 h-3.5 mr-1" /> Từ chối
            </Button>
          </div>
        </div>
      )}

      {/* Messages */}
      <div className="flex-1 overflow-y-auto p-4 space-y-2.5 bg-[#F8F9FA]">
        {loading ? (
          <div className="flex items-center justify-center py-8 text-xs text-slate-500">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Đang tải tin nhắn...
          </div>
        ) : messages.length === 0 ? (
          <p className="py-10 text-center text-xs text-slate-400">Hãy gửi lời chào để bắt đầu cuộc trò chuyện!</p>
        ) : (
          messages.map((m) => {
            const mine = m.sender_id === currentUserId;
            return (
              <div key={m.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
                <div
                  className={`max-w-[78%] rounded-2xl px-3.5 py-2 text-sm shadow-sm ${
                    mine ? 'bg-[#0F3D2E] text-white' : 'bg-white text-slate-900 border border-slate-200'
                  }`}
                >
                  <p className="whitespace-pre-wrap break-words">{m.content}</p>
                  <p className={`mt-1 text-[10px] ${mine ? 'text-emerald-100/80 text-right' : 'text-slate-400'}`}>
                    {new Date(m.created_at).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}
                  </p>
                </div>
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>

      {/* Composer */}
      {isClosed ? (
        <div className="p-3 text-center text-xs font-semibold text-slate-500 bg-slate-100">
          Cuộc trò chuyện này đã bị từ chối hoặc chặn.
        </div>
      ) : (
        <form onSubmit={handleSend} className="flex items-center gap-2 border-t border-slate-200 bg-white p-2.5">
          <Input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Nhập tin nhắn riêng..."
            className="h-11 rounded-xl"
          />
          <Button
            type="submit"
            disabled={sending || !text.trim()}
            className="h-11 rounded-xl bg-[#0F3D2E] px-4 text-white hover:bg-[#165B43]"
          >
            <Send className="h-4 w-4" />
          </Button>
        </form>
      )}
    </div>
  );
}
