import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadCurriculumDirectory, deliverabilityByPhase } from './compiler.js';
import { programSchema } from './schema.js';

async function withCurricula(
  files: Record<string, string>,
): Promise<Awaited<ReturnType<typeof loadCurriculumDirectory>>> {
  const dir = await mkdtemp(join(tmpdir(), 'curricula-'));
  for (const [name, content] of Object.entries(files)) {
    await writeFile(join(dir, name), content, 'utf8');
  }
  return loadCurriculumDirectory(dir);
}

const MINIMAL = `
version: 1
institution:
  slug: test-uni
  name: Test University
  kind: university
  country: PE
conceptGraph:
  - slug: basics
    name: Basics
    domain: matematica
  - slug: advanced
    name: Advanced
    domain: matematica
    prerequisites: [basics]
programs:
  - slug: prog-a
    name: Program A
    kind: admission_exam
    objective: exam_peak
    examBlueprint:
      totalItems: 10
      durationMin: 60
      optionsPerItem: 5
      scoring: { correct: 20, wrong: -1.125 }
      sections:
        - subject: matematica
          items: 10
    concepts:
      - { slug: basics, subject: matematica, examFrequency: 5, expectedPoints: 100 }
      - { slug: advanced, subject: matematica, examFrequency: 5, expectedPoints: 100 }
`;

describe('curriculum compiler', () => {
  it('accepts a well-formed curriculum', async () => {
    const result = await withCurricula({ 'a.yaml': MINIMAL });
    expect(result.issues.filter((i) => i.severity === 'error')).toEqual([]);
    expect(result.ok).toBe(true);
    expect(result.conceptIndex.size).toBe(2);
  });

  it('reports malformed YAML rather than crashing', async () => {
    const result = await withCurricula({ 'bad.yaml': 'version: 1\n  bad: [indent' });
    expect(result.ok).toBe(false);
    expect(result.issues[0]!.message).toMatch(/parse failed/i);
  });

  it('rejects an unknown prerequisite slug', async () => {
    const broken = MINIMAL.replace('prerequisites: [basics]', 'prerequisites: [ghost]');
    const result = await withCurricula({ 'a.yaml': broken });
    expect(result.ok).toBe(false);
    expect(result.issues.some((i) => i.message.includes('ghost'))).toBe(true);
  });

  it('rejects a concept defined in two files', async () => {
    const result = await withCurricula({ 'a.yaml': MINIMAL, 'b.yaml': MINIMAL });
    expect(result.ok).toBe(false);
    expect(result.issues.some((i) => i.message.includes('defined in both'))).toBe(true);
  });

  it('resolves concepts referenced across files', async () => {
    const consumer = `
version: 1
institution:
  slug: school
  name: A School
  kind: school
  country: PE
conceptGraph: []
programs:
  - slug: grade-1
    name: Grade 1
    kind: school_grade
    objective: progression
    concepts:
      - { slug: basics, subject: matematica, examFrequency: 3, expectedPoints: 10 }
`;
    const result = await withCurricula({ 'a.yaml': MINIMAL, 'b.yaml': consumer });
    expect(result.issues.filter((i) => i.severity === 'error')).toEqual([]);
  });

  it('detects a prerequisite cycle spanning two files', async () => {
    // Neither file contains a cycle on its own; together they do. This is the
    // failure no single-file check can catch, and it deadlocks the scheduler.
    const fileA = `
version: 1
institution: { slug: a, name: A, kind: university, country: PE }
conceptGraph:
  - { slug: alpha, name: Alpha, domain: m, prerequisites: [omega] }
programs:
  - slug: p
    name: P
    kind: course
    objective: progression
    concepts: [{ slug: alpha, subject: m }]
`;
    const fileB = `
version: 1
institution: { slug: b, name: B, kind: university, country: PE }
conceptGraph:
  - { slug: omega, name: Omega, domain: m, prerequisites: [alpha] }
programs:
  - slug: q
    name: Q
    kind: course
    objective: progression
    concepts: [{ slug: omega, subject: m }]
`;
    const result = await withCurricula({ 'a.yaml': fileA, 'b.yaml': fileB });
    expect(result.ok).toBe(false);
    expect(result.issues.some((i) => i.message.includes('cycle'))).toBe(true);
  });

  it('rejects a degree scheduled with the exam_peak objective', async () => {
    // Scheduling a professional qualification to peak and then decay is the
    // exact failure this platform exists to stop reproducing.
    const degree = `
version: 1
institution: { slug: u, name: U, kind: university, country: PE }
conceptGraph:
  - { slug: c1, name: C1, domain: med }
programs:
  - slug: deg
    name: Degree
    kind: degree
    objective: exam_peak
    units:
      - code: U1
        title: Unit 1
        credits: 6
        year: 1
        outcomes:
          - code: O1
            statement: Explain something important about the subject matter
            deliveryMode: remote_async
            assessment: proctored_required
            rationale: Propositional knowledge assessable by written examination at a distance.
            concepts: [c1]
            notionalHours: 60
`;
    const result = await withCurricula({ 'd.yaml': degree });
    expect(result.ok).toBe(false);
    expect(result.issues.some((i) => i.message.includes("Use 'durable'"))).toBe(true);
  });

  it('rejects a blueprint whose sections do not sum to its total', async () => {
    const broken = MINIMAL.replace('totalItems: 10', 'totalItems: 25');
    const result = await withCurricula({ 'a.yaml': broken });
    expect(result.ok).toBe(false);
    expect(result.issues.some((i) => i.message.includes('sections sum to'))).toBe(true);
  });

  it('rejects an admission exam with no blueprint', async () => {
    const broken = MINIMAL.replace(/    examBlueprint:[\s\S]*?          items: 10\n/, '');
    const result = await withCurricula({ 'a.yaml': broken });
    expect(result.ok).toBe(false);
    expect(result.issues.some((i) => i.message.includes('examBlueprint'))).toBe(true);
  });

  it('rejects a physical procedure classified as remotely deliverable', async () => {
    const bad = `
version: 1
institution: { slug: u, name: U, kind: university, country: PE }
conceptGraph:
  - { slug: c1, name: C1, domain: med }
programs:
  - slug: deg
    name: Degree
    kind: degree
    objective: durable
    units:
      - code: U1
        title: Unit 1
        credits: 6
        year: 1
        outcomes:
          - code: O1
            statement: Suture a surgical wound using an interrupted technique
            deliveryMode: remote_async
            assessment: proctored_required
            rationale: This rationale is long enough to satisfy the minimum length requirement.
            concepts: [c1]
            notionalHours: 60
`;
    const result = await withCurricula({ 'd.yaml': bad });
    expect(result.ok).toBe(false);
    expect(result.issues.some((i) => i.message.includes('suture'))).toBe(true);
  });

  it('warns about an exam subject with no mapped concepts', async () => {
    const gap = MINIMAL.replace(
      'subject: matematica\n          items: 10',
      'subject: fisica\n          items: 10',
    );
    const result = await withCurricula({ 'a.yaml': gap });
    expect(
      result.issues.some((i) => i.severity === 'warning' && i.message.includes('fisica')),
    ).toBe(true);
  });

  it('rejects expected points that exceed what the exam is worth', async () => {
    const inflated = MINIMAL.replace(/expectedPoints: 100/g, 'expectedPoints: 5000');
    const result = await withCurricula({ 'a.yaml': inflated });
    expect(result.ok).toBe(false);
    expect(result.issues.some((i) => i.message.includes('worth at most'))).toBe(true);
  });

  it('warns about an isolated concept, which is usually a slug typo', async () => {
    const orphan = MINIMAL.replace(
      'programs:',
      '  - slug: lonely\n    name: Lonely\n    domain: matematica\nprograms:',
    );
    const result = await withCurricula({ 'a.yaml': orphan });
    expect(result.issues.some((i) => i.message.includes('isolated'))).toBe(true);
  });
});

describe('deliverabilityByPhase', () => {
  it('separates a long professional degree into phases', () => {
    const program = programSchema.parse({
      slug: 'med',
      name: 'Medicine',
      kind: 'degree',
      objective: 'durable',
      units: [
        {
          code: 'Y1',
          title: 'Year 1',
          credits: 10,
          year: 1,
          outcomes: [
            {
              code: 'A',
              statement: 'Explain the theoretical basis of the subject in depth',
              deliveryMode: 'remote_async',
              assessment: 'proctored_required',
              rationale: 'Propositional knowledge fully assessable at a distance under proctoring.',
              concepts: ['x'],
              notionalHours: 100,
            },
          ],
        },
        {
          code: 'Y7',
          title: 'Year 7',
          credits: 20,
          year: 7,
          outcomes: [
            {
              code: 'B',
              statement: 'Assume supervised clinical responsibility on the ward',
              deliveryMode: 'in_person_clinical',
              assessment: 'supervisor_attestation',
              rationale: 'Requires supervised responsibility for real patients in a hospital.',
              concepts: [],
              notionalHours: 900,
            },
          ],
        },
      ],
    });

    const phases = deliverabilityByPhase(program);
    expect(phases.length).toBeGreaterThan(1);

    const preClinical = phases.find((p) => p.years.includes(1));
    const internship = phases.find((p) => p.years.includes(7));

    expect(preClinical?.remoteFraction).toBe(1);
    expect(internship?.remoteFraction).toBe(0);
  });

  it('returns nothing for a program with no credit units', () => {
    const program = programSchema.parse({
      slug: 'exam',
      name: 'Exam',
      kind: 'admission_exam',
      objective: 'exam_peak',
      examBlueprint: {
        totalItems: 5,
        durationMin: 30,
        optionsPerItem: 5,
        scoring: { correct: 20, wrong: -1 },
        sections: [{ subject: 'm', items: 5 }],
      },
    });
    expect(deliverabilityByPhase(program)).toEqual([]);
  });
});
