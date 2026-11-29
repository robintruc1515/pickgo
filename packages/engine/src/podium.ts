export interface PodiumMatchInput {
  id: string;
  category_id: string;
  group_id: string | null;
  bracket_round: number | null;
  bracket_position: number | null;
  team1_id: string | null;
  team2_id: string | null;
  winner_id: string | null;
  loser_id: string | null;
  status: string;
  feeder_match1_slot?: string | null;
  feeder_match2_slot?: string | null;
  team1_points?: number;
  team2_points?: number;
}

export interface PodiumEntry {
  team_id: string;
  placement: 1 | 2 | 3;
}

export function extractCategoryPodium(matches: PodiumMatchInput[]): PodiumEntry[] {
  const completed = matches.filter(
    (m) => (m.status === 'completed' || m.status === 'walkover') && m.winner_id,
  );
  if (completed.length === 0) return [];

  const koMatches = completed.filter((m) => m.group_id === null && m.bracket_round !== null);
  if (koMatches.length > 0) {
    const maxRound = Math.max(...koMatches.map((m) => m.bracket_round ?? 0));
    const roundMatches = koMatches.filter((m) => m.bracket_round === maxRound);
    const thirdPlaceMatch = roundMatches.find(
      (m) => m.feeder_match1_slot === 'loser' || m.feeder_match2_slot === 'loser',
    );
    const finalMatch = roundMatches.find((m) => m.id !== thirdPlaceMatch?.id);
    if (!finalMatch || !finalMatch.winner_id) return [];

    const results: PodiumEntry[] = [{ team_id: finalMatch.winner_id, placement: 1 }];
    if (finalMatch.loser_id) {
      results.push({ team_id: finalMatch.loser_id, placement: 2 });
    }

    if (thirdPlaceMatch?.winner_id) {
      results.push({ team_id: thirdPlaceMatch.winner_id, placement: 3 });
    } else if (maxRound > 1) {
      const semiLosers = koMatches
        .filter((m) => m.bracket_round === maxRound - 1 && m.loser_id)
        .map((m) => m.loser_id as string);
      for (const teamId of Array.from(new Set(semiLosers))) {
        if (teamId !== finalMatch.winner_id && teamId !== finalMatch.loser_id) {
          results.push({ team_id: teamId, placement: 3 });
        }
      }
    }
    return results;
  }

  // Round-robin ranking by wins, then point diff, then points for
  const stats = new Map<string, { wins: number; pf: number; pa: number }>();
  const ensure = (id: string) => {
    if (!stats.has(id)) stats.set(id, { wins: 0, pf: 0, pa: 0 });
    return stats.get(id)!;
  };

  for (const m of completed) {
    if (!m.team1_id || !m.team2_id) continue;
    const s1 = ensure(m.team1_id);
    const s2 = ensure(m.team2_id);
    if (m.winner_id === m.team1_id) s1.wins += 1;
    if (m.winner_id === m.team2_id) s2.wins += 1;
    const p1 = m.team1_points ?? 0;
    const p2 = m.team2_points ?? 0;
    s1.pf += p1;
    s1.pa += p2;
    s2.pf += p2;
    s2.pa += p1;
  }

  const ranked = Array.from(stats.entries())
    .sort((a, b) => {
      if (b[1].wins !== a[1].wins) return b[1].wins - a[1].wins;
      const diffA = a[1].pf - a[1].pa;
      const diffB = b[1].pf - b[1].pa;
      if (diffB !== diffA) return diffB - diffA;
      return b[1].pf - a[1].pf;
    })
    .slice(0, 3);

  return ranked.map(([team_id], idx) => ({
    team_id,
    placement: (idx + 1) as 1 | 2 | 3,
  }));
}
