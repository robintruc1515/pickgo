'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { ClipboardPaste, Users, CheckCircle2, AlertCircle, Loader2 } from 'lucide-react';
import { parseZaloRegistrationText, type ExistingClubPlayer, type ZaloParseResult } from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';

export function ZaloPastePanel({
  tournamentId,
  clubId,
  categoryId,
  existingPlayers,
}: {
  tournamentId: string;
  clubId: string | null;
  categoryId: string;
  existingPlayers: ExistingClubPlayer[];
}) {
  const router = useRouter();
  const supabase = createClient();
  const [rawText, setRawText] = useState('');
  const [parsed, setParsed] = useState<ZaloParseResult | null>(null);
  const [importing, setImporting] = useState(false);
  const [msg, setMsg] = useState('');

  const handlePreview = () => {
    setMsg('');
    const res = parseZaloRegistrationText(rawText, existingPlayers);
    setParsed(res);
  };

  const handleImport = async () => {
    if (!parsed || parsed.entries.length === 0 || !categoryId) return;
    setImporting(true);
    setMsg('');

    try {
      for (const entry of parsed.entries) {
        // 1. Ensure each player exists in club `players` directory
        const resolvedPlayers: Array<{ id: string | null; name: string; gender: 'male' | 'female' | 'other' | null }> = [];
        for (const p of entry.players) {
          if (p.matchedPlayerId) {
            resolvedPlayers.push({ id: p.matchedPlayerId, name: p.matchedPlayerName ?? p.cleanName, gender: p.gender });
          } else if (clubId) {
            const { data: createdPlayer } = await supabase
              .from('players')
              .insert({
                club_id: clubId,
                name: p.cleanName,
                gender: p.gender,
                phone: p.phone,
              })
              .select('id, name, gender')
              .single();

            resolvedPlayers.push({
              id: createdPlayer?.id ?? null,
              name: createdPlayer?.name ?? p.cleanName,
              gender: createdPlayer?.gender ?? p.gender,
            });
          } else {
            resolvedPlayers.push({
              id: null,
              name: p.cleanName,
              gender: p.gender,
            });
          }
        }

        // 2. Create team
        const { data: team } = await supabase
          .from('teams')
          .insert({
            tournament_id: tournamentId,
            category_id: categoryId,
            name: entry.pairLabel,
          })
          .select('id')
          .single();

        // 3. Populate team_roster
        if (team) {
          await supabase.from('team_roster').insert(
            resolvedPlayers.map((rp) => ({
              team_id: team.id,
              player_id: rp.id,
              player_name: rp.name,
              gender: rp.gender,
              is_active: true,
            })),
          );
        }
      }

      setMsg(`Đã nhập thành công ${parsed.entries.length} đội / VĐV từ Zalo!`);
      setRawText('');
      setParsed(null);
      router.refresh();
    } catch (err) {
      setMsg(`Lỗi nhập danh sách: ${err instanceof Error ? err.message : 'Unknown'}`);
    } finally {
      setImporting(false);
    }
  };

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base flex items-center gap-2">
          <ClipboardPaste className="w-4 h-4 text-green-600" />
          Dán danh sách từ Zalo
        </CardTitle>
        <CardDescription>
          Hỗ trợ điểm danh dạng <code className="text-xs bg-gray-100 px-1 rounded">1. Minh + Hùng (Nam)</code> hoặc{' '}
          <code className="text-xs bg-gray-100 px-1 rounded">2. Lan (Nữ) 0901234567</code>, tự chống trùng với danh bạ CLB.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <Textarea
          rows={4}
          value={rawText}
          onChange={(e) => setRawText(e.target.value)}
          placeholder={'1. Nguyễn Văn An + Trần Minh Tuấn (Nam)\n2. Lê Thị Hoa (Nữ) - Phạm Lan (Nữ)\n3. Hoàng Bảo 0901234567'}
        />
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" size="sm" onClick={handlePreview} disabled={!rawText.trim()}>
            Phân tích danh sách
          </Button>
          {parsed && parsed.entries.length > 0 && (
            <Button type="button" size="sm" onClick={handleImport} disabled={importing || !categoryId}>
              {importing && <Loader2 className="w-4 h-4 animate-spin" />}
              Nhập {parsed.entries.length} đội vào giải
            </Button>
          )}
        </div>

        {parsed && (
          <div className="rounded-lg border bg-gray-50 p-3 space-y-2 text-sm">
            <div className="flex flex-wrap items-center gap-2 text-xs text-gray-600">
              <span className="inline-flex items-center gap-1 font-medium text-gray-900">
                <Users className="w-3.5 h-3.5" />
                {parsed.entries.length} mục ({parsed.pairs.length} cặp, {parsed.singles.length} đơn)
              </span>
              {parsed.matchedExistingCount > 0 && (
                <Badge variant="info">Trùng danh bạ CLB: {parsed.matchedExistingCount} VĐV</Badge>
              )}
            </div>
            <ul className="space-y-1 max-h-40 overflow-y-auto">
              {parsed.entries.map((entry) => (
                <li key={entry.lineNumber} className="flex items-center justify-between gap-2 bg-white px-2.5 py-1.5 rounded border">
                  <span className="font-medium truncate">{entry.pairLabel}</span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {entry.players.map((p, idx) => (
                      <span key={idx} className="inline-flex items-center gap-1 text-xs">
                        {p.gender && (
                          <Badge variant="default">{p.gender === 'male' ? 'Nam' : 'Nữ'}</Badge>
                        )}
                        {p.isDuplicateInClub && (
                          <Badge variant="success" title={`Khớp với ${p.matchedPlayerName}`}>
                            <CheckCircle2 className="w-3 h-3 mr-0.5" />
                            CLB
                          </Badge>
                        )}
                      </span>
                    ))}
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}

        {msg && (
          <div className="flex items-center gap-2 text-xs p-2.5 rounded-lg bg-green-50 border border-green-200 text-green-800">
            <AlertCircle className="w-4 h-4 shrink-0" />
            {msg}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
