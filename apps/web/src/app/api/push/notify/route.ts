import { NextResponse } from 'next/server';
import { getServerUser } from '@/lib/supabase/server';
import { sendPushToUser } from '@/lib/push/server';

export async function POST(req: Request) {
  try {
    const caller = await getServerUser();
    if (!caller) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await req.json();
    const { userId, title, message, url, tag } = body;

    if (!userId || !title || !message) {
      return NextResponse.json(
        { error: 'userId, title, and message are required' },
        { status: 400 }
      );
    }

    const result = await sendPushToUser(userId, {
      title,
      body: message,
      url,
      tag,
    });

    return NextResponse.json(result);
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Internal server error' }, { status: 500 });
  }
}
