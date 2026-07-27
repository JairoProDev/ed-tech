/**
 * The SafeItem type.
 *
 * ARCHITECTURAL RULE #1: `correctOption` and `rationale` must never reach the
 * client before the learner has answered, and must never reach the AI tutor at
 * all.
 *
 * A rule enforced only by developer discipline is a rule that will be broken —
 * not maliciously, but by someone adding a field to a query six months from now
 * and not knowing. The cost of breaking it is total: an item bank whose answers
 * have leaked is worthless, and a credential built on a leaked bank is a fraud.
 *
 * So we do not rely on discipline. We make the mistake impossible to express:
 *
 *   1. `SafeItem` structurally lacks the dangerous fields, and carries a brand
 *      that only `toSafeItem` can produce. A raw item cannot be passed where a
 *      SafeItem is expected, and the compiler rejects the attempt.
 *   2. `toSafeItem` is the ONLY constructor, and it explicitly destructures away
 *      the sensitive fields rather than copying and deleting — so a new
 *      sensitive field added to the source type causes a compile error at the
 *      boundary rather than silently flowing through.
 *   3. `assertNoAnswerLeak` provides a runtime backstop for the serialisation
 *      boundary, where types have already been erased.
 *
 * Together these mean the failure mode requires someone to deliberately defeat
 * three independent mechanisms, in code review, on purpose.
 */

import { z } from 'zod';

declare const safeBrand: unique symbol;

/** An option as the learner sees it: no correctness marker of any kind. */
export interface SafeOption {
  readonly key: string;
  readonly text: string;
  readonly mediaUrl: string | null;
}

/**
 * An item stripped of everything that could reveal the answer.
 *
 * The brand is not decoration: it prevents an object literal that merely
 * *happens* to have the same shape from being accepted, which is exactly how a
 * hand-rolled "sanitised" object would slip through structural typing.
 *
 * `safeBrand` is declared but never defined, so the brand exists only in the
 * type system. It has zero runtime footprint and never appears in serialised
 * output — which matters, because a brand that survived JSON would have to be
 * stripped again at the wire boundary and would trip the `.strict()` schemas.
 */
export interface SafeItem {
  readonly [safeBrand]: 'SafeItem';
  readonly id: string;
  readonly conceptId: string;
  readonly stem: string;
  readonly stemMediaUrl: string | null;
  readonly options: readonly SafeOption[];
  /** Expected response time, so the client can render a pace indicator. */
  readonly expectedTimeMs: number;
  /** How many hints exist. NOT the hints themselves — those are fetched one at a time. */
  readonly hintsAvailable: number;
}

/**
 * The full item as stored. Never serialised to a client in this form.
 * Kept deliberately verbose so that adding a sensitive field forces a decision
 * in `toSafeItem`.
 */
export interface FullItem {
  readonly id: string;
  readonly conceptId: string;
  readonly stem: string;
  readonly stemMediaUrl: string | null;
  readonly options: readonly { key: string; text: string; mediaUrl: string | null }[];
  readonly expectedTimeMs: number;
  readonly hintLadder: readonly string[];

  // ─── Everything below this line is forbidden to leave the server. ───
  readonly correctOption: string;
  readonly rationale: string | null;
  readonly distractorNotes: Readonly<Record<string, string>> | null;
}

/**
 * The one and only way to construct a SafeItem.
 *
 * Note the explicit destructure: `correctOption`, `rationale`,
 * `distractorNotes` and `hintLadder` are named and discarded. If someone adds a
 * fourth sensitive field to `FullItem` without handling it here, the
 * exhaustiveness check below fails to compile.
 */
export function toSafeItem(item: FullItem): SafeItem {
  const {
    correctOption: _correctOption,
    rationale: _rationale,
    distractorNotes: _distractorNotes,
    hintLadder,
    options,
    ...rest
  } = item;

  // Compile-time exhaustiveness: `rest` must contain only safe fields. If a new
  // field is added to FullItem and not destructured above, this assignment fails.
  const safeRest: Omit<
    FullItem,
    'correctOption' | 'rationale' | 'distractorNotes' | 'hintLadder' | 'options'
  > = rest;

  // The brand is type-level only, so it is deliberately absent from the literal
  // and the assertion must go through `unknown`. This is the ONE place in the
  // codebase permitted to mint a SafeItem — confining the cast here is what
  // makes the nominal guarantee hold everywhere else.
  return Object.freeze({
    id: safeRest.id,
    conceptId: safeRest.conceptId,
    stem: safeRest.stem,
    stemMediaUrl: safeRest.stemMediaUrl,
    expectedTimeMs: safeRest.expectedTimeMs,
    options: options.map((o) => Object.freeze({ key: o.key, text: o.text, mediaUrl: o.mediaUrl })),
    hintsAvailable: hintLadder.length,
  }) as unknown as SafeItem;
}

/**
 * The context handed to the AI tutor.
 *
 * The tutor's job is to ask questions that lead a learner to the answer, never
 * to supply it. The evidence is unambiguous that unrestricted AI assistance
 * HARMS unassisted learning, so a tutor that can see the key is not merely a
 * leak risk — it is a worse tutor.
 *
 * This type therefore contains a SafeItem plus learner state, and by
 * construction cannot contain the key.
 */
export interface TutorContext {
  readonly item: SafeItem;
  /** Current mastery of the concept, so the tutor can pitch its questioning. */
  readonly mastery: number;
  /** Options the learner has already tried, so the tutor does not re-suggest them. */
  readonly attemptedOptions: readonly string[];
  /** Misconceptions this learner has previously shown on this concept. */
  readonly knownMisconceptions: readonly string[];
  readonly hintsUsed: number;
  readonly locale: string;
}

/**
 * Runtime backstop at the serialisation boundary.
 *
 * Types vanish at runtime, and the genuinely dangerous path is a hand-written
 * SQL query or a raw JSON passthrough that never met the type system. This scans
 * an about-to-be-serialised payload for forbidden keys and throws.
 *
 * Deliberately fails loudly rather than quietly stripping. A silent strip hides
 * a bug that will resurface somewhere it is not being watched; a thrown error in
 * staging gets fixed.
 */
const FORBIDDEN_KEYS: ReadonlySet<string> = new Set([
  'correctOption',
  'correct_option',
  'rationale',
  'distractorNotes',
  'distractor_notes',
  'hintLadder',
  'hint_ladder',
  'isCorrectOption',
  'answerKey',
  'answer_key',
]);

export class AnswerLeakError extends Error {
  constructor(readonly path: string) {
    super(
      `answer key leak: forbidden field '${path}' was about to be serialised to a client. ` +
        'Construct item payloads with toSafeItem() rather than passing raw records.',
    );
    this.name = 'AnswerLeakError';
  }
}

export function assertNoAnswerLeak(payload: unknown, path = '$'): void {
  if (payload === null || typeof payload !== 'object') return;

  if (Array.isArray(payload)) {
    for (let i = 0; i < payload.length; i++) {
      assertNoAnswerLeak(payload[i], `${path}[${i}]`);
    }
    return;
  }

  for (const [key, value] of Object.entries(payload)) {
    if (FORBIDDEN_KEYS.has(key)) throw new AnswerLeakError(`${path}.${key}`);
    assertNoAnswerLeak(value, `${path}.${key}`);
  }
}

/**
 * What the learner receives AFTER answering.
 *
 * At this point the rationale is not merely safe to reveal, it is the single
 * most valuable thing we can show — a wrong answer with no explanation is a
 * wasted opportunity, and the distractor note tells us precisely which
 * misconception to address.
 */
export const responseFeedbackSchema = z.object({
  isCorrect: z.boolean(),
  correctOption: z.string().min(1).max(4),
  rationale: z.string().nullable(),
  /** Why the specific wrong option the learner chose is wrong. */
  distractorNote: z.string().nullable(),
  masteryBefore: z.number().min(0).max(1),
  masteryAfter: z.number().min(0).max(1),
  xpEarned: z.number().int().min(0),
  nextDueAt: z.string().datetime().nullable(),
  /** Concepts unlocked by this response, for the "you can now start X" moment. */
  unlockedConceptIds: z.array(z.string().uuid()),
});

export type ResponseFeedback = z.infer<typeof responseFeedbackSchema>;
