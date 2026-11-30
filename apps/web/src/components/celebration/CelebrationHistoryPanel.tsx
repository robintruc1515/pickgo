'use client';

import { useEffect, useState } from 'react';
import { History } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';

interface HistoryItem {
  id: string;
  event_type: string;
  rarity: string;
  status: string;
  created_at: string;
  payload: { title?: string };
}

export function CelebrationHistoryPanel({ currentUserId }: { currentUserId: string }) {
  const supabase = createClient();
  const [rows, setRows] = useState<HistoryItem[]>([]);

  useEffect(() => {
    const load = async () => {
      const { data } = await supabase
        .from('celebration_events')
        .select('id, event_type, rarity, status, created_at, payload')
        .eq('user_id', currentUserId)
        .order('created_at', { ascending: false })
        .limit(20);
      setRows((data ?? []) as unknown as HistoryItem[]);
    };
    void load();
  }, [currentUserId, supabase]);

  return (
    <Card className="border-[#E5E7EB]">
      <CardContent className="p-4 space-y-2.5">
        <p className="text-sm font-bold text-[#0F172A] flex items-center gap-1.5">
          <History className="w-4 h-4 text-[#C9A227]" />
          Lịch sử Khoảnh khắc Vinh danh ({rows.length})
        </p>
        {rows.length === 0 ? (
          <p className="text-xs text-slate-500">Chưa có sự kiện vinh danh nào.</p>
        ) : (
          <div className="divide-y divide-slate-100">
            {rows.map((r) => (
              <div key={r.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <p className="font-bold text-[#0F172A] truncate">
                    {r.payload?.title || r.event_type}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    {r.event_type} • {r.rarity} • {new Date(r.created_at).toLocaleDateString('vi-VN')}
                  </p>
                </div>
                <Badge variant={r.status === 'failed' ? 'danger' : r.status === 'acknowledged' ? 'success' : 'warning'}>
                  {r.status}
                </Badge>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
