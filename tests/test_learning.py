"""Deterministic mastery/evidence tests for CS Book Tutor v2."""
from __future__ import annotations

import os
import shutil
import sqlite3
import sys
import tempfile
import unittest
from datetime import date, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "py"))

from store import (  # noqa: E402
    DomainError,
    assess,
    connect,
    effective_mastery,
    ensure_schema,
    point_history,
    point_status,
    review_interval_days,
    review_reason,
)


class MasteryModelTest(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="cbt-mastery-test-"))
        self.conn = connect(str(self.tmp / "library.sqlite"))
        ensure_schema(self.conn)
        c = self.conn
        c.execute(
            "INSERT INTO books(id,title,format,stored_path,digest,imported_at,language) "
            "VALUES('b','Test','md','x','d','now','en')"
        )
        c.execute(
            "INSERT INTO chapters(id,book_id,ordinal,title,difficulty) VALUES('c','b',1,'Chapter',3)"
        )
        for i, title in enumerate(["A", "B", "C", "D"], start=1):
            c.execute(
                "INSERT INTO knowledge_points(id,book_id,chapter_id,ordinal,title,status) "
                "VALUES(?,?,?,?,?,'unlearned')",
                (f"kp{i}", "b", "c", i, title),
            )
        c.commit()

    def tearDown(self):
        self.conn.close()
        shutil.rmtree(self.tmp, ignore_errors=True)

    def _assess(self, correct, point_results, total=2):
        # The backend requires at least two point results when a chapter has
        # more than one point; add an auxiliary point so single-point assertions
        # still exercise the intended point.
        results = list(point_results)
        if len(results) == 1:
            results.append({"pointId": "kp2", "correct": True, "questionKey": "aux"})
        return assess(self.conn, "b", "c", correct, total, "learner answer", None, results)

    def test_first_correct_does_not_jump_to_100(self):
        result = self._assess(1, [{"pointId": "kp1", "correct": True, "questionKey": "q1", "difficulty": 3}], total=1)
        point = self.conn.execute("SELECT * FROM knowledge_points WHERE id='kp1'").fetchone()
        self.assertGreater(point["mastery"], 0)
        self.assertLess(point["mastery"], 60)
        self.assertEqual(point["attempts"], 1)
        self.assertEqual(point["status"], "introduced")
        self.assertEqual(result["knowledgePointsUpdated"], 2)

    def test_same_question_has_weaker_effect_than_new_question(self):
        first = self._assess(1, [{"pointId": "kp1", "correct": True, "questionKey": "same", "difficulty": 3}], total=1)
        second = self._assess(1, [{"pointId": "kp1", "correct": True, "questionKey": "same", "difficulty": 3}], total=1)
        third = self._assess(1, [{"pointId": "kp1", "correct": True, "questionKey": "new", "difficulty": 3}], total=1)
        same_gain = second["pointChanges"][0]["after"] - second["pointChanges"][0]["before"]
        new_gain = third["pointChanges"][0]["after"] - third["pointChanges"][0]["before"]
        self.assertGreater(new_gain, same_gain)
        point = self.conn.execute("SELECT * FROM knowledge_points WHERE id='kp1'").fetchone()
        self.assertEqual(point["distinct_questions"], 2)
        self.assertEqual(point["attempts"], 3)

    def test_wrong_answer_drops_without_halving_and_resets_streak(self):
        for key in ("q1", "q2", "q3"):
            self._assess(1, [{"pointId": "kp1", "correct": True, "questionKey": key, "difficulty": 3}], total=1)
        before = self.conn.execute("SELECT mastery, streak FROM knowledge_points WHERE id='kp1'").fetchone()
        result = self._assess(0, [{"pointId": "kp1", "correct": False, "questionKey": "q4", "difficulty": 3}], total=1)
        after = self.conn.execute("SELECT mastery, streak, last_result FROM knowledge_points WHERE id='kp1'").fetchone()
        self.assertLess(after["mastery"], before["mastery"])
        self.assertGreater(after["mastery"], before["mastery"] * 0.3)
        self.assertEqual(after["streak"], 0)
        self.assertEqual(after["last_result"], "wrong")
        self.assertEqual(result["pointChanges"][0]["status"], "introduced")

    def test_attempt_history_is_persisted(self):
        self._assess(1, [{"pointId": "kp1", "correct": True, "questionKey": "a", "difficulty": 2}], total=1)
        self._assess(0, [{"pointId": "kp1", "correct": False, "questionKey": "b", "difficulty": 4}], total=1)
        count = self.conn.execute("SELECT COUNT(*) FROM point_attempts WHERE point_id='kp1'").fetchone()[0]
        self.assertEqual(count, 2)
        point = self.conn.execute("SELECT * FROM knowledge_points WHERE id='kp1'").fetchone()
        self.assertEqual(point["correct_count"], 1)
        self.assertEqual(point["wrong_count"], 1)

    def test_point_history_and_review_reason(self):
        self._assess(1, [{"pointId": "kp1", "correct": True, "questionKey": "a", "difficulty": 2}], total=1)
        self._assess(0, [{"pointId": "kp1", "correct": False, "questionKey": "b", "difficulty": 3}], total=1)
        history = point_history(self.conn, "b", "kp1", 10)
        self.assertEqual(history["point"]["correctCount"], 1)
        self.assertEqual(history["point"]["wrongCount"], 1)
        self.assertEqual(len(history["attempts"]), 2)
        self.assertIn("当前掌握度", history["reason"])
        self.assertTrue(review_reason(self.conn, "c"))

    def test_point_results_required(self):
        with self.assertRaises(DomainError):
            self._assess(1, [], total=1)

    def test_decay_and_intervals(self):
        old = (date.today() - timedelta(days=400)).isoformat()
        self.assertLess(effective_mastery(90, old), 90)
        self.assertEqual(effective_mastery(90, date.today().isoformat()), 90)
        self.assertEqual(review_interval_days(30, 0), 1)
        self.assertGreater(review_interval_days(95, 4), review_interval_days(95, 0))
        self.assertEqual(point_status(0, 0, 0, 0), "unlearned")
        self.assertEqual(point_status(5, 95, 4, 5), "proficient")


class MigrationTest(unittest.TestCase):
    def test_v1_database_migrates_without_losing_points(self):
        tmp = Path(tempfile.mkdtemp(prefix="cbt-migration-test-"))
        try:
            db = tmp / "library.sqlite"
            raw = sqlite3.connect(db)
            raw.executescript(
                """
                CREATE TABLE books(id TEXT PRIMARY KEY, title TEXT, digest TEXT);
                CREATE TABLE chapters(id TEXT PRIMARY KEY, book_id TEXT, ordinal INTEGER);
                CREATE TABLE knowledge_points(
                  id TEXT PRIMARY KEY, book_id TEXT, chapter_id TEXT, ordinal INTEGER,
                  title TEXT, mastery REAL, attempts INTEGER, review_due TEXT, updated_at TEXT
                );
                INSERT INTO books(id,title) VALUES('b','Old Book');
                INSERT INTO chapters(id,book_id) VALUES('c','b');
                INSERT INTO knowledge_points VALUES('kp','b','c',1,'Old Point',80,2,'2026-01-01','2026-01-01T00:00:00');
                PRAGMA user_version=1;
                """
            )
            raw.commit()
            raw.close()
            conn = connect(str(db))
            ensure_schema(conn)
            self.assertEqual(conn.execute("PRAGMA user_version").fetchone()[0], 2)
            row = conn.execute("SELECT * FROM knowledge_points WHERE id='kp'").fetchone()
            self.assertEqual(row["mastery"], 80)
            self.assertEqual(row["attempts"], 2)
            self.assertEqual(row["correct_count"], 2)
            self.assertEqual(row["wrong_count"], 0)
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM point_attempts").fetchone()[0], 0)
            conn.close()
        finally:
            shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    unittest.main(verbosity=2)