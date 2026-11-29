import { describe, expect, it } from 'vitest';
import { extractCategoryPodium } from '../src/podium';

describe('extractCategoryPodium', () => {
  it('extracts 1st, 2nd, and shared 3rd place in knockout without 3rd-place match', () => {
    const podium = extractCategoryPodium([
      {
        id: 'sf1',
        category_id: 'c1',
        group_id: null,
        bracket_round: 1,
        bracket_position: 1,
        team1_id: 't1',
        team2_id: 't3',
        winner_id: 't1',
        loser_id: 't3',
        status: 'completed',
      },
      {
        id: 'sf2',
        category_id: 'c1',
        group_id: null,
        bracket_round: 1,
        bracket_position: 2,
        team1_id: 't2',
        team2_id: 't4',
        winner_id: 't2',
        loser_id: 't4',
        status: 'completed',
      },
      {
        id: 'f',
        category_id: 'c1',
        group_id: null,
        bracket_round: 2,
        bracket_position: 1,
        team1_id: 't1',
        team2_id: 't2',
        winner_id: 't1',
        loser_id: 't2',
        status: 'completed',
      },
    ]);

    expect(podium).toEqual([
      { team_id: 't1', placement: 1 },
      { team_id: 't2', placement: 2 },
      { team_id: 't3', placement: 3 },
      { team_id: 't4', placement: 3 },
    ]);
  });

  it('extracts single 3rd place when a 3rd-place match exists', () => {
    const podium = extractCategoryPodium([
      {
        id: 'sf1',
        category_id: 'c1',
        group_id: null,
        bracket_round: 1,
        bracket_position: 1,
        team1_id: 't1',
        team2_id: 't3',
        winner_id: 't1',
        loser_id: 't3',
        status: 'completed',
      },
      {
        id: 'sf2',
        category_id: 'c1',
        group_id: null,
        bracket_round: 1,
        bracket_position: 2,
        team1_id: 't2',
        team2_id: 't4',
        winner_id: 't2',
        loser_id: 't4',
        status: 'completed',
      },
      {
        id: 'f',
        category_id: 'c1',
        group_id: null,
        bracket_round: 2,
        bracket_position: 1,
        team1_id: 't1',
        team2_id: 't2',
        winner_id: 't2',
        loser_id: 't1',
        status: 'completed',
      },
      {
        id: 'bronze',
        category_id: 'c1',
        group_id: null,
        bracket_round: 2,
        bracket_position: 2,
        team1_id: 't3',
        team2_id: 't4',
        winner_id: 't4',
        loser_id: 't3',
        status: 'completed',
        feeder_match1_slot: 'loser',
        feeder_match2_slot: 'loser',
      },
    ]);

    expect(podium).toEqual([
      { team_id: 't2', placement: 1 },
      { team_id: 't1', placement: 2 },
      { team_id: 't4', placement: 3 },
    ]);
  });

  it('ranks round-robin teams by wins then point differential', () => {
    const podium = extractCategoryPodium([
      {
        id: 'm1',
        category_id: 'c1',
        group_id: 'g1',
        bracket_round: null,
        bracket_position: null,
        team1_id: 'a',
        team2_id: 'b',
        winner_id: 'a',
        loser_id: 'b',
        status: 'completed',
        team1_points: 22,
        team2_points: 10,
      },
      {
        id: 'm2',
        category_id: 'c1',
        group_id: 'g1',
        bracket_round: null,
        bracket_position: null,
        team1_id: 'a',
        team2_id: 'c',
        winner_id: 'a',
        loser_id: 'c',
        status: 'completed',
        team1_points: 22,
        team2_points: 14,
      },
      {
        id: 'm3',
        category_id: 'c1',
        group_id: 'g1',
        bracket_round: null,
        bracket_position: null,
        team1_id: 'b',
        team2_id: 'c',
        winner_id: 'b',
        loser_id: 'c',
        status: 'completed',
        team1_points: 22,
        team2_points: 18,
      },
    ]);

    expect(podium).toEqual([
      { team_id: 'a', placement: 1 },
      { team_id: 'b', placement: 2 },
      { team_id: 'c', placement: 3 },
    ]);
  });
});
