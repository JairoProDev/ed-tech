-- ═══════════════════════════════════════════════════════════════════════════
-- Diveredu · Migration 0005 · Creation economy, generation provenance,
--                             learner models, and the living graph
--
-- Four capabilities land here:
--
--   1. ANYONE CAN CREATE, IN MANY FORMATS. Not just video and text — worked
--      examples, mnemonics, analogies, counter-examples, simulations, and
--      practice items. The formats that teach are not all long-form.
--
--   2. AI CAN GENERATE ON DEMAND, AND IT IS QUARANTINED. Generated content is
--      an untrusted contribution that must earn publication statistically,
--      exactly like a contribution from an anonymous stranger — with a stricter
--      bar, because a model contributes thousands of items and stakes no
--      reputation on any of them.
--
--   3. THE GRAPH EVOLVES, WITH AN AUDIT TRAIL. Every automated change to the
--      concept graph is recorded with its evidence and is reversible. The graph
--      is shared by every curriculum on the platform, so an unlogged automated
--      edit is an unbounded blast radius.
--
--   4. LEARNER MODELS ARE MEASURED, NOT DECLARED. Note what is absent from
--      `learner_models`: any column for a "learning style". That omission is
--      deliberate and is enforced in code by `assertNotStyleBased`.
-- ═══════════════════════════════════════════════════════════════════════════

BEGIN;

-- ═══════════════════════════════════════════════════════════════════════════
-- BLOCK M · MULTI-FORMAT CONTENT
-- ═══════════════════════════════════════════════════════════════════════════

CREATE TYPE content_kind AS ENUM (
  'video',
  'text',
  'diagram',
  'audio',
  'interactive',
  -- Pedagogically distinct kinds, not presentation variants. A worked example
  -- and an analogy do different jobs and are selected under different
  -- conditions, so they are first-class rather than tags on 'text'.
  'worked_example',
  'analogy',
  'mnemonic',
  'counter_example',
  'simulation',
  'discussion'
);

-- Extends `explanations` with the richer taxonomy. The original table stays as
-- the causal-measurement unit; this describes what a piece of content IS.
ALTER TABLE explanations
  ADD COLUMN content_kind content_kind NOT NULL DEFAULT 'text',
  -- Structured payload whose shape depends on content_kind: worked-example
  -- steps, simulation parameters, mnemonic mappings.
  ADD COLUMN structured_body JSONB,
  -- Element interactivity is INFERRED from graph structure, never authored.
  ADD COLUMN element_interactivity REAL,
  -- Which scaffold rungs this content is suitable for. A worked example is not
  -- interchangeable with an independent problem.
  ADD COLUMN scaffold_levels TEXT[] NOT NULL DEFAULT '{}',
  ADD COLUMN parent_explanation_id UUID REFERENCES explanations(id) ON DELETE SET NULL;

CREATE INDEX explanations_kind_idx ON explanations (concept_id, content_kind, status);

-- Worked examples are steps, not prose. Storing them structurally is what makes
-- backward fading possible: we cannot hide "the last two steps" of a paragraph.
CREATE TABLE worked_example_steps (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  explanation_id  UUID NOT NULL REFERENCES explanations(id) ON DELETE CASCADE,
  step_index      INTEGER NOT NULL,
  statement       TEXT NOT NULL,
  justification   TEXT NOT NULL,
  UNIQUE (explanation_id, step_index),
  CONSTRAINT worked_example_steps_index_non_negative CHECK (step_index >= 0)
);

-- Threaded discussion. Structured education needs the comment section that made
-- video platforms work, but attached to a CONCEPT rather than to a video — so
-- the discussion survives the content that prompted it and accumulates across
-- every explanation of the same idea.
CREATE TABLE discussions (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  concept_id      UUID NOT NULL REFERENCES concepts(id) ON DELETE CASCADE,
  explanation_id  UUID REFERENCES explanations(id) ON DELETE SET NULL,
  item_id         UUID REFERENCES items(id) ON DELETE SET NULL,
  parent_id       UUID REFERENCES discussions(id) ON DELETE CASCADE,
  author_id       UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,

  body            TEXT NOT NULL,
  -- 'question' | 'answer' | 'correction' | 'insight'
  kind            TEXT NOT NULL DEFAULT 'question',

  upvotes         INTEGER NOT NULL DEFAULT 0,
  downvotes       INTEGER NOT NULL DEFAULT 0,
  -- Set when a post measurably helped: readers who saw it subsequently improved.
  helpfulness     REAL,

  status          TEXT NOT NULL DEFAULT 'visible',
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  edited_at       TIMESTAMPTZ,

  CONSTRAINT discussions_kind_valid CHECK (
    kind IN ('question', 'answer', 'correction', 'insight')
  ),
  CONSTRAINT discussions_status_valid CHECK (
    status IN ('visible', 'hidden', 'removed')
  ),
  CONSTRAINT discussions_no_self_parent CHECK (parent_id IS DISTINCT FROM id),
  CONSTRAINT discussions_body_not_empty CHECK (length(trim(body)) > 0)
);

CREATE INDEX discussions_concept_idx ON discussions (concept_id, created_at DESC)
  WHERE status = 'visible';
CREATE INDEX discussions_thread_idx ON discussions (parent_id, created_at)
  WHERE parent_id IS NOT NULL;
CREATE INDEX discussions_author_idx ON discussions (author_id, created_at DESC);

-- ═══════════════════════════════════════════════════════════════════════════
-- BLOCK N · GENERATION PROVENANCE AND QUARANTINE
-- ═══════════════════════════════════════════════════════════════════════════

CREATE TYPE content_provenance AS ENUM (
  'human_authored',
  'official_source',
  'ai_generated',
  'ai_assisted_human_reviewed',
  'ai_generated_validated'
);

CREATE TYPE quarantine_state AS ENUM (
  'quarantined',
  'probationary',
  'validated',
  'rejected'
);

ALTER TABLE items
  ADD COLUMN provenance content_provenance NOT NULL DEFAULT 'human_authored',
  ADD COLUMN quarantine quarantine_state NOT NULL DEFAULT 'validated',
  -- Responses gathered while probationary. These calibrate the ITEM but must
  -- not move any learner's mastery estimate.
  ADD COLUMN probation_responses INTEGER NOT NULL DEFAULT 0,
  -- Model and prompt version, so a systematically faulty generator can be
  -- recalled wholesale rather than item by item.
  ADD COLUMN generator_ref TEXT,
  ADD COLUMN generated_for_user UUID REFERENCES users(id) ON DELETE SET NULL;

ALTER TABLE explanations
  ADD COLUMN provenance content_provenance NOT NULL DEFAULT 'human_authored',
  ADD COLUMN quarantine quarantine_state NOT NULL DEFAULT 'validated',
  ADD COLUMN generator_ref TEXT;

CREATE INDEX items_quarantine_idx ON items (quarantine, probation_responses)
  WHERE quarantine = 'probationary';
CREATE INDEX items_generator_idx ON items (generator_ref) WHERE generator_ref IS NOT NULL;

-- Generated content that has not been validated must never carry evidential
-- weight. Enforced here as well as in the domain, because an item that skipped
-- the domain path would otherwise be indistinguishable from a trusted one.
ALTER TABLE items ADD CONSTRAINT items_generated_must_be_quarantined CHECK (
  provenance <> 'ai_generated' OR quarantine IN ('quarantined', 'probationary', 'rejected')
);

CREATE TABLE generator_registry (
  generator_ref     TEXT PRIMARY KEY,
  model_id          TEXT NOT NULL,
  prompt_version    TEXT NOT NULL,
  items_generated   INTEGER NOT NULL DEFAULT 0,
  items_validated   INTEGER NOT NULL DEFAULT 0,
  items_rejected    INTEGER NOT NULL DEFAULT 0,
  miskey_count      INTEGER NOT NULL DEFAULT 0,
  -- Set when a systematic fault is detected. Blocks further generation and
  -- triggers recall of everything this generator produced.
  suspended_at      TIMESTAMPTZ,
  suspension_reason TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT generator_registry_counts_non_negative CHECK (
    items_generated >= 0 AND items_validated >= 0
    AND items_rejected >= 0 AND miskey_count >= 0
  )
);

-- Every request for a topic we did not have. This is the demand signal that
-- tells us what to build next, and it is valuable independently of whether we
-- generated anything.
CREATE TABLE topic_requests (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  raw_query         TEXT NOT NULL,
  -- 'route_to_existing' | 'generate' | 'decline'
  resolution        TEXT NOT NULL,
  routed_to_concept UUID REFERENCES concepts(id) ON DELETE SET NULL,
  created_concept   UUID REFERENCES concepts(id) ON DELETE SET NULL,
  similarity        REAL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT topic_requests_resolution_valid CHECK (
    resolution IN ('route_to_existing', 'generate', 'decline')
  )
);

CREATE INDEX topic_requests_demand_idx ON topic_requests (created_at DESC);
CREATE INDEX topic_requests_query_trgm_idx ON topic_requests USING gin (raw_query gin_trgm_ops);

-- ═══════════════════════════════════════════════════════════════════════════
-- BLOCK O · LEARNER MODELS
--
-- ⚠️ NOTE WHAT IS ABSENT: there is no `learning_style` column, and there never
-- will be. The meshing hypothesis is a neuromyth; see
-- docs/learning-science/README.md. Every column here is something the learner
-- DID, not something they believe about themselves.
-- ═══════════════════════════════════════════════════════════════════════════

CREATE TABLE learner_models (
  user_id                    UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,

  -- Measured pace and endurance.
  seconds_per_item           REAL NOT NULL DEFAULT 45,
  sustainable_session_items  INTEGER NOT NULL DEFAULT 20,
  productive_hours_utc       INTEGER[] NOT NULL DEFAULT '{}',

  -- Metacognition.
  calibration_bias           REAL NOT NULL DEFAULT 0,
  calibration_resolution     REAL,
  self_direction_trust       REAL NOT NULL DEFAULT 0.5,

  -- Learning rate relative to the population.
  learning_rate              REAL NOT NULL DEFAULT 1,

  -- Consecutive failures at which this learner historically disengages.
  frustration_tolerance      INTEGER NOT NULL DEFAULT 4,

  -- Self-determination needs, computed from behaviour.
  need_autonomy              REAL,
  need_competence            REAL,
  need_relatedness           REAL,

  observation_count          INTEGER NOT NULL DEFAULT 0,
  updated_at                 TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT learner_models_trust_range CHECK (
    self_direction_trust >= 0 AND self_direction_trust <= 1
  ),
  CONSTRAINT learner_models_pace_sane CHECK (seconds_per_item BETWEEN 1 AND 3600),
  CONSTRAINT learner_models_frustration_sane CHECK (frustration_tolerance BETWEEN 1 AND 50)
);

-- Format choices, recorded to support autonomy. Deliberately NOT used to claim
-- that honouring a preference improves outcomes — only that offering the choice
-- supports the need for autonomy, which is a smaller and defensible claim.
CREATE TABLE learner_format_evidence (
  user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  content_kind    content_kind NOT NULL,
  times_offered   INTEGER NOT NULL DEFAULT 0,
  times_chosen    INTEGER NOT NULL DEFAULT 0,
  -- OBSERVATIONAL and confounded by self-selection. Used only to break ties
  -- that the randomised estimate could not.
  observed_gain   REAL,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, content_kind),
  CONSTRAINT learner_format_evidence_counts CHECK (
    times_offered >= 0 AND times_chosen >= 0 AND times_chosen <= times_offered
  )
);

-- ═══════════════════════════════════════════════════════════════════════════
-- BLOCK P · THE LIVING GRAPH
-- ═══════════════════════════════════════════════════════════════════════════

CREATE TYPE graph_proposal_kind AS ENUM (
  'strengthen_edge', 'weaken_edge', 'add_edge', 'remove_edge',
  'split_concept', 'merge_concepts'
);

CREATE TYPE graph_proposal_status AS ENUM (
  'proposed', 'auto_applied', 'approved', 'rejected', 'reverted'
);

/*
 * Every automated change to the concept graph, with its evidence.
 *
 * Append-only and reversible. The graph is the shared substrate of every
 * curriculum on the platform: a bad automated edit propagates into thousands of
 * learners' paths simultaneously, and without this log there would be no way to
 * find out what changed or to put it back.
 */
CREATE TABLE graph_proposals (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  kind              graph_proposal_kind NOT NULL,
  from_concept      UUID REFERENCES concepts(id) ON DELETE CASCADE,
  to_concept        UUID REFERENCES concepts(id) ON DELETE CASCADE,

  current_strength  REAL,
  proposed_strength REAL,

  -- The statistic backing the proposal, and how much data is behind it.
  evidence          REAL NOT NULL,
  sample_size       INTEGER NOT NULL,
  confidence        REAL NOT NULL,
  rationale         TEXT NOT NULL,

  status            graph_proposal_status NOT NULL DEFAULT 'proposed',
  decided_by        UUID REFERENCES users(id) ON DELETE SET NULL,
  decided_at        TIMESTAMPTZ,
  -- Set when a previously applied proposal is rolled back.
  reverted_at       TIMESTAMPTZ,
  revert_reason     TEXT,

  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT graph_proposals_confidence_range CHECK (confidence >= 0 AND confidence <= 1),
  CONSTRAINT graph_proposals_sample_positive CHECK (sample_size > 0),
  -- Structural changes always require a named human. Only strength adjustments
  -- may apply automatically, because they are bounded and reversible.
  CONSTRAINT graph_proposals_structural_needs_human CHECK (
    kind IN ('strengthen_edge', 'weaken_edge')
    OR status <> 'auto_applied'
  )
);

CREATE INDEX graph_proposals_pending_idx ON graph_proposals (created_at DESC)
  WHERE status = 'proposed';
CREATE INDEX graph_proposals_edge_idx ON graph_proposals (from_concept, to_concept, created_at DESC);

CREATE TRIGGER graph_proposals_no_delete
  BEFORE DELETE ON graph_proposals
  FOR EACH STATEMENT EXECUTE FUNCTION reject_ledger_mutation();

-- ═══════════════════════════════════════════════════════════════════════════
-- BLOCK Q · ENGAGEMENT
--
-- Separate from the evidence ledger by design. Engagement events are numerous,
-- lower value, and safe to expire — mixing them into `responses` would bloat
-- the table everything else is derived from.
-- ═══════════════════════════════════════════════════════════════════════════

CREATE TABLE engagement_events (
  id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_id   UUID REFERENCES sessions(id) ON DELETE SET NULL,
  kind         TEXT NOT NULL,
  concept_id   UUID REFERENCES concepts(id) ON DELETE SET NULL,
  metadata     JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT engagement_events_kind_valid CHECK (
    kind IN (
      'session_started', 'session_abandoned', 'choice_offered', 'choice_made',
      'hint_requested', 'explanation_switched', 'elaboration_answered',
      'flow_intervention', 'scaffold_adjusted', 'streak_extended', 'streak_broken'
    )
  )
);

CREATE INDEX engagement_events_user_idx ON engagement_events (user_id, created_at DESC);
CREATE INDEX engagement_events_kind_idx ON engagement_events (kind, created_at DESC);

-- Streak state, kept out of `users` because it changes on a different cadence
-- and carries its own grace-day accounting.
CREATE TABLE learner_streaks (
  user_id               UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  current_days          INTEGER NOT NULL DEFAULT 0,
  best_days             INTEGER NOT NULL DEFAULT 0,
  -- Accrue automatically. Never purchasable: monetising the anxiety the streak
  -- creates is the part that makes it a dark pattern.
  grace_days_available  INTEGER NOT NULL DEFAULT 0,
  last_qualifying_date  DATE,
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT learner_streaks_non_negative CHECK (
    current_days >= 0 AND best_days >= 0 AND grace_days_available >= 0
  ),
  CONSTRAINT learner_streaks_current_within_best CHECK (current_days <= best_days),
  CONSTRAINT learner_streaks_grace_capped CHECK (grace_days_available <= 3)
);

COMMIT;
