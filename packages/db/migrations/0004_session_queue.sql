-- ═══════════════════════════════════════════════════════════════════════════
-- Diveredu · Migration 0004 · Session queue
--
-- The planned item sequence for a session, decided at session start.
--
-- Three reasons this is persisted rather than recomputed per request:
--
--   1. OFFLINE. Architectural rule #4 requires a complete practice session to
--      run with no network. The client receives the whole queue up front, so
--      the server must know what it committed to.
--
--   2. INTEGRITY. A response to an item that was never offered is not evidence,
--      it is a forged request. Without a record of what was served we cannot
--      tell the difference.
--
--   3. AUDIT. `selection_breakdown` stores the exact seven-term arithmetic that
--      chose each item. When a learner or an institution asks "why was I given
--      this?", the answer is a stored fact rather than a re-derivation that may
--      no longer reproduce because the underlying state has moved on.
-- ═══════════════════════════════════════════════════════════════════════════

BEGIN;

CREATE TABLE session_queue (
  session_id          UUID NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  position            INTEGER NOT NULL,
  item_id             UUID NOT NULL REFERENCES items(id) ON DELETE RESTRICT,
  concept_id          UUID NOT NULL REFERENCES concepts(id) ON DELETE RESTRICT,

  selection_score     REAL NOT NULL,
  selection_breakdown JSONB NOT NULL,

  served_at           TIMESTAMPTZ,

  PRIMARY KEY (session_id, position),
  CONSTRAINT session_queue_position_non_negative CHECK (position >= 0)
);

-- An item may appear only once per session. Serving the same item twice would
-- double-count it as evidence and corrupt the mastery estimate.
CREATE UNIQUE INDEX session_queue_unique_item ON session_queue (session_id, item_id);

CREATE INDEX session_queue_item_idx ON session_queue (item_id);

-- The queue is decided once. Marking an item as served is permitted; changing
-- which item occupies a position after the fact is not, because it would let a
-- response be retrospectively attached to a different item.
CREATE OR REPLACE FUNCTION reject_queue_rewrite() RETURNS TRIGGER AS $$
BEGIN
  IF NEW.item_id IS DISTINCT FROM OLD.item_id
     OR NEW.concept_id IS DISTINCT FROM OLD.concept_id
     OR NEW.selection_score IS DISTINCT FROM OLD.selection_score
     OR NEW.selection_breakdown IS DISTINCT FROM OLD.selection_breakdown THEN
    RAISE EXCEPTION
      'session %: the served item queue cannot be rewritten after the session starts',
      OLD.session_id
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER session_queue_immutable
  BEFORE UPDATE ON session_queue
  FOR EACH ROW EXECUTE FUNCTION reject_queue_rewrite();

COMMIT;
