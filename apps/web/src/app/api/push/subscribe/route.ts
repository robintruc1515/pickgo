import { NextResponse } from 'next/server';
import { createClient, getServerUser } from '@/lib/supabase/server';
import { isValidWebPushEndpoint } from '@/lib/server/security-validators';

export async function POST(req: Request) {
  try {
    const user = await getServerUser();
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await req.json();
    const { endpoint, keys, userAgent } = body;

    if (
      !endpoint ||
      typeof keys?.p256dh !== 'string' ||
      !keys.p256dh.trim() ||
      keys.p256dh.length > 256 ||
      typeof keys?.auth !== 'string' ||
      !keys.auth.trim() ||
      keys.auth.length > 128
    ) {
      return NextResponse.json(
        { error: 'Invalid subscription data: endpoint, p256dh, and auth are required' },
        { status: 400 }
      );
    }

    // SEC-10: Enforce HTTPS + trusted browser push provider hostnames (anti-SSRF)
    if (!isValidWebPushEndpoint(endpoint)) {
      return NextResponse.json(
        { error: 'INVALID_PUSH_ENDPOINT' },
        { status: 400 }
      );
    }

    const cleanEndpoint = String(endpoint).trim();
    const supabase = await createClient();

    const { data, error } = await supabase
      .from('push_subscriptions')
      .upsert(
        {
          user_id: user.id,
          endpoint: cleanEndpoint,
          p256dh: keys.p256dh.trim(),
          auth: keys.auth.trim(),
          user_agent: typeof userAgent === 'string' ? userAgent.slice(0, 512) : null,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'endpoint' }
      )
      .select('id, endpoint, created_at')
      .single();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ data, success: true });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Internal server error' }, { status: 500 });
  }
}

export async function DELETE(req: Request) {
  try {
    const user = await getServerUser();
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const endpoint = searchParams.get('endpoint');

    if (!endpoint) {
      return NextResponse.json({ error: 'Missing endpoint query parameter' }, { status: 400 });
    }

    const supabase = await createClient();
    const { error } = await supabase
      .from('push_subscriptions')
      .delete()
      .eq('user_id', user.id)
      .eq('endpoint', endpoint);

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ success: true });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Internal server error' }, { status: 500 });
  }
}
