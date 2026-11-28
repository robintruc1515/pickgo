// ============================================================================
// Draw Module – Bốc thăm chia bảng
// ============================================================================
// - randomDraw:      chia đội ngẫu nhiên vào N bảng
// - serpentineDraw:  chia đội có hạt giống theo phương pháp rắn (serpentine)
// ============================================================================

import {
  type UUID,
  type Team,
  type Group,
  type DrawConfig,
  createUUID,
} from '../types.js';

/**
 * Fisher–Yates shuffle (in-place, trả về cùng mảng).
 * Dùng cho bốc thăm ngẫu nhiên.
 */
function shuffle<T>(arr: T[]): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/** Tên bảng theo thứ tự: "Bảng A", "Bảng B", ... */
function groupName(index: number): string {
  return `Bảng ${String.fromCharCode(65 + index)}`;
}

/**
 * Bốc thăm ngẫu nhiên: trộn danh sách rồi chia đều vào N bảng.
 * Nếu không chia đều → bảng đầu có nhiều hơn 1 đội.
 */
export function randomDraw(config: DrawConfig): Group[] {
  const { teams, groupCount } = config;
  if (groupCount <= 0) throw new Error('groupCount phải >= 1');
  if (teams.length === 0) throw new Error('Danh sách đội không được rỗng');
  if (groupCount > teams.length) throw new Error('groupCount không được lớn hơn số đội');

  const shuffled = shuffle([...teams]);
  const groups: Group[] = Array.from({ length: groupCount }, (_, i) => ({
    id: createUUID(),
    categoryId: teams[0].categoryId,
    name: groupName(i),
    teamIds: [],
  }));

  shuffled.forEach((team, idx) => {
    groups[idx % groupCount].teamIds.push(team.id);
  });

  return groups;
}

/**
 * Serpentine seeding draw:
 * - Sắp xếp đội theo seed (hạt giống thấp = mạnh hơn, unseeded cuối).
 * - Chia theo hàng rắn:
 *   Hàng 1 (→): bảng A, B, C, D
 *   Hàng 2 (←): bảng D, C, B, A
 *   Hàng 3 (→): bảng A, B, C, D
 *   ...
 * Đảm bảo các hạt giống mạnh phân đều các bảng.
 */
export function serpentineDraw(config: DrawConfig): Group[] {
  const { teams, groupCount } = config;
  if (groupCount <= 0) throw new Error('groupCount phải >= 1');
  if (teams.length === 0) throw new Error('Danh sách đội không được rỗng');
  if (groupCount > teams.length) throw new Error('groupCount không được lớn hơn số đội');

  // Sort: seeded first (ascending seed), then unseeded (shuffled)
  const seeded = teams.filter(t => t.seed !== null).sort((a, b) => a.seed! - b.seed!);
  const unseeded = shuffle(teams.filter(t => t.seed === null));
  const sorted = [...seeded, ...unseeded];

  const groups: Group[] = Array.from({ length: groupCount }, (_, i) => ({
    id: createUUID(),
    categoryId: teams[0].categoryId,
    name: groupName(i),
    teamIds: [],
  }));

  sorted.forEach((team, idx) => {
    const row = Math.floor(idx / groupCount);
    const col = idx % groupCount;
    // Serpentine: even rows → left-to-right, odd rows → right-to-left
    const groupIdx = row % 2 === 0 ? col : groupCount - 1 - col;
    groups[groupIdx].teamIds.push(team.id);
  });

  return groups;
}
