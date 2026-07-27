/**
 * API contracts for /api/v1.
 *
 * Zod at every boundary, in both directions. Validating responses as well as
 * requests is unusual and deliberate: it is how the answer-leak backstop and the
 * shape guarantees actually get exercised in production rather than only in
 * tests.
 */

import { z } from 'zod';

// ─────────────────────────────────────────────────────────────────────────────
// Primitives
// ─────────────────────────────────────────────────────────────────────────────

export const uuidSchema = z.string().uuid();
export const isoDateTimeSchema = z.string().datetime();
export const isoDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'expected YYYY-MM-DD');

export const integrityTierSchema = z.enum(['practice', 'verified', 'proctored', 'in_person']);
export const sessionKindSchema = z.enum(['practice', 'review', 'mock_exam', 'assessment']);
export const retentionObjectiveSchema = z.enum(['exam_peak', 'durable', 'progression']);
export const credentialLevelSchema = z.enum(['bronze', 'silver', 'gold', 'diamond']);
export const deliveryModeSchema = z.enum([
  'remote_async',
  'remote_sync',
  'remote_simulated',
  'in_person_facility',
  'in_person_clinical',
]);

/** Option keys are single uppercase letters; five-option MCQ is our wedge format. */
export const optionKeySchema = z
  .string()
  .regex(/^[A-Z]$/, 'option key must be a single uppercase letter');

// ─────────────────────────────────────────────────────────────────────────────
// Learning: sessions and responses
// ─────────────────────────────────────────────────────────────────────────────

export const createSessionRequest = z.object({
  goalId: uuidSchema,
  kind: sessionKindSchema,
  tier: integrityTierSchema.default('practice'),
  /** Requested item count. Server clamps to a sane range. */
  length: z.number().int().min(1).max(200).optional(),
  /** Device fingerprint, for the integrity engine's device-switch signal. */
  deviceFingerprint: z.string().max(256).optional(),
});
export type CreateSessionRequest = z.infer<typeof createSessionRequest>;

export const safeOptionSchema = z.object({
  key: optionKeySchema,
  text: z.string(),
  mediaUrl: z.string().url().nullable(),
});

/**
 * The wire shape of an item.
 *
 * Note what is absent. This schema is `.strict()` so that an object carrying an
 * extra `correctOption` field fails validation rather than passing it through —
 * defence in depth behind `toSafeItem`.
 */
export const safeItemSchema = z
  .object({
    id: uuidSchema,
    conceptId: uuidSchema,
    stem: z.string().min(1),
    stemMediaUrl: z.string().url().nullable(),
    options: z.array(safeOptionSchema).min(2).max(8),
    expectedTimeMs: z.number().int().positive(),
    hintsAvailable: z.number().int().min(0).max(5),
  })
  .strict();
export type SafeItemPayload = z.infer<typeof safeItemSchema>;

export const createSessionResponse = z.object({
  sessionId: uuidSchema,
  kind: sessionKindSchema,
  tier: integrityTierSchema,
  items: z.array(safeItemSchema),
  /** Everything needed for the client to score and schedule offline. */
  offlineBundle: z
    .object({
      conceptIds: z.array(uuidSchema),
      expiresAt: isoDateTimeSchema,
    })
    .nullable(),
  startedAt: isoDateTimeSchema,
});
export type CreateSessionResponse = z.infer<typeof createSessionResponse>;

export const submitResponseRequest = z.object({
  sessionId: uuidSchema,
  itemId: uuidSchema,
  /** Null means the learner deliberately skipped. Skips are evidence too. */
  chosenOption: optionKeySchema.nullable(),
  timeMs: z.number().int().min(0).max(3_600_000),
  /** Declared BEFORE seeing the options. Calibration signal, and it aids learning. */
  confidence: z.number().int().min(1).max(5).nullable(),
  hintsUsed: z.number().int().min(0).max(5).default(0),
  /** Window blur count during this item, for the integrity engine. */
  focusLossEvents: z.number().int().min(0).default(0),
  /** Set when the response was captured offline and is being reconciled. */
  answeredAt: isoDateTimeSchema.optional(),
});
export type SubmitResponseRequest = z.infer<typeof submitResponseRequest>;

export const closeSessionResponse = z.object({
  sessionId: uuidSchema,
  itemsAnswered: z.number().int().min(0),
  correctCount: z.number().int().min(0),
  accuracy: z.number().min(0).max(1),
  durationMs: z.number().int().min(0),
  xpEarned: z.number().int().min(0),
  /**
   * Present only for staff and audit exports. The learner is never shown their
   * integrity score: telling an honest learner they scored 0.71 is pure cost.
   */
  integrityScore: z.number().min(0).max(1).optional(),
  masteryDeltas: z.array(
    z.object({
      conceptId: uuidSchema,
      before: z.number().min(0).max(1),
      after: z.number().min(0).max(1),
    }),
  ),
  streakDays: z.number().int().min(0),
});
export type CloseSessionResponse = z.infer<typeof closeSessionResponse>;

// ─────────────────────────────────────────────────────────────────────────────
// Tutor
// ─────────────────────────────────────────────────────────────────────────────

export const hintRequest = z.object({
  sessionId: uuidSchema,
  itemId: uuidSchema,
  /** Which rung of the hint ladder. Enforced to be sequential server-side. */
  level: z.number().int().min(1).max(3),
});

export const hintResponse = z.object({
  level: z.number().int().min(1).max(3),
  hint: z.string(),
  hintsRemaining: z.number().int().min(0),
  /** Made explicit so the UI can warn before the learner spends evidential value. */
  masteryPenaltyApplied: z.boolean(),
});

export const tutorAskRequest = z.object({
  sessionId: uuidSchema,
  itemId: uuidSchema,
  question: z.string().min(1).max(2000),
});

export const tutorAskResponse = z.object({
  /** Socratic by construction: the tutor never possesses the key. */
  reply: z.string(),
  /** True when the guardrail rejected a generation and it was regenerated. */
  guardrailTriggered: z.boolean(),
});

// ─────────────────────────────────────────────────────────────────────────────
// Plan, prediction, mastery
// ─────────────────────────────────────────────────────────────────────────────

export const planBlockSchema = z.object({
  kind: z.enum(['maintain', 'advance', 'repair', 'assess']),
  conceptIds: z.array(uuidSchema),
  conceptNames: z.array(z.string()),
  itemCount: z.number().int().min(0),
  estimatedMinutes: z.number().int().min(0),
  expectedPointGain: z.number(),
  rationale: z.string(),
});

export const dailyPlanResponse = z.object({
  goalId: uuidSchema,
  blocks: z.array(planBlockSchema),
  totalMinutes: z.number().int().min(0),
  totalItems: z.number().int().min(0),
  deferredCount: z.number().int().min(0),
  maintenanceDebtMinutes: z.number().int().min(0),
  rationale: z.string(),
  generatedAt: isoDateTimeSchema,
});
export type DailyPlanResponse = z.infer<typeof dailyPlanResponse>;

export const predictionResponse = z.object({
  goalId: uuidSchema,
  programName: z.string(),
  targetDate: isoDateSchema.nullable(),
  daysRemaining: z.number().int().nullable(),
  current: z.object({
    p10: z.number(),
    p50: z.number(),
    p90: z.number(),
    maxScore: z.number(),
    admissionProbability: z.number().min(0).max(1).nullable(),
  }),
  ifPlanCompleted: z.object({
    p50: z.number(),
    admissionProbability: z.number().min(0).max(1).nullable(),
    pointDelta: z.number(),
  }),
  historicalCutoff: z.number().nullable(),
  topGains: z.array(
    z.object({
      conceptId: uuidSchema,
      conceptName: z.string(),
      subject: z.string(),
      pointGain: z.number(),
      currentMastery: z.number().min(0).max(1),
    }),
  ),
  /**
   * Fraction of the assessment backed by real evidence. The UI MUST suppress the
   * headline number below 0.6 — a confident forecast from no data is a lie, and
   * it is the exact lie this product exists to stop telling.
   */
  coverage: z.number().min(0).max(1),
  computedAt: isoDateTimeSchema,
});
export type PredictionResponse = z.infer<typeof predictionResponse>;

export const masteryResponse = z.object({
  goalId: uuidSchema,
  overall: z.number().min(0).max(1),
  bySubject: z.array(
    z.object({
      subject: z.string(),
      mastery: z.number().min(0).max(1),
      retention: z.number().min(0).max(1),
      conceptCount: z.number().int().min(0),
      masteredCount: z.number().int().min(0),
      expectedPoints: z.number(),
    }),
  ),
  weakest: z.array(
    z.object({
      conceptId: uuidSchema,
      conceptName: z.string(),
      subject: z.string(),
      mastery: z.number().min(0).max(1),
      retention: z.number().min(0).max(1),
      expectedPoints: z.number(),
      blockedBy: z.array(z.object({ conceptId: uuidSchema, conceptName: z.string() })),
    }),
  ),
  decayingFoundations: z.array(
    z.object({
      conceptId: uuidSchema,
      conceptName: z.string(),
      retention: z.number().min(0).max(1),
      dependentsAtRisk: z.number().int().min(0),
    }),
  ),
});

// ─────────────────────────────────────────────────────────────────────────────
// Content contribution
// ─────────────────────────────────────────────────────────────────────────────

export const createItemRequest = z
  .object({
    conceptId: uuidSchema,
    stem: z.string().min(10).max(4000),
    stemMediaUrl: z.string().url().nullable().default(null),
    options: z
      .array(
        z.object({
          key: optionKeySchema,
          text: z.string().min(1).max(1000),
          mediaUrl: z.string().url().nullable().default(null),
        }),
      )
      .min(2)
      .max(8),
    correctOption: optionKeySchema,
    rationale: z.string().min(10).max(4000),
    /** Why each wrong option is wrong. This is what turns errors into teaching. */
    distractorNotes: z.record(optionKeySchema, z.string().max(1000)).optional(),
    hintLadder: z.array(z.string().min(1).max(1000)).max(3).default([]),
    source: z.enum(['community', 'official_past_exam', 'ai_generated', 'institution']),
    sourceRef: z.string().max(500).nullable().default(null),
  })
  .refine((v) => v.options.some((o) => o.key === v.correctOption), {
    message: 'correctOption must match one of the provided option keys',
    path: ['correctOption'],
  })
  .refine((v) => new Set(v.options.map((o) => o.key)).size === v.options.length, {
    message: 'option keys must be unique',
    path: ['options'],
  });
export type CreateItemRequest = z.infer<typeof createItemRequest>;

export const createExplanationRequest = z.object({
  conceptId: uuidSchema,
  format: z.enum(['video', 'text', 'image', 'audio']),
  title: z.string().min(3).max(200),
  body: z.string().max(50_000).nullable().default(null),
  mediaUrl: z.string().url().nullable().default(null),
  durationSec: z.number().int().positive().nullable().default(null),
  styleTags: z.array(z.string().max(40)).max(8).default([]),
  language: z.string().min(2).max(10).default('es'),
});

export const reviewRequest = z.object({
  contributionId: uuidSchema,
  verdict: z.enum(['approve', 'reject', 'needs_edit']),
  reason: z.string().max(2000).nullable().default(null),
});

export const ingestImageRequest = z.object({
  conceptHint: uuidSchema.nullable().default(null),
  /** Base64 data URI or an already-uploaded object key. */
  image: z.string().min(1),
  programId: uuidSchema.nullable().default(null),
});

// ─────────────────────────────────────────────────────────────────────────────
// Credentials
// ─────────────────────────────────────────────────────────────────────────────

export const issueCredentialRequest = z
  .object({
    goalId: uuidSchema.optional(),
    conceptScope: z.array(uuidSchema).min(1).optional(),
    title: z.string().min(3).max(200).optional(),
  })
  .refine((v) => v.goalId !== undefined || v.conceptScope !== undefined, {
    message: 'either goalId or conceptScope must be provided',
  });

export const credentialPublicResponse = z.object({
  slug: z.string(),
  title: z.string(),
  level: credentialLevelSchema,
  holderDisplayName: z.string(),
  issuedAt: isoDateTimeSchema,
  revalidatedAt: isoDateTimeSchema.nullable(),
  revokedAt: isoDateTimeSchema.nullable(),

  /** What was demonstrated, and under what conditions. */
  masteryAtIssue: z.number().min(0).max(1),
  percentileAtIssue: z.number().int().min(0).max(100).nullable(),
  evidenceItems: z.number().int().min(0),
  proctoredItems: z.number().int().min(0),
  integrityIndex: z.number().min(0).max(1),

  /** What it is worth today. The part no other credential reports. */
  retentionToday: z.number().min(0).max(1),
  daysSinceIssue: z.number().int().min(0),
  recommendation: z.enum(['current', 'refresh_soon', 'revalidation_required']),
  narrative: z.string(),

  conceptScope: z.array(z.object({ id: uuidSchema, name: z.string() })),
  verificationUrl: z.string().url(),
});
export type CredentialPublicResponse = z.infer<typeof credentialPublicResponse>;

export const credentialVerifyResponse = z.object({
  valid: z.boolean(),
  reason: z.string().nullable(),
  credential: credentialPublicResponse.nullable(),
  /** W3C Verifiable Credential, signed. Lets a verifier check without us. */
  verifiableCredentialJwt: z.string().nullable(),
  checkedAt: isoDateTimeSchema,
});

// ─────────────────────────────────────────────────────────────────────────────
// Accreditation and degree progress
// ─────────────────────────────────────────────────────────────────────────────

export const degreeProgressResponse = z.object({
  programCode: z.string(),
  programName: z.string(),
  totalCredits: z.number(),
  platformEarnableCredits: z.number(),
  creditsAwarded: z.number(),
  creditsInProgress: z.number(),
  completionFraction: z.number().min(0).max(1),
  platformCompletionFraction: z.number().min(0).max(1),
  narrative: z.string(),
  units: z.array(
    z.object({
      code: z.string(),
      title: z.string(),
      credits: z.number(),
      year: z.number().int(),
      status: z.enum([
        'not_started',
        'in_progress',
        'evidence_complete',
        'awarded',
        'requires_in_person',
        'blocked',
      ]),
      remoteCompletion: z.number().min(0).max(1),
      earnableCredits: z.number(),
      creditsAwarded: z.number(),
      requiresProctoredAssessment: z.boolean(),
      narrative: z.string(),
      outcomes: z.array(
        z.object({
          code: z.string(),
          statement: z.string(),
          mastery: z.number().min(0).max(1),
          deliverableRemotely: z.boolean(),
          met: z.boolean(),
          blockedReason: z.string().nullable(),
        }),
      ),
    }),
  ),
  nextUnits: z.array(z.string()),
});

export const deliverabilityResponse = z.object({
  programCode: z.string(),
  programName: z.string(),
  totalCredits: z.number(),
  totalHours: z.number(),
  remoteDeliverableFraction: z.number().min(0).max(1),
  fullyRemoteCredits: z.number(),
  partiallyRemoteCredits: z.number(),
  inPersonCredits: z.number(),
  byMode: z.record(deliveryModeSchema, z.number()),
  blockingOutcomes: z.array(
    z.object({
      unitCode: z.string(),
      outcomeCode: z.string(),
      statement: z.string(),
      mode: deliveryModeSchema,
      hours: z.number(),
    }),
  ),
});

// ─────────────────────────────────────────────────────────────────────────────
// Creator economy
// ─────────────────────────────────────────────────────────────────────────────

export const creatorDashboardResponse = z.object({
  creatorId: uuidSchema,
  explanations: z.array(
    z.object({
      id: uuidSchema,
      title: z.string(),
      conceptId: uuidSchema,
      conceptName: z.string(),
      impressions: z.number().int().min(0),
      completions: z.number().int().min(0),
      valueAdded: z.number().nullable(),
      valueAddedSe: z.number().nullable(),
      vaSampleSize: z.number().int().min(0),
      /** Human-readable: "measured effect not yet distinguishable from zero". */
      status: z.enum(['measuring', 'no_effect_detected', 'effective', 'highly_effective']),
      multiplier: z.number().min(0),
    }),
  ),
  currentPeriod: z.object({
    periodStart: isoDateSchema,
    periodEnd: isoDateSchema,
    baseAmount: z.string(),
    valueAddedBonus: z.string(),
    tips: z.string(),
    total: z.string(),
    currency: z.string(),
  }),
});

export const creatorPayoutsResponse = z.object({
  payouts: z.array(
    z.object({
      id: uuidSchema,
      periodStart: isoDateSchema,
      periodEnd: isoDateSchema,
      baseAmount: z.string(),
      valueAddedBonus: z.string(),
      tips: z.string(),
      total: z.string(),
      currency: z.string(),
      status: z.enum(['pending', 'approved', 'paid', 'failed']),
      paidAt: isoDateTimeSchema.nullable(),
      /** Every line explains itself. Opaque payouts lose the best creators. */
      lines: z.array(
        z.object({
          explanationId: uuidSchema,
          explanationTitle: z.string(),
          base: z.string(),
          bonus: z.string(),
          tips: z.string(),
          total: z.string(),
          multiplier: z.number(),
          explanation: z.string(),
        }),
      ),
    }),
  ),
});

// ─────────────────────────────────────────────────────────────────────────────
// Institutional (B2B)
// ─────────────────────────────────────────────────────────────────────────────

export const cohortAnalyticsResponse = z.object({
  institutionId: uuidSchema,
  cohort: z.string().nullable(),
  learnerCount: z.number().int().min(0),
  meanMastery: z.number().min(0).max(1),
  meanPredictedScore: z.number().nullable(),
  meanAdmissionProbability: z.number().min(0).max(1).nullable(),
  /** Concepts where the cohort is collectively weak. Tells a teacher what to teach. */
  criticalConcepts: z.array(
    z.object({
      conceptId: uuidSchema,
      conceptName: z.string(),
      subject: z.string(),
      meanMastery: z.number().min(0).max(1),
      learnersBelowThreshold: z.number().int().min(0),
      expectedPoints: z.number(),
    }),
  ),
  engagement: z.object({
    activeLast7Days: z.number().int().min(0),
    medianSessionsPerWeek: z.number().min(0),
    medianMinutesPerWeek: z.number().min(0),
  }),
});

export const atRiskResponse = z.object({
  learners: z.array(
    z.object({
      userId: uuidSchema,
      displayName: z.string(),
      admissionProbability: z.number().min(0).max(1).nullable(),
      predictedScore: z.number().nullable(),
      /** Distinguishes "struggling" from "absent" — completely different actions. */
      riskDriver: z.enum(['low_mastery', 'disengaged', 'decaying_retention', 'never_started']),
      lastActiveAt: isoDateTimeSchema.nullable(),
      weakestSubject: z.string().nullable(),
      recommendedAction: z.string(),
    }),
  ),
});

// ─────────────────────────────────────────────────────────────────────────────
// Errors
// ─────────────────────────────────────────────────────────────────────────────

export const errorCodeSchema = z.enum([
  'validation_failed',
  'unauthenticated',
  'forbidden',
  'not_found',
  'conflict',
  'rate_limited',
  'session_closed',
  'item_not_in_session',
  'already_answered',
  'hint_out_of_order',
  'credential_not_eligible',
  'integrity_review_required',
  'internal_error',
]);
export type ErrorCode = z.infer<typeof errorCodeSchema>;

export const apiErrorSchema = z.object({
  error: z.object({
    code: errorCodeSchema,
    message: z.string(),
    /** Field-level detail for validation failures. */
    details: z.array(z.object({ path: z.string(), message: z.string() })).optional(),
    requestId: z.string(),
  }),
});
export type ApiError = z.infer<typeof apiErrorSchema>;

export const paginationQuery = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});
