/**
 * The concept graph.
 *
 * A directed acyclic graph where nodes are the smallest independently assessable
 * units of knowledge and edges are prerequisite relations.
 *
 * Why this is primitive #1: it is what makes "add another university", "add
 * another grade level", "add another degree" a configuration change rather than
 * a content rebuild. A curriculum is a VIEW over this graph, never a copy of it.
 * `quadratic-equations` is authored once and referenced by UNSAAC Group A, by
 * Peruvian 3rd-year secondary algebra, by a medical-school statistics
 * prerequisite module, and by an actuarial certification — with different
 * weights, different neighbours, and different retention objectives, but one
 * shared body of calibrated items and one shared mastery estimate.
 *
 * That sharing is the entire scaling story. It is also why the acyclicity
 * invariant is enforced ruthlessly: a cycle in the prerequisite relation means
 * some learner is told to master A before B and B before A, and the scheduler
 * deadlocks.
 */

import type { ConceptEdge, ConceptNode, UUID } from '../types.js';

export interface ConceptGraphData {
  readonly nodes: readonly ConceptNode[];
  readonly edges: readonly ConceptEdge[];
}

export class CycleError extends Error {
  constructor(readonly cycle: readonly UUID[]) {
    super(`prerequisite cycle detected: ${cycle.join(' -> ')}`);
    this.name = 'CycleError';
  }
}

/**
 * Indexed, immutable view over the concept graph.
 *
 * Built once per request (or cached per curriculum version) and queried many
 * times by the scheduler. All lookups are O(1) or O(degree).
 */
export class ConceptGraph {
  private readonly nodeById: ReadonlyMap<UUID, ConceptNode>;
  private readonly nodeBySlug: ReadonlyMap<string, ConceptNode>;
  /** concept -> concepts that must be mastered first */
  private readonly prerequisitesOf: ReadonlyMap<UUID, readonly ConceptEdge[]>;
  /** concept -> concepts it unlocks */
  private readonly dependentsOf: ReadonlyMap<UUID, readonly ConceptEdge[]>;
  private readonly relatedOf: ReadonlyMap<UUID, readonly ConceptEdge[]>;

  private constructor(data: ConceptGraphData) {
    const nodeById = new Map<UUID, ConceptNode>();
    const nodeBySlug = new Map<string, ConceptNode>();
    for (const n of data.nodes) {
      if (nodeById.has(n.id)) throw new Error(`duplicate concept id: ${n.id}`);
      if (nodeBySlug.has(n.slug)) throw new Error(`duplicate concept slug: ${n.slug}`);
      nodeById.set(n.id, n);
      nodeBySlug.set(n.slug, n);
    }

    const prereq = new Map<UUID, ConceptEdge[]>();
    const deps = new Map<UUID, ConceptEdge[]>();
    const related = new Map<UUID, ConceptEdge[]>();

    for (const e of data.edges) {
      if (!nodeById.has(e.from)) throw new Error(`edge references unknown concept: ${e.from}`);
      if (!nodeById.has(e.to)) throw new Error(`edge references unknown concept: ${e.to}`);
      if (e.from === e.to) throw new Error(`self-edge on concept ${e.from}`);

      if (e.type === 'related') {
        pushInto(related, e.from, e);
        pushInto(related, e.to, { ...e, from: e.to, to: e.from });
        continue;
      }
      // 'prerequisite' and 'refines' both impose ordering: from must precede to.
      pushInto(prereq, e.to, e);
      pushInto(deps, e.from, e);
    }

    this.nodeById = nodeById;
    this.nodeBySlug = nodeBySlug;
    this.prerequisitesOf = prereq;
    this.dependentsOf = deps;
    this.relatedOf = related;
  }

  /** Build and validate. Throws `CycleError` if the prerequisite relation cycles. */
  static build(data: ConceptGraphData): ConceptGraph {
    const graph = new ConceptGraph(data);
    graph.assertAcyclic();
    return graph;
  }

  /**
   * Build WITHOUT the acyclicity check.
   * Only for tooling that needs to inspect a known-broken graph in order to
   * report on it (the curriculum linter does this to show authors the cycle).
   */
  static buildUnchecked(data: ConceptGraphData): ConceptGraph {
    return new ConceptGraph(data);
  }

  get size(): number {
    return this.nodeById.size;
  }

  node(id: UUID): ConceptNode | undefined {
    return this.nodeById.get(id);
  }

  bySlug(slug: string): ConceptNode | undefined {
    return this.nodeBySlug.get(slug);
  }

  nodes(): readonly ConceptNode[] {
    return [...this.nodeById.values()];
  }

  prerequisites(id: UUID): readonly ConceptEdge[] {
    return this.prerequisitesOf.get(id) ?? EMPTY;
  }

  dependents(id: UUID): readonly ConceptEdge[] {
    return this.dependentsOf.get(id) ?? EMPTY;
  }

  related(id: UUID): readonly ConceptEdge[] {
    return this.relatedOf.get(id) ?? EMPTY;
  }

  /** Direct dependent count. Feeds the structural retention adjustment. */
  dependentCount(id: UUID): number {
    return this.dependents(id).length;
  }

  /**
   * Every concept reachable downstream. This is the true blast radius of
   * forgetting a foundational concept, and what the "why am I reviewing this?"
   * explanation in the UI is built from.
   */
  transitiveDependents(id: UUID): ReadonlySet<UUID> {
    return this.traverse(id, (n) => this.dependents(n).map((e) => e.to));
  }

  /** Every concept that must be mastered, transitively, before this one. */
  transitivePrerequisites(id: UUID): ReadonlySet<UUID> {
    return this.traverse(id, (n) => this.prerequisites(n).map((e) => e.from));
  }

  private traverse(start: UUID, expand: (n: UUID) => readonly UUID[]): ReadonlySet<UUID> {
    const seen = new Set<UUID>();
    const stack: UUID[] = [start];
    while (stack.length > 0) {
      const current = stack.pop()!;
      for (const next of expand(current)) {
        if (!seen.has(next)) {
          seen.add(next);
          stack.push(next);
        }
      }
    }
    seen.delete(start);
    return seen;
  }

  /**
   * Kahn's algorithm restricted to a subset, returning a valid teaching order.
   * This is how a curriculum author gets a defensible sequence for free instead
   * of hand-ordering several hundred topics.
   */
  topologicalOrder(subset?: ReadonlySet<UUID>): readonly UUID[] {
    const included = subset ?? new Set(this.nodeById.keys());
    const indegree = new Map<UUID, number>();

    for (const id of included) {
      let deg = 0;
      for (const e of this.prerequisites(id)) if (included.has(e.from)) deg++;
      indegree.set(id, deg);
    }

    // Deterministic tie-break by slug: the same graph always yields the same
    // order, so a curriculum diff shows real changes rather than shuffle noise.
    const ready = [...indegree.entries()]
      .filter(([, d]) => d === 0)
      .map(([id]) => id)
      .sort(this.bySlugOrder);

    const out: UUID[] = [];
    while (ready.length > 0) {
      const id = ready.shift()!;
      out.push(id);
      const unlocked: UUID[] = [];
      for (const e of this.dependents(id)) {
        if (!included.has(e.to)) continue;
        const next = (indegree.get(e.to) ?? 0) - 1;
        indegree.set(e.to, next);
        if (next === 0) unlocked.push(e.to);
      }
      if (unlocked.length > 0) {
        ready.push(...unlocked.sort(this.bySlugOrder));
        ready.sort(this.bySlugOrder);
      }
    }

    if (out.length !== included.size) {
      const remaining = [...included].filter((id) => !out.includes(id));
      throw new CycleError(this.findCycle(remaining) ?? remaining);
    }
    return out;
  }

  private readonly bySlugOrder = (a: UUID, b: UUID): number => {
    const sa = this.nodeById.get(a)?.slug ?? a;
    const sb = this.nodeById.get(b)?.slug ?? b;
    return sa < sb ? -1 : sa > sb ? 1 : 0;
  };

  assertAcyclic(): void {
    const WHITE = 0;
    const GREY = 1;
    const BLACK = 2;
    const colour = new Map<UUID, number>();
    for (const id of this.nodeById.keys()) colour.set(id, WHITE);

    const path: UUID[] = [];
    const visit = (id: UUID): void => {
      colour.set(id, GREY);
      path.push(id);
      for (const e of this.dependents(id)) {
        const c = colour.get(e.to) ?? WHITE;
        if (c === GREY) {
          const start = path.indexOf(e.to);
          throw new CycleError([...path.slice(start === -1 ? 0 : start), e.to]);
        }
        if (c === WHITE) visit(e.to);
      }
      path.pop();
      colour.set(id, BLACK);
    };

    for (const id of this.nodeById.keys()) {
      if (colour.get(id) === WHITE) visit(id);
    }
  }

  private findCycle(candidates: readonly UUID[]): readonly UUID[] | null {
    const inSet = new Set(candidates);
    const visiting = new Set<UUID>();
    const path: UUID[] = [];

    const dfs = (id: UUID): readonly UUID[] | null => {
      if (visiting.has(id)) {
        const start = path.indexOf(id);
        return [...path.slice(start === -1 ? 0 : start), id];
      }
      visiting.add(id);
      path.push(id);
      for (const e of this.dependents(id)) {
        if (!inSet.has(e.to)) continue;
        const found = dfs(e.to);
        if (found) return found;
      }
      path.pop();
      visiting.delete(id);
      return null;
    };

    for (const id of candidates) {
      const found = dfs(id);
      if (found) return found;
    }
    return null;
  }
}

const EMPTY: readonly ConceptEdge[] = Object.freeze([]);

function pushInto<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const existing = map.get(key);
  if (existing) existing.push(value);
  else map.set(key, [value]);
}
