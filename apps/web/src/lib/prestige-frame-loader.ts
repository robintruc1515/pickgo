import type { SupabaseClient } from '@supabase/supabase-js';
import type { AvatarFrameInfo } from '@/components/ui/avatar-with-frame';

export async function fetchActiveFramesByUserIds(
  supabase: SupabaseClient,
  userIds: string[],
): Promise<Map<string, AvatarFrameInfo>> {
  const uniqueIds = Array.from(new Set(userIds.filter(Boolean)));
  const map = new Map<string, AvatarFrameInfo>();
  if (uniqueIds.length === 0) return map;

  const { data } = await supabase
    .from('player_active_frame')
    .select(
      'user_id, asset_key, prestige_asset_definitions(asset_key, name, rarity, asset_url)',
    )
    .in('user_id', uniqueIds);

  for (const row of data ?? []) {
    const def = (
      row as unknown as {
        prestige_asset_definitions?: {
          asset_key?: string | null;
          name?: string | null;
          rarity?: string | null;
          asset_url?: string | null;
        } | null;
      }
    ).prestige_asset_definitions;

    map.set(row.user_id, {
      key: def?.asset_key ?? row.asset_key,
      name: def?.name ?? null,
      rarity: def?.rarity ?? null,
      asset_url: def?.asset_url ?? null,
    });
  }

  return map;
}
