/**
 * On-demand content generation.
 *
 * A learner asks for something we do not have; we build it while they wait, and
 * we keep it for the next person who asks. That is the capability. This module
 * is the part that keeps it from being a liability.
 *
 * THE HARD CONSTRAINT
 *
 * Generated items enter the system quarantined and stay there until the response
 * data says otherwise. A quarantined item is SERVED — the learner practises on
 * it — but it moves nobody's mastery estimate, because a credential built partly
 * on unvalidated machine output is not a credential. The tension resolves
 * cleanly once you accept that serving and scoring are separable: we cannot
 * validate an item without serving it, and we cannot afford to score on it
 * before it is validated, so we do the first and defer the second.
 *
 * WHAT THIS MODULE WILL NOT DO
 *
 * It will not invent content when no provider is configured. A stub that returns
 * plausible-looking questions would pass every test in this repository and would
 * be the single most damaging thing in it: fabricated medical items, indexed by
 * concept, indistinguishable from real ones. When generation is unavailable the
 * caller is told so explicitly, and the topic request is still recorded, because
 * the demand signal is valuable whether or not we could satisfy it.
 */

import { z } from 'zod';

/** How many items to ask for per generated concept. */
const ITEMS_PER_REQUEST = 6;
const REQUEST_TIMEOUT_MS = 90_000;
const MAX_OUTPUT_TOKENS = 8_000;

/**
 * Model and prompt version together. Stamped on every generated row so a
 * systematically faulty generator can be recalled wholesale rather than item by
 * item — which matters because a bad prompt does not produce one bad item, it
 * produces every item it touched.
 */
export const PROMPT_VERSION = 'v1.2';

export interface GeneratedItem {
  readonly stem: string;
  readonly options: readonly { key: string; text: string }[];
  readonly correctOption: string;
  readonly rationale: string;
  readonly distractorNotes: Record<string, string>;
  readonly hintLadder: readonly string[];
}

export interface GeneratedConcept {
  readonly name: string;
  readonly summary: string;
  readonly domain: string;
  readonly items: readonly GeneratedItem[];
}

export interface GenerationRequest {
  readonly query: string;
  readonly language: string;
  /** Concepts already in the graph that are adjacent, to anchor the output. */
  readonly nearbyConceptNames: readonly string[];
}

export type GenerationOutcome =
  | { readonly ok: true; readonly concept: GeneratedConcept; readonly generatorRef: string }
  | { readonly ok: false; readonly reason: string };

export interface ContentGenerator {
  generate(request: GenerationRequest): Promise<GenerationOutcome>;
}

// ─────────────────────────────────────────────────────────────────────────────
// Output schema
//
// Validated as strictly as any external input, because that is what it is. The
// refinements below are not defensive padding: a stem whose "correct" key is
// absent from the options, or four options where two say the same thing, are
// both things models produce and both things that silently corrupt an item bank.
// ─────────────────────────────────────────────────────────────────────────────

const generatedItemSchema = z
  .object({
    stem: z.string().min(15).max(2000),
    options: z
      .array(z.object({ key: z.string().regex(/^[A-H]$/), text: z.string().min(1).max(600) }))
      .min(3)
      .max(6),
    correctOption: z.string().regex(/^[A-H]$/),
    rationale: z.string().min(20).max(3000),
    distractorNotes: z.record(z.string().max(800)).default({}),
    hintLadder: z.array(z.string().min(1).max(600)).max(3).default([]),
  })
  .refine((v) => v.options.some((o) => o.key === v.correctOption), {
    message: 'correctOption is not among the options',
  })
  .refine((v) => new Set(v.options.map((o) => o.key)).size === v.options.length, {
    message: 'duplicate option keys',
  })
  .refine(
    (v) => new Set(v.options.map((o) => o.text.trim().toLowerCase())).size === v.options.length,
    { message: 'two options say the same thing, which makes the item unanswerable' },
  );

const generatedConceptSchema = z.object({
  name: z.string().min(2).max(160),
  summary: z.string().min(20).max(2000),
  domain: z.string().min(2).max(60),
  items: z.array(generatedItemSchema).min(1).max(12),
});

// ─────────────────────────────────────────────────────────────────────────────
// The unconfigured generator
// ─────────────────────────────────────────────────────────────────────────────

/**
 * What you get when no provider is configured: a clear refusal.
 *
 * Deliberately not a stub returning sample content. See the module comment.
 */
export class UnavailableGenerator implements ContentGenerator {
  constructor(private readonly reason: string) {}

  async generate(): Promise<GenerationOutcome> {
    return { ok: false, reason: this.reason };
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Anthropic-backed generator
// ─────────────────────────────────────────────────────────────────────────────

export class AnthropicGenerator implements ContentGenerator {
  constructor(
    private readonly apiKey: string,
    private readonly model: string,
    private readonly baseUrl = 'https://api.anthropic.com',
  ) {}

  get generatorRef(): string {
    return `${this.model}@${PROMPT_VERSION}`;
  }

  async generate(request: GenerationRequest): Promise<GenerationOutcome> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
      const response = await fetch(`${this.baseUrl}/v1/messages`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': this.apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: this.model,
          max_tokens: MAX_OUTPUT_TOKENS,
          system: SYSTEM_PROMPT,
          messages: [{ role: 'user', content: buildUserPrompt(request) }],
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        const detail = await response.text().catch(() => '');
        return {
          ok: false,
          reason: `generation provider returned ${response.status}${detail ? `: ${detail.slice(0, 200)}` : ''}`,
        };
      }

      const payload: unknown = await response.json();
      const text = extractText(payload);
      if (text === null) {
        return { ok: false, reason: 'generation provider returned no text content' };
      }

      const parsed = parseConcept(text);
      if (!parsed.ok) return parsed;

      return { ok: true, concept: parsed.concept, generatorRef: this.generatorRef };
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') {
        return { ok: false, reason: `generation timed out after ${REQUEST_TIMEOUT_MS / 1000}s` };
      }
      return {
        ok: false,
        reason: `generation failed: ${error instanceof Error ? error.message : 'unknown error'}`,
      };
    } finally {
      clearTimeout(timeout);
    }
  }
}

function extractText(payload: unknown): string | null {
  if (typeof payload !== 'object' || payload === null) return null;
  const content = (payload as { content?: unknown }).content;
  if (!Array.isArray(content)) return null;

  const parts: string[] = [];
  for (const block of content) {
    if (
      typeof block === 'object' &&
      block !== null &&
      (block as { type?: unknown }).type === 'text' &&
      typeof (block as { text?: unknown }).text === 'string'
    ) {
      parts.push((block as { text: string }).text);
    }
  }
  return parts.length > 0 ? parts.join('') : null;
}

/**
 * Parse the model's JSON.
 *
 * A malformed or schema-violating response is a REFUSAL, not something to
 * repair. Coaxing a half-valid item into shape is how a missing distractor note
 * becomes an empty string and a wrong answer key becomes whichever option
 * happened to be first.
 */
export function parseConcept(
  text: string,
): { ok: true; concept: GeneratedConcept } | { ok: false; reason: string } {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) {
    return { ok: false, reason: 'generation output contained no JSON object' };
  }

  let raw: unknown;
  try {
    raw = JSON.parse(text.slice(start, end + 1));
  } catch {
    return { ok: false, reason: 'generation output was not valid JSON' };
  }

  const parsed = generatedConceptSchema.safeParse(raw);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return {
      ok: false,
      reason: `generation output failed validation${first ? `: ${first.path.join('.')} ${first.message}` : ''}`,
    };
  }

  return { ok: true, concept: parsed.data };
}

const SYSTEM_PROMPT = `You write assessment items for a learning platform whose credentials are meant to be trusted by universities and employers.

Return ONLY a JSON object, no prose around it, matching:

{
  "name": "concept name, 2-160 chars",
  "summary": "what this concept is, 20-2000 chars",
  "domain": "broad subject area, e.g. 'biology', 'algebra'",
  "items": [
    {
      "stem": "the question",
      "options": [{"key": "A", "text": "..."}, {"key": "B", "text": "..."}, ...],
      "correctOption": "A",
      "rationale": "why the correct answer is correct",
      "distractorNotes": {"B": "why someone would pick B, and what misconception it reveals"},
      "hintLadder": ["a nudge", "a stronger nudge", "nearly the answer"]
    }
  ]
}

Rules that matter more than fluency:

1. EXACTLY ONE option is defensibly correct. If a question has two arguably correct answers, it is not a question, it is a dispute. Rewrite it.
2. Every distractor must correspond to a SPECIFIC misconception, and distractorNotes must name that misconception. "This is incorrect" is not a note. Distractors that are merely wrong teach nothing.
3. Do not write questions answerable by elimination on surface features: matched option lengths, no "all of the above", no grammatical tells.
4. Test understanding, not recall of your own phrasing. A learner who understands the concept from a different textbook must be able to answer.
5. If you are not confident the content is factually correct, return fewer items. Six good items beat twelve of which two are wrong — a wrong item does not merely fail to teach, it teaches something false and then certifies it.
6. Write in the language requested.`;

function buildUserPrompt(request: GenerationRequest): string {
  const context =
    request.nearbyConceptNames.length > 0
      ? `\n\nAdjacent concepts already in our graph, for scope and to avoid overlap:\n${request.nearbyConceptNames.map((n) => `- ${n}`).join('\n')}`
      : '';

  return `A learner asked to study: "${request.query}"

Write the concept and ${ITEMS_PER_REQUEST} assessment items for it, in language code "${request.language}".${context}`;
}

// ─────────────────────────────────────────────────────────────────────────────
// Wiring
// ─────────────────────────────────────────────────────────────────────────────

let cached: ContentGenerator | null = null;

/**
 * The configured generator, or one that refuses and explains why.
 *
 * Fails closed. An unset API key produces a generator that declines, never one
 * that improvises.
 */
export function getGenerator(): ContentGenerator {
  if (cached) return cached;

  const apiKey = process.env['ANTHROPIC_API_KEY'];
  const model = process.env['GENERATION_MODEL'] ?? 'claude-sonnet-4-5';

  cached = apiKey
    ? new AnthropicGenerator(apiKey, model)
    : new UnavailableGenerator(
        'on-demand generation is not configured on this deployment (ANTHROPIC_API_KEY unset). ' +
          'Your request has been recorded and counts toward what we build next.',
      );

  return cached;
}

/** Test seam. */
export function setGenerator(generator: ContentGenerator | null): void {
  cached = generator;
}
