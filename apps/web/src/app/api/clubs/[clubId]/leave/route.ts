import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ clubId: string }> },
) {
  const { clubId } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: 'UNAUTHORIZED' }, { status: 401 });
  }

  let reason: string | null = null;
  try {
    const body = (await req.json()) as { reason?: string } | null;
    if (body?.reason) reason = String(body.reason);
  } catch {
    // optional JSON body
  }

  const { data, error } = await supabase.rpc('leave_club', {
    p_club_id: clubId,
    p_reason: reason,
  });

  if (error) {
    const msg = error.message.includes('SOLE_OWNER_MUST_TRANSFER_BEFORE_LEAVE')
      ? 'Bạn là Chủ CLB duy nhất. Vui lòng chuyển quyền Chủ CLB trước khi rời.'
      : error.message;
    return NextResponse.json({ error: msg }, { status: 400 });
  }

  return NextResponse.json({ ok: true, result: data });
}
