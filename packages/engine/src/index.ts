// ============================================================================
// @tournament-os/engine – Public API
// ============================================================================

// Types & Brand
export * from './types.js';
export * from './brand.js';
export * from './hidden-skill-engine.js';

// Modules
export { randomDraw, serpentineDraw } from './draw/index.js';
export {
  PARTNER_DRAW_ALGORITHM_VERSION,
  REVEAL_PACE_SPECS,
  normalizeSkillTier,
  getSkillWeight,
  getSkillTierLabelVi,
  preDrawFeasibilityCheck,
  runPartnerDraw,
  evaluateReelCardFloat,
  shouldReplayLiveDraw,
  type DrawMode,
  type RevealPace,
  type UnbalancedStrategy,
  type PartnerSkillTier,
  type PartnerDrawPlayer,
  type PartnerFixedPair,
  type PartnerDrawTeam,
  type PartnerDrawInput,
  type PartnerDrawOutput,
  type PreDrawFeasibilityResult,
  type RevealPaceSpec,
} from './draw/partner-draw.js';
export {
  DEFAULT_DRAW_RULES,
  parseDrawRules,
  makeCanonicalPairKey,
  deterministicShuffle,
  checkSinglePairBlacklist,
  getBlockedPartnersForPlayer,
  getPartnerBlacklistStatusMap,
  normalizeVietnameseForMatch,
  validateFixedPairsAgainstBlacklist,
  checkDrawFeasibility,
  runConstrainedPartnerDraw,
  getRequiredPartnerGender,
  evaluatePartnerEligibility,
  type BlacklistPairStatus,
  type TeamFormationMode,
  type RoundRobinVariant,
  type DeadlockFallbackPolicy,
  type PartnerCategoryType,
  type PartnerEligibilityStatus,
  type PartnerEligibilityContext,
  type PartnerEligibilityResult,
  type DrawPairingMode,
  type DrawRules,
  type BlacklistPairEntry,
  type BlacklistScopeConfig,
  type SinglePairCheckResult,
  type DrawPlayer,
  type FixedPairInput,
  type FixedPairConflict,
  type FixedPairValidationResult,
  type ConstrainedDrawInput,
  type ConstrainedPairResult,
  type DrawFeasibilityResult,
  type ConstrainedDrawOutput,
} from './draw/blacklist-pair-draw.js';
export {
  generateGroupDraw,
  type GroupDrawRule,
  type GroupDrawTeamInput,
  type GroupDrawAssignedTeam,
  type GroupDrawGroup,
  type GroupDrawPotEntry,
  type KnockoutDrawSlot,
  type GroupDrawInput,
  type GroupDrawOutput,
} from './draw/group-draw.js';
export {
  buildRrToKoBracketSpec,
  checkKnockoutEditSafety,
  getRoundPrefix,
  getRoundNameVi,
  type BracketWing,
  type QualifierSlotSpec,
  type ProBracketMatchSpec,
  type RrToKoBracketSpec,
  type RrToKoCrossPairMode,
  type BuildRrToKoOptions,
  type KnockoutSafetyCheckMatch,
  type KnockoutEditSafetyResult,
} from './formats/rr-to-ko.js';
export {
  generateRoundRobinMatches,
  circleMethodRounds,
} from './formats/round-robin.js';
export {
  generateKnockoutBracket,
  advanceWinner,
  nextPowerOfTwo,
} from './formats/knockout.js';
export {
  computeStandings,
} from './ranking/standings.js';
export {
  scheduleMatches,
} from './scheduler/conflict.js';
export {
  optimizeRoundRobinCourtSchedule,
  evaluateScheduleFairness,
  type FairRoundRobinTeam,
  type FairRoundRobinCourt,
  type ExistingRoundRobinMatch,
  type OptimizeRoundRobinInput,
  type FairScheduledMatch,
  type TeamFairnessStats,
  type ScheduleFairnessReport,
  type FairRoundRobinScheduleResult,
  type FairnessEvaluationMatch,
} from './scheduler/fair-round-robin.js';
export {
  validateGameScore,
  validateMatchScore,
  isMatchComplete,
  determineMatchWinner,
} from './validators/score.js';

// M6: Vietnamese Formats & Zalo Parser
export {
  parseZaloRegistrationText,
  normalizeVietnameseName,
  type ExistingClubPlayer,
  type ParsedZaloPlayer,
  type ParsedZaloEntry,
  type ZaloParseResult,
} from './zalo/parser.js';
export {
  parseZaloGhostPlayers,
  type GhostGender,
  type ParsedGhostPlayerDraft,
  type ZaloGhostParseOptions,
  type ZaloGhostParseResult,
} from './import/zalo-ghost-parser.js';
export {
  initKingsCourt,
  processKingsCourtRound,
  finalizeKingsCourtByTime,
  getKingsCourtStandings,
  type KingsCourtTeam,
  type KingsCourtConfig,
  type KingsCourtMatchResult,
  type KingsCourtTeamState,
  type KingsCourtState,
} from './formats/kings-court.js';
export {
  generateDualMeetSchedule,
  computeTeamBattleScore,
  type DualMeetSubEvent,
  type DualMeetPair,
  type DualMeetMatch,
  type TeamBattleLegInput,
  type TeamBattleResult,
} from './formats/dual-meet.js';
export {
  generateTeamRoundRobin,
  selectMixedPairAtCourt,
  triggerFinalBattle,
  computeTeamRoundRobinStandings,
  DEFAULT_TEAM_SUB_MATCHES,
  type TeamSubMatchType,
  type SquadPlayer,
  type SquadTeam,
  type SubMatchWeightConfig,
  type TeamTieSubMatch,
  type TeamTie,
  type TeamRoundRobinStanding,
} from './formats/team-round-robin.js';
export {
  DEFAULT_5H_DAWN_CUP_TEAM_BATTLE_CONFIG,
  TEAM_BATTLE_FINAL_BATTLE_TIE_NOTE,
  parseTeamBattleConfig,
  validateTeamBattleSubMatchScore,
  evaluateTeamMatchResult,
  calculateTeamBattleGroupStandings,
  generateTeamBattleGroupSchedule,
  type TeamBattleStageType,
  type TeamBattleSide,
  type TeamBattleSubCategory,
  type TeamBattleSubMatchStatus,
  type TeamBattleSubMatchSlotConfig,
  type TeamBattleFinalBattleRules,
  type TeamBattleConfig,
  type TeamBattleSubMatchScoreRule,
  type TeamBattleScoreValidationResult,
  type TeamBattleSubMatchInput,
  type TeamBattleResolutionMethod,
  type TeamBattleEvaluationRules,
  type TeamBattleMatchEvaluation,
  type TeamBattleStandingTeamInput,
  type TeamBattleParentMatchInput,
  type TeamBattleGroupStandingRow,
  type TeamBattleScheduleGroupInput,
  type TeamBattleScheduledSubMatch,
  type TeamBattleScheduledTeamMatch,
  type TeamBattleGroupScheduleOptions,
} from './formats/team-battle.js';
export {
  DEFAULT_MLB_SUB_MATCHES,
  DEFAULT_MLB_DREAMBREAKER_CONFIG,
  DEFAULT_MLB_STANDINGS_POINTS,
  DEFAULT_MLB_MLP_PRO_CONFIG,
  DEFAULT_MLB_MLP_STANDARD_4_CONFIG,
  isMlbMlpConfig,
  parseMlbMlpConfig,
  validateMlbRoster,
  validateMlbLineup,
  getDreambreakerActivePlayers,
  validateMlbSubMatchScore,
  calculateMlbStandings,
  type MlbRosterMode,
  type MlbStageStructure,
  type MlbScoringMode,
  type MlbSide,
  type MlbSubMatchSlotConfig,
  type MlbDreambreakerConfig,
  type MlbStandingsPointsConfig,
  type MlbMlpConfig,
  type MlbRosterMemberInput,
  type MlbRosterValidationResult,
  type MlbLineupRosterPlayer,
  type MlbMatchLineupInput,
  type MlbLineupValidationResult,
  type DreambreakerActivePlayersInput,
  type DreambreakerActivePlayersResult,
  type MlbScoreValidationResult,
  type MlbStandingTeamInput,
  type MlbStandingSubMatchInput,
  type MlbStandingParentMatchInput,
  type MlbStandingRow,
} from './formats/mlb-mlp.js';

// M7: Finance & Gala Split + VietQR
export {
  computeGalaCostSplit,
  buildVietQrUrl,
  type GalaTierPercent,
  type GalaMemberInput,
  type GalaMemberSplit,
  type GalaSplitResult,
  type VietQrParams,
} from './finance/gala-split.js';
export {
  decodeEmvcoQr,
  computeClubFundBalance,
  type DecodedEmvcoQr,
  type ClubFundEntry,
  type ClubFundBalanceSummary,
} from './finance/emvco-qr.js';
export {
  computeScarCostSplit,
  buildScarTransferMemo,
  formatScarZaloSummary,
  type ScarRoundingMode,
  type ScarExpenseItem,
  type ScarParticipantSplitInput,
  type ScarHostBankInfo,
  type ScarSplitInput,
  type ScarParticipantSplitResult,
  type ScarSplitResult,
} from './finance/scar-splitter.js';

// Zalo Post Formatters
export {
  formatZaloRegistrationPost,
  formatZaloDrawResultPost,
  formatZaloLiveCallPost,
  formatZaloRecapAndFeePost,
  type ZaloRegistrationPostInput,
  type ZaloDrawResultPostInput,
  type ZaloLiveCallPostInput,
  type ZaloRecapAndFeePostInput,
} from './export/zalo-formatter.js';
export {
  extractCategoryPodium,
  type PodiumMatchInput,
  type PodiumEntry,
} from './podium.js';
export {
  computeActivityLevel,
  type ActivityLevelInfo,
} from './gamification.js';
export {
  INITIAL_MMR,
  PROVISIONAL_MATCH_THRESHOLD,
  getEloKFactor,
  computeMarginMultiplier,
  computeDoublesMmrDelta,
  computeCompetitiveScore,
  minXpForRankLevel,
  resolveRankFromXp,
  computePassLevel,
  type RankBranch,
  type DoublesMmrInput,
  type DoublesMmrResult,
  type RankLevelInfo,
} from './rank-engine.js';
export * from './titles-evaluator.js';
export * from './celebration/types.js';
export * from './celebration/resolver.js';
export * from './celebration/queue.js';
export * from './notifications.js';
export {
  calculateWaterDrinkCount,
  normalizeWaterScoringRules,
  getWaterCapOptions,
  formatWaterScoringRuleBadge,
  evaluateWaterSetCompletion,
  determineWaterMatchWinner,
  computeWaterRecipients,
  shuffleDoublesPairIds,
  computeClubWaterLeaderboard,
  formatWaterZaloText,
  type WaterMatchFormat,
  type WaterScoringMode,
  type WaterMatchStatus,
  type WaterTreatStatus,
  type WaterSide,
  type WaterScoringRules,
  type WaterDrinkRule,
  type WaterSetScore,
  type WaterParticipantSummary,
  type WaterMatchSummaryInput,
  type WaterPlayerStatRow,
  type WaterSetCompletionCheck,
} from './water/water-match.js';
export {
  PICKLEBALL_COURT_THEMES,
  initPickleballServeState,
  extractPickleballLiveStateJson,
  getPickleballServerReceiver,
  getPickleballCallout,
  checkPickleballSetStatus,
  applyPickleballServeAction,
  getPickleballCourtTokens,
  getPickleballServeCurve,
  type PickleballCourtTheme,
  type PickleballCourtPlayer,
  type PickleballBoxPositions,
  type PickleballLiveStateJson,
  type PickleballRallyLogItem,
  type PickleballServeSnapshot,
  type PickleballServeState,
  type PickleballServerReceiverInfo,
  type PickleballCallout,
  type PickleballSetStatus,
  type PickleballCourtToken,
  type PickleballServePath,
  type PickleballServeAction,
  type InitPickleballServeOptions,
} from './pickleball/serve-engine.js';
