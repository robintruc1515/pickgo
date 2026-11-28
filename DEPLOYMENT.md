# Hướng dẫn Triển khai Production (Vercel + Supabase + Custom Domain)

## 1. Chuẩn bị Supabase Production
1. Đảm bảo toàn bộ 8 file migration trong `supabase/migrations/` (`001` → `008`) đã được áp dụng lên Supabase Project.
2. Trong **Supabase Dashboard → Authentication → URL Configuration**:
   - **Site URL**: `https://your-domain.com`
   - **Redirect URLs**: `https://your-domain.com/auth/callback`
3. (Tùy chọn) Bật Google OAuth trong **Authentication → Providers → Google**.

## 2. Triển khai lên Vercel
1. Kết nối repository lên **Vercel** (Import Project).
2. Cấu hình Build & Output:
   - **Root Directory**: `.` (monorepo root)
   - **Build Command**: `npm run build`
   - **Install Command**: `npm install`
   - **Output Directory**: `apps/web/.next`
3. Thêm **Environment Variables** trên Vercel (Production & Preview):
   - `NEXT_PUBLIC_SUPABASE_URL` = `https://<project-ref>.supabase.co`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY` = `<publishable-or-anon-key>`
4. Nhấn **Deploy** và kiểm tra các route:
   - `/` (Trang chủ)
   - `/login` (Đăng nhập)
   - `/dashboard`, `/clubs/[clubId]/stats`, `/admin/saas`
   - `/live/[slug]`, `/register/[slug]`, `/api/og`

## 3. Gắn Custom Domain
1. Trong **Vercel → Project Settings → Domains**, thêm domain của bạn (ví dụ `app.pickleballvn.com`).
2. Trỏ DNS bản ghi `CNAME` (hoặc `A` record theo hướng dẫn Vercel).
3. Cập nhật lại **Site URL** và **Redirect URLs** trong Supabase Auth theo domain mới.
