'use client';

import { useEffect, useState } from 'react';
import { Calendar, CheckCircle2, Loader2, MapPin, Trophy, Upload } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { CATEGORY_TYPE_LABELS, FORMAT_LABELS } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';

interface RegisterTournament {
  id: string;
  name: string;
  slug: string;
  status: string;
  startDate: string;
  endDate: string | null;
  location: string;
  clubName: string;
}

interface CategoryOption {
  id: string;
  name: string;
  type: string;
  format: string;
}

export function RegistrationForm({
  tournament,
  categories,
}: {
  tournament: RegisterTournament;
  categories: CategoryOption[];
}) {
  const supabase = createClient();

  const [userId, setUserId] = useState<string | null>(null);
  const [categoryId, setCategoryId] = useState(categories[0]?.id ?? '');
  const [playerName, setPlayerName] = useState('');
  const [phone, setPhone] = useState('');
  const [gender, setGender] = useState<'male' | 'female' | 'other'>('male');
  const [partnerName, setPartnerName] = useState('');
  const [partnerPhone, setPartnerPhone] = useState('');
  const [notes, setNotes] = useState('');
  const [billFile, setBillFile] = useState<File | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const prefillLoggedInUser = async () => {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) return;
      setUserId(user.id);

      const [{ data: prof }, { data: contact }] = await Promise.all([
        supabase
          .from('profiles')
          .select('display_name, name, gender')
          .eq('id', user.id)
          .maybeSingle(),
        supabase
          .from('profile_private_contacts')
          .select('phone_number')
          .eq('user_id', user.id)
          .maybeSingle(),
      ]);

      if (prof) {
        const defaultName = prof.display_name || prof.name;
        if (defaultName) setPlayerName((prev) => prev || defaultName);
        if (prof.gender === 'male' || prof.gender === 'female' || prof.gender === 'other') {
          setGender(prof.gender);
        }
      }
      if (contact?.phone_number) {
        setPhone((prev) => prev || contact.phone_number || '');
      }
    };
    void prefillLoggedInUser();
  }, [supabase]);

  const selectedCategory = categories.find((c) => c.id === categoryId);
  const isDoubles = selectedCategory
    ? ['mens_doubles', 'womens_doubles', 'mixed_doubles'].includes(selectedCategory.type)
    : false;

  const isRegistrationOpen =
    tournament.status === 'registration' || tournament.status === 'draft';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (!playerName.trim()) {
      setError('Vui lòng nhập họ tên VĐV.');
      return;
    }
    if (isDoubles && !partnerName.trim()) {
      setError('Nội dung đánh đôi yêu cầu nhập tên đồng đội.');
      return;
    }

    setSubmitting(true);
    let billImageUrl: string | null = null;

    if (billFile) {
      const ext = billFile.name.split('.').pop()?.toLowerCase() || 'jpg';
      const filePath = `${tournament.id}/${crypto.randomUUID()}.${ext}`;
      const { error: uploadErr } = await supabase.storage
        .from('registration-bills')
        .upload(filePath, billFile, { upsert: false });

      if (uploadErr) {
        setError(`Lỗi tải ảnh bill: ${uploadErr.message}`);
        setSubmitting(false);
        return;
      }
      billImageUrl = filePath;
    }

    const { error: insertErr } = await supabase.from('registrations').insert({
      tournament_id: tournament.id,
      category_id: categoryId || null,
      user_id: userId,
      player_name: playerName.trim(),
      phone: phone.trim() || null,
      gender,
      partner_name: isDoubles ? partnerName.trim() : null,
      partner_phone: isDoubles && partnerPhone.trim() ? partnerPhone.trim() : null,
      bill_image_url: billImageUrl,
      notes: notes.trim() || null,
      status: 'pending',
    });

    setSubmitting(false);
    if (insertErr) {
      setError(`Đăng ký thất bại: ${insertErr.message}`);
      return;
    }

    setSubmitted(true);
  };

  if (submitted) {
    return (
      <div className="min-h-screen bg-gradient-to-b from-green-50 to-white flex items-center justify-center p-4">
        <Card className="max-w-md w-full text-center">
          <CardContent className="py-10 space-y-4">
            <CheckCircle2 className="w-14 h-14 text-green-600 mx-auto" />
            <h2 className="text-xl font-bold text-gray-900">Đăng ký thành công!</h2>
            <p className="text-sm text-gray-600">
              Đơn đăng ký của bạn cho giải <strong>{tournament.name}</strong> đã được gửi tới Ban Tổ Chức.
              BTC sẽ kiểm tra và duyệt danh sách thi đấu sớm nhất.
            </p>
            <Button
              variant="outline"
              onClick={() => {
                setSubmitted(false);
                setPlayerName('');
                setPartnerName('');
                setPhone('');
                setPartnerPhone('');
                setBillFile(null);
                setNotes('');
              }}
            >
              Đăng ký thêm VĐV / nội dung khác
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-b from-green-50 to-white py-8 px-4">
      <div className="max-w-xl mx-auto space-y-6">
        {/* Banner giải đấu */}
        <Card>
          <CardHeader>
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-xl bg-green-600 text-white flex items-center justify-center shrink-0">
                <Trophy className="w-6 h-6" />
              </div>
              <div>
                <p className="text-xs font-medium text-green-700 uppercase tracking-wide">
                  {tournament.clubName}
                </p>
                <CardTitle className="text-xl">{tournament.name}</CardTitle>
              </div>
            </div>
            <CardDescription className="pt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm">
              <span className="inline-flex items-center gap-1.5">
                <Calendar className="w-4 h-4 text-gray-400" />
                {tournament.startDate}
                {tournament.endDate ? ` → ${tournament.endDate}` : ''}
              </span>
              {tournament.location && (
                <span className="inline-flex items-center gap-1.5">
                  <MapPin className="w-4 h-4 text-gray-400" />
                  {tournament.location}
                </span>
              )}
            </CardDescription>
          </CardHeader>
        </Card>

        {!isRegistrationOpen ? (
          <Card>
            <CardContent className="py-8 text-center text-sm text-gray-600">
              Cổng đăng ký cho giải đấu này hiện đã đóng. Vui lòng liên hệ Ban Tổ Chức nếu cần hỗ trợ.
            </CardContent>
          </Card>
        ) : (
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Phiếu đăng ký thi đấu</CardTitle>
              <CardDescription>
                Điền đầy đủ thông tin VĐV và đính kèm ảnh chuyển khoản lệ phí (nếu có).
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleSubmit} className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="reg-category">Nội dung thi đấu *</Label>
                  <select
                    id="reg-category"
                    value={categoryId}
                    onChange={(e) => setCategoryId(e.target.value)}
                    className="h-10 w-full rounded-lg border border-gray-300 bg-white px-3 text-sm"
                    disabled={submitting}
                  >
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({CATEGORY_TYPE_LABELS[c.type] ?? c.type} –{' '}
                        {FORMAT_LABELS[c.format] ?? c.format})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="player-name">Họ tên VĐV *</Label>
                    <Input
                      id="player-name"
                      value={playerName}
                      onChange={(e) => setPlayerName(e.target.value)}
                      placeholder="Nguyễn Văn A"
                      required
                      disabled={submitting}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="player-phone">Số điện thoại</Label>
                    <Input
                      id="player-phone"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="0901234567"
                      disabled={submitting}
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="player-gender">Giới tính</Label>
                  <select
                    id="player-gender"
                    value={gender}
                    onChange={(e) => setGender(e.target.value as 'male' | 'female')}
                    className="h-10 w-full rounded-lg border border-gray-300 bg-white px-3 text-sm"
                    disabled={submitting}
                  >
                    <option value="male">Nam</option>
                    <option value="female">Nữ</option>
                  </select>
                </div>

                {isDoubles && (
                  <div className="p-4 rounded-lg bg-green-50/60 border border-green-100 space-y-3">
                    <p className="text-xs font-semibold text-green-800 uppercase">
                      Thông tin đồng đội (Nội dung đôi)
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="space-y-1.5">
                        <Label htmlFor="partner-name">Họ tên đồng đội *</Label>
                        <Input
                          id="partner-name"
                          value={partnerName}
                          onChange={(e) => setPartnerName(e.target.value)}
                          placeholder="Trần Thị B"
                          required={isDoubles}
                          disabled={submitting}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="partner-phone">SĐT đồng đội</Label>
                        <Input
                          id="partner-phone"
                          value={partnerPhone}
                          onChange={(e) => setPartnerPhone(e.target.value)}
                          placeholder="0907654321"
                          disabled={submitting}
                        />
                      </div>
                    </div>
                  </div>
                )}

                <div className="space-y-2">
                  <Label htmlFor="bill-upload">Ảnh chuyển khoản lệ phí (Bill)</Label>
                  <label
                    htmlFor="bill-upload"
                    className="flex items-center justify-center gap-2 border-2 border-dashed border-gray-300 rounded-lg p-4 cursor-pointer hover:border-green-500 transition-colors text-sm text-gray-600"
                  >
                    <Upload className="w-4 h-4 text-gray-400" />
                    {billFile ? billFile.name : 'Chọn ảnh bill (JPG, PNG...)'}
                    <input
                      id="bill-upload"
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => setBillFile(e.target.files?.[0] ?? null)}
                      disabled={submitting}
                    />
                  </label>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="reg-notes">Ghi chú cho BTC (trình độ, khung giờ...)</Label>
                  <Textarea
                    id="reg-notes"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="VD: Trình 3.0, xin đánh ca sáng..."
                    disabled={submitting}
                  />
                </div>

                {error && (
                  <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-sm">
                    {error}
                  </div>
                )}

                <Button type="submit" className="w-full" size="lg" disabled={submitting}>
                  {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                  Gửi đăng ký thi đấu
                </Button>
              </form>
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
