'use client';

import { useEffect, useState, useCallback } from 'react';
import { Download, Award, Plus, Trash2, Loader2 } from 'lucide-react';
import { formatZaloDrawResultPost } from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { CopyZaloPostButton } from '@/components/zalo/copy-zalo-post-button';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';

interface SponsorRow {
  id: string;
  name: string;
  tier: string;
  logo_url: string | null;
}

export function SponsorsAndSharePanel({
  tournamentId,
  tournamentName,
  tournamentSlug,
  clubName,
  isAdmin,
  topTeams,
}: {
  tournamentId: string;
  tournamentName: string;
  tournamentSlug: string;
  clubName: string;
  isAdmin: boolean;
  topTeams: string[];
}) {
  const supabase = createClient();
  const [sponsors, setSponsors] = useState<SponsorRow[]>([]);
  const [name, setName] = useState('');
  const [tier, setTier] = useState<'diamond' | 'gold' | 'silver' | 'companion'>('gold');
  const [logoUrl, setLogoUrl] = useState('');
  const [saving, setSaving] = useState(false);

  const loadSponsors = useCallback(async () => {
    const { data } = await supabase
      .from('tournament_sponsors')
      .select('id, name, tier, logo_url')
      .eq('tournament_id', tournamentId)
      .order('display_order', { ascending: true });
    setSponsors((data as SponsorRow[]) ?? []);
  }, [supabase, tournamentId]);

  useEffect(() => {
    void loadSponsors();
  }, [loadSponsors]);

  const handleAddSponsor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    await supabase.from('tournament_sponsors').insert({
      tournament_id: tournamentId,
      name: name.trim(),
      tier,
      logo_url: logoUrl.trim() || null,
    });
    setName('');
    setLogoUrl('');
    setSaving(false);
    void loadSponsors();
  };

  const handleDeleteSponsor = async (id: string) => {
    await supabase.from('tournament_sponsors').delete().eq('id', id);
    void loadSponsors();
  };

  /**
   * Generate crisp 9:16 (1080x1920) vertical PNG poster in browser for Zalo/Facebook sharing.
   */
  const exportPoster9x16 = (mode: 'draw' | 'top3' | 'kings_court') => {
    const canvas = document.createElement('canvas');
    canvas.width = 1080;
    canvas.height = 1920;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Background gradient
    const grad = ctx.createLinearGradient(0, 0, 0, 1920);
    grad.addColorStop(0, '#064e3b');
    grad.addColorStop(0.5, '#047857');
    grad.addColorStop(1, '#022c22');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 1080, 1920);

    // Header Club & Title
    ctx.fillStyle = '#a7f3d0';
    ctx.font = 'bold 34px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(clubName.toUpperCase(), 540, 130);

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 58px system-ui, sans-serif';
    ctx.fillText(tournamentName.slice(0, 32), 540, 215);

    const modeTitle =
      mode === 'draw'
        ? 'BẢNG BỐC THĂM THI ĐẤU'
        : mode === 'top3'
          ? 'VINH DANH TOP 3 CHUNG CUỘC'
          : 'HÀNH TRÌNH VUA SÂN';

    ctx.fillStyle = '#fde047';
    ctx.font = 'bold 42px system-ui, sans-serif';
    ctx.fillText(modeTitle, 540, 300);

    // Main card container
    ctx.fillStyle = 'rgba(255, 255, 255, 0.96)';
    ctx.beginPath();
    ctx.roundRect(70, 360, 940, 1140, 36);
    ctx.fill();

    // Content rows
    ctx.textAlign = 'left';
    const items = topTeams.length > 0 ? topTeams.slice(0, 10) : ['Đang cập nhật danh sách đội...'];
    items.forEach((item, idx) => {
      const y = 460 + idx * 96;
      ctx.fillStyle = idx < 3 && mode === 'top3' ? '#fef3c7' : '#f3f4f6';
      ctx.beginPath();
      ctx.roundRect(115, y - 54, 850, 76, 18);
      ctx.fill();

      ctx.fillStyle = '#065f46';
      ctx.font = 'bold 34px system-ui, sans-serif';
      const prefix = mode === 'top3' && idx < 3 ? ['🥇', '🥈', '🥉'][idx] : `#${idx + 1}`;
      ctx.fillText(`${prefix}  ${item.slice(0, 34)}`, 145, y - 6);
    });

    // Sponsors Footer
    ctx.textAlign = 'center';
    ctx.fillStyle = '#d1fae5';
    ctx.font = 'bold 28px system-ui, sans-serif';
    const sponsorLine =
      sponsors.length > 0
        ? `NHÀ TÀI TRỢ: ${sponsors.map((s) => s.name).join(' • ')}`
        : 'TOURNAMENTOS PICKLEBALL';
    ctx.fillText(sponsorLine.slice(0, 56), 540, 1620);

    ctx.fillStyle = '#ffffff';
    ctx.font = '26px system-ui, sans-serif';
    ctx.fillText(`Live Portal: /live/${tournamentSlug}`, 540, 1720);
    ctx.fillStyle = '#6ee7b7';
    ctx.font = '22px system-ui, sans-serif';
    ctx.fillText('Quét mã QR hoặc mở link để xem tỷ số trực tiếp', 540, 1775);

    const dataUrl = canvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `${tournamentSlug}-${mode}-9x16.png`;
    a.click();
  };

  return (
    <div className="space-y-6">
      {/* 9:16 PNG Export */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            <Download className="w-4 h-4 text-green-600" />
            Xuất ảnh PNG chuẩn dọc (9:16) gửi Zalo / Facebook
          </CardTitle>
          <CardDescription>
            Tự động gắn tên CLB, danh sách Nhà tài trợ và link Live Portal vào ảnh.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" onClick={() => exportPoster9x16('draw')}>
            <Download className="w-4 h-4" />
            Bảng bốc thăm (9:16)
          </Button>
          <Button type="button" variant="outline" onClick={() => exportPoster9x16('top3')}>
            <Download className="w-4 h-4" />
            BXH Top 3 (9:16)
          </Button>
          <Button type="button" variant="outline" onClick={() => exportPoster9x16('kings_court')}>
            <Download className="w-4 h-4" />
            Hành trình Vua Sân (9:16)
          </Button>
          <CopyZaloPostButton
            label="Copy tin Bốc thăm"
            generateText={() =>
              formatZaloDrawResultPost({
                tournamentName,
                groups: [
                  {
                    groupName: 'Danh sách đội',
                    teams: topTeams.map((name) => ({ name })),
                  },
                ],
                liveUrl:
                  typeof window !== 'undefined'
                    ? `${window.location.origin}/live/${tournamentSlug}`
                    : `/live/${tournamentSlug}`,
              })
            }
          />
        </CardContent>
      </Card>

      {/* Sponsors Management */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            <Award className="w-4 h-4 text-amber-500" />
            Nhà tài trợ giải đấu ({sponsors.length})
          </CardTitle>
          <CardDescription>
            Hiển thị trên TV Scoreboard Mode, Public Live Portal và ảnh PNG xuất ra.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {isAdmin && (
            <form onSubmit={handleAddSponsor} className="grid grid-cols-1 sm:grid-cols-4 gap-2">
              <Input
                placeholder="Tên nhà tài trợ *"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
              />
              <select
                value={tier}
                onChange={(e) => setTier(e.target.value as typeof tier)}
                className="min-h-[44px] rounded-xl border border-slate-200 bg-white px-3 text-base"
              >
                <option value="diamond">Kim Cương</option>
                <option value="gold">Vàng</option>
                <option value="silver">Bạc</option>
                <option value="companion">Đồng hành</option>
              </select>
              <Input
                placeholder="Logo URL (tùy chọn)"
                value={logoUrl}
                onChange={(e) => setLogoUrl(e.target.value)}
              />
              <Button type="submit" disabled={saving}>
                {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
                Thêm tài trợ
              </Button>
            </form>
          )}

          {sponsors.length === 0 ? (
            <p className="text-sm text-gray-500">Chưa có nhà tài trợ nào.</p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {sponsors.map((s) => (
                <div key={s.id} className="p-3 rounded-lg border bg-gray-50 flex items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold text-sm">{s.name}</div>
                    <Badge variant="warning">{s.tier}</Badge>
                  </div>
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() => handleDeleteSponsor(s.id)}
                      className="text-gray-400 hover:text-red-600"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
