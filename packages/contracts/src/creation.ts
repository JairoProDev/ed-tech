/**
 * API contracts for the creation economy, the living graph, and the learner
 * model — the v2 surfaces.
 *
 * One rule shapes most of what follows: a contribution is untrusted until the
 * evidence says otherwise, and that is true whether it came from a stranger, a
 * university, or a language model. The request schemas therefore carry
 * provenance rather than trust, and the response schemas always say what state a
 * piece of content is in rather than presenting everything as equally settled.
 */

import { z } from 'zod';
import { uuidSchema, isoDateTimeSchema, optionKeySchema } from './api.js';

// ─────────────────────────────────────────────────────────────────────────────
// Content taxonomy
//
// These are pedagogically distinct kinds, not presentation variants. A worked
// example and an analogy do different jobs and are selected under different
// conditions, which is why they are first-class rather than tags on 'text'.
// ─────────────────────────────────────────────────────────────────────────────

export const contentKindSchema = z.enum([
  'video',
  'text',
  'diagram',
  'audio',
  'interactive',
  'worked_example',
  'analogy',
  'mnemonic',
  'counter_example',
  'simulation',
  'discussion',
]);
export type ContentKind = z.infer<typeof contentKindSchema>;

export const provenanceSchema = z.enum([
  'human_authored',
  'official_source',
  'ai_generated',
  'ai_assisted_human_reviewed',
  'ai_generated_validated',
]);

export const quarantineSchema = z.enum(['quarantined', 'probationary', 'validated', 'rejected']);

export const scaffoldLevelSchema = z.enum([
  'worked_example',
  'completion_problem',
  'guided_practice',
  'independent',
  'generative',
]);

// ─────────────────────────────────────────────────────────────────────────────
// Contributions
//
// One endpoint, many formats. Splitting this per format was the obvious design
// and the wrong one: every format shares the same concept binding, the same
// provenance handling and the same review path, and duplicating those across
// eleven routes is eleven chances for one of them to skip the quarantine.
// ─────────────────────────────────────────────────────────────────────────────

const workedExampleStepSchema = z.object({
  statement: z.string().min(1).max(2000),
  /** WHY this step follows. A worked example without justifications is a
   *  solution, and reading a solution teaches very little. */
  justification: z.string().min(1).max(2000),
});

export const createContributionRequest = z
  .object({
    conceptId: uuidSchema,
    contentKind: contentKindSchema,
    title: z.string().min(3).max(200),
    body: z.string().max(50_000).nullable().default(null),
    mediaUrl: z.string().url().nullable().default(null),
    durationSec: z.number().int().positive().max(36_000).nullable().default(null),
    language: z.string().min(2).max(10).default('es'),
    styleTags: z.array(z.string().max(40)).max(8).default([]),

    /** Ordered steps. Required for `worked_example`, rejected for everything
     *  else — storing them structurally is what makes backward fading possible,
     *  and we cannot hide "the last two steps" of a paragraph. */
    steps: z.array(workedExampleStepSchema).max(30).default([]),

    /** Which rungs of the scaffold ladder this content suits. A worked example
     *  is not interchangeable with an independent problem. */
    scaffoldLevels: z.array(scaffoldLevelSchema).max(5).default([]),

    /** Set when this is a variant of existing content — a simplified retelling,
     *  a translation, a version for a different prior-knowledge level. */
    parentExplanationId: uuidSchema.nullable().default(null),

    /** Declared by the author. Verified separately; a false declaration here is
     *  a integrity matter, not a validation error. */
    provenance: provenanceSchema.default('human_authored'),
    generatorRef: z.string().max(200).nullable().default(null),
  })
  .refine((v) => v.contentKind !== 'worked_example' || v.steps.length >= 2, {
    message: 'a worked example needs at least two steps',
    path: ['steps'],
  })
  .refine((v) => v.contentKind === 'worked_example' || v.steps.length === 0, {
    message: 'steps are only meaningful for a worked_example',
    path: ['steps'],
  })
  .refine((v) => v.provenance !== 'ai_generated' || v.generatorRef !== null, {
    message:
      'ai_generated content must name its generator, so a systematically faulty ' +
      'generator can be recalled wholesale rather than item by item',
    path: ['generatorRef'],
  })
  .refine((v) => v.body !== null || v.mediaUrl !== null || v.steps.length > 0, {
    message: 'a contribution needs a body, media, or steps',
    path: ['body'],
  });
export type CreateContributionRequest = z.infer<typeof createContributionRequest>;

export const contributionResponse = z.object({
  explanationId: uuidSchema,
  conceptId: uuidSchema,
  contentKind: contentKindSchema,
  status: z.enum(['draft', 'in_review', 'published', 'rejected', 'retired']),
  quarantine: quarantineSchema,
  /** Element interactivity, INFERRED from graph structure rather than authored.
   *  Authors systematically underestimate how many things a learner must hold
   *  in mind at once for material they already know. */
  elementInteractivity: z.number().min(0).max(1).nullable(),
  /** What has to happen before this counts as evidence for anybody. */
  pathToPublication: z.string(),
  createdAt: isoDateTimeSchema,
});

// ─────────────────────────────────────────────────────────────────────────────
// Topic requests — "teach me something you do not have yet"
// ─────────────────────────────────────────────────────────────────────────────

export const topicRequestRequest = z.object({
  query: z.string().min(1).max(500),
  /** Optional program to attach a newly created concept to. */
  programId: uuidSchema.nullable().default(null),
});

export const topicRequestResponse = z.object({
  requestId: uuidSchema,
  resolution: z.enum(['route_to_existing', 'generate', 'decline']),
  /** Set when we routed to something we already had. */
  conceptId: uuidSchema.nullable(),
  conceptSlug: z.string().nullable(),
  similarity: z.number().min(0).max(1).nullable(),
  /** Set when we created a new concept for this request. */
  createdConceptId: uuidSchema.nullable(),
  /** Items produced right now, already through the quality gate. Empty when
   *  generation is not configured or every candidate was rejected. */
  generatedItemIds: z.array(uuidSchema),
  /** Non-null when generation was attempted and could not run. Distinct from
   *  "ran and produced nothing", which is a different problem with a different
   *  fix. */
  generationUnavailableReason: z.string().nullable(),
  /** Whether generated content is usable as evidence yet. It is not, and saying
   *  so plainly is the point. */
  quarantine: quarantineSchema.nullable(),
  rationale: z.string(),
});
export type TopicRequestResponse = z.infer<typeof topicRequestResponse>;

// ─────────────────────────────────────────────────────────────────────────────
// Discussion
//
// Attached to a CONCEPT rather than to a piece of content, so the discussion
// survives the video that prompted it and accumulates across every explanation
// of the same idea. This is the part of the video-platform model worth keeping.
// ─────────────────────────────────────────────────────────────────────────────

export const discussionKindSchema = z.enum(['question', 'answer', 'correction', 'insight']);

export const createDiscussionRequest = z
  .object({
    conceptId: uuidSchema,
    parentId: uuidSchema.nullable().default(null),
    explanationId: uuidSchema.nullable().default(null),
    itemId: uuidSchema.nullable().default(null),
    kind: discussionKindSchema.default('question'),
    body: z.string().min(1).max(10_000),
  })
  .refine((v) => v.kind !== 'answer' || v.parentId !== null, {
    message: 'an answer must reply to something',
    path: ['parentId'],
  });
export type CreateDiscussionRequest = z.infer<typeof createDiscussionRequest>;

export const discussionPostSchema = z.object({
  id: uuidSchema,
  parentId: uuidSchema.nullable(),
  authorHandle: z.string(),
  authorDisplayName: z.string(),
  kind: discussionKindSchema,
  body: z.string(),
  upvotes: z.number().int().min(0),
  downvotes: z.number().int().min(0),
  /** Measured, not voted: readers who saw this post subsequently improved on
   *  the concept more than readers who did not. Null until there is enough
   *  data, and null is shown as null rather than as zero. */
  helpfulness: z.number().nullable(),
  depth: z.number().int().min(0),
  createdAt: isoDateTimeSchema,
  editedAt: isoDateTimeSchema.nullable(),
});

export const discussionThreadResponse = z.object({
  conceptId: uuidSchema,
  posts: z.array(discussionPostSchema),
  total: z.number().int().min(0),
});

export const voteRequest = z.object({
  direction: z.enum(['up', 'down', 'clear']),
});

// ─────────────────────────────────────────────────────────────────────────────
// Learner model
// ─────────────────────────────────────────────────────────────────────────────

export const learnerModelResponse = z.object({
  userId: uuidSchema,
  /** True once there is enough behaviour to say anything specific. Below the
   *  threshold every number here is a population prior wearing the learner's
   *  name, and presenting that as personalisation would be a lie. */
  personalised: z.boolean(),
  observationCount: z.number().int().min(0),

  secondsPerItem: z.number().positive(),
  sustainableSessionLength: z.number().int().positive(),
  productiveHoursUtc: z.array(z.number().int().min(0).max(23)),
  /** Confidence minus accuracy. Positive means overconfident. */
  calibrationBias: z.number(),
  selfDirectionTrust: z.number().min(0).max(1),
  learningRate: z.number().positive(),
  frustrationTolerance: z.number().int().positive(),

  formatPreferences: z.array(
    z.object({
      format: z.string(),
      timesOffered: z.number().int().min(0),
      timesChosen: z.number().int().min(0),
      /** OBSERVATIONAL and confounded by self-selection. Reported so the learner
       *  can see it; never used to claim that honouring a preference improves
       *  outcomes. */
      observedMasteryGain: z.number().nullable(),
    }),
  ),

  /** What this model recommends for a session right now. */
  sessionShape: z.object({
    targetItems: z.number().int().positive(),
    estimatedMinutes: z.number().int().min(0),
    frontLoadDifficulty: z.boolean(),
    interventionThreshold: z.number().int().positive(),
    rationale: z.string(),
  }),

  /**
   * Stated in the response, permanently. The meshing hypothesis has failed
   * every controlled test it has been given, and a platform that measures
   * behaviour this closely is exactly the kind that gets accused of secretly
   * doing it anyway.
   */
  notModelled: z.literal('learning style. The meshing hypothesis is unsupported.'),
});

// ─────────────────────────────────────────────────────────────────────────────
// Living graph
// ─────────────────────────────────────────────────────────────────────────────

export const graphProposalSchema = z.object({
  id: uuidSchema,
  kind: z.enum([
    'strengthen_edge',
    'weaken_edge',
    'add_edge',
    'remove_edge',
    'split_concept',
    'merge_concepts',
  ]),
  fromConcept: uuidSchema.nullable(),
  fromConceptName: z.string().nullable(),
  toConcept: uuidSchema.nullable(),
  toConceptName: z.string().nullable(),
  currentStrength: z.number().nullable(),
  proposedStrength: z.number().nullable(),
  evidence: z.number(),
  sampleSize: z.number().int().positive(),
  confidence: z.number().min(0).max(1),
  rationale: z.string(),
  status: z.enum(['proposed', 'auto_applied', 'approved', 'rejected', 'reverted']),
  createdAt: isoDateTimeSchema,
  decidedAt: isoDateTimeSchema.nullable(),
});

export const graphProposalsResponse = z.object({
  proposals: z.array(graphProposalSchema),
  total: z.number().int().min(0),
  /** Proposals that applied without a human, cumulative. Surfaced because a
   *  number that only ever goes up unattended is the first sign that the
   *  automatic path is too permissive. */
  autoAppliedCount: z.number().int().min(0),
});

export const graphDecisionRequest = z.object({
  decision: z.enum(['approve', 'reject', 'revert']),
  reason: z.string().max(2000).nullable().default(null),
});
export type GraphDecisionRequest = z.infer<typeof graphDecisionRequest>;

export const graphDecisionResponse = z.object({
  proposalId: uuidSchema,
  status: z.enum(['proposed', 'auto_applied', 'approved', 'rejected', 'reverted']),
  /** What actually changed in the graph. Empty when the decision was a rejection
   *  — a rejected proposal must leave no trace beyond its own audit row. */
  applied: z.array(
    z.object({
      fromConcept: uuidSchema,
      toConcept: uuidSchema,
      edgeType: z.string(),
      strengthBefore: z.number().nullable(),
      strengthAfter: z.number().nullable(),
    }),
  ),
});

// ─────────────────────────────────────────────────────────────────────────────
// Engagement
// ─────────────────────────────────────────────────────────────────────────────

export const engagementEventRequest = z.object({
  kind: z.enum([
    'session_started',
    'session_abandoned',
    'choice_offered',
    'choice_made',
    'hint_requested',
    'explanation_switched',
    'elaboration_answered',
    'flow_intervention',
    'scaffold_adjusted',
  ]),
  sessionId: uuidSchema.nullable().default(null),
  conceptId: uuidSchema.nullable().default(null),
  metadata: z.record(z.unknown()).default({}),
});

export const streakResponse = z.object({
  currentDays: z.number().int().min(0),
  bestDays: z.number().int().min(0),
  graceDaysAvailable: z.number().int().min(0).max(3),
  lastQualifyingDate: z.string().nullable(),
  /** True once the streak has run long enough that it should stop being the
   *  headline. A number that has been climbing for two months is no longer
   *  informative and starts working as a loss-aversion lever instead. */
  deemphasised: z.boolean(),
  /** Whether today's work has cleared the quality bar. A streak that counts
   *  five seconds of tapping is a streak measuring compliance, not learning. */
  qualifiedToday: z.boolean(),
});
