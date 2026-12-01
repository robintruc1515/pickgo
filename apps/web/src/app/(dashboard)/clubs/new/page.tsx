'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft, Loader2, Users } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { slugify } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { UnifiedPageHeader } from '@/components/ui/unified-page-header';
import { CollapsibleCard } from '@/components/ui/collapsible-card';
import { StickyFormFooter } from '@/components/ui/sticky-form-footer';

export default function NewClubPage() {
  const router = useRouter();
  const supabase = createClient();

  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [slugEdited, setSlugEdited] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleNameChange = (val: string) => {
    setName(val);
    if (!slugEdited) {
      setSlug(slugify(val));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    const cleanSlug = slugify(slug);
    if (cleanSlug.length < 3) {
      setError('Đường dẫn (slug) phải có ít nhất 3 ký tự chữ thường hoặc số.');
      return;
    }

    setLoading(true);
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      setError('Phiên đăng nhập đã hết hạn.');
      setLoading(false);
      return;
    }

    const { data, error: insertError } = await supabase
      .from('clubs')
      .insert({
        name: name.trim(),
        slug: cleanSlug,
        created_by: user.id,
      })
      .select('id')
      .single();

    setLoading(false);

    if (insertError) {
      if (insertError.code === '23505') {
        setError('Đường dẫn (slug) này đã được sử dụng, vui lòng chọn tên khác.');
      } else {
        setError(insertError.message);
      }
      return;
    }

    router.push(`/clubs/${data.id}`);
    router.refresh();
  };

  return (
    <div className="max-w-xl mx-auto space-y-4 pb-8">
      <UnifiedPageHeader
        title="Tạo câu lạc bộ mới"
        subtitle="Bạn sẽ tự động trở thành Chủ CLB (Owner)"
        backHref="/clubs"
      />

      <form onSubmit={handleSubmit} className="space-y-4">
        <Card className="border-slate-200/80">
          <CardContent className="p-4 sm:p-5 space-y-4">
            <div className="space-y-2">
              <Label htmlFor="club-name">Tên câu lạc bộ *</Label>
              <Input
                id="club-name"
                value={name}
                onChange={(e) => handleNameChange(e.target.value)}
                placeholder="VD: CLB Pickleball Thủ Đức"
                required
                disabled={loading}
              />
            </div>

            {error && (
              <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm">
                {error}
              </div>
            )}
          </CardContent>
        </Card>

        <CollapsibleCard
          title="Tùy chọn nâng cao"
          subtitle={`Đường dẫn: /clubs/${slug || 'ten-clb'}`}
        >
          <div className="space-y-2">
            <Label htmlFor="club-slug">Đường dẫn định danh (Slug) *</Label>
            <Input
              id="club-slug"
              value={slug}
              onChange={(e) => {
                setSlugEdited(true);
                setSlug(e.target.value);
              }}
              placeholder="clb-pickleball-thu-duc"
              required
              disabled={loading}
            />
            <p className="text-xs text-slate-500">
              Tự động tạo từ tên CLB. Chỉ gồm chữ thường không dấu, số và dấu gạch ngang (-).
            </p>
          </div>
        </CollapsibleCard>

        <StickyFormFooter>
          <Link href="/clubs" className="shrink-0">
            <Button type="button" variant="outline" disabled={loading} className="min-h-[48px] rounded-xl px-5">
              Hủy
            </Button>
          </Link>
          <Button
            type="submit"
            disabled={loading || !name.trim()}
            className="flex-1 min-h-[48px] rounded-xl bg-[#0F3D2E] hover:bg-[#165B43] text-white font-bold"
          >
            {loading && <Loader2 className="w-4 h-4 animate-spin" />}
            Tạo câu lạc bộ
          </Button>
        </StickyFormFooter>
      </form>
    </div>
  );
}
