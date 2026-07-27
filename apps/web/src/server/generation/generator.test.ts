/**
 * Tests for the generation output guard.
 *
 * This parser stands between a language model and an item bank that credentials
 * are derived from. Almost every test here is a REFUSAL: the question is not
 * whether it accepts good output, it is whether it rejects the specific bad
 * output models actually produce — an answer key naming an option that is not
 * there, two options that say the same thing, prose wrapped around the JSON.
 */

import { describe, expect, it } from 'vitest';
import { parseConcept, UnavailableGenerator } from './generator.js';

function conceptJson(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    name: 'Ley de Ohm',
    summary: 'La relación entre voltaje, corriente y resistencia en un circuito.',
    domain: 'physics',
    items: [
      {
        stem: '¿Qué corriente circula por una resistencia de 10 Ω a 20 V?',
        options: [
          { key: 'A', text: '2 A' },
          { key: 'B', text: '200 A' },
          { key: 'C', text: '0.5 A' },
          { key: 'D', text: '30 A' },
        ],
        correctOption: 'A',
        rationale: 'I = V/R = 20/10 = 2 A, aplicando la ley de Ohm directamente.',
        distractorNotes: { B: 'Multiplicó en lugar de dividir.' },
        hintLadder: ['¿Qué relaciona V, I y R?'],
      },
    ],
    ...overrides,
  });
}

describe('parseConcept', () => {
  it('accepts a well-formed concept', () => {
    const result = parseConcept(conceptJson());
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.concept.name).toBe('Ley de Ohm');
      expect(result.concept.items).toHaveLength(1);
    }
  });

  it('extracts JSON from surrounding prose', () => {
    // Models preface JSON with an explanation more often than not. Refusing the
    // whole response over a greeting would throw away good content.
    const result = parseConcept(
      `Here is the concept you asked for:\n\n${conceptJson()}\n\nHope that helps!`,
    );
    expect(result.ok).toBe(true);
  });

  it('rejects a correct option that is not among the options', () => {
    // The single most damaging defect a generator can produce. Every learner who
    // answers correctly is marked wrong, and the item's point-biserial goes
    // negative — which the quality gate would eventually catch, weeks later,
    // after the item has already taught people the wrong thing.
    const result = parseConcept(
      conceptJson({
        items: [
          {
            stem: '¿Qué corriente circula por una resistencia de 10 Ω a 20 V?',
            options: [
              { key: 'A', text: '2 A' },
              { key: 'B', text: '200 A' },
              { key: 'C', text: '0.5 A' },
            ],
            correctOption: 'D',
            rationale: 'I = V/R = 20/10 = 2 A, aplicando la ley de Ohm directamente.',
            distractorNotes: {},
            hintLadder: [],
          },
        ],
      }),
    );

    expect(result.ok).toBe(false);
  });

  it('rejects two options that say the same thing', () => {
    // An item with duplicate options has no single defensible answer, so it is
    // not a question — it is a dispute with a scoring rule attached.
    const result = parseConcept(
      conceptJson({
        items: [
          {
            stem: '¿Qué corriente circula por una resistencia de 10 Ω a 20 V?',
            options: [
              { key: 'A', text: '2 A' },
              { key: 'B', text: '2 A' },
              { key: 'C', text: '0.5 A' },
            ],
            correctOption: 'A',
            rationale: 'I = V/R = 20/10 = 2 A, aplicando la ley de Ohm directamente.',
            distractorNotes: {},
            hintLadder: [],
          },
        ],
      }),
    );

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain('validation');
  });

  it('rejects duplicate option keys', () => {
    const result = parseConcept(
      conceptJson({
        items: [
          {
            stem: '¿Qué corriente circula por una resistencia de 10 Ω a 20 V?',
            options: [
              { key: 'A', text: '2 A' },
              { key: 'A', text: '200 A' },
              { key: 'C', text: '0.5 A' },
            ],
            correctOption: 'A',
            rationale: 'I = V/R = 20/10 = 2 A, aplicando la ley de Ohm directamente.',
            distractorNotes: {},
            hintLadder: [],
          },
        ],
      }),
    );

    expect(result.ok).toBe(false);
  });

  it('rejects an item with fewer than three options', () => {
    const result = parseConcept(
      conceptJson({
        items: [
          {
            stem: '¿La ley de Ohm relaciona voltaje y corriente?',
            options: [
              { key: 'A', text: 'Sí' },
              { key: 'B', text: 'No' },
            ],
            correctOption: 'A',
            rationale: 'La ley de Ohm establece que V = I·R, relacionando ambas magnitudes.',
            distractorNotes: {},
            hintLadder: [],
          },
        ],
      }),
    );

    expect(result.ok).toBe(false);
  });

  it('rejects a concept with no items', () => {
    const result = parseConcept(conceptJson({ items: [] }));
    expect(result.ok).toBe(false);
  });

  it('refuses rather than repairs malformed JSON', () => {
    // Coaxing half-valid output into shape is how a missing distractor note
    // becomes an empty string and a wrong answer key becomes whichever option
    // happened to be first.
    const result = parseConcept('{ "name": "Ley de Ohm", items: [ }');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain('not valid JSON');
  });

  it('refuses output containing no JSON at all', () => {
    const result = parseConcept('I am not able to write questions on that topic.');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain('no JSON object');
  });

  it('rejects a stem too short to be a question', () => {
    const result = parseConcept(
      conceptJson({
        items: [
          {
            stem: '¿Ohm?',
            options: [
              { key: 'A', text: '2 A' },
              { key: 'B', text: '200 A' },
              { key: 'C', text: '0.5 A' },
            ],
            correctOption: 'A',
            rationale: 'I = V/R = 20/10 = 2 A, aplicando la ley de Ohm directamente.',
            distractorNotes: {},
            hintLadder: [],
          },
        ],
      }),
    );

    expect(result.ok).toBe(false);
  });
});

describe('UnavailableGenerator', () => {
  it('refuses with the configured reason and never invents content', () => {
    // The load-bearing property of this class. A stub returning plausible
    // sample questions would pass every other test in this repository and would
    // be the most damaging thing in it: fabricated items, indexed by concept,
    // indistinguishable from real ones.
    const generator = new UnavailableGenerator('ANTHROPIC_API_KEY unset');

    return generator.generate().then((outcome) => {
      expect(outcome.ok).toBe(false);
      if (!outcome.ok) expect(outcome.reason).toBe('ANTHROPIC_API_KEY unset');
      expect('concept' in outcome).toBe(false);
    });
  });
});
