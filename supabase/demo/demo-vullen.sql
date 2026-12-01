-- ============================================================
-- demo-vullen.sql
-- Fills 'DEMO Competition' (organisation 'Demo Racketcomp') with a fixed set of results.
--
-- Run it by hand in the Supabase SQL editor. It is one DO block, so it runs as a single
-- transaction: when any check or statement fails, nothing is changed.
-- It can be run again: it first clears every result of this competition, then writes the same
-- fixed results.
--
-- What it does NOT touch: the schedule (rondes rows other than their status fields, groepen
-- rows other than their status, the teams on the sets rows, the planned groep_spelers rows,
-- courts, dates), speelduur_minuten, other competitions.
-- It writes no punten rows: press "Recalculate" on the Standings page afterwards.
--
-- Competition settings it sets: games_per_wedstrijd = 32, forfait_games = 16.
--
-- Result state:
--   Round 1      Afgesloten  match 1 gespeeld, match 2 gespeeld
--   Round 2      Afgesloten  match 1 forfait_team1, match 2 gespeeld
--   Round 3      Afgesloten  match 1 speler_afwezig (team 1 player 1 absent), match 2 gespeeld
--   Round 4      Open        match 1 gespeeld, the other matches without a result
--   Rounds 5-7   Gepland     no results
-- With more than 2 matches per round, every extra match in rounds 1-3 gets a 'gespeeld' score.
-- Values stored per outcome are the same as the round page stores them:
--   gespeeld        games from the fixed score list below (every score adds up to 32)
--   forfait_team1   0 - 16
--   speler_afwezig  16 - 16, groep_spelers.afwezig = true for that player
-- ============================================================

DO $$
DECLARE
  c_club_naam      constant text := 'Demo Racketcomp';
  c_wedstrijd_naam constant text := 'DEMO Competition';
  c_totaal         constant int := 32;
  c_forfait        constant int := 16;
  -- Fixed 'gespeeld' scores (team 1, team 2), used in this order. Each adds up to 32.
  v_scores    int[][] := ARRAY[[20,12],[17,15],[18,14],[21,11],[19,13],[14,18],[16,16],[15,17]];
  v_club_id      uuid;
  v_wedstrijd_id uuid;
  v_status       text;
  v_aantal       int;
  v_rijen        int;
  v_score_nr     int := 0;
  v_idx          int;
  v_match        record;
  v_uitkomst     text;
  v_g1           int;
  v_g2           int;
BEGIN
  -- ---------- Checks (nothing has been changed yet) ----------

  SELECT count(*) INTO v_aantal FROM clubs WHERE naam = c_club_naam;
  IF v_aantal <> 1 THEN
    RAISE EXCEPTION 'Expected exactly 1 organisation named "%", found %.', c_club_naam, v_aantal;
  END IF;
  SELECT id INTO v_club_id FROM clubs WHERE naam = c_club_naam;

  SELECT count(*) INTO v_aantal FROM wedstrijden WHERE club_id = v_club_id AND naam = c_wedstrijd_naam;
  IF v_aantal <> 1 THEN
    RAISE EXCEPTION 'Expected exactly 1 competition named "%" in "%", found %.', c_wedstrijd_naam, c_club_naam, v_aantal;
  END IF;
  -- Lock the competition row so the app cannot change it while this runs.
  SELECT id, status
    INTO v_wedstrijd_id, v_status
    FROM wedstrijden WHERE club_id = v_club_id AND naam = c_wedstrijd_naam
    FOR UPDATE;

  IF v_status IS DISTINCT FROM 'Actief' THEN
    RAISE EXCEPTION 'The competition is not Active (status is "%").', v_status;
  END IF;

  SELECT count(*) INTO v_aantal FROM deelnames
    WHERE wedstrijd_id = v_wedstrijd_id AND uitnodiging_status = 'bevestigd';
  IF v_aantal < 8 THEN
    RAISE EXCEPTION 'The competition has % confirmed participants; at least 8 are needed.', v_aantal;
  END IF;

  -- Extra checks: the fixed results assume the 7-round schedule.
  SELECT count(*) INTO v_aantal FROM rondes WHERE wedstrijd_id = v_wedstrijd_id;
  IF v_aantal <> 7
     OR (SELECT count(DISTINCT ronde_nummer) FROM rondes WHERE wedstrijd_id = v_wedstrijd_id) <> 7
     OR (SELECT min(ronde_nummer) FROM rondes WHERE wedstrijd_id = v_wedstrijd_id) <> 1
     OR (SELECT max(ronde_nummer) FROM rondes WHERE wedstrijd_id = v_wedstrijd_id) <> 7 THEN
    RAISE EXCEPTION 'Expected 7 rounds numbered 1 to 7, found % rounds.', v_aantal;
  END IF;

  -- Every match needs its result row (sets, set_nummer 1), and every round at least 2 matches.
  SELECT count(*) INTO v_aantal
    FROM groepen g JOIN rondes r ON r.id = g.ronde_id
    WHERE r.wedstrijd_id = v_wedstrijd_id
      AND NOT EXISTS (SELECT 1 FROM sets s WHERE s.groep_id = g.id AND s.set_nummer = 1);
  IF v_aantal > 0 THEN
    RAISE EXCEPTION '% matches have no result row (sets, set_nummer 1).', v_aantal;
  END IF;

  SELECT count(*) INTO v_aantal
    FROM rondes r
    WHERE r.wedstrijd_id = v_wedstrijd_id
      AND (SELECT count(*) FROM groepen g WHERE g.ronde_id = r.id) < 2;
  IF v_aantal > 0 THEN
    RAISE EXCEPTION '% rounds have fewer than 2 matches.', v_aantal;
  END IF;

  -- ---------- Competition settings ----------
  -- Total 32 games per match, forfeit 16. speelduur_minuten is not changed.
  UPDATE wedstrijden SET games_per_wedstrijd = c_totaal, forfait_games = c_forfait
    WHERE id = v_wedstrijd_id;

  -- ---------- Clear the existing results of this competition ----------

  -- Points rows (the app recalculates them).
  DELETE FROM punten WHERE wedstrijd_id = v_wedstrijd_id;

  -- Corrections of the result rows of this competition.
  DELETE FROM correcties c
    USING sets s, groepen g, rondes r
    WHERE c.set_id = s.id AND s.groep_id = g.id AND g.ronde_id = r.id AND r.wedstrijd_id = v_wedstrijd_id;

  -- Reminder log of this competition.
  DELETE FROM alerts WHERE wedstrijd_id = v_wedstrijd_id;

  -- Substitutes: the extra groep_spelers rows with is_invaller = true. Planned players stay.
  DELETE FROM groep_spelers gs
    USING groepen g, rondes r
    WHERE gs.groep_id = g.id AND g.ronde_id = r.id AND r.wedstrijd_id = v_wedstrijd_id
      AND gs.is_invaller IS TRUE;

  -- Absent flags.
  UPDATE groep_spelers gs SET afwezig = false
    FROM groepen g, rondes r
    WHERE gs.groep_id = g.id AND g.ronde_id = r.id AND r.wedstrijd_id = v_wedstrijd_id
      AND gs.afwezig IS DISTINCT FROM false;

  -- Scores (the team columns are not touched).
  UPDATE sets s SET games_team1 = NULL, games_team2 = NULL, ingevoerd_op = NULL, ingevoerd_door = NULL
    FROM groepen g, rondes r
    WHERE s.groep_id = g.id AND g.ronde_id = r.id AND r.wedstrijd_id = v_wedstrijd_id;

  -- Outcomes.
  UPDATE groepen g SET status = 'gepland'
    FROM rondes r
    WHERE g.ronde_id = r.id AND r.wedstrijd_id = v_wedstrijd_id;

  -- ---------- Write the fixed results ----------

  FOR v_match IN
    SELECT r.ronde_nummer, g.id AS groep_id, s.id AS set_id, s.team1_speler1_id,
           row_number() OVER (PARTITION BY r.id ORDER BY g.baan_nummer, g.id) AS positie
      FROM rondes r
      JOIN groepen g ON g.ronde_id = r.id
      JOIN sets s ON s.groep_id = g.id AND s.set_nummer = 1
      WHERE r.wedstrijd_id = v_wedstrijd_id AND r.ronde_nummer BETWEEN 1 AND 4
      ORDER BY r.ronde_nummer, g.baan_nummer, g.id
  LOOP
    -- Round 4: only its first match gets a result.
    CONTINUE WHEN v_match.ronde_nummer = 4 AND v_match.positie > 1;

    v_uitkomst := CASE
      WHEN v_match.ronde_nummer = 2 AND v_match.positie = 1 THEN 'forfait_team1'
      WHEN v_match.ronde_nummer = 3 AND v_match.positie = 1 THEN 'speler_afwezig'
      ELSE 'gespeeld'
    END;

    IF v_uitkomst = 'gespeeld' THEN
      v_score_nr := v_score_nr + 1;
      v_idx := ((v_score_nr - 1) % array_length(v_scores, 1)) + 1;
      v_g1 := v_scores[v_idx][1];
      v_g2 := v_scores[v_idx][2];
    ELSIF v_uitkomst = 'forfait_team1' THEN
      v_g1 := 0;         v_g2 := c_forfait;
    ELSE -- speler_afwezig
      v_g1 := c_forfait; v_g2 := c_forfait;
    END IF;

    UPDATE sets SET games_team1 = v_g1, games_team2 = v_g2, ingevoerd_op = now(), ingevoerd_door = NULL
      WHERE id = v_match.set_id;

    IF v_uitkomst = 'speler_afwezig' THEN
      UPDATE groep_spelers SET afwezig = true
        WHERE groep_id = v_match.groep_id AND speler_id = v_match.team1_speler1_id
          AND is_invaller IS NOT TRUE;
      GET DIAGNOSTICS v_rijen = ROW_COUNT;
      IF v_rijen <> 1 THEN
        RAISE EXCEPTION 'Round 3: could not mark the absent player (% rows matched, expected 1).', v_rijen;
      END IF;
    END IF;

    UPDATE groepen SET status = v_uitkomst WHERE id = v_match.groep_id;
  END LOOP;

  -- ---------- Round statuses ----------
  -- Rounds 1-3 closed, round 4 open (its previous round is closed), rounds 5-7 planned.
  -- gestart_op keeps an existing value; afgesloten_op is set only for closed rounds.
  UPDATE rondes SET status = 'Afgesloten', gestart_op = coalesce(gestart_op, now()), afgesloten_op = now()
    WHERE wedstrijd_id = v_wedstrijd_id AND ronde_nummer BETWEEN 1 AND 3;
  UPDATE rondes SET status = 'Open', gestart_op = coalesce(gestart_op, now()), afgesloten_op = NULL
    WHERE wedstrijd_id = v_wedstrijd_id AND ronde_nummer = 4;
  UPDATE rondes SET status = 'Gepland', gestart_op = NULL, afgesloten_op = NULL
    WHERE wedstrijd_id = v_wedstrijd_id AND ronde_nummer BETWEEN 5 AND 7;

  RAISE NOTICE 'Demo results written for competition % (total %, forfait games %). Press Recalculate on the Standings page.',
    v_wedstrijd_id, c_totaal, c_forfait;
END
$$;

-- ============================================================
-- Read-only check, run afterwards:
--
-- SELECT r.ronde_nummer, r.status AS ronde_status, r.gestart_op, r.afgesloten_op,
--        g.baan_nummer, g.status AS uitkomst, s.games_team1, s.games_team2,
--        (SELECT string_agg(sp.voornaam || ' ' || sp.achternaam, ', ')
--           FROM groep_spelers gs JOIN spelers sp ON sp.id = gs.speler_id
--          WHERE gs.groep_id = g.id AND gs.afwezig IS TRUE) AS afwezig,
--        (SELECT count(*) FROM groep_spelers gs
--          WHERE gs.groep_id = g.id AND gs.is_invaller IS TRUE) AS invallers
--   FROM clubs c
--   JOIN wedstrijden w ON w.club_id = c.id
--   JOIN rondes r ON r.wedstrijd_id = w.id
--   JOIN groepen g ON g.ronde_id = r.id
--   LEFT JOIN sets s ON s.groep_id = g.id AND s.set_nummer = 1
--  WHERE c.naam = 'Demo Racketcomp' AND w.naam = 'DEMO Competition'
--  ORDER BY r.ronde_nummer, g.baan_nummer;
--
-- SELECT count(*) AS punten_rijen
--   FROM punten p JOIN wedstrijden w ON w.id = p.wedstrijd_id JOIN clubs c ON c.id = w.club_id
--  WHERE c.naam = 'Demo Racketcomp' AND w.naam = 'DEMO Competition';
-- ============================================================
