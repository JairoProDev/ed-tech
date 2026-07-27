-- ═══════════════════════════════════════════════════════════════════════════
-- Diveredu · Migration 0003 · Credentials, creator economy, community
-- ═══════════════════════════════════════════════════════════════════════════

BEGIN;

-- ═══════════════════════════════════════════════════════════════════════════
-- BLOCK H · CREDENTIALS
-- ═══════════════════════════════════════════════════════════════════════════

CREATE TYPE credential_level AS ENUM ('bronze', 'silver', 'gold', 'diamond');

CREATE TABLE credentials (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id              UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  program_id           UUID REFERENCES programs(id) ON DELETE SET NULL,
  concept_scope        UUID[] NOT NULL,

  title                TEXT NOT NULL,
  level                credential_level NOT NULL,

  -- The measurement, frozen at issue.
  mastery_at_issue     REAL NOT NULL,
  worst_concept_se     REAL NOT NULL,
  percentile_at_issue  INTEGER,
  evidence_items       INTEGER NOT NULL,
  evidence_sessions    INTEGER NOT NULL,
  proctored_items      INTEGER NOT NULL DEFAULT 0,
  integrity_index      REAL NOT NULL,
  evidence_span_days   INTEGER NOT NULL DEFAULT 0,

  -- Everything a verifier needs to compute retention TODAY without contacting
  -- us. A verifiable credential that requires a call to the issuer is not
  -- verifiable, it is just a database lookup with extra steps.
  decay_model          JSONB NOT NULL,

  issued_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  revalidated_at       TIMESTAMPTZ,

  -- W3C Verifiable Credential, Ed25519-signed, Open Badges 3.0 compatible.
  vc_jwt               TEXT NOT NULL,
  public_slug          TEXT UNIQUE NOT NULL,

  revoked_at           TIMESTAMPTZ,
  revoked_reason       TEXT,

  CONSTRAINT credentials_mastery_range CHECK (mastery_at_issue >= 0 AND mastery_at_issue <= 1),
  CONSTRAINT credentials_integrity_range CHECK (integrity_index >= 0 AND integrity_index <= 1),
  CONSTRAINT credentials_scope_not_empty CHECK (cardinality(concept_scope) > 0),
  CONSTRAINT credentials_counts_non_negative CHECK (
    evidence_items >= 0 AND evidence_sessions >= 0 AND proctored_items >= 0
  ),
  -- Gold and above are meaningless without supervised evidence. Enforced here
  -- as well as in the domain, because a credential issued through a code path
  -- that bypassed the domain check would be indistinguishable from a real one.
  CONSTRAINT credentials_high_levels_need_proctoring CHECK (
    level IN ('bronze', 'silver') OR proctored_items > 0
  ),
  CONSTRAINT credentials_revocation_complete CHECK (
    (revoked_at IS NULL AND revoked_reason IS NULL)
    OR (revoked_at IS NOT NULL AND revoked_reason IS NOT NULL)
  )
);

CREATE INDEX credentials_user_idx ON credentials (user_id, issued_at DESC);
CREATE INDEX credentials_program_idx ON credentials (program_id) WHERE revoked_at IS NULL;

-- Credentials are immutable except for revalidation and revocation. Anything
-- else would let the measurement be rewritten after the signature was issued.
CREATE OR REPLACE FUNCTION reject_credential_tampering() RETURNS TRIGGER AS $$
BEGIN
  IF NEW.mastery_at_issue IS DISTINCT FROM OLD.mastery_at_issue
     OR NEW.level IS DISTINCT FROM OLD.level
     OR NEW.evidence_items IS DISTINCT FROM OLD.evidence_items
     OR NEW.proctored_items IS DISTINCT FROM OLD.proctored_items
     OR NEW.integrity_index IS DISTINCT FROM OLD.integrity_index
     OR NEW.decay_model IS DISTINCT FROM OLD.decay_model
     OR NEW.vc_jwt IS DISTINCT FROM OLD.vc_jwt
     OR NEW.issued_at IS DISTINCT FROM OLD.issued_at
     OR NEW.concept_scope IS DISTINCT FROM OLD.concept_scope THEN
    RAISE EXCEPTION
      'credential %: the sealed measurement cannot be modified after issue. '
      'Only revalidated_at, revoked_at and revoked_reason are mutable.', OLD.id
      USING ERRCODE = 'restrict_violation',
            HINT = 'Revoke this credential and issue a new one instead.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER credentials_sealed
  BEFORE UPDATE ON credentials
  FOR EACH ROW EXECUTE FUNCTION reject_credential_tampering();

-- Every verification is logged. Two reasons: it is a B2B product in its own
-- right (employers pay for bulk verification), and the pattern of who verifies
-- what is the earliest signal that a credential is gaining market acceptance.
CREATE TABLE credential_verifications (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  credential_id       UUID NOT NULL REFERENCES credentials(id) ON DELETE CASCADE,
  verifier_org        TEXT,
  verifier_ip_hash    TEXT,
  retention_at_check  REAL,
  checked_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX credential_verifications_credential_idx
  ON credential_verifications (credential_id, checked_at DESC);

-- Credit formally awarded for a unit, and by whom.
CREATE TABLE credit_awards (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  unit_id            UUID NOT NULL REFERENCES credit_units(id) ON DELETE RESTRICT,
  credential_id      UUID REFERENCES credentials(id) ON DELETE SET NULL,

  credits            NUMERIC(6,2) NOT NULL,
  mastery_at_award   REAL NOT NULL,
  evidence_digest    TEXT NOT NULL,

  -- Which institution recognised it. NULL means Diveredu-issued only, which is
  -- an honest and materially weaker claim that the UI must not blur.
  recognised_by      UUID REFERENCES institutions(id) ON DELETE SET NULL,
  recognition_id     UUID REFERENCES institution_recognitions(id) ON DELETE SET NULL,

  awarded_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at         TIMESTAMPTZ,
  revoked_reason     TEXT,

  UNIQUE (user_id, unit_id),
  CONSTRAINT credit_awards_credits_positive CHECK (credits > 0),
  CONSTRAINT credit_awards_mastery_range CHECK (mastery_at_award >= 0 AND mastery_at_award <= 1)
);

CREATE INDEX credit_awards_user_idx ON credit_awards (user_id, awarded_at DESC);

-- ═══════════════════════════════════════════════════════════════════════════
-- BLOCK I · CREATOR ECONOMY
-- ═══════════════════════════════════════════════════════════════════════════

-- Every randomised assignment. Without this table there is no causality, and
-- without causality the creator payment is just view-counting with extra steps.
CREATE TABLE experiment_assignments (
  id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id                UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  concept_id             UUID NOT NULL REFERENCES concepts(id) ON DELETE CASCADE,
  explanation_id         UUID NOT NULL REFERENCES explanations(id) ON DELETE CASCADE,

  -- Prior-mastery bucket. Stratification is what makes the comparison valid.
  stratum                TEXT NOT NULL,
  arm                    TEXT NOT NULL,
  -- Lets us replay the exact assignment months later during a payout dispute.
  epoch                  TEXT NOT NULL,

  assigned_at            TIMESTAMPTZ NOT NULL DEFAULT now(),

  -- Filled by the outcome job 72h later, measured on previously unseen items.
  outcome_mastery_delta  REAL,
  outcome_measured_at    TIMESTAMPTZ,

  CONSTRAINT experiment_assignments_stratum_valid CHECK (stratum IN ('low', 'mid', 'high')),
  CONSTRAINT experiment_assignments_arm_valid CHECK (arm IN ('random', 'chosen', 'none'))
);

CREATE INDEX experiment_assignments_analysis_idx
  ON experiment_assignments (explanation_id, arm, stratum, assigned_at DESC);
CREATE INDEX experiment_assignments_pending_idx
  ON experiment_assignments (assigned_at)
  WHERE outcome_measured_at IS NULL;

CREATE TABLE creator_payouts (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  creator_id         UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  period_start       DATE NOT NULL,
  period_end         DATE NOT NULL,

  -- Integer minor units throughout. Floating-point money accumulates rounding
  -- drift that is trivial per row and indefensible at scale.
  base_minor         BIGINT NOT NULL DEFAULT 0,
  value_added_minor  BIGINT NOT NULL DEFAULT 0,
  tips_minor         BIGINT NOT NULL DEFAULT 0,
  total_minor        BIGINT NOT NULL,
  currency           TEXT NOT NULL DEFAULT 'PEN',

  -- The complete arithmetic, per explanation, in a form a creator can audit and
  -- dispute. An opaque payout is how you lose the creators you most want.
  computation        JSONB NOT NULL,

  status             TEXT NOT NULL DEFAULT 'pending',
  paid_at            TIMESTAMPTZ,
  payment_ref        TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),

  UNIQUE (creator_id, period_start, period_end),
  CONSTRAINT creator_payouts_amounts_non_negative CHECK (
    base_minor >= 0 AND value_added_minor >= 0 AND tips_minor >= 0 AND total_minor >= 0
  ),
  CONSTRAINT creator_payouts_total_consistent CHECK (
    total_minor = base_minor + value_added_minor + tips_minor
  ),
  CONSTRAINT creator_payouts_status_valid CHECK (
    status IN ('pending', 'approved', 'paid', 'failed', 'disputed')
  ),
  CONSTRAINT creator_payouts_period_ordered CHECK (period_end > period_start)
);

CREATE INDEX creator_payouts_creator_idx ON creator_payouts (creator_id, period_start DESC);
CREATE INDEX creator_payouts_pending_idx ON creator_payouts (status) WHERE status = 'pending';

CREATE TABLE tips (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  from_user_id    UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  explanation_id  UUID NOT NULL REFERENCES explanations(id) ON DELETE RESTRICT,
  amount_minor    BIGINT NOT NULL,
  currency        TEXT NOT NULL DEFAULT 'PEN',
  message         TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT tips_amount_positive CHECK (amount_minor > 0)
);

CREATE INDEX tips_explanation_idx ON tips (explanation_id, created_at DESC);

-- ═══════════════════════════════════════════════════════════════════════════
-- BLOCK J · COMMUNITY AND MODERATION
-- ═══════════════════════════════════════════════════════════════════════════

CREATE TABLE contributions (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind            TEXT NOT NULL,
  target_id       UUID,
  status          TEXT NOT NULL DEFAULT 'pending',
  reviews_needed  INTEGER NOT NULL DEFAULT 3,
  reviews_ok      INTEGER NOT NULL DEFAULT 0,
  reviews_bad     INTEGER NOT NULL DEFAULT 0,
  xp_awarded      INTEGER NOT NULL DEFAULT 0,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at     TIMESTAMPTZ,

  CONSTRAINT contributions_kind_valid CHECK (
    kind IN ('item', 'explanation', 'concept_edit', 'correction', 'translation')
  ),
  CONSTRAINT contributions_status_valid CHECK (
    status IN ('pending', 'approved', 'rejected', 'needs_edit')
  )
);

CREATE INDEX contributions_queue_idx ON contributions (status, created_at)
  WHERE status = 'pending';
CREATE INDEX contributions_user_idx ON contributions (user_id, created_at DESC);

CREATE TABLE reviews (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  contribution_id  UUID NOT NULL REFERENCES contributions(id) ON DELETE CASCADE,
  reviewer_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  verdict          TEXT NOT NULL,
  reason           TEXT,
  -- Reviewers are themselves evaluated: did their verdict match the eventual
  -- statistical outcome? This is how curator privileges are earned and lost
  -- without anyone having to make a subjective judgement about a person.
  was_correct      BOOLEAN,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),

  UNIQUE (contribution_id, reviewer_id),
  CONSTRAINT reviews_verdict_valid CHECK (verdict IN ('approve', 'reject', 'needs_edit'))
);

-- A contributor must never review their own work.
CREATE OR REPLACE FUNCTION reject_self_review() RETURNS TRIGGER AS $$
DECLARE
  author UUID;
BEGIN
  SELECT user_id INTO author FROM contributions WHERE id = NEW.contribution_id;
  IF author = NEW.reviewer_id THEN
    RAISE EXCEPTION 'a contributor cannot review their own contribution'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER reviews_no_self_review
  BEFORE INSERT ON reviews
  FOR EACH ROW EXECUTE FUNCTION reject_self_review();

CREATE TABLE votes (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_type  TEXT NOT NULL,
  target_id    UUID NOT NULL,
  value        SMALLINT NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, target_type, target_id),
  CONSTRAINT votes_value_valid CHECK (value IN (-1, 1)),
  CONSTRAINT votes_target_type_valid CHECK (target_type IN ('explanation', 'item', 'comment'))
);

CREATE INDEX votes_target_idx ON votes (target_type, target_id);

-- ═══════════════════════════════════════════════════════════════════════════
-- BLOCK K · INSTITUTIONAL SEATS
-- ═══════════════════════════════════════════════════════════════════════════

CREATE TABLE institution_seats (
  institution_id  UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
  user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  cohort          TEXT,
  seat_status     TEXT NOT NULL DEFAULT 'active',
  assigned_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at      TIMESTAMPTZ,
  PRIMARY KEY (institution_id, user_id),
  CONSTRAINT institution_seats_status_valid CHECK (
    seat_status IN ('active', 'suspended', 'revoked')
  )
);

CREATE INDEX institution_seats_cohort_idx ON institution_seats (institution_id, cohort)
  WHERE seat_status = 'active';

-- ═══════════════════════════════════════════════════════════════════════════
-- BLOCK L · AUDIT
-- ═══════════════════════════════════════════════════════════════════════════

-- Privileged actions are logged separately from the ledger. Anything that could
-- affect a credential's validity leaves a trace with an accountable actor.
CREATE TABLE audit_log (
  id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_id     UUID REFERENCES users(id) ON DELETE SET NULL,
  action       TEXT NOT NULL,
  target_type  TEXT NOT NULL,
  target_id    UUID,
  metadata     JSONB NOT NULL DEFAULT '{}'::jsonb,
  ip_hash      TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX audit_log_target_idx ON audit_log (target_type, target_id, created_at DESC);
CREATE INDEX audit_log_actor_idx ON audit_log (actor_id, created_at DESC);

CREATE TRIGGER audit_log_no_update
  BEFORE UPDATE ON audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION reject_ledger_mutation();

CREATE TRIGGER audit_log_no_delete
  BEFORE DELETE ON audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION reject_ledger_mutation();

COMMIT;
