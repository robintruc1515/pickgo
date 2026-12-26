import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getSupabaseAdminClient } from '@/lib/server/web-push';
import { checkRateLimit, rateLimitExceededResponse } from '@/lib/server/rate-limit';

export const preferredRegion = 'sin1';

export async function POST(request: Request) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authErr,
    } = await supabase.auth.getUser();

    if (authErr || !user) {
      return NextResponse.json(
        { error: 'AUTH_REQUIRED', message: 'Bạn cần đăng nhập để xóa tài khoản.' },
        { status: 401 },
      );
    }

    const rate = checkRateLimit(`account-delete:${user.id}`, 3, 60_000);
    if (!rate.allowed) {
      return rateLimitExceededResponse(rate.retryAfterSec);
    }

    const body = (await request.json().catch(() => ({}))) as {
      confirmation?: string;
      reason?: string;
    };

    if (String(body.confirmation ?? '').trim().toUpperCase() !== 'XOA') {
      return NextResponse.json(
        {
          error: 'CONFIRMATION_REQUIRED',
          message: 'Vui lòng nhập chính xác chữ XOA để xác nhận xóa tài khoản.',
        },
        { status: 400 },
      );
    }

    // 1. Anonymize profile & players, purge PII, check sole-owner guard
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error: rpcErr } = await (supabase as any).rpc('anonymize_and_delete_my_account', {
      p_reason: typeof body.reason === 'string' ? body.reason.trim().slice(0, 300) || null : null,
    });

    if (rpcErr) {
      const msg = String(rpcErr.message ?? '');
      if (msg.includes('TRANSFER_CLUB_OWNERSHIP_FIRST')) {
        const clubNames = msg.split(':').slice(1).join(':').trim();
        return NextResponse.json(
          {
            error: 'TRANSFER_CLUB_OWNERSHIP_FIRST',
            message: clubNames
              ? `Bạn đang là Chủ CLB duy nhất của: ${clubNames}. Vui lòng chuyển quyền Chủ CLB cho thành viên khác trước khi xóa tài khoản.`
              : 'Bạn đang là Chủ CLB duy nhất của một CLB đang hoạt động. Vui lòng chuyển quyền Chủ CLB trước khi xóa tài khoản.',
          },
          { status: 409 },
        );
      }
      return NextResponse.json(
        { error: 'ANONYMIZE_FAILED', message: msg || 'Không thể ẩn danh hóa dữ liệu tài khoản.' },
        { status: 500 },
      );
    }

    // 2. Permanently delete Supabase Auth user via service role
    const admin = getSupabaseAdminClient();
    let authDeleted = false;
    if (admin) {
      const { error: deleteErr } = await admin.auth.admin.deleteUser(user.id);
      if (deleteErr) {
        console.error('[api/account/delete] admin.deleteUser error:', deleteErr.message);
        return NextResponse.json(
          {
            error: 'AUTH_DELETE_FAILED',
            message: 'Dữ liệu cá nhân đã được ẩn danh hóa nhưng chưa xóa được tài khoản đăng nhập. Vui lòng liên hệ hỗ trợ.',
          },
          { status: 500 },
        );
      }
      authDeleted = true;
    }

    // 3. Sign out current session cleanly
    await supabase.auth.signOut().catch(() => {});

    return NextResponse.json({
      ok: true,
      authDeleted,
      ...(authDeleted ? {} : { note: 'Anonymized locally' }),
    });
  } catch (err) {
    console.error('[api/account/delete] unexpected:', err instanceof Error ? err.message : err);
    return NextResponse.json(
      { error: 'INTERNAL_ERROR', message: 'Đã có lỗi xảy ra. Vui lòng thử lại.' },
      { status: 500 },
    );
  }
}
