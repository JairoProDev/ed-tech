import { describe, expect, it } from 'vitest';
import {
  AnswerLeakError,
  assertNoAnswerLeak,
  toSafeItem,
  type FullItem,
} from './safe-item.js';
import { safeItemSchema } from './api.js';

const fullItem: FullItem = {
  id: '11111111-1111-4111-8111-111111111111',
  conceptId: '22222222-2222-4222-8222-222222222222',
  stem: 'Resuelve la ecuación x² - 5x + 6 = 0',
  stemMediaUrl: null,
  options: [
    { key: 'A', text: 'x = 2 o x = 3', mediaUrl: null },
    { key: 'B', text: 'x = -2 o x = -3', mediaUrl: null },
    { key: 'C', text: 'x = 1 o x = 6', mediaUrl: null },
    { key: 'D', text: 'x = 5 o x = 6', mediaUrl: null },
    { key: 'E', text: 'No tiene solución real', mediaUrl: null },
  ],
  expectedTimeMs: 60_000,
  hintLadder: ['¿Qué dos números suman 5?', '¿Y multiplican 6?', 'Factoriza (x-2)(x-3)'],
  correctOption: 'A',
  rationale: 'Factorizando: (x-2)(x-3) = 0, por tanto x = 2 o x = 3.',
  distractorNotes: { B: 'Invirtió los signos de las raíces' },
};

describe('toSafeItem', () => {
  it('strips every field that could reveal the answer', () => {
    const safe = toSafeItem(fullItem);
    const keys = Object.keys(safe);

    expect(keys).not.toContain('correctOption');
    expect(keys).not.toContain('rationale');
    expect(keys).not.toContain('distractorNotes');
    expect(keys).not.toContain('hintLadder');
  });

  it('preserves everything the learner legitimately needs', () => {
    const safe = toSafeItem(fullItem);
    expect(safe.id).toBe(fullItem.id);
    expect(safe.stem).toBe(fullItem.stem);
    expect(safe.options).toHaveLength(5);
    expect(safe.expectedTimeMs).toBe(60_000);
  });

  it('reports hint availability without exposing hint text', () => {
    const safe = toSafeItem(fullItem);
    expect(safe.hintsAvailable).toBe(3);
    expect(JSON.stringify(safe)).not.toContain('Factoriza');
  });

  it('does not leak correctness through the option objects', () => {
    const safe = toSafeItem(fullItem);
    for (const option of safe.options) {
      expect(Object.keys(option).sort()).toEqual(['key', 'mediaUrl', 'text']);
    }
  });

  it('produces a payload with no trace of the answer anywhere in it', () => {
    const serialised = JSON.stringify(toSafeItem(fullItem));
    expect(serialised).not.toContain('correctOption');
    expect(serialised).not.toContain('Factorizando');
    expect(serialised).not.toContain('Invirtió');
  });

  it('produces a payload that satisfies the strict wire schema', () => {
    const safe = toSafeItem(fullItem);
    // The brand is a symbol, so it does not survive JSON and does not trip .strict().
    const wire = JSON.parse(JSON.stringify(safe));
    expect(() => safeItemSchema.parse(wire)).not.toThrow();
  });
});

describe('safeItemSchema', () => {
  it('rejects a payload carrying an answer key, even a well-formed one', () => {
    const wire = { ...JSON.parse(JSON.stringify(toSafeItem(fullItem))), correctOption: 'A' };
    expect(() => safeItemSchema.parse(wire)).toThrow();
  });

  it('rejects a payload carrying a rationale', () => {
    const wire = { ...JSON.parse(JSON.stringify(toSafeItem(fullItem))), rationale: 'because' };
    expect(() => safeItemSchema.parse(wire)).toThrow();
  });
});

describe('assertNoAnswerLeak', () => {
  it('passes a clean payload', () => {
    expect(() => assertNoAnswerLeak({ items: [toSafeItem(fullItem)] })).not.toThrow();
  });

  it('catches a leak at the top level', () => {
    expect(() => assertNoAnswerLeak({ correctOption: 'A' })).toThrow(AnswerLeakError);
  });

  it('catches a leak nested deep inside a response', () => {
    const payload = { data: { session: { items: [{ id: 'x', rationale: 'oops' }] } } };
    expect(() => assertNoAnswerLeak(payload)).toThrow(AnswerLeakError);
  });

  it('catches snake_case leaks from raw SQL, the most likely real-world path', () => {
    expect(() => assertNoAnswerLeak({ rows: [{ correct_option: 'B' }] })).toThrow(AnswerLeakError);
    expect(() => assertNoAnswerLeak({ rows: [{ hint_ladder: [] }] })).toThrow(AnswerLeakError);
    expect(() => assertNoAnswerLeak({ rows: [{ distractor_notes: {} }] })).toThrow(AnswerLeakError);
  });

  it('reports the exact path so the leak can be found immediately', () => {
    try {
      assertNoAnswerLeak({ a: { b: [{ correctOption: 'C' }] } });
      expect.unreachable('should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(AnswerLeakError);
      expect((error as AnswerLeakError).path).toBe('$.a.b[0].correctOption');
    }
  });

  it('handles primitives, null and empty structures without throwing', () => {
    expect(() => assertNoAnswerLeak(null)).not.toThrow();
    expect(() => assertNoAnswerLeak(42)).not.toThrow();
    expect(() => assertNoAnswerLeak('text')).not.toThrow();
    expect(() => assertNoAnswerLeak([])).not.toThrow();
    expect(() => assertNoAnswerLeak({})).not.toThrow();
  });

  it('fails loudly rather than silently stripping', () => {
    // A silent strip hides the bug somewhere nobody is watching.
    const payload = { correctOption: 'A' };
    expect(() => assertNoAnswerLeak(payload)).toThrow();
    expect(payload.correctOption).toBe('A');
  });
});
