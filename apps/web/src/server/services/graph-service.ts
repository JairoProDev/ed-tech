/**
 * The living graph: reading proposals and deciding on them.
 *
 * The concept graph is the shared substrate of every curriculum on the platform.
 * A single wrong edge does not affect one course — it propagates into thousands
 * of learners' paths simultaneously, gating people out of material they were
 * ready for or letting them into material they were not. That blast radius is
 * why this service is so conservative about what may change without a human.
 *
 * The split:
 *
 *   · STRENGTH adjustments (strengthen_edge, weaken_edge) may apply
 *     automatically. They are bounded — no single run moves an edge more than a
 *     quarter of the way to its proposed value — and fully reversible.
 *
 *   · STRUCTURAL changes (add, remove, split, merge) always require a named
 *     human. They change what learners are allowed to reach, and a mistake there
 *     is not absorbed silently; it shows up as a learner stuck behind a gate
 *     nobody intended.
 *
 * The database enforces this too, via a CHECK constraint that forbids
 * `auto_applied` on structural kinds. Every automated edit is logged with its
 * evidence and is reversible, because without that log there would be no way to
 * find out what changed or to put it back.
 */

import { MAX_STRENGTH_STEP } from '@diveredu/domain/graph-evolution';
import type { UUID } from '@diveredu/domain';
import { sql, type Db } from '@diveredu/db';
import { ServiceError, ApiError } from '../http.js';
import { invalidateCurriculumCache } from './curriculum-service.js';

export class GraphError extends ServiceError {}

/** Roles permitted to decide on a proposal. */
const CURATOR_ROLES = new Set(['curator', 'staff']);

export interface ProposalRow {
  readonly id: UUID;
  readonly kind: string;
  readonly fromConcept: UUID | null;
  readonly fromConceptName: string | null;
  readonly toConcept: UUID | null;
  readonly toConceptName: string | null;
  readonly currentStrength: number | null;
  readonly proposedStrength: number | null;
  readonly evidence: number;
  readonly sampleSize: number;
  readonly confidence: number;
  readonly rationale: string;
  readonly status: string;
  readonly createdAt: Date;
  readonly decidedAt: Date | null;
}

export async function listProposals(
  db: Db,
  params: { status: string | null; limit: number; offset: number },
): Promise<{ proposals: ProposalRow[]; total: number; autoAppliedCount: number }> {
  let query = db
    .selectFrom('graph_proposals')
    .leftJoin('concepts as from_c', 'from_c.id', 'graph_proposals.from_concept')
    .leftJoin('concepts as to_c', 'to_c.id', 'graph_proposals.to_concept')
    .select([
      'graph_proposals.id',
      'graph_proposals.kind',
      'graph_proposals.from_concept',
      'from_c.name as from_concept_name',
      'graph_proposals.to_concept',
      'to_c.name as to_concept_name',
      'graph_proposals.current_strength',
      'graph_proposals.proposed_strength',
      'graph_proposals.evidence',
      'graph_proposals.sample_size',
      'graph_proposals.confidence',
      'graph_proposals.rationale',
      'graph_proposals.status',
      'graph_proposals.created_at',
      'graph_proposals.decided_at',
    ]);

  if (params.status) {
    query = query.where('graph_proposals.status', '=', params.status as never);
  }

  const rows = await query
    // Highest-evidence first. A reviewer working through this queue should meet
    // the well-supported proposals while they are still paying attention.
    .orderBy('graph_proposals.confidence', 'desc')
    .orderBy('graph_proposals.created_at', 'desc')
    .limit(params.limit)
    .offset(params.offset)
    .execute();

  const counts = await db
    .selectFrom('graph_proposals')
    .select([
      sql<number>`count(*)`.as('total'),
      sql<number>`count(*) FILTER (WHERE status = 'auto_applied')`.as('auto_applied'),
    ])
    .executeTakeFirst();

  return {
    proposals: rows.map((row) => ({
      id: row.id,
      kind: row.kind,
      fromConcept: row.from_concept,
      fromConceptName: row.from_concept_name,
      toConcept: row.to_concept,
      toConceptName: row.to_concept_name,
      currentStrength: row.current_strength,
      proposedStrength: row.proposed_strength,
      evidence: row.evidence,
      sampleSize: row.sample_size,
      confidence: row.confidence,
      rationale: row.rationale,
      status: row.status,
      createdAt: row.created_at,
      decidedAt: row.decided_at,
    })),
    total: Number(counts?.total ?? 0),
    autoAppliedCount: Number(counts?.auto_applied ?? 0),
  };
}

export interface AppliedEdge {
  readonly fromConcept: UUID;
  readonly toConcept: UUID;
  readonly edgeType: string;
  readonly strengthBefore: number | null;
  readonly strengthAfter: number | null;
}

export interface DecisionResult {
  readonly proposalId: UUID;
  readonly status: string;
  readonly applied: readonly AppliedEdge[];
}

export async function decideProposal(
  db: Db,
  params: {
    userId: UUID;
    proposalId: UUID;
    decision: 'approve' | 'reject' | 'revert';
    reason: string | null;
    now?: Date;
  },
): Promise<DecisionResult> {
  const now = params.now ?? new Date();

  const actor = await db
    .selectFrom('users')
    .select(['id', 'role'])
    .where('id', '=', params.userId)
    .executeTakeFirst();

  if (!actor) throw ApiError.unauthenticated();
  if (!CURATOR_ROLES.has(actor.role)) {
    throw new GraphError(
      'forbidden',
      'deciding on a graph proposal requires the curator role. The graph is shared by every ' +
        'curriculum on the platform, so a wrong edit reaches everyone at once.',
    );
  }

  const proposal = await db
    .selectFrom('graph_proposals')
    .selectAll()
    .where('id', '=', params.proposalId)
    .executeTakeFirst();

  if (!proposal) throw new GraphError('not_found', 'proposal not found');

  if (params.decision === 'revert') {
    if (proposal.status !== 'auto_applied' && proposal.status !== 'approved') {
      throw new GraphError(
        'conflict',
        `cannot revert a proposal in status '${proposal.status}'; only an applied proposal has ` +
          'anything to undo',
      );
    }
    if (params.reason === null) {
      throw new GraphError(
        'validation_failed',
        'a revert needs a reason. This row is the only record of why the graph changed back.',
      );
    }
  } else if (proposal.status !== 'proposed') {
    throw new GraphError(
      'conflict',
      `proposal is already '${proposal.status}' and cannot be decided again`,
    );
  }

  if (params.decision === 'reject') {
    await db
      .updateTable('graph_proposals')
      .set({ status: 'rejected', decided_by: params.userId, decided_at: now })
      .where('id', '=', params.proposalId)
      .execute();

    // A rejected proposal leaves no trace beyond its own audit row. Nothing to
    // apply, and returning an empty list rather than omitting the field keeps
    // the caller from having to distinguish "no changes" from "field absent".
    return { proposalId: params.proposalId, status: 'rejected', applied: [] };
  }

  const applied: AppliedEdge[] = [];

  await db.transaction().execute(async (trx) => {
    if (params.decision === 'revert') {
      const reverted = await revertProposal(trx as unknown as Db, proposal);
      applied.push(...reverted);

      await trx
        .updateTable('graph_proposals')
        .set({
          status: 'reverted',
          reverted_at: now,
          revert_reason: params.reason,
          decided_by: params.userId,
          decided_at: now,
        })
        .where('id', '=', params.proposalId)
        .execute();
      return;
    }

    const change = await applyProposal(trx as unknown as Db, proposal);
    applied.push(...change);

    await trx
      .updateTable('graph_proposals')
      .set({ status: 'approved', decided_by: params.userId, decided_at: now })
      .where('id', '=', params.proposalId)
      .execute();
  });

  // The program context caches the graph for five minutes. An approved edit that
  // takes five minutes to appear looks to a curator like the approval silently
  // failed, and the reflex is to click again.
  invalidateCurriculumCache();

  return {
    proposalId: params.proposalId,
    status: params.decision === 'revert' ? 'reverted' : 'approved',
    applied,
  };
}

type ProposalRecord = {
  kind: string;
  from_concept: string | null;
  to_concept: string | null;
  current_strength: number | null;
  proposed_strength: number | null;
};

async function applyProposal(db: Db, proposal: ProposalRecord): Promise<AppliedEdge[]> {
  const from = proposal.from_concept;
  const to = proposal.to_concept;

  if (!from || !to) {
    throw new GraphError(
      'validation_failed',
      `proposal kind '${proposal.kind}' names no edge to apply. Concept splits and merges are ` +
        'executed by the curriculum import, not here — this endpoint records the decision.',
    );
  }

  switch (proposal.kind) {
    case 'strengthen_edge':
    case 'weaken_edge': {
      const existing = await db
        .selectFrom('concept_edges')
        .select(['strength', 'edge_type'])
        .where('from_concept', '=', from)
        .where('to_concept', '=', to)
        .executeTakeFirst();

      if (!existing) {
        throw new GraphError('not_found', 'the edge this proposal adjusts no longer exists');
      }

      const target = proposal.proposed_strength ?? existing.strength;

      // Move at most MAX_STRENGTH_STEP of the way, even on manual approval. A
      // curator approving a proposal is endorsing its DIRECTION; the size of a
      // single step is a property of how much we trust one batch of evidence,
      // and no amount of human confidence makes one batch more informative.
      const capped =
        existing.strength + clampMagnitude(target - existing.strength, MAX_STRENGTH_STEP);
      const next = Math.min(Math.max(capped, 0), 1);

      await db
        .updateTable('concept_edges')
        .set({ strength: next, learned_at: new Date() })
        .where('from_concept', '=', from)
        .where('to_concept', '=', to)
        .execute();

      return [
        {
          fromConcept: from,
          toConcept: to,
          edgeType: existing.edge_type,
          strengthBefore: existing.strength,
          strengthAfter: next,
        },
      ];
    }

    case 'add_edge': {
      const cycles = await wouldCreateCycle(db, from, to);
      if (cycles) {
        throw new GraphError(
          'conflict',
          'adding this prerequisite would create a cycle, which makes both concepts permanently ' +
            'unreachable — each would be waiting for the other',
        );
      }

      await db
        .insertInto('concept_edges')
        .values({
          from_concept: from,
          to_concept: to,
          edge_type: 'prerequisite',
          strength: proposal.proposed_strength ?? 0.5,
          learned_at: new Date(),
        })
        .onConflict((oc) => oc.doNothing())
        .execute();

      return [
        {
          fromConcept: from,
          toConcept: to,
          edgeType: 'prerequisite',
          strengthBefore: null,
          strengthAfter: proposal.proposed_strength ?? 0.5,
        },
      ];
    }

    case 'remove_edge': {
      const existing = await db
        .selectFrom('concept_edges')
        .select(['strength', 'edge_type'])
        .where('from_concept', '=', from)
        .where('to_concept', '=', to)
        .executeTakeFirst();

      if (!existing) return [];

      await db
        .deleteFrom('concept_edges')
        .where('from_concept', '=', from)
        .where('to_concept', '=', to)
        .execute();

      return [
        {
          fromConcept: from,
          toConcept: to,
          edgeType: existing.edge_type,
          strengthBefore: existing.strength,
          strengthAfter: null,
        },
      ];
    }

    default:
      throw new GraphError(
        'validation_failed',
        `proposal kind '${proposal.kind}' is recorded for review but is executed by the ` +
          'curriculum import, which rewrites concept membership atomically. Approving it here ' +
          'marks the decision; the import applies it.',
      );
  }
}

/**
 * Undo an applied proposal.
 *
 * `current_strength` is the value the edge had when the proposal was written, so
 * a revert restores it exactly. Note what this does NOT do: it does not
 * re-derive the old value from evidence. A revert is a statement that the change
 * was wrong, and re-deriving would likely reproduce the same wrong answer.
 */
async function revertProposal(db: Db, proposal: ProposalRecord): Promise<AppliedEdge[]> {
  const from = proposal.from_concept;
  const to = proposal.to_concept;
  if (!from || !to) return [];

  switch (proposal.kind) {
    case 'strengthen_edge':
    case 'weaken_edge': {
      if (proposal.current_strength === null) return [];

      const existing = await db
        .selectFrom('concept_edges')
        .select(['strength', 'edge_type'])
        .where('from_concept', '=', from)
        .where('to_concept', '=', to)
        .executeTakeFirst();

      if (!existing) return [];

      await db
        .updateTable('concept_edges')
        .set({ strength: proposal.current_strength, learned_at: new Date() })
        .where('from_concept', '=', from)
        .where('to_concept', '=', to)
        .execute();

      return [
        {
          fromConcept: from,
          toConcept: to,
          edgeType: existing.edge_type,
          strengthBefore: existing.strength,
          strengthAfter: proposal.current_strength,
        },
      ];
    }

    case 'add_edge': {
      await db
        .deleteFrom('concept_edges')
        .where('from_concept', '=', from)
        .where('to_concept', '=', to)
        .execute();
      return [
        {
          fromConcept: from,
          toConcept: to,
          edgeType: 'prerequisite',
          strengthBefore: proposal.proposed_strength,
          strengthAfter: null,
        },
      ];
    }

    case 'remove_edge': {
      await db
        .insertInto('concept_edges')
        .values({
          from_concept: from,
          to_concept: to,
          edge_type: 'prerequisite',
          strength: proposal.current_strength ?? 0.5,
          learned_at: new Date(),
        })
        .onConflict((oc) => oc.doNothing())
        .execute();
      return [
        {
          fromConcept: from,
          toConcept: to,
          edgeType: 'prerequisite',
          strengthBefore: null,
          strengthAfter: proposal.current_strength ?? 0.5,
        },
      ];
    }

    default:
      return [];
  }
}

/**
 * Would adding from → to close a prerequisite cycle?
 *
 * A cycle in the prerequisite graph makes every concept on it permanently
 * unreachable — each waits for the other — and the symptom a learner reports is
 * "the app never gives me anything to do", which is nearly impossible to trace
 * back to a graph edit made weeks earlier by a batch job.
 */
async function wouldCreateCycle(db: Db, from: UUID, to: UUID): Promise<boolean> {
  if (from === to) return true;

  const row = await db
    .selectFrom(
      sql<{ reachable: boolean }>`(
        WITH RECURSIVE reach AS (
          SELECT to_concept AS node FROM concept_edges
            WHERE from_concept = ${to} AND edge_type = 'prerequisite'
          UNION
          SELECT e.to_concept FROM concept_edges e
            JOIN reach r ON e.from_concept = r.node
            WHERE e.edge_type = 'prerequisite'
        )
        SELECT EXISTS (SELECT 1 FROM reach WHERE node = ${from}) AS reachable
      )`.as('t'),
    )
    .select('reachable')
    .executeTakeFirst();

  return row?.reachable === true;
}

function clampMagnitude(delta: number, max: number): number {
  return Math.sign(delta) * Math.min(Math.abs(delta), max);
}
