'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ClipboardPaste,
  Crown,
  Link2,
  Loader2,
  ShieldCheck,
  Trash2,
  Users,
} from 'lucide-react';
import {
  parseMlbMlpConfig,
  parseTeamBattleConfig,
  parseZaloRegistrationText,
  parseZaloTeamSquadList,
  type ExistingClubPlayer,
  type ParsedSquadMember,
  type ParsedTeamSquad,
  type SquadMemberGender,
  type TeamSquadDirectoryEntry,
  type ZaloParseResult,
} from '@tournament-os/engine';
import { createClient } from '@/lib/supabase/client';
import { cn, isTeamSquadEvent } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';

export interface ZaloPasteCategoryContext {
  id: string;
  format?: string | null;
  format_type?: string | null;
  team_size?: number | null;
  team_battle_config?: unknown;
  club_battle_config?: unknown;
}

interface ClubDirectoryRpcRow {
  user_id: string | null;
  player_id: string | null;
  display_name: string;
  gender: 'male' | 'female' | 'other' | null;
  already_in_event?: boolean;
}

function mapSquadErrorMessage(rawMessage: string): string {
  if (rawMessage.includes('TEAM_NAME_TAKEN:')) {
    const name = rawMessage.split('TEAM_NAME_TAKEN:')[1] ?? '';
    return `Tên đội "${name}" đã tồn tại trong nội dung này.`;
  }
  if (rawMessage.includes('MAX_TEAMS_REACHED:')) {
    const limit = rawMessage.split('MAX_TEAMS_REACHED:')[1] ?? '';
    return `Giải đã đủ tối đa ${limit} đội.`;
  }
  if (rawMessage.includes('PLAYER_ALREADY_IN_EVENT:')) {
    const player = rawMessage.split('PLAYER_ALREADY_IN_EVENT:')[1] ?? '';
    return `VĐV "${player}" đã có mặt ở đội khác trong giải này.`;
  }
  if (rawMessage.includes('DUPLICATE_PLAYER_IN_SQUAD:')) {
    const player = rawMessage.split('DUPLICATE_PLAYER_IN_SQUAD:')[1] ?? '';
    return `VĐV "${player}" bị trùng trong cùng một đội.`;
  }
  if (rawMessage.includes('INVALID_GENDER_COMPOSITION:')) {
    return 'Cơ cấu giới tính chưa khớp quy định (cần đủ Nam – Nữ theo thể lệ giải).';
  }
  if (rawMessage.includes('INVALID_MEMBER_GENDER:')) {
    const player = rawMessage.split('INVALID_MEMBER_GENDER:')[1] ?? '';
    return `Vui lòng chọn giới tính Nam/Nữ cho "${player}".`;
  }
  return rawMessage;
}

function revalidateSquad(
  squad: ParsedTeamSquad,
  bounds: {
    minPlayers: number;
    maxPlayers: number;
    requireBalancedGender: boolean;
    minMale: number;
    maxMale: number;
    minFemale: number;
    maxFemale: number;
  },
): ParsedTeamSquad {
  const maleCount = squad.members.filter((m) => m.gender === 'male').length;
  const femaleCount = squad.members.filter((m) => m.gender === 'female').length;
  const missingGenderCount = squad.members.filter((m) => m.gender === null).length;

  const isValidCount =
    squad.members.length >= bounds.minPlayers && squad.members.length <= bounds.maxPlayers;
  const isValidGender =
    !bounds.requireBalancedGender ||
    (missingGenderCount === 0 &&
      maleCount >= bounds.minMale &&
      maleCount <= bounds.maxMale &&
      femaleCount >= bounds.minFemale &&
      femaleCount <= bounds.maxFemale);

  const warnings: string[] = [];
  if (!squad.teamName.trim()) {
    warnings.push('Tên đội không được để trống.');
  }
  if (!isValidCount) {
    warnings.push(
      bounds.minPlayers === bounds.maxPlayers
        ? `Cần đúng ${bounds.minPlayers} VĐV (hiện có ${squad.members.length} VĐV).`
        : `Cần từ ${bounds.minPlayers} đến ${bounds.maxPlayers} VĐV (hiện có ${squad.members.length} VĐV).`,
    );
  }
  if (bounds.requireBalancedGender && !isValidGender) {
    if (missingGenderCount > 0) {
      warnings.push(
        `Còn ${missingGenderCount} VĐV chưa rõ giới tính — chạm nhanh ♂ Nam / ♀ Nữ bên dưới.`,
      );
    } else {
      warnings.push(
        `Tỷ lệ giới tính hiện tại ${maleCount} Nam – ${femaleCount} Nữ (cần ${bounds.minMale}–${bounds.maxMale} Nam, ${bounds.minFemale}–${bounds.maxFemale} Nữ).`,
      );
    }
  }
  if (squad.members.some((m) => m.duplicateInSquad)) {
    warnings.push('Có VĐV bị trùng tên trong cùng đội.');
  }
  if (squad.members.some((m) => m.duplicateAcrossInput)) {
    warnings.push('Có VĐV xuất hiện ở nhiều hơn 1 đội trong danh sách dán.');
  }
  if (squad.members.some((m) => m.alreadyInEvent)) {
    warnings.push('Có VĐV đã thuộc đội khác trong giải đấu này.');
  }

  return {
    ...squad,
    isValidCount,
    isValidGender,
    warnings,
  };
}

export function ZaloPastePanel({
  tournamentId,
  clubId,
  categoryId,
  category = null,
  existingPlayers,
  existingEventMemberNames = [],
  externalSquadText = null,
  externalSquadSeq = 0,
}: {
  tournamentId: string;
  clubId: string | null;
  categoryId: string;
  category?: ZaloPasteCategoryContext | null;
  existingPlayers: ExistingClubPlayer[];
  existingEventMemberNames?: string[];
  externalSquadText?: string | null;
  externalSquadSeq?: number;
}) {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const [rawText, setRawText] = useState('');
  const [parsed, setParsed] = useState<ZaloParseResult | null>(null);
  const [squadPreview, setSquadPreview] = useState<ParsedTeamSquad[] | null>(null);
  const [ignoredSquadLines, setIgnoredSquadLines] = useState<string[]>([]);
  const [importing, setImporting] = useState(false);
  const [msg, setMsg] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);
  const [clubDirectory, setClubDirectory] = useState<TeamSquadDirectoryEntry[]>([]);

  const isSquadMode = useMemo(() => isTeamSquadEvent(category), [category]);

  const mlbConfig = useMemo(
    () => parseMlbMlpConfig(category?.team_battle_config),
    [category?.team_battle_config],
  );
  const tbConfig = useMemo(
    () => (mlbConfig ? null : parseTeamBattleConfig(category?.team_battle_config)),
    [category?.team_battle_config, mlbConfig],
  );

  const squadBounds = useMemo(() => {
    if (mlbConfig) {
      const minP = Math.max(4, mlbConfig.min_roster_size ?? 4);
      const maxP = Math.max(minP, mlbConfig.max_roster_size ?? 6);
      return {
        minPlayers: minP,
        maxPlayers: maxP,
        requireBalancedGender: true,
        minMale: mlbConfig.min_male ?? 2,
        maxMale: mlbConfig.max_male ?? (maxP <= 4 ? 2 : 3),
        minFemale: mlbConfig.min_female ?? 2,
        maxFemale: mlbConfig.max_female ?? (maxP <= 4 ? 2 : 3),
      };
    }
    if (tbConfig?.enabled) {
      const size = Math.max(2, tbConfig.roster_size ?? 4);
      return {
        minPlayers: size,
        maxPlayers: size,
        requireBalancedGender: true,
        minMale: tbConfig.required_male ?? 2,
        maxMale: tbConfig.required_male ?? 2,
        minFemale: tbConfig.required_female ?? 2,
        maxFemale: tbConfig.required_female ?? 2,
      };
    }
    const fallbackSize = Math.max(4, category?.team_size ?? 4);
    return {
      minPlayers: fallbackSize,
      maxPlayers: fallbackSize,
      requireBalancedGender: false,
      minMale: 0,
      maxMale: fallbackSize,
      minFemale: 0,
      maxFemale: fallbackSize,
    };
  }, [category?.team_size, mlbConfig, tbConfig]);

  // Fetch club directory for automatic deduplication + player linking
  useEffect(() => {
    let active = true;
    if (!categoryId) return;

    void (async () => {
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { data } = await (supabase as any).rpc('list_club_members_for_event_picker', {
          p_event_id: categoryId,
        });
        if (!active) return;
        const rows = ((data as { members?: ClubDirectoryRpcRow[] } | null)?.members ??
          []) as ClubDirectoryRpcRow[];
        setClubDirectory(
          rows.map((r) => ({
            playerId: r.player_id ?? null,
            userId: r.user_id ?? null,
            displayName: r.display_name,
            gender: r.gender ?? null,
            alreadyInEvent: Boolean(r.already_in_event),
          })),
        );
      } catch {
        // Keep empty directory fallback gracefully
      }
    })();

    return () => {
      active = false;
    };
  }, [categoryId, supabase]);

  const effectiveExistingPlayers = useMemo<ExistingClubPlayer[]>(() => {
    if (existingPlayers.length > 0) return existingPlayers;
    return clubDirectory
      .filter((d) => Boolean(d.playerId))
      .map((d) => ({
        id: d.playerId!,
        name: d.displayName,
        gender: d.gender === 'male' || d.gender === 'female' ? d.gender : null,
      }));
  }, [clubDirectory, existingPlayers]);

  const runSquadParse = (textToParse: string) => {
    const res = parseZaloTeamSquadList(textToParse, clubDirectory, {
      minPlayers: squadBounds.minPlayers,
      maxPlayers: squadBounds.maxPlayers,
      requireBalancedGender: squadBounds.requireBalancedGender,
      minMale: squadBounds.minMale,
      maxMale: squadBounds.maxMale,
      minFemale: squadBounds.minFemale,
      maxFemale: squadBounds.maxFemale,
      existingEventMemberNames,
    });
    setSquadPreview(res.squads);
    setIgnoredSquadLines(res.ignoredLines);
    setParsed(null);
  };

  // Auto-redirect when user accidentally pasted "Tên đội: A, B, C, D" into top + Thêm đội box
  useEffect(() => {
    if (!isSquadMode || !externalSquadSeq || !externalSquadText?.trim()) return;
    setRawText(externalSquadText);
    runSquadParse(externalSquadText);
    setMsg({
      type: 'info',
      text: 'Đã tự động chuyển chuỗi bạn vừa nhập sang bộ phân tích đội 4–6 VĐV. Kiểm tra giới tính & bấm thêm đội bên dưới!',
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalSquadSeq]);

  // Clear preview when switching category
  useEffect(() => {
    setParsed(null);
    setSquadPreview(null);
    setIgnoredSquadLines([]);
    setMsg(null);
  }, [categoryId]);

  const handlePreview = () => {
    setMsg(null);
    if (isSquadMode) {
      runSquadParse(rawText);
    } else {
      const res = parseZaloRegistrationText(rawText, effectiveExistingPlayers);
      setParsed(res);
      setSquadPreview(null);
    }
  };

  const handleImportLegacyDoubles = async () => {
    if (!parsed || parsed.entries.length === 0 || !categoryId) return;
    setImporting(true);
    setMsg(null);

    try {
      for (const entry of parsed.entries) {
        const resolvedPlayers: Array<{
          id: string | null;
          name: string;
          gender: 'male' | 'female' | 'other' | null;
        }> = [];
        for (const p of entry.players) {
          if (p.matchedPlayerId) {
            resolvedPlayers.push({
              id: p.matchedPlayerId,
              name: p.matchedPlayerName ?? p.cleanName,
              gender: p.gender,
            });
          } else if (clubId) {
            const { data: createdPlayer } = await supabase
              .from('players')
              .insert({
                club_id: clubId,
                name: p.cleanName,
                gender: p.gender,
                phone: p.phone,
              })
              .select('id, name, gender')
              .single();

            resolvedPlayers.push({
              id: createdPlayer?.id ?? null,
              name: createdPlayer?.name ?? p.cleanName,
              gender: createdPlayer?.gender ?? p.gender,
            });
          } else {
            resolvedPlayers.push({
              id: null,
              name: p.cleanName,
              gender: p.gender,
            });
          }
        }

        const { data: team } = await supabase
          .from('teams')
          .insert({
            tournament_id: tournamentId,
            category_id: categoryId,
            name: entry.pairLabel,
          })
          .select('id')
          .single();

        if (team) {
          await supabase.from('team_roster').insert(
            resolvedPlayers.map((rp) => ({
              team_id: team.id,
              player_id: rp.id,
              player_name: rp.name,
              gender: rp.gender,
              is_active: true,
            })),
          );
        }
      }

      setMsg({
        type: 'success',
        text: `Đã nhập thành công ${parsed.entries.length} đội / VĐV từ Zalo!`,
      });
      setRawText('');
      setParsed(null);
      router.refresh();
    } catch (err) {
      setMsg({
        type: 'error',
        text: `Lỗi nhập danh sách: ${err instanceof Error ? err.message : 'Unknown'}`,
      });
    } finally {
      setImporting(false);
    }
  };

  const updateSquadField = (
    squadTempId: string,
    patch: Partial<Pick<ParsedTeamSquad, 'teamName' | 'dressCodeNote'>>,
  ) => {
    setSquadPreview((prev) =>
      prev
        ? prev.map((s) =>
            s.tempId === squadTempId
              ? revalidateSquad({ ...s, ...patch }, squadBounds)
              : s,
          )
        : prev,
    );
  };

  const updateSquadMember = (
    squadTempId: string,
    memberTempId: string,
    updater: (m: ParsedSquadMember) => ParsedSquadMember,
  ) => {
    setSquadPreview((prev) =>
      prev
        ? prev.map((s) => {
            if (s.tempId !== squadTempId) return s;
            const updatedMembers = s.members.map((m) =>
              m.tempId === memberTempId ? updater(m) : m,
            );
            return revalidateSquad({ ...s, members: updatedMembers }, squadBounds);
          })
        : prev,
    );
  };

  const handlePromoteCaptain = (squadTempId: string, memberTempId: string) => {
    setSquadPreview((prev) =>
      prev
        ? prev.map((s) => {
            if (s.tempId !== squadTempId) return s;
            const target = s.members.find((m) => m.tempId === memberTempId);
            if (!target) return s;
            const reordered = [
              { ...target, role: 'captain' as const },
              ...s.members
                .filter((m) => m.tempId !== memberTempId)
                .map((m) => ({ ...m, role: 'member' as const })),
            ].map((m, idx) => ({ ...m, slotIndex: idx }));
            return revalidateSquad({ ...s, members: reordered }, squadBounds);
          })
        : prev,
    );
  };

  const handleRemoveSquadFromPreview = (squadTempId: string) => {
    setSquadPreview((prev) =>
      prev ? prev.filter((s) => s.tempId !== squadTempId) : prev,
    );
  };

  const handleRemapDirectoryMember = (
    squadTempId: string,
    memberTempId: string,
    selectedValue: string,
  ) => {
    if (!selectedValue || selectedValue === '__ghost__') {
      updateSquadMember(squadTempId, memberTempId, (m) => ({
        ...m,
        matchStatus: 'new_ghost',
        matchedPlayerId: null,
        matchedUserId: null,
        matchedPlayerName: null,
        alreadyInEvent: false,
      }));
      return;
    }

    const found = clubDirectory.find((d) => {
      const key = d.playerId ? `p:${d.playerId}` : `u:${d.userId}`;
      return key === selectedValue;
    });
    if (!found) return;

    updateSquadMember(squadTempId, memberTempId, (m) => ({
      ...m,
      matchStatus: 'matched_club',
      matchedPlayerId: found.playerId ?? null,
      matchedUserId: found.userId ?? null,
      matchedPlayerName: found.displayName,
      gender:
        found.gender === 'male' || found.gender === 'female'
          ? found.gender
          : m.gender,
      alreadyInEvent: Boolean(found.alreadyInEvent),
    }));
  };

  const allSquadsReady =
    Boolean(squadPreview && squadPreview.length > 0) &&
    (squadPreview ?? []).every(
      (s) =>
        s.teamName.trim().length >= 2 &&
        s.isValidCount &&
        s.isValidGender &&
        !s.members.some((m) => m.duplicateInSquad || m.alreadyInEvent),
    );

  const handleImportSquads = async () => {
    if (!squadPreview || squadPreview.length === 0 || !categoryId || !allSquadsReady) {
      return;
    }

    setImporting(true);
    setMsg(null);
    let addedCount = 0;
    let totalClaimLinks = 0;
    const failedSquads: Array<{ squad: ParsedTeamSquad; errText: string }> = [];

    try {
      for (const squad of squadPreview) {
        const captainMember =
          squad.members.find((m) => m.role === 'captain') ?? squad.members[0]!;
        const orderedMembers = [
          { ...captainMember, role: 'captain' as const },
          ...squad.members.filter((m) => m.tempId !== captainMember.tempId),
        ];

        if (tbConfig?.enabled || mlbConfig?.enabled) {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const { data, error } = await (supabase as any).rpc('register_team_battle_squad', {
            p_event_id: categoryId,
            p_team_name: squad.teamName.trim(),
            p_dress_code_note: squad.dressCodeNote?.trim() || null,
            p_captain_player_id: captainMember.matchedPlayerId ?? null,
            p_members: orderedMembers.map((m) => ({
              player_id: m.matchedPlayerId ?? null,
              profile_id: m.matchedUserId ?? null,
              name: m.matchedPlayerName ?? m.cleanName,
              gender: m.gender,
              role: m.role,
            })),
            p_payment_proof_path: null,
            p_captain_phone: captainMember.phone ?? null,
          });

          if (error) {
            failedSquads.push({
              squad,
              errText: mapSquadErrorMessage(String(error.message || 'Lỗi tạo đội.')),
            });
          } else {
            addedCount += 1;
            const links = (data as { claim_links?: unknown[] } | null)?.claim_links;
            totalClaimLinks += Array.isArray(links) ? links.length : 0;
          }
        } else {
          // Fallback for generic team_size >= 4 events without team_battle_config
          const resolved: Array<{
            playerId: string | null;
            profileId: string | null;
            name: string;
            gender: SquadMemberGender;
            role: 'captain' | 'member';
          }> = [];

          for (const m of orderedMembers) {
            let playerId = m.matchedPlayerId ?? null;
            if (!playerId && clubId) {
              const { data: createdPl, error: plErr } = await supabase
                .from('players')
                .insert({
                  club_id: clubId,
                  profile_id: m.matchedUserId ?? null,
                  name: m.cleanName,
                  gender: m.gender,
                  phone: m.phone,
                })
                .select('id')
                .single();
              if (plErr) throw plErr;
              playerId = createdPl?.id ?? null;
            }
            resolved.push({
              playerId,
              profileId: m.matchedUserId ?? null,
              name: m.matchedPlayerName ?? m.cleanName,
              gender: m.gender,
              role: m.role === 'captain' ? 'captain' : 'member',
            });
          }

          const captainRow = resolved[0];
          const { data: createdTeam, error: teamErr } = await supabase
            .from('teams')
            .insert({
              tournament_id: tournamentId,
              category_id: categoryId,
              name: squad.teamName.trim(),
              dress_code_note: squad.dressCodeNote?.trim() || null,
              is_fixed_pair: true,
              captain_player_id: captainRow?.playerId ?? null,
            })
            .select('id')
            .single();
          if (teamErr || !createdTeam) {
            failedSquads.push({
              squad,
              errText: teamErr?.message || 'Không tạo được đội.',
            });
            continue;
          }

          const { data: insertedRoster } = await supabase
            .from('team_roster')
            .insert(
              resolved.map((r) => ({
                team_id: createdTeam.id,
                player_id: r.playerId,
                profile_id: r.profileId,
                player_name: r.name,
                gender: r.gender,
                role: r.role,
                is_active: true,
              })),
            )
            .select('id, profile_id');

          for (const r of resolved) {
            if (r.profileId) {
              await supabase
                .from('team_players')
                .upsert(
                  { team_id: createdTeam.id, player_id: r.profileId },
                  { onConflict: 'team_id,player_id', ignoreDuplicates: true },
                );
            }
          }

          for (const rr of insertedRoster ?? []) {
            if (!rr.profile_id) {
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              const { error: lnkErr } = await (supabase as any).rpc(
                'create_tournament_player_claim_link',
                {
                  p_tournament_id: tournamentId,
                  p_roster_id: rr.id,
                },
              );
              if (!lnkErr) totalClaimLinks += 1;
            }
          }

          addedCount += 1;
        }
      }

      if (failedSquads.length > 0) {
        setSquadPreview(failedSquads.map((f) => f.squad));
        setMsg({
          type: 'error',
          text:
            (addedCount > 0 ? `Đã thêm ${addedCount} đội. ` : '') +
            failedSquads.map((f) => `${f.squad.teamName}: ${f.errText}`).join(' | '),
        });
      } else {
        setMsg({
          type: 'success',
          text: `Đã thêm ${addedCount} đội vào giải (${totalClaimLinks} link liên kết VĐV cho thành viên chưa có TK)!`,
        });
        setRawText('');
        setSquadPreview(null);
        setIgnoredSquadLines([]);
      }

      if (addedCount > 0) {
        router.refresh();
      }
    } catch (err) {
      setMsg({
        type: 'error',
        text: `Lỗi thêm đội: ${err instanceof Error ? err.message : 'Unknown'}`,
      });
    } finally {
      setImporting(false);
    }
  };

  return (
    <Card className="border-slate-200/90">
      <CardHeader className="pb-3">
        <CardTitle className="text-base flex flex-wrap items-center gap-2 text-[#0F3D2E]">
          <ClipboardPaste className="w-4 h-4 text-[#165B43] shrink-0" />
          <span>Dán danh sách từ Zalo</span>
          {isSquadMode && (
            <span className="ml-auto rounded-full bg-[#0F3D2E] px-2.5 py-0.5 text-[10.5px] font-extrabold text-[#FDE68A] whitespace-nowrap shrink-0">
              {mlbConfig
                ? `MLB ${squadBounds.minPlayers}–${squadBounds.maxPlayers} VĐV`
                : `Đấu đội ${squadBounds.minPlayers} VĐV`}
            </span>
          )}
        </CardTitle>
        <CardDescription>
          {isSquadMode ? (
            <>
              Hỗ trợ dán đội theo mẫu{' '}
              <code className="text-xs bg-emerald-50 text-[#0F3D2E] font-semibold px-1.5 py-0.5 rounded">
                Tên đội: Đội trưởng, TV2, TV3, TV4
              </code>{' '}
              (hoặc 4–6 TV cho MLB), tự chống trùng với danh bạ CLB.
            </>
          ) : (
            <>
              Hỗ trợ điểm danh dạng <code className="text-xs bg-gray-100 px-1 rounded">1. Minh + Hùng (Nam)</code> hoặc{' '}
              <code className="text-xs bg-gray-100 px-1 rounded">2. Lan (Nữ) 0901234567</code>, tự chống trùng với danh bạ CLB.
            </>
          )}
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-3">
        <Textarea
          rows={4}
          value={rawText}
          onChange={(e) => setRawText(e.target.value)}
          data-testid="zalo-paste-textarea"
          placeholder={
            isSquadMode
              ? '4 mèo: Hưng HD, Cao Nhũ My 87, Xinh mini, Đức CX\nWIN (Trắng): Kiên, Thực, Lan, Huyền'
              : '1. Nguyễn Văn An + Trần Minh Tuấn (Nam)\n2. Lê Thị Hoa (Nữ) - Phạm Lan (Nữ)\n3. Hoàng Bảo 0901234567'
          }
          className="text-sm"
        />

        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handlePreview}
            disabled={!rawText.trim() || importing}
            data-testid="zalo-parse-btn"
            className="min-h-[44px]"
          >
            Phân tích danh sách
          </Button>

          {!isSquadMode && parsed && parsed.entries.length > 0 && (
            <Button
              type="button"
              size="sm"
              onClick={handleImportLegacyDoubles}
              disabled={importing || !categoryId}
              data-testid="zalo-import-doubles-btn"
              className="min-h-[44px] bg-[#0F3D2E] hover:bg-[#165B43]"
            >
              {importing && <Loader2 className="w-4 h-4 animate-spin mr-1.5" />}
              Nhập {parsed.entries.length} đội vào giải
            </Button>
          )}

          {isSquadMode && squadPreview && squadPreview.length > 0 && (
            <Button
              type="button"
              size="sm"
              onClick={handleImportSquads}
              disabled={importing || !categoryId || !allSquadsReady}
              data-testid="zalo-import-squads-btn"
              className="min-h-[48px] bg-[#0F3D2E] hover:bg-[#165B43] text-white font-extrabold px-4"
            >
              {importing && <Loader2 className="w-4 h-4 animate-spin mr-1.5" />}
              ✓ Thêm {squadPreview.length} đội vào giải
            </Button>
          )}
        </div>

        {/* Squad Mode Preview Cards (4–6 players) */}
        {isSquadMode && squadPreview && (
          <div className="space-y-3 pt-1" data-testid="zalo-squad-preview">
            {squadPreview.length === 0 ? (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs font-medium text-amber-900">
                Chưa tìm thấy dòng hợp lệ theo mẫu{' '}
                <strong>Tên đội: Đội trưởng, TV2, TV3, TV4</strong>. Vui lòng kiểm tra dấu hai chấm{' '}
                <code>:</code> sau tên đội.
              </div>
            ) : (
              squadPreview.map((squad) => {
                const maleCount = squad.members.filter((m) => m.gender === 'male').length;
                const femaleCount = squad.members.filter((m) => m.gender === 'female').length;
                return (
                  <div
                    key={squad.tempId}
                    data-testid={`zalo-squad-card-${squad.lineNumber}`}
                    className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-xs space-y-3"
                  >
                    {/* Header: Team Name + Dress Code + Counts */}
                    <div className="flex flex-wrap items-start justify-between gap-2 pb-2 border-b border-slate-100">
                      <div className="flex-1 min-w-[200px] space-y-1.5">
                        <div className="flex items-center gap-1.5">
                          <span className="text-sm font-extrabold text-[#0F3D2E]">⚔️</span>
                          <input
                            type="text"
                            value={squad.teamName}
                            onChange={(e) =>
                              updateSquadField(squad.tempId, { teamName: e.target.value })
                            }
                            aria-label="Tên đội"
                            data-testid={`zalo-squad-name-input-${squad.lineNumber}`}
                            className="flex-1 min-w-0 rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 py-1.5 text-sm font-extrabold text-[#0F172A] focus:bg-white focus:border-[#0F3D2E] focus:outline-none"
                          />
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 pl-6">
                          <input
                            type="text"
                            value={squad.dressCodeNote ?? ''}
                            onChange={(e) =>
                              updateSquadField(squad.tempId, {
                                dressCodeNote: e.target.value || null,
                              })
                            }
                            placeholder="Ghi chú màu áo / Dress code (nếu có)"
                            className="w-full sm:w-64 rounded-lg border border-dashed border-slate-200 px-2 py-1 text-[11.5px] text-slate-600 focus:border-[#C9A227] focus:outline-none"
                          />
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <span
                          className={cn(
                            'rounded-full px-2.5 py-1 text-[11px] font-extrabold tabular-nums border',
                            squad.isValidCount
                              ? 'bg-emerald-50 text-[#0F3D2E] border-emerald-200'
                              : 'bg-rose-50 text-[#C81E3A] border-rose-200',
                          )}
                        >
                          {squad.members.length}/{squadBounds.maxPlayers} VĐV
                        </span>
                        <span
                          className={cn(
                            'rounded-full px-2.5 py-1 text-[11px] font-bold tabular-nums border',
                            squad.isValidGender
                              ? 'bg-slate-50 text-slate-700 border-slate-200'
                              : 'bg-amber-50 text-amber-900 border-amber-300',
                          )}
                        >
                          Nam: {maleCount} • Nữ: {femaleCount}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleRemoveSquadFromPreview(squad.tempId)}
                          aria-label={`Bỏ đội ${squad.teamName} khỏi danh sách nhập`}
                          className="h-8 w-8 rounded-lg border border-slate-200 text-slate-400 hover:text-[#C81E3A] hover:border-rose-200 flex items-center justify-center"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* Member Rows */}
                    <div className="space-y-2">
                      {squad.members.map((m, idx) => {
                        const isCaptain = m.role === 'captain';
                        const selectedDirectoryValue = m.matchStatus === 'matched_club'
                          ? m.matchedPlayerId
                            ? `p:${m.matchedPlayerId}`
                            : m.matchedUserId
                              ? `u:${m.matchedUserId}`
                              : '__ghost__'
                          : '__ghost__';

                        return (
                          <div
                            key={m.tempId}
                            data-testid={`zalo-squad-member-${squad.lineNumber}-${idx}`}
                            className={cn(
                              'rounded-xl border p-2.5 space-y-2',
                              m.duplicateInSquad || m.duplicateAcrossInput || m.alreadyInEvent
                                ? 'border-amber-300 bg-amber-50/40'
                                : 'border-slate-200/80 bg-[#F8FAFC]',
                            )}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-1.5 min-w-0 flex-1">
                                <span className="text-[11px] font-bold text-slate-400 tabular-nums w-4">
                                  #{idx + 1}
                                </span>
                                <span className="text-sm font-extrabold text-[#0F172A] truncate">
                                  {m.matchedPlayerName ?? m.cleanName}
                                </span>

                                {isCaptain ? (
                                  <span className="inline-flex items-center gap-1 rounded-full bg-[#FEF3C7] border border-[#C9A227]/60 px-2 py-0.5 text-[10.5px] font-extrabold text-[#92400E]">
                                    <Crown className="w-3 h-3 text-[#C9A227]" />
                                    Đội trưởng
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => handlePromoteCaptain(squad.tempId, m.tempId)}
                                    className="rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[10.5px] font-semibold text-slate-600 hover:border-[#C9A227] hover:text-[#0F3D2E]"
                                  >
                                    Đặt Đội trưởng
                                  </button>
                                )}

                                {m.matchStatus === 'matched_club' ? (
                                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[10.5px] font-bold text-[#0F3D2E]">
                                    <CheckCircle2 className="w-3 h-3 text-[#165B43]" />
                                    ✓ Khớp CLB
                                    {m.matchedUserId && (
                                      <ShieldCheck className="w-3 h-3 text-[#C9A227] ml-0.5" />
                                    )}
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 border border-slate-200 px-2 py-0.5 text-[10.5px] font-semibold text-slate-600">
                                    <Link2 className="w-3 h-3 text-slate-500" />
                                    👻 Ghost mới
                                  </span>
                                )}
                              </div>

                              {/* Quick Gender Pills */}
                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  data-testid={`zalo-member-gender-male-${squad.lineNumber}-${idx}`}
                                  onClick={() =>
                                    updateSquadMember(squad.tempId, m.tempId, (cur) => ({
                                      ...cur,
                                      gender: 'male',
                                    }))
                                  }
                                  className={cn(
                                    'min-h-[36px] px-2.5 rounded-lg text-xs font-bold border transition',
                                    m.gender === 'male'
                                      ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50',
                                  )}
                                >
                                  ♂ Nam
                                </button>
                                <button
                                  type="button"
                                  data-testid={`zalo-member-gender-female-${squad.lineNumber}-${idx}`}
                                  onClick={() =>
                                    updateSquadMember(squad.tempId, m.tempId, (cur) => ({
                                      ...cur,
                                      gender: 'female',
                                    }))
                                  }
                                  className={cn(
                                    'min-h-[36px] px-2.5 rounded-lg text-xs font-bold border transition',
                                    m.gender === 'female'
                                      ? 'bg-[#C81E3A] text-white border-[#C81E3A]'
                                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50',
                                  )}
                                >
                                  ♀ Nữ
                                </button>
                              </div>
                            </div>

                            {/* Optional Club Directory Re-match */}
                            {clubDirectory.length > 0 && (
                              <div className="flex items-center gap-2 pl-5">
                                <select
                                  value={selectedDirectoryValue}
                                  onChange={(e) =>
                                    handleRemapDirectoryMember(
                                      squad.tempId,
                                      m.tempId,
                                      e.target.value,
                                    )
                                  }
                                  aria-label={`Đối chiếu danh bạ CLB cho ${m.cleanName}`}
                                  className="w-full sm:w-auto max-w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11.5px] text-slate-700"
                                >
                                  <option value="__ghost__">
                                    👻 Tạo Ghost mới ({m.cleanName})
                                  </option>
                                  {clubDirectory.map((d) => {
                                    const val = d.playerId ? `p:${d.playerId}` : `u:${d.userId}`;
                                    return (
                                      <option key={val} value={val}>
                                        ✓ {d.displayName}
                                        {d.userId ? ' (Có TK)' : ' (Ghost CLB)'}
                                        {d.alreadyInEvent ? ' — Đã có trong giải' : ''}
                                      </option>
                                    );
                                  })}
                                </select>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    {squad.warnings.length > 0 && (
                      <div className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 space-y-1">
                        {squad.warnings.map((w, wi) => (
                          <p
                            key={wi}
                            className="text-xs font-semibold text-amber-900 flex items-start gap-1.5"
                          >
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-700" />
                            <span>{w}</span>
                          </p>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })
            )}

            {ignoredSquadLines.length > 0 && (
              <p className="text-[11px] text-slate-500">
                Đã bỏ qua {ignoredSquadLines.length} dòng tiêu đề / không chứa dấu <code>:</code>.
              </p>
            )}
          </div>
        )}

        {/* Legacy Singles / Doubles 2-player Preview */}
        {!isSquadMode && parsed && (
          <div className="rounded-lg border bg-gray-50 p-3 space-y-2 text-sm">
            <div className="flex flex-wrap items-center gap-2 text-xs text-gray-600">
              <span className="inline-flex items-center gap-1 font-medium text-gray-900">
                <Users className="w-3.5 h-3.5" />
                {parsed.entries.length} mục ({parsed.pairs.length} cặp, {parsed.singles.length} đơn)
              </span>
              {parsed.matchedExistingCount > 0 && (
                <Badge variant="info">Trùng danh bạ CLB: {parsed.matchedExistingCount} VĐV</Badge>
              )}
            </div>
            <ul className="space-y-1 max-h-40 overflow-y-auto">
              {parsed.entries.map((entry) => (
                <li
                  key={entry.lineNumber}
                  className="flex items-center justify-between gap-2 bg-white px-2.5 py-1.5 rounded border"
                >
                  <span className="font-medium truncate">{entry.pairLabel}</span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {entry.players.map((p, idx) => (
                      <span key={idx} className="inline-flex items-center gap-1 text-xs">
                        {p.gender && (
                          <Badge variant="default">{p.gender === 'male' ? 'Nam' : 'Nữ'}</Badge>
                        )}
                        {p.isDuplicateInClub && (
                          <Badge variant="success" title={`Khớp với ${p.matchedPlayerName}`}>
                            <CheckCircle2 className="w-3 h-3 mr-0.5" />
                            CLB
                          </Badge>
                        )}
                      </span>
                    ))}
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}

        {msg && (
          <div
            className={cn(
              'flex items-start gap-2 text-xs p-2.5 rounded-lg border font-medium',
              msg.type === 'error'
                ? 'bg-red-50 border-red-200 text-red-700'
                : msg.type === 'info'
                  ? 'bg-amber-50 border-amber-200 text-amber-900'
                  : 'bg-green-50 border-green-200 text-green-800',
            )}
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{msg.text}</span>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
