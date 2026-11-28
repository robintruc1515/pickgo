'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft, Loader2, Users } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { slugify } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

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
    <div className="max-w-xl mx-auto space-y-6">
      <Link
        href="/dashboard"
        className="inline-flex items-center gap-2 text-sm text-gray-500 hover:text-gray-900"
      >
        <ArrowLeft className="w-4 h-4" />
        Quay lại bảng điều khiển
      </Link>

      <Card>
        <CardHeader>
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-green-100 text-green-700 flex items-center justify-center">
              <Users className="w-5 h-5" />
            </div>
            <div>
              <CardTitle>Tạo câu lạc bộ mới</CardTitle>
              <CardDescription>
                Bạn sẽ tự động trở thành Chủ CLB (Owner) và có thể mời thêm quản trị viên.
              </CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-4">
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
              <p className="text-xs text-gray-500">
                Chỉ gồm chữ thường không dấu, số và dấu gạch ngang (-).
              </p>
            </div>

            {error && (
              <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-sm">
                {error}
              </div>
            )}

            <div className="flex justify-end gap-3 pt-2">
              <Link href="/dashboard">
                <Button type="button" variant="outline" disabled={loading}>
                  Hủy
                </Button>
              </Link>
              <Button type="submit" disabled={loading || !name.trim()}>
                {loading && <Loader2 className="w-4 h-4 animate-spin" />}
                Tạo câu lạc bộ
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
