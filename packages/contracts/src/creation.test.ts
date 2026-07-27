/**
 * Tests for the creation-economy contracts.
 *
 * The refinements on `createContributionRequest` are not decoration. Each one
 * blocks a specific way the creation path would otherwise corrupt something
 * downstream — a worked example that cannot be faded, a generated item nobody
 * can recall, a variant that puts two unrelated concepts into the same causal
 * comparison.
 */

import { describe, expect, it } from 'vitest';
import {
  createContributionRequest,
  createDiscussionRequest,
  graphDecisionRequest,
  topicRequestRequest,
} from './creation.js';

const CONCEPT = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';

function contribution(overrides: Record<string, unknown> = {}) {
  return {
    conceptId: CONCEPT,
    contentKind: 'text',
    title: 'Cómo pensar en la ley de Ohm',
    body: 'El voltaje empuja, la resistencia frena, la corriente es lo que sale.',
    ...overrides,
  };
}

describe('createContributionRequest', () => {
  it('accepts a minimal text contribution and fills the defaults', () => {
    const parsed = createContributionRequest.parse(contribution());

    expect(parsed.provenance).toBe('human_authored');
    expect(parsed.language).toBe('es');
    expect(parsed.steps).toEqual([]);
    expect(parsed.mediaUrl).toBeNull();
  });

  it('requires a worked example to have at least two steps', () => {
    // A one-step worked example is an assertion. Backward fading needs
    // something to fade, and the whole reason steps are stored structurally is
    // that we cannot hide "the last two steps" of a paragraph.
    const result = createContributionRequest.safeParse(
      contribution({
        contentKind: 'worked_example',
        steps: [{ statement: 'Aplicar V = I·R', justification: 'Es la definición.' }],
      }),
    );

    expect(result.success).toBe(false);
  });

  it('accepts a worked example with justified steps', () => {
    const result = createContributionRequest.safeParse(
      contribution({
        contentKind: 'worked_example',
        steps: [
          { statement: 'Identificar V = 20 V y R = 10 Ω', justification: 'Datos del enunciado.' },
          { statement: 'Aplicar I = V/R', justification: 'La ley de Ohm despejada para I.' },
          { statement: 'I = 2 A', justification: 'Sustitución numérica.' },
        ],
      }),
    );

    expect(result.success).toBe(true);
  });

  it('rejects steps on a kind that is not a worked example', () => {
    // Silently dropping them would lose the author's work with no message.
    const result = createContributionRequest.safeParse(
      contribution({
        contentKind: 'analogy',
        steps: [
          { statement: 'a', justification: 'b' },
          { statement: 'c', justification: 'd' },
        ],
      }),
    );

    expect(result.success).toBe(false);
  });

  it('requires generated content to name its generator', () => {
    // Without the ref a systematically faulty generator has to be recalled item
    // by item, which in practice means it is not recalled at all.
    const result = createContributionRequest.safeParse(
      contribution({ provenance: 'ai_generated' }),
    );

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(['generatorRef']);
    }
  });

  it('accepts generated content that names its generator', () => {
    const result = createContributionRequest.safeParse(
      contribution({ provenance: 'ai_generated', generatorRef: 'claude-sonnet-4-5@v1.2' }),
    );

    expect(result.success).toBe(true);
  });

  it('rejects a contribution with no body, media, or steps', () => {
    const result = createContributionRequest.safeParse(
      contribution({ body: null, mediaUrl: null }),
    );

    expect(result.success).toBe(false);
  });

  it('accepts a video with media and no body', () => {
    const result = createContributionRequest.safeParse(
      contribution({
        contentKind: 'video',
        body: null,
        mediaUrl: 'https://cdn.example.com/ohm.mp4',
        durationSec: 240,
      }),
    );

    expect(result.success).toBe(true);
  });

  it('rejects an unknown content kind rather than storing it', () => {
    const result = createContributionRequest.safeParse(
      contribution({ contentKind: 'interpretive_dance' }),
    );

    expect(result.success).toBe(false);
  });
});

describe('createDiscussionRequest', () => {
  it('requires an answer to reply to something', () => {
    // A top-level "answer" with no question is a post whose kind lies about what
    // it is, and the ranking treats kinds differently.
    const result = createDiscussionRequest.safeParse({
      conceptId: CONCEPT,
      kind: 'answer',
      body: 'Porque la resistencia limita la corriente.',
    });

    expect(result.success).toBe(false);
  });

  it('allows a top-level question', () => {
    const result = createDiscussionRequest.safeParse({
      conceptId: CONCEPT,
      kind: 'question',
      body: '¿Por qué la corriente baja si sube la resistencia?',
    });

    expect(result.success).toBe(true);
  });

  it('rejects an empty body', () => {
    const result = createDiscussionRequest.safeParse({ conceptId: CONCEPT, body: '' });
    expect(result.success).toBe(false);
  });
});

describe('topicRequestRequest', () => {
  it('accepts a query and defaults the program to null', () => {
    const parsed = topicRequestRequest.parse({ query: 'ciclo de Krebs' });
    expect(parsed.programId).toBeNull();
  });

  it('rejects an empty query', () => {
    expect(topicRequestRequest.safeParse({ query: '' }).success).toBe(false);
  });

  it('rejects a query long enough to be a whole syllabus', () => {
    expect(topicRequestRequest.safeParse({ query: 'x'.repeat(501) }).success).toBe(false);
  });
});

describe('graphDecisionRequest', () => {
  it('defaults the reason to null', () => {
    const parsed = graphDecisionRequest.parse({ decision: 'approve' });
    expect(parsed.reason).toBeNull();
  });

  it('rejects a decision outside the three permitted', () => {
    expect(graphDecisionRequest.safeParse({ decision: 'maybe' }).success).toBe(false);
  });
});
