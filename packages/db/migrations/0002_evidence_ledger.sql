-- ═══════════════════════════════════════════════════════════════════════════
-- Diveredu · Migration 0002 · Content and the Evidence Ledger
--
-- THIS FILE CONTAINS THE PRODUCT.
--
-- Everything Diveredu sells is derived from the `responses` table: the
-- credential, the adaptive path, the creator payout, the institutional
-- analytics, the score prediction. If this log is trustworthy, all of it is
-- trustworthy. If this log is corrupt, we have nothing to sell and no way to
-- know that we have nothing to sell.
--
-- So the ledger is append-only, and that is enforced by the database rather than
-- by convention. An ORM bug, a careless migration, a well-meaning support script
-- "fixing" a learner's history — all of them must fail loudly.
-- ═══════════════════════════════════════════════════════════════════════════

BEGIN;

-- ═══════════════════════════════════════════════════════════════════════════
-- BLOCK E · CONTENT
-- ═══════════════════════════════════════════════════════════════════════════

CREATE TYPE content_status AS ENUM (
  'draft', 'in_review', 'published', 'rejected', 'retired'
);

CREATE TYPE item_source AS ENUM (
  'community', 'official_past_exam', 'ai_generated', 'institution'
);

-- Multiple explanations per concept is the entire point, not a redundancy.
-- A learner who does not understand one teacher can choose another, and the
-- randomised arm across them is what makes causal payment possible.
CREATE TABLE explanations (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  concept_id      UUID NOT NULL REFERENCES concepts(id) ON DELETE CASCADE,
  creator_id      UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  format          TEXT NOT NULL,
  title           TEXT NOT NULL,
  body            TEXT,
  media_url       TEXT,
  duration_sec    INTEGER,
  style_tags      TEXT[] NOT NULL DEFAULT '{}',
  language        TEXT NOT NULL DEFAULT 'es',
  status          content_status NOT NULL DEFAULT 'draft',

  impressions     BIGINT NOT NULL DEFAULT 0,
  completions     BIGINT NOT NULL DEFAULT 0,

  -- THE METRIC THAT DEFINES PAY. Computed by the nightly causal job from the
  -- randomised arm only. NULL means "not yet identifiable", which is a
  -- different and far more honest statement than 0.
  value_added     REAL,
  value_added_se  REAL,
  va_sample_size  INTEGER NOT NULL DEFAULT 0,
  va_computed_at  TIMESTAMPTZ,

  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT explanations_format_valid CHECK (format IN ('video', 'text', 'image', 'audio')),
  CONSTRAINT explanations_counts_non_negative CHECK (impressions >= 0 AND completions >= 0),
  CONSTRAINT explanations_completions_bounded CHECK (completions <= impressions),
  -- A value-added estimate without a standard error is unusable: we would have
  -- no way to tell a real effect from noise, and we pay on the conservative bound.
  CONSTRAINT explanations_va_needs_se CHECK (
    (value_added IS NULL AND value_added_se IS NULL)
    OR (value_added IS NOT NULL AND value_added_se IS NOT NULL)
  )
);

CREATE INDEX explanations_concept_ranked_idx
  ON explanations (concept_id, status, value_added DESC NULLS LAST);
CREATE INDEX explanations_creator_idx ON explanations (creator_id, status);

-- The unit of evidence.
CREATE TABLE items (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  concept_id        UUID NOT NULL REFERENCES concepts(id) ON DELETE RESTRICT,
  author_id         UUID REFERENCES users(id) ON DELETE SET NULL,
  source            item_source NOT NULL DEFAULT 'community',
  source_ref        TEXT,

  stem              TEXT NOT NULL,
  stem_media_url    TEXT,
  options           JSONB NOT NULL,

  -- ⚠️ NEVER leaves the database toward a client before the learner answers.
  -- Enforced in code by the SafeItem type, whose only constructor structurally
  -- discards these columns, plus a runtime scan at the serialisation boundary.
  correct_option    CHAR(1) NOT NULL,
  rationale         TEXT,
  distractor_notes  JSONB,
  hint_ladder       JSONB NOT NULL DEFAULT '[]'::jsonb,

  -- LEARNED psychometric parameters. NULL until there is data. Never authored.
  irt_a             REAL,
  irt_b             REAL,
  irt_c             REAL,
  irt_calibrated_n  INTEGER NOT NULL DEFAULT 0,
  irt_updated_at    TIMESTAMPTZ,

  -- Online Elo difficulty, moving from the very first response.
  elo_b             REAL NOT NULL DEFAULT 0,

  -- Classical statistics for automated quality control.
  p_value           REAL,
  point_biserial    REAL,
  mean_time_ms      INTEGER,
  exposure_count    BIGINT NOT NULL DEFAULT 0,

  status            content_status NOT NULL DEFAULT 'in_review',
  retired_reason    TEXT,
  embedding         VECTOR(1536),

  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT items_correct_option_format CHECK (correct_option ~ '^[A-Z]$'),
  CONSTRAINT items_options_is_array CHECK (jsonb_typeof(options) = 'array'),
  CONSTRAINT items_options_min_two CHECK (jsonb_array_length(options) >= 2),
  CONSTRAINT items_hint_ladder_is_array CHECK (jsonb_typeof(hint_ladder) = 'array'),
  CONSTRAINT items_calibrated_n_non_negative CHECK (irt_calibrated_n >= 0),
  CONSTRAINT items_exposure_non_negative CHECK (exposure_count >= 0),
  CONSTRAINT items_irt_c_range CHECK (irt_c IS NULL OR (irt_c >= 0 AND irt_c < 1)),
  CONSTRAINT items_p_value_range CHECK (p_value IS NULL OR (p_value >= 0 AND p_value <= 1))
);

CREATE INDEX items_concept_status_idx ON items (concept_id, status);
CREATE INDEX items_selection_idx ON items (status, irt_b) WHERE status = 'published';
CREATE INDEX items_embedding_idx ON items
  USING ivfflat (embedding vector_cosine_ops) WITH (lists = 200);
CREATE INDEX items_stem_trgm_idx ON items USING gin (stem gin_trgm_ops);

-- The answer key must be verifiable against the option set. An item whose
-- correct_option names an option that does not exist is unanswerable, and would
-- silently mark every learner wrong forever.
CREATE OR REPLACE FUNCTION assert_correct_option_exists() RETURNS TRIGGER AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements(NEW.options) AS opt
    WHERE opt->>'key' = NEW.correct_option
  ) THEN
    RAISE EXCEPTION
      'item %: correct_option ''%'' does not match any option key',
      COALESCE(NEW.id::text, '(new)'), NEW.correct_option
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER items_correct_option_exists
  BEFORE INSERT OR UPDATE OF options, correct_option ON items
  FOR EACH ROW EXECUTE FUNCTION assert_correct_option_exists();

-- ═══════════════════════════════════════════════════════════════════════════
-- BLOCK F · THE EVIDENCE LEDGER
-- ═══════════════════════════════════════════════════════════════════════════

CREATE TYPE integrity_tier AS ENUM ('practice', 'verified', 'proctored', 'in_person');

CREATE TYPE session_kind AS ENUM ('practice', 'review', 'mock_exam', 'assessment');

CREATE TABLE sessions (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  goal_id          UUID REFERENCES learning_goals(id) ON DELETE SET NULL,
  kind             session_kind NOT NULL,

  -- Set at creation and never revised. Retroactively upgrading the trust level
  -- of past evidence is the single easiest way to launder a fraudulent record,
  -- so the column is immutable by trigger below.
  tier             integrity_tier NOT NULL DEFAULT 'practice',

  device_fp        TEXT,
  ip_hash          TEXT,
  user_agent       TEXT,

  started_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at         TIMESTAMPTZ,

  integrity_score  REAL,
  integrity_flags  JSONB,
  integrity_band   TEXT,

  CONSTRAINT sessions_integrity_range CHECK (
    integrity_score IS NULL OR (integrity_score >= 0 AND integrity_score <= 1)
  ),
  CONSTRAINT sessions_ended_after_started CHECK (ended_at IS NULL OR ended_at >= started_at)
);

CREATE INDEX sessions_user_idx ON sessions (user_id, started_at DESC);
CREATE INDEX sessions_open_idx ON sessions (user_id) WHERE ended_at IS NULL;
CREATE INDEX sessions_tier_idx ON sessions (tier, started_at DESC);

-- ───────────────────────────────────────────────────────────────────────────
-- responses — THE MOST IMPORTANT TABLE IN THE SYSTEM
--
-- Append-only. Partitioned by month from day one, because retrofitting
-- partitioning onto a live multi-billion-row table means either extended
-- downtime or a dual-write migration measured in weeks.
-- ───────────────────────────────────────────────────────────────────────────

CREATE TABLE responses (
  id              UUID NOT NULL DEFAULT gen_random_uuid(),
  session_id      UUID NOT NULL,
  user_id         UUID NOT NULL,
  item_id         UUID NOT NULL,
  concept_id      UUID NOT NULL,

  chosen_option   CHAR(1),
  is_correct      BOOLEAN NOT NULL,
  time_ms         INTEGER NOT NULL,
  confidence      SMALLINT,
  hints_used      SMALLINT NOT NULL DEFAULT 0,

  -- Causal attribution. Without `assignment_arm` recorded at response time there
  -- is no way to reconstruct which observations were randomised, and therefore
  -- no defensible creator payment.
  explanation_id  UUID,
  assignment_arm  TEXT NOT NULL DEFAULT 'none',

  tier            integrity_tier NOT NULL,

  -- Snapshot of the learner's state BEFORE answering. Indispensable: without it
  -- we cannot compute a causal effect after the fact, because the state has
  -- already moved on. Storing it costs bytes; not storing it costs the moat.
  prior_mastery   REAL,
  theta_before    REAL,

  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),

  PRIMARY KEY (id, created_at),
  CONSTRAINT responses_time_non_negative CHECK (time_ms >= 0),
  CONSTRAINT responses_hints_non_negative CHECK (hints_used >= 0),
  CONSTRAINT responses_confidence_range CHECK (confidence IS NULL OR confidence BETWEEN 1 AND 5),
  CONSTRAINT responses_arm_valid CHECK (assignment_arm IN ('random', 'chosen', 'none')),
  CONSTRAINT responses_chosen_option_format CHECK (
    chosen_option IS NULL OR chosen_option ~ '^[A-Z]$'
  )
) PARTITION BY RANGE (created_at);

-- Foreign keys are declared on the parent and inherited by every partition.
ALTER TABLE responses ADD CONSTRAINT responses_session_fk
  FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE RESTRICT;
ALTER TABLE responses ADD CONSTRAINT responses_user_fk
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE responses ADD CONSTRAINT responses_item_fk
  FOREIGN KEY (item_id) REFERENCES items(id) ON DELETE RESTRICT;
ALTER TABLE responses ADD CONSTRAINT responses_concept_fk
  FOREIGN KEY (concept_id) REFERENCES concepts(id) ON DELETE RESTRICT;
ALTER TABLE responses ADD CONSTRAINT responses_explanation_fk
  FOREIGN KEY (explanation_id) REFERENCES explanations(id) ON DELETE SET NULL;

CREATE INDEX responses_user_concept_idx ON responses (user_id, concept_id, created_at DESC);
CREATE INDEX responses_item_idx ON responses (item_id, created_at DESC);
CREATE INDEX responses_session_idx ON responses (session_id);
CREATE INDEX responses_causal_idx ON responses (explanation_id, assignment_arm, created_at DESC)
  WHERE explanation_id IS NOT NULL;

-- ───────────────────────────────────────────────────────────────────────────
-- APPEND-ONLY ENFORCEMENT
--
-- Architectural rule #2. Corrections are new rows that supersede old ones;
-- history is never rewritten. This is what makes the ledger auditable, what
-- makes a creator payout disputable and re-derivable, and what stops a support
-- engineer from destroying the evidence behind a credential with one UPDATE.
-- ───────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION reject_ledger_mutation() RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION
    'the evidence ledger is append-only: % on %.% is not permitted. '
    'Corrections must be recorded as new superseding rows.',
    TG_OP, TG_TABLE_SCHEMA, TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation',
          HINT = 'Insert a correcting row referencing the original instead.';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER responses_no_update
  BEFORE UPDATE ON responses
  FOR EACH STATEMENT EXECUTE FUNCTION reject_ledger_mutation();

CREATE TRIGGER responses_no_delete
  BEFORE DELETE ON responses
  FOR EACH STATEMENT EXECUTE FUNCTION reject_ledger_mutation();

-- A session's trust tier must never be revised after the fact.
CREATE OR REPLACE FUNCTION reject_tier_change() RETURNS TRIGGER AS $$
BEGIN
  IF NEW.tier IS DISTINCT FROM OLD.tier THEN
    RAISE EXCEPTION
      'session %: integrity tier cannot be changed after creation (% -> %)',
      OLD.id, OLD.tier, NEW.tier
      USING ERRCODE = 'restrict_violation',
            HINT = 'Run a new session at the desired tier rather than relabelling this one.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER sessions_tier_immutable
  BEFORE UPDATE ON sessions
  FOR EACH ROW EXECUTE FUNCTION reject_tier_change();

-- ───────────────────────────────────────────────────────────────────────────
-- PARTITION MANAGEMENT
--
-- Called by a scheduled job. Creates partitions ahead of time; a missing
-- partition means every write fails, so we always run several months ahead.
-- ───────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION ensure_response_partitions(months_ahead INTEGER DEFAULT 3)
RETURNS TABLE (partition_name TEXT, created BOOLEAN) AS $$
DECLARE
  start_month DATE := date_trunc('month', CURRENT_DATE)::date;
  target      DATE;
  next_month  DATE;
  pname       TEXT;
  i           INTEGER;
BEGIN
  IF months_ahead < 0 THEN
    RAISE EXCEPTION 'months_ahead must be non-negative';
  END IF;

  FOR i IN 0..months_ahead LOOP
    target     := (start_month + (i || ' months')::interval)::date;
    next_month := (target + interval '1 month')::date;
    pname      := 'responses_' || to_char(target, 'YYYY_MM');

    IF EXISTS (
      SELECT 1 FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE c.relname = pname AND n.nspname = current_schema()
    ) THEN
      partition_name := pname; created := FALSE; RETURN NEXT;
    ELSE
      EXECUTE format(
        'CREATE TABLE %I PARTITION OF responses FOR VALUES FROM (%L) TO (%L)',
        pname, target, next_month
      );
      -- Partitions inherit the parent's triggers in PostgreSQL 13+, so the
      -- append-only guarantee applies to new partitions automatically.
      partition_name := pname; created := TRUE; RETURN NEXT;
    END IF;
  END LOOP;
END;
$$ LANGUAGE plpgsql;

SELECT * FROM ensure_response_partitions(6);

-- ═══════════════════════════════════════════════════════════════════════════
-- BLOCK G · DERIVED STATE
--
-- Everything below is a MATERIALISED PROJECTION of the ledger. It is mutable,
-- because it is a cache. If it is ever lost or found to be wrong it can be
-- rebuilt by replaying `responses` — which is precisely why the ledger must be
-- immutable and this need not be.
-- ═══════════════════════════════════════════════════════════════════════════

CREATE TABLE mastery_states (
  user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  concept_id      UUID NOT NULL REFERENCES concepts(id) ON DELETE CASCADE,

  mastery         REAL NOT NULL DEFAULT 0,
  mastery_se      REAL NOT NULL DEFAULT 0.5,

  -- FSRS memory state.
  stability       REAL NOT NULL DEFAULT 0,
  difficulty      REAL NOT NULL DEFAULT 5,
  reps            INTEGER NOT NULL DEFAULT 0,
  lapses          INTEGER NOT NULL DEFAULT 0,
  last_review_at  TIMESTAMPTZ,
  due_at          TIMESTAMPTZ,

  evidence_count  INTEGER NOT NULL DEFAULT 0,
  verified_count  INTEGER NOT NULL DEFAULT 0,

  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),

  PRIMARY KEY (user_id, concept_id),
  CONSTRAINT mastery_states_mastery_range CHECK (mastery >= 0 AND mastery <= 1),
  CONSTRAINT mastery_states_se_range CHECK (mastery_se >= 0 AND mastery_se <= 1),
  CONSTRAINT mastery_states_difficulty_range CHECK (difficulty >= 1 AND difficulty <= 10),
  CONSTRAINT mastery_states_stability_non_negative CHECK (stability >= 0),
  CONSTRAINT mastery_states_counts_non_negative CHECK (
    evidence_count >= 0 AND verified_count >= 0 AND verified_count <= evidence_count
  )
);

CREATE INDEX mastery_states_due_idx ON mastery_states (user_id, due_at)
  WHERE due_at IS NOT NULL;
CREATE INDEX mastery_states_weak_idx ON mastery_states (user_id, mastery);
CREATE INDEX mastery_states_concept_idx ON mastery_states (concept_id, mastery);

-- Theta per (user, domain). Ability is domain-specific: strong at algebra tells
-- us almost nothing about ability at constitutional history, and pooling them
-- into a single number degrades item selection in both.
CREATE TABLE ability_estimates (
  user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  domain          TEXT NOT NULL,
  theta           REAL NOT NULL DEFAULT 0,
  theta_se        REAL NOT NULL DEFAULT 1,
  response_count  INTEGER NOT NULL DEFAULT 0,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, domain),
  CONSTRAINT ability_estimates_se_positive CHECK (theta_se > 0)
);

COMMIT;
