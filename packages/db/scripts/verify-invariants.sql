-- ═══════════════════════════════════════════════════════════════════════════
-- Invariant verification.
--
-- Every guarantee the product rests on, exercised against a real database.
-- Run in CI on a fresh instance after migrations. A failure here means a
-- credential could be forged or evidence rewritten, so this gates deploys.
--
-- Each check either prints "PASS <name>" or raises.
-- ═══════════════════════════════════════════════════════════════════════════

\set ON_ERROR_STOP on

-- Fixture identifiers are unique per run.
--
-- This script cannot clean up after itself, and that is a property of the
-- schema working as intended: `responses` reference `items`, `items` reference
-- `concepts`, and the ledger refuses DELETE by design. So rather than fighting
-- the append-only guarantee we are here to verify, every fixture gets a fresh
-- identifier and old fixtures are simply left in place.

DO $$
DECLARE
  v_user       UUID;
  v_reviewer   UUID;
  v_concept    UUID;
  v_inst       UUID;
  v_program    UUID;
  v_item       UUID;
  v_session    UUID;
  v_response   UUID;
  v_credential UUID;
  v_contrib    UUID;
  v_caught     BOOLEAN;
BEGIN
  -- ── Fixtures ──────────────────────────────────────────────────────────────
  INSERT INTO users (handle, email, display_name)
    VALUES ('inv_learner_' || substr(md5(random()::text), 1, 8),
            'inv_learner_' || substr(md5(random()::text), 1, 8) || '@test.local',
            'Invariant Learner')
    RETURNING id INTO v_user;

  INSERT INTO users (handle, email, display_name)
    VALUES ('inv_reviewer_' || substr(md5(random()::text), 1, 8),
            'inv_reviewer_' || substr(md5(random()::text), 1, 8) || '@test.local',
            'Invariant Reviewer')
    RETURNING id INTO v_reviewer;

  INSERT INTO concepts (slug, name, domain)
    VALUES ('inv-test-concept-' || substr(md5(random()::text), 1, 8),
            'Invariant Test Concept', 'matematica')
    RETURNING id INTO v_concept;

  INSERT INTO institutions (slug, name, kind, country)
    VALUES ('inv-inst-' || substr(md5(random()::text), 1, 8),
            'Invariant Institution', 'university', 'PE')
    RETURNING id INTO v_inst;

  INSERT INTO programs (institution_id, slug, name, kind, objective, exam_blueprint)
    VALUES (v_inst, 'inv-prog-' || substr(md5(random()::text), 1, 8),
            'Invariant Program', 'admission_exam', 'exam_peak',
            '{"totalItems":100}'::jsonb)
    RETURNING id INTO v_program;

  INSERT INTO items (concept_id, stem, options, correct_option)
    VALUES (v_concept, 'Invariant test stem?',
            '[{"key":"A","text":"one"},{"key":"B","text":"two"}]'::jsonb, 'A')
    RETURNING id INTO v_item;

  INSERT INTO sessions (user_id, kind, tier)
    VALUES (v_user, 'practice', 'practice')
    RETURNING id INTO v_session;

  INSERT INTO responses (session_id, user_id, item_id, concept_id,
                         chosen_option, is_correct, time_ms, tier)
    VALUES (v_session, v_user, v_item, v_concept, 'A', TRUE, 30000, 'practice')
    RETURNING id INTO v_response;

  -- ── 1. The ledger rejects UPDATE ──────────────────────────────────────────
  v_caught := FALSE;
  BEGIN
    UPDATE responses SET is_correct = FALSE WHERE id = v_response;
  EXCEPTION WHEN OTHERS THEN
    v_caught := TRUE;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'FAIL: evidence ledger permitted an UPDATE';
  END IF;
  RAISE NOTICE 'PASS  ledger rejects UPDATE';

  -- ── 2. The ledger rejects DELETE ──────────────────────────────────────────
  v_caught := FALSE;
  BEGIN
    DELETE FROM responses WHERE id = v_response;
  EXCEPTION WHEN OTHERS THEN
    v_caught := TRUE;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'FAIL: evidence ledger permitted a DELETE';
  END IF;
  RAISE NOTICE 'PASS  ledger rejects DELETE';

  -- ── 3. Session integrity tier is immutable ────────────────────────────────
  -- Retroactively promoting practice evidence to proctored is the cheapest
  -- possible credential forgery, so it must be impossible.
  v_caught := FALSE;
  BEGIN
    UPDATE sessions SET tier = 'proctored' WHERE id = v_session;
  EXCEPTION WHEN OTHERS THEN
    v_caught := TRUE;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'FAIL: session integrity tier was mutable';
  END IF;
  RAISE NOTICE 'PASS  session tier is immutable';

  -- ── 4. Sessions remain updatable for legitimate fields ────────────────────
  UPDATE sessions SET ended_at = now(), integrity_score = 0.97 WHERE id = v_session;
  RAISE NOTICE 'PASS  session remains updatable for legitimate fields';

  -- ── 5. An item cannot declare a nonexistent answer key ────────────────────
  v_caught := FALSE;
  BEGIN
    INSERT INTO items (concept_id, stem, options, correct_option)
      VALUES (v_concept, 'Bad key?',
              '[{"key":"A","text":"one"},{"key":"B","text":"two"}]'::jsonb, 'Z');
  EXCEPTION WHEN OTHERS THEN
    v_caught := TRUE;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'FAIL: item accepted a correct_option matching no option';
  END IF;
  RAISE NOTICE 'PASS  item answer key must match an existing option';

  -- ── 6. Gold credentials require proctored evidence ────────────────────────
  v_caught := FALSE;
  BEGIN
    INSERT INTO credentials (
      user_id, program_id, concept_scope, title, level,
      mastery_at_issue, worst_concept_se, evidence_items, evidence_sessions,
      proctored_items, integrity_index, decay_model, vc_jwt, public_slug
    ) VALUES (
      v_user, v_program, ARRAY[v_concept], 'Forged Gold', 'gold',
      0.95, 0.03, 500, 30, 0, 0.95, '{}'::jsonb, 'jwt', 'inv-forged-gold-' || substr(md5(random()::text), 1, 8)
    );
  EXCEPTION WHEN OTHERS THEN
    v_caught := TRUE;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'FAIL: a gold credential was issued with zero proctored items';
  END IF;
  RAISE NOTICE 'PASS  gold credentials require proctored evidence';

  -- ── 7. An issued credential is sealed ─────────────────────────────────────
  INSERT INTO credentials (
    user_id, program_id, concept_scope, title, level,
    mastery_at_issue, worst_concept_se, evidence_items, evidence_sessions,
    proctored_items, integrity_index, decay_model, vc_jwt, public_slug
  ) VALUES (
    v_user, v_program, ARRAY[v_concept], 'Legitimate Gold', 'gold',
    0.91, 0.05, 400, 25, 120, 0.93,
    '{"issuedAt":"2026-07-27T00:00:00Z","meanStability":40}'::jsonb,
    'jwt-token', 'inv-legit-gold-' || substr(md5(random()::text), 1, 8)
  ) RETURNING id INTO v_credential;

  v_caught := FALSE;
  BEGIN
    UPDATE credentials SET mastery_at_issue = 0.99 WHERE id = v_credential;
  EXCEPTION WHEN OTHERS THEN
    v_caught := TRUE;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'FAIL: a sealed credential measurement was modified';
  END IF;
  RAISE NOTICE 'PASS  issued credential measurement is sealed';

  -- ── 8. Revalidation and revocation remain possible ────────────────────────
  UPDATE credentials
     SET revalidated_at = now(), revoked_at = now(), revoked_reason = 'test revocation'
   WHERE id = v_credential;
  RAISE NOTICE 'PASS  credential revalidation and revocation still permitted';

  -- ── 9. Revocation requires a reason ───────────────────────────────────────
  v_caught := FALSE;
  BEGIN
    UPDATE credentials SET revoked_reason = NULL WHERE id = v_credential;
  EXCEPTION WHEN OTHERS THEN
    v_caught := TRUE;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'FAIL: a credential was revoked without a recorded reason';
  END IF;
  RAISE NOTICE 'PASS  revocation requires a reason';

  -- ── 10. Contributors cannot review their own work ─────────────────────────
  INSERT INTO contributions (user_id, kind, target_id)
    VALUES (v_user, 'item', v_item) RETURNING id INTO v_contrib;

  v_caught := FALSE;
  BEGIN
    INSERT INTO reviews (contribution_id, reviewer_id, verdict)
      VALUES (v_contrib, v_user, 'approve');
  EXCEPTION WHEN OTHERS THEN
    v_caught := TRUE;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'FAIL: a contributor approved their own contribution';
  END IF;

  INSERT INTO reviews (contribution_id, reviewer_id, verdict)
    VALUES (v_contrib, v_reviewer, 'approve');
  RAISE NOTICE 'PASS  self-review is blocked, peer review is permitted';

  -- ── 11. Payout totals must reconcile ──────────────────────────────────────
  v_caught := FALSE;
  BEGIN
    INSERT INTO creator_payouts (
      creator_id, period_start, period_end,
      base_minor, value_added_minor, tips_minor, total_minor, computation
    ) VALUES (v_reviewer, '2026-07-01', '2026-07-31', 100, 50, 25, 999, '{}'::jsonb);
  EXCEPTION WHEN OTHERS THEN
    v_caught := TRUE;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'FAIL: a payout total inconsistent with its components was accepted';
  END IF;
  RAISE NOTICE 'PASS  payout totals must reconcile with their components';

  -- ── 12. A value-added estimate cannot exist without its standard error ────
  v_caught := FALSE;
  BEGIN
    INSERT INTO explanations (concept_id, creator_id, format, title, value_added)
      VALUES (v_concept, v_reviewer, 'video', 'No SE', 0.25);
  EXCEPTION WHEN OTHERS THEN
    v_caught := TRUE;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'FAIL: a value-added estimate was stored without a standard error';
  END IF;
  RAISE NOTICE 'PASS  value-added requires a standard error';

  -- ── 13. A clinical outcome cannot be signed off by unsupervised practice ──
  DECLARE v_unit UUID;
  BEGIN
    INSERT INTO credit_units (program_id, code, title, credits, year)
      VALUES (v_program, 'INV1-' || substr(md5(random()::text), 1, 8), 'Invariant Unit', 6, 1) RETURNING id INTO v_unit;

    v_caught := FALSE;
    BEGIN
      INSERT INTO learning_outcomes (
        unit_id, code, statement, delivery_mode, assessment, rationale, notional_hours
      ) VALUES (
        v_unit, 'O1', 'Manage an acute patient presentation',
        'in_person_clinical', 'practice_sufficient',
        'Requires supervised contact with real patients in an acute setting.', 40
      );
    EXCEPTION WHEN OTHERS THEN
      v_caught := TRUE;
    END;
    IF NOT v_caught THEN
      RAISE EXCEPTION 'FAIL: a clinical outcome was assessable by unsupervised practice';
    END IF;
    RAISE NOTICE 'PASS  clinical outcomes require direct observation';

    -- ── 14. Delivery-mode rationale must be substantive ─────────────────────
    v_caught := FALSE;
    BEGIN
      INSERT INTO learning_outcomes (
        unit_id, code, statement, delivery_mode, assessment, rationale, notional_hours
      ) VALUES (v_unit, 'O2', 'Explain something', 'remote_async',
                'practice_sufficient', 'because', 10);
    EXCEPTION WHEN OTHERS THEN
      v_caught := TRUE;
    END;
    IF NOT v_caught THEN
      RAISE EXCEPTION 'FAIL: an outcome was classified without a substantive rationale';
    END IF;
    RAISE NOTICE 'PASS  delivery-mode classification requires a rationale';
  END;

  -- ── 15. The audit log is append-only ──────────────────────────────────────
  INSERT INTO audit_log (actor_id, action, target_type, target_id)
    VALUES (v_reviewer, 'test.action', 'credential', v_credential);

  v_caught := FALSE;
  BEGIN
    UPDATE audit_log SET action = 'tampered' WHERE action = 'test.action';
  EXCEPTION WHEN OTHERS THEN
    v_caught := TRUE;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'FAIL: the audit log permitted an UPDATE';
  END IF;
  RAISE NOTICE 'PASS  audit log is append-only';

  -- ── 16. Mastery cannot claim more verified evidence than total evidence ───
  v_caught := FALSE;
  BEGIN
    INSERT INTO mastery_states (user_id, concept_id, evidence_count, verified_count)
      VALUES (v_user, v_concept, 5, 10);
  EXCEPTION WHEN OTHERS THEN
    v_caught := TRUE;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'FAIL: verified evidence exceeded total evidence';
  END IF;
  RAISE NOTICE 'PASS  verified evidence cannot exceed total evidence';

  RAISE NOTICE '';
  RAISE NOTICE 'ALL INVARIANTS HOLD';
END;
$$;

-- ═══════════════════════════════════════════════════════════════════════════
-- v2 invariants: creation economy, generation quarantine, living graph
-- ═══════════════════════════════════════════════════════════════════════════

DO $$
DECLARE
  v_caught  BOOLEAN;
  v_concept UUID;
  v_user    UUID;
  v_marker  TEXT := 'invariant-test-' || substr(md5(random()::text), 1, 8);
BEGIN
  INSERT INTO users (handle, email, display_name)
    VALUES ('v2_invariant_' || substr(md5(random()::text), 1, 8),
            'v2_invariant_' || substr(md5(random()::text), 1, 8) || '@test.local',
            'V2 Invariant')
    RETURNING id INTO v_user;

  INSERT INTO concepts (slug, name, domain)
    VALUES ('v2-invariant-concept-' || substr(md5(random()::text), 1, 8),
            'V2 Invariant Concept', 'matematica')
    RETURNING id INTO v_concept;

  -- ── 17. Generated content cannot be born trusted ──────────────────────────
  -- A model contributes thousands of items and stakes no reputation on any of
  -- them, so it must earn publication statistically like any stranger.
  v_caught := FALSE;
  BEGIN
    INSERT INTO items (concept_id, stem, options, correct_option, provenance, quarantine)
      VALUES (v_concept, 'generated?',
              '[{"key":"A","text":"a"},{"key":"B","text":"b"}]'::jsonb, 'A',
              'ai_generated', 'validated');
  EXCEPTION WHEN OTHERS THEN
    v_caught := TRUE;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'FAIL: AI-generated content was inserted as already validated';
  END IF;
  RAISE NOTICE 'PASS  generated content cannot bypass quarantine';

  -- ── 18. Structural graph changes require a named human ────────────────────
  -- The graph is shared by every curriculum; an automated structural edit has
  -- an unbounded blast radius.
  v_caught := FALSE;
  BEGIN
    INSERT INTO graph_proposals (kind, evidence, sample_size, confidence, rationale, status)
      VALUES ('add_edge', 0.8, 500, 0.9, v_marker, 'auto_applied');
  EXCEPTION WHEN OTHERS THEN
    v_caught := TRUE;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'FAIL: a structural graph change applied without human review';
  END IF;
  RAISE NOTICE 'PASS  structural graph changes require a human';

  -- ── 19. Bounded, reversible strength changes may auto-apply ───────────────
  INSERT INTO graph_proposals (kind, evidence, sample_size, confidence, rationale, status)
    VALUES ('strengthen_edge', 0.8, 500, 0.9, v_marker, 'auto_applied');
  RAISE NOTICE 'PASS  strength adjustments may auto-apply';

  -- ── 20. The graph change log is append-only ───────────────────────────────
  v_caught := FALSE;
  BEGIN
    DELETE FROM graph_proposals WHERE rationale = v_marker;
  EXCEPTION WHEN OTHERS THEN
    v_caught := TRUE;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'FAIL: the graph proposal log permitted a DELETE';
  END IF;
  RAISE NOTICE 'PASS  graph proposal log is append-only';

  -- ── 21. Grace days are capped and never unbounded ─────────────────────────
  v_caught := FALSE;
  BEGIN
    INSERT INTO learner_streaks (user_id, current_days, best_days, grace_days_available)
      VALUES (v_user, 5, 10, 99);
  EXCEPTION WHEN OTHERS THEN
    v_caught := TRUE;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'FAIL: grace days were uncapped';
  END IF;
  RAISE NOTICE 'PASS  grace days are capped';

  -- ── 22. A current streak cannot exceed the best ever ──────────────────────
  v_caught := FALSE;
  BEGIN
    INSERT INTO learner_streaks (user_id, current_days, best_days)
      VALUES (v_user, 50, 10);
  EXCEPTION WHEN OTHERS THEN
    v_caught := TRUE;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'FAIL: current streak exceeded best streak';
  END IF;
  RAISE NOTICE 'PASS  current streak cannot exceed best';

  -- ── 23. A discussion post cannot be empty ─────────────────────────────────
  v_caught := FALSE;
  BEGIN
    INSERT INTO discussions (concept_id, author_id, body)
      VALUES (v_concept, v_user, '   ');
  EXCEPTION WHEN OTHERS THEN
    v_caught := TRUE;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'FAIL: an empty discussion post was accepted';
  END IF;
  RAISE NOTICE 'PASS  discussion posts must have content';

  RAISE NOTICE '';
  RAISE NOTICE 'ALL V2 INVARIANTS HOLD';
END;
$$;
