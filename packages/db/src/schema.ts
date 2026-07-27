/**
 * Typed schema for Kysely.
 *
 * WHY KYSELY RATHER THAN AN ORM
 *
 * The original plan called for Prisma. Two properties of this schema make that
 * the wrong tool, and both are load-bearing rather than incidental:
 *
 *   1. `responses` is RANGE-partitioned with a composite primary key
 *      `(id, created_at)`, because PostgreSQL requires the partition key to be
 *      part of every unique constraint. Prisma's model of a single scalar `@id`
 *      does not express this, and workarounds mean dropping to raw SQL for the
 *      most important table in the system — which is precisely where type safety
 *      matters most.
 *
 *   2. The analytical workload is genuinely SQL-shaped: IRT calibration pulls,
 *      cohort percentile rankings, window functions over the ledger,
 *      `LATERAL` joins for per-learner top-N concepts. Expressing these through
 *      an ORM produces either N+1 queries or `$queryRaw` with no types at all.
 *
 * Kysely gives full SQL expressiveness with complete type inference, and the
 * schema below is the single source of truth that keeps it honest against the
 * hand-written migrations. `pnpm --filter @diveredu/db verify` diffs this file
 * against the live database and fails if they have drifted.
 */

import type { ColumnType, Generated, JSONColumnType } from 'kysely';

/** Written by the database on insert, never supplied by the application. */
type Timestamp = ColumnType<Date, string | Date | undefined, string | Date>;
/** Set once at insert and immutable thereafter. */
type CreatedAt = ColumnType<Date, string | Date | undefined, never>;

export type UserRole =
  'learner' | 'contributor' | 'curator' | 'creator' | 'institution_admin' | 'staff';

export type IntegrityTier = 'practice' | 'verified' | 'proctored' | 'in_person';
export type SessionKind = 'practice' | 'review' | 'mock_exam' | 'assessment';
export type ContentStatus = 'draft' | 'in_review' | 'published' | 'rejected' | 'retired';
export type ItemSource = 'community' | 'official_past_exam' | 'ai_generated' | 'institution';
export type ConceptEdgeType = 'prerequisite' | 'related' | 'refines';
export type ProgramKind = 'admission_exam' | 'school_grade' | 'degree' | 'certification' | 'course';
export type RetentionObjective = 'exam_peak' | 'durable' | 'progression';
export type CredentialLevel = 'bronze' | 'silver' | 'gold' | 'diamond';
export type DeliveryMode =
  'remote_async' | 'remote_sync' | 'remote_simulated' | 'in_person_facility' | 'in_person_clinical';
export type AssessmentRequirement =
  'practice_sufficient' | 'proctored_required' | 'in_person_practical' | 'supervisor_attestation';

export interface UsersTable {
  id: Generated<string>;
  handle: string;
  email: string | null;
  phone: string | null;
  display_name: string;
  avatar_url: string | null;
  role: Generated<UserRole>;
  locale: Generated<string>;
  timezone: Generated<string>;
  date_of_birth: Date | null;
  xp_total: Generated<string>;
  reputation: Generated<number>;
  streak_current: Generated<number>;
  streak_best: Generated<number>;
  last_active_date: Date | null;
  guardian_email: string | null;
  guardian_consent_at: Timestamp | null;
  deleted_at: Timestamp | null;
  created_at: CreatedAt;
  updated_at: Timestamp;
}

export interface ConceptsTable {
  id: Generated<string>;
  slug: string;
  name: string;
  summary: string | null;
  domain: string;
  difficulty_est: number | null;
  median_time_to_mastery_min: number | null;
  embedding: string | null;
  safety_critical: Generated<boolean>;
  status: Generated<string>;
  created_at: CreatedAt;
  updated_at: Timestamp;
}

export interface ConceptEdgesTable {
  from_concept: string;
  to_concept: string;
  edge_type: ConceptEdgeType;
  strength: Generated<number>;
  learned_at: Timestamp | null;
}

export interface InstitutionsTable {
  id: Generated<string>;
  slug: string;
  name: string;
  kind: string;
  country: string;
  region: string | null;
  logo_url: string | null;
  website_url: string | null;
  created_at: CreatedAt;
}

export interface ExamBlueprintJson {
  totalItems: number;
  durationMin: number;
  optionsPerItem: number;
  scoring: { correct: number; wrong: number; blank: number };
  sections: { subject: string; items: number; conceptTags: string[] }[];
}

export interface ProgramsTable {
  id: Generated<string>;
  institution_id: string;
  slug: string;
  name: string;
  kind: ProgramKind;
  admission_mode: string | null;
  objective: Generated<RetentionObjective>;
  exam_blueprint: JSONColumnType<ExamBlueprintJson> | null;
  total_credits: string | null;
  credit_system: string | null;
  language: Generated<string>;
  active_from: Date | null;
  active_to: Date | null;
  created_at: CreatedAt;
  updated_at: Timestamp;
}

export interface ProgramExamDatesTable {
  id: Generated<string>;
  program_id: string;
  exam_date: Date;
  label: string | null;
}

export interface ProgramCutoffsTable {
  id: Generated<string>;
  program_id: string;
  year: number;
  period: string;
  cutoff: string;
  admitted: number | null;
  applicants: number | null;
}

export interface ProgramConceptsTable {
  program_id: string;
  concept_id: string;
  subject: string;
  topic: string | null;
  exam_frequency: Generated<number>;
  expected_points: Generated<number>;
  order_index: number | null;
}

export interface CreditUnitsTable {
  id: Generated<string>;
  program_id: string;
  code: string;
  title: string;
  credits: string;
  year: number;
  term: string | null;
  description: string | null;
  created_at: CreatedAt;
}

export interface CreditUnitPrerequisitesTable {
  unit_id: string;
  prereq_unit_id: string;
}

export interface LearningOutcomesTable {
  id: Generated<string>;
  unit_id: string;
  code: string;
  statement: string;
  delivery_mode: DeliveryMode;
  assessment: AssessmentRequirement;
  rationale: string;
  notional_hours: string;
  created_at: CreatedAt;
}

export interface OutcomeConceptsTable {
  outcome_id: string;
  concept_id: string;
}

export interface InstitutionRecognitionsTable {
  id: Generated<string>;
  institution_id: string;
  program_id: string;
  unit_id: string | null;
  max_credits_recognised: string | null;
  requires_proctored: Generated<boolean>;
  min_credential_level: Generated<string>;
  agreement_ref: string | null;
  effective_from: Date;
  effective_to: Date | null;
  created_at: CreatedAt;
}

export interface LearningGoalsTable {
  id: Generated<string>;
  user_id: string;
  program_id: string;
  target_date: Date | null;
  daily_minutes: Generated<number>;
  target_percentile: number | null;
  status: Generated<string>;
  created_at: CreatedAt;
  updated_at: Timestamp;
}

export interface ExplanationsTable {
  id: Generated<string>;
  concept_id: string;
  creator_id: string;
  format: string;
  title: string;
  body: string | null;
  media_url: string | null;
  duration_sec: number | null;
  style_tags: Generated<string[]>;
  language: Generated<string>;
  status: Generated<ContentStatus>;
  impressions: Generated<string>;
  completions: Generated<string>;
  value_added: number | null;
  value_added_se: number | null;
  va_sample_size: Generated<number>;
  va_computed_at: Timestamp | null;
  content_kind: Generated<ContentKind>;
  structured_body: unknown | null;
  element_interactivity: number | null;
  scaffold_levels: Generated<string[]>;
  parent_explanation_id: string | null;
  provenance: Generated<ContentProvenance>;
  quarantine: Generated<QuarantineState>;
  generator_ref: string | null;
  created_at: CreatedAt;
  updated_at: Timestamp;
}

export interface ItemOptionJson {
  key: string;
  text: string;
  media?: string | null;
}

export interface ItemsTable {
  id: Generated<string>;
  concept_id: string;
  author_id: string | null;
  source: Generated<ItemSource>;
  source_ref: string | null;
  stem: string;
  stem_media_url: string | null;
  options: JSONColumnType<ItemOptionJson[]>;
  /** ⚠️ Never selected into a client-bound payload. Use toSafeItem(). */
  correct_option: string;
  rationale: string | null;
  distractor_notes: JSONColumnType<Record<string, string>> | null;
  hint_ladder: JSONColumnType<string[]>;
  irt_a: number | null;
  irt_b: number | null;
  irt_c: number | null;
  irt_calibrated_n: Generated<number>;
  irt_updated_at: Timestamp | null;
  elo_b: Generated<number>;
  p_value: number | null;
  point_biserial: number | null;
  mean_time_ms: number | null;
  exposure_count: Generated<string>;
  status: Generated<ContentStatus>;
  retired_reason: string | null;
  embedding: string | null;
  provenance: Generated<ContentProvenance>;
  quarantine: Generated<QuarantineState>;
  probation_responses: Generated<number>;
  generator_ref: string | null;
  generated_for_user: string | null;
  created_at: CreatedAt;
  updated_at: Timestamp;
}

export interface SessionsTable {
  id: Generated<string>;
  user_id: string;
  goal_id: string | null;
  kind: SessionKind;
  /** Immutable after insert — enforced by a database trigger. */
  tier: ColumnType<IntegrityTier, IntegrityTier | undefined, never>;
  device_fp: string | null;
  ip_hash: string | null;
  user_agent: string | null;
  started_at: CreatedAt;
  ended_at: Timestamp | null;
  integrity_score: number | null;
  integrity_flags: JSONColumnType<Record<string, number>> | null;
  integrity_band: string | null;
}

/**
 * The Evidence Ledger.
 *
 * Every mutable column type is `never` on update, so an attempted UPDATE does
 * not compile. The database trigger is the real guarantee; this is the guard
 * rail that stops the mistake from ever reaching it.
 */
export interface ResponsesTable {
  id: Generated<string>;
  session_id: ColumnType<string, string, never>;
  user_id: ColumnType<string, string, never>;
  item_id: ColumnType<string, string, never>;
  concept_id: ColumnType<string, string, never>;
  chosen_option: ColumnType<string | null, string | null, never>;
  is_correct: ColumnType<boolean, boolean, never>;
  time_ms: ColumnType<number, number, never>;
  confidence: ColumnType<number | null, number | null, never>;
  hints_used: ColumnType<number, number | undefined, never>;
  explanation_id: ColumnType<string | null, string | null, never>;
  assignment_arm: ColumnType<string, string | undefined, never>;
  tier: ColumnType<IntegrityTier, IntegrityTier, never>;
  prior_mastery: ColumnType<number | null, number | null, never>;
  theta_before: ColumnType<number | null, number | null, never>;
  created_at: CreatedAt;
}

/** Selection arithmetic stored per served item, for audit and explanation. */
export interface SelectionBreakdownJson {
  desirableDifficulty: number;
  information: number;
  reviewUrgency: number;
  curricularValue: number;
  exposurePenalty: number;
  interleaveFactor: number;
  pCorrect: number;
}

export interface SessionQueueTable {
  session_id: string;
  position: number;
  /** Immutable after insert — enforced by trigger. */
  item_id: ColumnType<string, string, never>;
  concept_id: ColumnType<string, string, never>;
  selection_score: ColumnType<number, number, never>;
  selection_breakdown: ColumnType<SelectionBreakdownJson, string, never>;
  served_at: Timestamp | null;
}

export interface MasteryStatesTable {
  user_id: string;
  concept_id: string;
  mastery: Generated<number>;
  mastery_se: Generated<number>;
  stability: Generated<number>;
  difficulty: Generated<number>;
  reps: Generated<number>;
  lapses: Generated<number>;
  last_review_at: Timestamp | null;
  due_at: Timestamp | null;
  evidence_count: Generated<number>;
  verified_count: Generated<number>;
  updated_at: Timestamp;
}

export interface AbilityEstimatesTable {
  user_id: string;
  domain: string;
  theta: Generated<number>;
  theta_se: Generated<number>;
  response_count: Generated<number>;
  updated_at: Timestamp;
}

export interface DecayModelJson {
  issuedAt: string;
  meanStability: number;
  conceptStability: Record<string, number>;
  masteryAtIssue: number;
}

export interface CredentialsTable {
  id: Generated<string>;
  user_id: string;
  program_id: string | null;
  concept_scope: string[];
  title: string;
  level: CredentialLevel;
  /** Sealed at issue — a trigger rejects any change. */
  mastery_at_issue: ColumnType<number, number, never>;
  worst_concept_se: ColumnType<number, number, never>;
  percentile_at_issue: number | null;
  evidence_items: ColumnType<number, number, never>;
  evidence_sessions: ColumnType<number, number, never>;
  proctored_items: ColumnType<number, number | undefined, never>;
  integrity_index: ColumnType<number, number, never>;
  evidence_span_days: Generated<number>;
  decay_model: ColumnType<DecayModelJson, string, never>;
  issued_at: CreatedAt;
  revalidated_at: Timestamp | null;
  vc_jwt: ColumnType<string, string, never>;
  public_slug: string;
  revoked_at: Timestamp | null;
  revoked_reason: string | null;
}

export interface CredentialVerificationsTable {
  id: Generated<string>;
  credential_id: string;
  verifier_org: string | null;
  verifier_ip_hash: string | null;
  retention_at_check: number | null;
  checked_at: CreatedAt;
}

export interface CreditAwardsTable {
  id: Generated<string>;
  user_id: string;
  unit_id: string;
  credential_id: string | null;
  credits: string;
  mastery_at_award: number;
  evidence_digest: string;
  recognised_by: string | null;
  recognition_id: string | null;
  awarded_at: CreatedAt;
  revoked_at: Timestamp | null;
  revoked_reason: string | null;
}

export interface ExperimentAssignmentsTable {
  id: Generated<string>;
  user_id: string;
  concept_id: string;
  explanation_id: string;
  stratum: string;
  arm: string;
  epoch: string;
  assigned_at: CreatedAt;
  outcome_mastery_delta: number | null;
  outcome_measured_at: Timestamp | null;
}

/**
 * The audit trail for a payout, stored verbatim.
 *
 * A creator disputing a payment must be able to see the exact arithmetic that
 * produced it, months later, without us re-deriving anything.
 */
export interface PayoutComputationJson {
  lines: {
    explanationId: string;
    baseMinor: string;
    valueAddedBonusMinor: string;
    tipsMinor: string;
    totalMinor: string;
    multiplier: number;
    valueAdded: number | null;
    valueAddedSe: number | null;
    sampleSize: number;
    explanation: string;
  }[];
  poolScalingApplied: number | null;
  computedAt: string;
}

export interface CreatorPayoutsTable {
  id: Generated<string>;
  creator_id: string;
  period_start: Date;
  period_end: Date;
  base_minor: Generated<string>;
  value_added_minor: Generated<string>;
  tips_minor: Generated<string>;
  total_minor: string;
  currency: Generated<string>;
  /** Full per-explanation arithmetic, as produced by computePayout(). */
  computation: JSONColumnType<PayoutComputationJson>;
  status: Generated<string>;
  paid_at: Timestamp | null;
  payment_ref: string | null;
  created_at: CreatedAt;
}

export interface TipsTable {
  id: Generated<string>;
  from_user_id: string;
  explanation_id: string;
  amount_minor: string;
  currency: Generated<string>;
  message: string | null;
  created_at: CreatedAt;
}

export interface ContributionsTable {
  id: Generated<string>;
  user_id: string;
  kind: string;
  target_id: string | null;
  status: Generated<string>;
  reviews_needed: Generated<number>;
  reviews_ok: Generated<number>;
  reviews_bad: Generated<number>;
  xp_awarded: Generated<number>;
  created_at: CreatedAt;
  resolved_at: Timestamp | null;
}

export interface ReviewsTable {
  id: Generated<string>;
  contribution_id: string;
  reviewer_id: string;
  verdict: string;
  reason: string | null;
  was_correct: boolean | null;
  created_at: CreatedAt;
}

export interface VotesTable {
  id: Generated<string>;
  user_id: string;
  target_type: string;
  target_id: string;
  value: number;
  created_at: CreatedAt;
}

export interface InstitutionSeatsTable {
  institution_id: string;
  user_id: string;
  cohort: string | null;
  seat_status: Generated<string>;
  assigned_at: CreatedAt;
  revoked_at: Timestamp | null;
}

export interface AuditLogTable {
  id: Generated<string>;
  actor_id: string | null;
  action: ColumnType<string, string, never>;
  target_type: ColumnType<string, string, never>;
  target_id: ColumnType<string | null, string | null, never>;
  metadata: ColumnType<unknown, string | undefined, never>;
  ip_hash: ColumnType<string | null, string | null, never>;
  created_at: CreatedAt;
}

// ─────────────────────────────────────────────────────────────────────────────
// v2: creation economy, generation provenance, learner models, living graph
// ─────────────────────────────────────────────────────────────────────────────

export type ContentKind =
  | 'video'
  | 'text'
  | 'diagram'
  | 'audio'
  | 'interactive'
  | 'worked_example'
  | 'analogy'
  | 'mnemonic'
  | 'counter_example'
  | 'simulation'
  | 'discussion';

export type ContentProvenance =
  | 'human_authored'
  | 'official_source'
  | 'ai_generated'
  | 'ai_assisted_human_reviewed'
  | 'ai_generated_validated';

export type QuarantineState = 'quarantined' | 'probationary' | 'validated' | 'rejected';

export type GraphProposalKind =
  | 'strengthen_edge'
  | 'weaken_edge'
  | 'add_edge'
  | 'remove_edge'
  | 'split_concept'
  | 'merge_concepts';

export type GraphProposalStatus =
  'proposed' | 'auto_applied' | 'approved' | 'rejected' | 'reverted';

export interface WorkedExampleStepsTable {
  id: Generated<string>;
  explanation_id: string;
  step_index: number;
  statement: string;
  justification: string;
}

export interface DiscussionsTable {
  id: Generated<string>;
  concept_id: string;
  explanation_id: string | null;
  item_id: string | null;
  parent_id: string | null;
  author_id: string;
  body: string;
  kind: Generated<string>;
  upvotes: Generated<number>;
  downvotes: Generated<number>;
  helpfulness: number | null;
  status: Generated<string>;
  created_at: CreatedAt;
  edited_at: Timestamp | null;
}

export interface GeneratorRegistryTable {
  generator_ref: string;
  model_id: string;
  prompt_version: string;
  items_generated: Generated<number>;
  items_validated: Generated<number>;
  items_rejected: Generated<number>;
  miskey_count: Generated<number>;
  suspended_at: Timestamp | null;
  suspension_reason: string | null;
  created_at: CreatedAt;
}

export interface TopicRequestsTable {
  id: Generated<string>;
  user_id: string;
  raw_query: string;
  resolution: string;
  routed_to_concept: string | null;
  created_concept: string | null;
  similarity: number | null;
  created_at: CreatedAt;
}

/**
 * The learner model.
 *
 * Note what is ABSENT: there is no learning-style column, and there never will
 * be. The meshing hypothesis is a neuromyth. Every field here records something
 * the learner DID, not something they believe about themselves.
 */
export interface LearnerModelsTable {
  user_id: string;
  seconds_per_item: Generated<number>;
  sustainable_session_items: Generated<number>;
  productive_hours_utc: Generated<number[]>;
  calibration_bias: Generated<number>;
  calibration_resolution: number | null;
  self_direction_trust: Generated<number>;
  learning_rate: Generated<number>;
  frustration_tolerance: Generated<number>;
  need_autonomy: number | null;
  need_competence: number | null;
  need_relatedness: number | null;
  observation_count: Generated<number>;
  updated_at: Timestamp;
}

export interface LearnerFormatEvidenceTable {
  user_id: string;
  content_kind: ContentKind;
  times_offered: Generated<number>;
  times_chosen: Generated<number>;
  observed_gain: number | null;
  updated_at: Timestamp;
}

/** Append-only: a DELETE is rejected by trigger. */
export interface GraphProposalsTable {
  id: Generated<string>;
  kind: GraphProposalKind;
  from_concept: string | null;
  to_concept: string | null;
  current_strength: number | null;
  proposed_strength: number | null;
  evidence: ColumnType<number, number, never>;
  sample_size: ColumnType<number, number, never>;
  confidence: ColumnType<number, number, never>;
  rationale: ColumnType<string, string, never>;
  status: Generated<GraphProposalStatus>;
  decided_by: string | null;
  decided_at: Timestamp | null;
  reverted_at: Timestamp | null;
  revert_reason: string | null;
  created_at: CreatedAt;
}

export interface EngagementEventsTable {
  id: Generated<string>;
  user_id: string;
  session_id: string | null;
  kind: string;
  concept_id: string | null;
  metadata: Generated<unknown>;
  created_at: CreatedAt;
}

export interface LearnerStreaksTable {
  user_id: string;
  current_days: Generated<number>;
  best_days: Generated<number>;
  grace_days_available: Generated<number>;
  last_qualifying_date: Date | null;
  updated_at: Timestamp;
}

export interface Database {
  users: UsersTable;
  concepts: ConceptsTable;
  concept_edges: ConceptEdgesTable;
  institutions: InstitutionsTable;
  programs: ProgramsTable;
  program_exam_dates: ProgramExamDatesTable;
  program_cutoffs: ProgramCutoffsTable;
  program_concepts: ProgramConceptsTable;
  credit_units: CreditUnitsTable;
  credit_unit_prerequisites: CreditUnitPrerequisitesTable;
  learning_outcomes: LearningOutcomesTable;
  outcome_concepts: OutcomeConceptsTable;
  institution_recognitions: InstitutionRecognitionsTable;
  learning_goals: LearningGoalsTable;
  explanations: ExplanationsTable;
  items: ItemsTable;
  sessions: SessionsTable;
  responses: ResponsesTable;
  session_queue: SessionQueueTable;
  mastery_states: MasteryStatesTable;
  ability_estimates: AbilityEstimatesTable;
  credentials: CredentialsTable;
  credential_verifications: CredentialVerificationsTable;
  credit_awards: CreditAwardsTable;
  experiment_assignments: ExperimentAssignmentsTable;
  creator_payouts: CreatorPayoutsTable;
  tips: TipsTable;
  contributions: ContributionsTable;
  reviews: ReviewsTable;
  votes: VotesTable;
  institution_seats: InstitutionSeatsTable;
  audit_log: AuditLogTable;

  // v2
  worked_example_steps: WorkedExampleStepsTable;
  discussions: DiscussionsTable;
  generator_registry: GeneratorRegistryTable;
  topic_requests: TopicRequestsTable;
  learner_models: LearnerModelsTable;
  learner_format_evidence: LearnerFormatEvidenceTable;
  graph_proposals: GraphProposalsTable;
  engagement_events: EngagementEventsTable;
  learner_streaks: LearnerStreaksTable;
}
