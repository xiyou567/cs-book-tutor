"""SQLite persistence and domain logic for CS Book Tutor."""
from __future__ import annotations

import base64
import hashlib
import json
import os
import re
import sqlite3
import uuid
from datetime import date, datetime, timedelta
from typing import Any, Iterable

from extract import (
    ExtractError,
    ExtractedBook,
    book_id_for,
    count_words,
    file_digest,
    safe_name,
    split_chunks,
)

SCHEMA_VERSION = 2


def now_iso() -> str:
    return datetime.now().astimezone().isoformat(timespec="seconds")


def today_iso() -> str:
    return date.today().isoformat()


def jdump(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def jload(value: str | None, fallback: Any = None) -> Any:
    if not value:
        return [] if fallback is None else fallback
    try:
        return json.loads(value)
    except Exception:
        return [] if fallback is None else fallback


def connect(db_path: str) -> sqlite3.Connection:
    os.makedirs(os.path.dirname(db_path), exist_ok=True)
    conn = sqlite3.connect(db_path, timeout=20)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA journal_mode = WAL")
    conn.execute("PRAGMA synchronous = NORMAL")
    conn.execute("PRAGMA busy_timeout = 20000")
    return conn


def _table_columns(conn: sqlite3.Connection, table: str) -> set[str]:
    return {row[1] for row in conn.execute(f"PRAGMA table_info({table})").fetchall()}


def _migrate_v2(conn: sqlite3.Connection) -> None:
    """Add evidence/history columns without dropping or rewriting user data."""
    conn.execute("BEGIN IMMEDIATE")
    try:
        columns = _table_columns(conn, "knowledge_points")
        additions = {
            "correct_count": "INTEGER NOT NULL DEFAULT 0",
            "wrong_count": "INTEGER NOT NULL DEFAULT 0",
            "streak": "INTEGER NOT NULL DEFAULT 0",
            "last_result": "TEXT",
            "last_answered_at": "TEXT",
            "distinct_questions": "INTEGER NOT NULL DEFAULT 0",
            "status": "TEXT NOT NULL DEFAULT 'unlearned'",
        }
        for name, definition in additions.items():
            if name not in columns:
                conn.execute(f"ALTER TABLE knowledge_points ADD COLUMN {name} {definition}")
        conn.execute(
            """CREATE TABLE IF NOT EXISTS point_attempts (
              id TEXT PRIMARY KEY,
              book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
              chapter_id TEXT NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
              point_id TEXT NOT NULL REFERENCES knowledge_points(id) ON DELETE CASCADE,
              correct INTEGER NOT NULL,
              difficulty INTEGER NOT NULL DEFAULT 3,
              question_key TEXT,
              mastery_before REAL NOT NULL DEFAULT 0,
              mastery_after REAL NOT NULL DEFAULT 0,
              weight REAL NOT NULL DEFAULT 1,
              created_at TEXT NOT NULL
            )"""
        )
        conn.execute("CREATE INDEX IF NOT EXISTS idx_point_attempts_point ON point_attempts(point_id, created_at)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_point_attempts_book ON point_attempts(book_id, created_at)")
        # Conservative backfill from the legacy attempts/mastery fields. The old
        # schema did not store per-attempt evidence, so old points start with a
        # synthetic history and can rise/fall from the next real answer onward.
        conn.execute(
            """UPDATE knowledge_points SET
              correct_count = CASE WHEN attempts > 0 THEN CAST(ROUND(attempts * mastery / 100.0) AS INTEGER) ELSE 0 END,
              wrong_count = CASE WHEN attempts > 0 THEN attempts - CAST(ROUND(attempts * mastery / 100.0) AS INTEGER) ELSE 0 END,
              last_answered_at = COALESCE(last_answered_at, updated_at),
              last_result = CASE WHEN attempts > 0 THEN CASE WHEN mastery >= 50 THEN 'correct' ELSE 'wrong' END ELSE NULL END,
              distinct_questions = CASE WHEN attempts > 0 THEN attempts ELSE 0 END,
              status = CASE
                WHEN attempts = 0 THEN 'unlearned'
                WHEN mastery >= 85 AND attempts >= 4 THEN 'proficient'
                WHEN mastery >= 70 AND attempts >= 3 THEN 'mastered'
                WHEN mastery >= 45 THEN 'learning'
                ELSE 'introduced'
              END
            WHERE last_answered_at IS NULL"""
        )
        conn.execute("PRAGMA user_version = 2")
        conn.commit()
    except Exception:
        conn.rollback()
        raise


def ensure_schema(conn: sqlite3.Connection) -> None:
    version = conn.execute("PRAGMA user_version").fetchone()[0]
    # Additive tables are created even on an existing database; they are not a
    # destructive migration, so an old v1 library keeps working.
    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS note_images (
          id TEXT PRIMARY KEY,
          note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
          book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
          path TEXT NOT NULL,
          mime TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_note_images_note ON note_images(note_id);
        """
    )
    conn.commit()
    if version >= SCHEMA_VERSION:
        return
    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS books (
          id TEXT PRIMARY KEY,
          title TEXT NOT NULL,
          author TEXT,
          edition TEXT,
          format TEXT NOT NULL,
          source_path TEXT,
          stored_path TEXT NOT NULL,
          digest TEXT NOT NULL,
          imported_at TEXT NOT NULL,
          page_count INTEGER NOT NULL DEFAULT 0,
          word_count INTEGER NOT NULL DEFAULT 0,
          language TEXT,
          metadata_json TEXT NOT NULL DEFAULT '{}',
          toc_json TEXT NOT NULL DEFAULT '[]',
          thesis TEXT,
          book_summary TEXT,
          structure_summary TEXT,
          reading_advice TEXT,
          analysis_status TEXT NOT NULL DEFAULT 'pending',
          analysis_version INTEGER NOT NULL DEFAULT 1,
          updated_at TEXT
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_books_digest ON books(digest);

        CREATE TABLE IF NOT EXISTS chapters (
          id TEXT PRIMARY KEY,
          book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
          ordinal INTEGER NOT NULL,
          title TEXT NOT NULL,
          level INTEGER NOT NULL DEFAULT 1,
          start_page INTEGER,
          end_page INTEGER,
          char_count INTEGER NOT NULL DEFAULT 0,
          summary TEXT,
          core_topics TEXT NOT NULL DEFAULT '[]',
          key_points TEXT NOT NULL DEFAULT '[]',
          difficulty INTEGER,
          tier TEXT,
          needs_practice INTEGER NOT NULL DEFAULT 0,
          dependencies TEXT NOT NULL DEFAULT '[]',
          status TEXT NOT NULL DEFAULT 'parsed',
          study_status TEXT NOT NULL DEFAULT 'not_started',
          mastery REAL NOT NULL DEFAULT 0,
          questions_total INTEGER NOT NULL DEFAULT 0,
          questions_correct INTEGER NOT NULL DEFAULT 0,
          analyzed_at TEXT,
          UNIQUE(book_id, ordinal)
        );
        CREATE INDEX IF NOT EXISTS idx_chapters_book ON chapters(book_id, ordinal);

        CREATE TABLE IF NOT EXISTS chunks (
          id TEXT PRIMARY KEY,
          book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
          chapter_id TEXT NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
          ordinal INTEGER NOT NULL,
          text TEXT NOT NULL,
          page_start INTEGER,
          page_end INTEGER,
          char_start INTEGER,
          char_end INTEGER,
          analyzed INTEGER NOT NULL DEFAULT 0,
          UNIQUE(chapter_id, ordinal)
        );
        CREATE INDEX IF NOT EXISTS idx_chunks_book ON chunks(book_id, chapter_id, ordinal);
        CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(
          text, content='chunks', content_rowid='rowid', tokenize='unicode61'
        );
        CREATE TRIGGER IF NOT EXISTS chunks_ai AFTER INSERT ON chunks BEGIN
          INSERT INTO chunks_fts(rowid, text) VALUES (new.rowid, new.text);
        END;
        CREATE TRIGGER IF NOT EXISTS chunks_ad AFTER DELETE ON chunks BEGIN
          INSERT INTO chunks_fts(chunks_fts, rowid, text) VALUES ('delete', old.rowid, old.text);
        END;
        CREATE TRIGGER IF NOT EXISTS chunks_au AFTER UPDATE OF text ON chunks BEGIN
          INSERT INTO chunks_fts(chunks_fts, rowid, text) VALUES ('delete', old.rowid, old.text);
          INSERT INTO chunks_fts(rowid, text) VALUES (new.rowid, new.text);
        END;

        CREATE TABLE IF NOT EXISTS pages (
          book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
          page_no INTEGER NOT NULL,
          text TEXT NOT NULL,
          PRIMARY KEY(book_id, page_no)
        );

        CREATE TABLE IF NOT EXISTS knowledge_points (
          id TEXT PRIMARY KEY,
          book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
          chapter_id TEXT NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
          ordinal INTEGER NOT NULL,
          title TEXT NOT NULL,
          mastery REAL NOT NULL DEFAULT 0,
          attempts INTEGER NOT NULL DEFAULT 0,
          review_due TEXT,
          updated_at TEXT,
          UNIQUE(chapter_id, ordinal)
        );
        CREATE INDEX IF NOT EXISTS idx_points_book ON knowledge_points(book_id, chapter_id);

        CREATE TABLE IF NOT EXISTS learner_profiles (
          book_id TEXT PRIMARY KEY REFERENCES books(id) ON DELETE CASCADE,
          background TEXT,
          goal TEXT,
          target_level TEXT,
          daily_minutes INTEGER NOT NULL DEFAULT 45,
          learning_style TEXT NOT NULL DEFAULT 'balanced',
          deadline TEXT,
          extra TEXT,
          updated_at TEXT
        );

        CREATE TABLE IF NOT EXISTS plans (
          id TEXT PRIMARY KEY,
          book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
          version INTEGER NOT NULL DEFAULT 1,
          status TEXT NOT NULL DEFAULT 'draft',
          rationale TEXT,
          preferences_json TEXT NOT NULL DEFAULT '{}',
          created_at TEXT NOT NULL,
          confirmed_at TEXT,
          total_minutes INTEGER NOT NULL DEFAULT 0,
          paused_at TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_plans_book ON plans(book_id, created_at);

        CREATE TABLE IF NOT EXISTS plan_units (
          id TEXT PRIMARY KEY,
          plan_id TEXT NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
          book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
          chapter_id TEXT REFERENCES chapters(id) ON DELETE SET NULL,
          ordinal INTEGER NOT NULL,
          kind TEXT NOT NULL,
          title TEXT NOT NULL,
          minutes INTEGER NOT NULL,
          day_index INTEGER NOT NULL DEFAULT 0,
          scheduled_date TEXT,
          status TEXT NOT NULL DEFAULT 'pending',
          cursor_char INTEGER NOT NULL DEFAULT 0,
          started_at TEXT,
          completed_at TEXT,
          actual_minutes INTEGER,
          notes TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_units_plan ON plan_units(plan_id, ordinal);
        CREATE INDEX IF NOT EXISTS idx_units_book ON plan_units(book_id, scheduled_date, ordinal);

        CREATE TABLE IF NOT EXISTS plan_revisions (
          id TEXT PRIMARY KEY,
          book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
          plan_id TEXT NOT NULL,
          version INTEGER NOT NULL,
          reason TEXT,
          created_at TEXT NOT NULL,
          diff_json TEXT NOT NULL DEFAULT '{}',
          snapshot_json TEXT NOT NULL DEFAULT '{}'
        );

        CREATE TABLE IF NOT EXISTS study_logs (
          id TEXT PRIMARY KEY,
          book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
          chapter_id TEXT,
          unit_id TEXT,
          kind TEXT NOT NULL DEFAULT 'study',
          minutes INTEGER NOT NULL DEFAULT 0,
          started_at TEXT,
          ended_at TEXT NOT NULL,
          notes TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_logs_book ON study_logs(book_id, ended_at);

        CREATE TABLE IF NOT EXISTS assessments (
          id TEXT PRIMARY KEY,
          book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
          chapter_id TEXT NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
          unit_id TEXT,
          correct INTEGER NOT NULL,
          total INTEGER NOT NULL,
          score REAL NOT NULL,
          mastery REAL NOT NULL,
          evidence TEXT NOT NULL,
          point_results_json TEXT NOT NULL DEFAULT '[]',
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_assessments_book ON assessments(book_id, created_at);

        CREATE TABLE IF NOT EXISTS notes (
          id TEXT PRIMARY KEY,
          book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
          chapter_id TEXT,
          content TEXT NOT NULL,
          tags_json TEXT NOT NULL DEFAULT '[]',
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_notes_book ON notes(book_id, created_at);

        CREATE TABLE IF NOT EXISTS reviews (
          id TEXT PRIMARY KEY,
          book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
          chapter_id TEXT NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
          due_at TEXT NOT NULL,
          interval_days INTEGER NOT NULL DEFAULT 1,
          status TEXT NOT NULL DEFAULT 'pending',
          completed_at TEXT,
          lapses INTEGER NOT NULL DEFAULT 0,
          UNIQUE(book_id, chapter_id)
        );
        CREATE INDEX IF NOT EXISTS idx_reviews_due ON reviews(book_id, status, due_at);

        CREATE TABLE IF NOT EXISTS reminders (
          id TEXT PRIMARY KEY,
          book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
          schedule_id TEXT NOT NULL,
          kind TEXT NOT NULL,
          title TEXT NOT NULL,
          timing_json TEXT NOT NULL DEFAULT '{}',
          active INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS analysis_cursors (
          book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
          chapter_id TEXT NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
          next_chunk INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY(book_id, chapter_id)
        );
        CREATE TABLE IF NOT EXISTS analysis_reads (
          book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
          chapter_id TEXT NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
          chunk_id TEXT NOT NULL,
          read_at TEXT NOT NULL,
          PRIMARY KEY(chapter_id, chunk_id)
        );
        """
    )
    conn.commit()
    if version < 1:
        conn.execute("PRAGMA user_version = 1")
        conn.commit()
        version = 1
    if version < 2:
        _migrate_v2(conn)


# ---------------------------------------------------------------------------
# serialization
# ---------------------------------------------------------------------------

def book_dict(row: sqlite3.Row | None) -> dict | None:
    if row is None:
        return None
    return {
        "id": row["id"],
        "title": row["title"],
        "author": row["author"],
        "edition": row["edition"],
        "format": row["format"],
        "sourcePath": row["source_path"],
        "storedPath": row["stored_path"],
        "importedAt": row["imported_at"],
        "pageCount": row["page_count"],
        "wordCount": row["word_count"],
        "language": row["language"],
        "metadata": jload(row["metadata_json"], {}),
        "toc": jload(row["toc_json"], []),
        "thesis": row["thesis"],
        "bookSummary": row["book_summary"],
        "structureSummary": row["structure_summary"],
        "readingAdvice": row["reading_advice"],
        "analysisStatus": row["analysis_status"],
        "analysisVersion": row["analysis_version"],
        "updatedAt": row["updated_at"],
    }


def chapter_dict(row: sqlite3.Row) -> dict:
    return {
        "id": row["id"],
        "bookId": row["book_id"],
        "ordinal": row["ordinal"],
        "title": row["title"],
        "level": row["level"],
        "startPage": row["start_page"],
        "endPage": row["end_page"],
        "charCount": row["char_count"],
        "summary": row["summary"],
        "coreTopics": jload(row["core_topics"]),
        "keyPoints": jload(row["key_points"]),
        "difficulty": row["difficulty"],
        "tier": row["tier"],
        "needsPractice": bool(row["needs_practice"]),
        "dependencies": jload(row["dependencies"]),
        "status": row["status"],
        "studyStatus": row["study_status"],
        "mastery": round(float(row["mastery"] or 0), 1),
        "questionsTotal": row["questions_total"],
        "questionsCorrect": row["questions_correct"],
        "analyzedAt": row["analyzed_at"],
    }


def get_book(conn: sqlite3.Connection, book_id: str) -> sqlite3.Row:
    row = conn.execute("SELECT * FROM books WHERE id = ?", (book_id,)).fetchone()
    if row is None:
        raise DomainError("book_not_found", f"Book not found: {book_id}")
    return row


def book_storage(conn: sqlite3.Connection, book_id: str) -> dict:
    row = get_book(conn, book_id)
    return {"bookId": book_id, "storedPath": row["stored_path"]}


def list_books(conn: sqlite3.Connection) -> list[dict]:
    rows = conn.execute("SELECT * FROM books ORDER BY imported_at DESC").fetchall()
    out = []
    for row in rows:
        item = book_dict(row)
        cov = coverage(conn, row["id"])
        item["coverage"] = cov
        plan = active_plan(conn, row["id"])
        item["planStatus"] = plan["status"] if plan else None
        item["progress"] = progress_summary(conn, row["id"])
        out.append(item)
    return out


class DomainError(Exception):
    def __init__(self, code: str, message: str, details: dict | None = None):
        super().__init__(message)
        self.code = code
        self.message = message
        self.details = details or {}


# ---------------------------------------------------------------------------
# coverage / progress
# ---------------------------------------------------------------------------

def coverage(conn: sqlite3.Connection, book_id: str) -> dict:
    chapters = conn.execute(
        "SELECT COUNT(*) total, SUM(CASE WHEN status='analyzed' THEN 1 ELSE 0 END) analyzed FROM chapters WHERE book_id=?",
        (book_id,),
    ).fetchone()
    chunks = conn.execute(
        "SELECT COUNT(*) total, SUM(analyzed) analyzed, COALESCE(SUM(LENGTH(text)),0) chars, "
        "COALESCE(SUM(CASE WHEN analyzed=1 THEN LENGTH(text) ELSE 0 END),0) analyzed_chars "
        "FROM chunks WHERE book_id=?",
        (book_id,),
    ).fetchone()
    total = int(chapters["total"] or 0)
    analyzed = int(chapters["analyzed"] or 0)
    total_chars = int(chunks["chars"] or 0)
    analyzed_chars = int(chunks["analyzed_chars"] or 0)
    percent = round(analyzed_chars / total_chars * 100, 1) if total_chars else 0.0
    return {
        "totalChapters": total,
        "parsedChapters": total,
        "analyzedChapters": analyzed,
        "pendingChapters": max(0, total - analyzed),
        "totalChunks": int(chunks["total"] or 0),
        "analyzedChunks": int(chunks["analyzed"] or 0),
        "percent": percent,
        "complete": total > 0 and analyzed == total,
    }


def progress_summary(conn: sqlite3.Connection, book_id: str) -> dict:
    total_chapters = conn.execute("SELECT COUNT(*) FROM chapters WHERE book_id=?", (book_id,)).fetchone()[0]
    plan_row = conn.execute(
        "SELECT id FROM plans WHERE book_id=? ORDER BY created_at DESC LIMIT 1", (book_id,)
    ).fetchone()
    if plan_row:
        completed = conn.execute(
            "SELECT COUNT(DISTINCT chapter_id) FROM plan_units WHERE plan_id=? AND chapter_id IS NOT NULL "
            "AND kind='study' AND status='completed'",
            (plan_row["id"],),
        ).fetchone()[0]
    else:
        completed = conn.execute(
            "SELECT COUNT(*) FROM chapters WHERE book_id=? AND study_status='completed'", (book_id,)
        ).fetchone()[0]
    mastery = conn.execute(
        "SELECT COALESCE(AVG(mastery),0) FROM chapters WHERE book_id=?", (book_id,)
    ).fetchone()[0]
    points = conn.execute(
        "SELECT COUNT(*) total, SUM(CASE WHEN mastery>=80 THEN 1 ELSE 0 END) mastered, "
        "SUM(CASE WHEN attempts>0 AND mastery<60 THEN 1 ELSE 0 END) weak "
        "FROM knowledge_points WHERE book_id=?",
        (book_id,),
    ).fetchone()
    minutes = conn.execute(
        "SELECT COALESCE(SUM(minutes),0) FROM study_logs WHERE book_id=?", (book_id,)
    ).fetchone()[0]
    return {
        "totalChapters": total_chapters,
        "completedChapters": completed,
        "chapterCompletion": round(completed / total_chapters * 100, 1) if total_chapters else 0,
        "mastery": round(float(mastery or 0), 1),
        "knowledgePoints": int(points["total"] or 0),
        "masteredPoints": int(points["mastered"] or 0),
        "weakPoints": int(points["weak"] or 0),
        "totalMinutes": int(minutes or 0),
    }


def overview(conn: sqlite3.Connection, book_id: str) -> dict:
    row = get_book(conn, book_id)
    chapters = [chapter_dict(r) for r in conn.execute(
        "SELECT * FROM chapters WHERE book_id=? ORDER BY ordinal", (book_id,)
    ).fetchall()]
    points = [dict(r) for r in conn.execute(
        "SELECT * FROM knowledge_points WHERE book_id=? ORDER BY chapter_id, ordinal", (book_id,)
    ).fetchall()]
    reviews = [dict(r) for r in conn.execute(
        "SELECT * FROM reviews WHERE book_id=? ORDER BY due_at", (book_id,)
    ).fetchall()]
    notes = [dict(r) for r in conn.execute(
        "SELECT * FROM notes WHERE book_id=? ORDER BY created_at DESC LIMIT 12", (book_id,)
    ).fetchall()]
    reminders = [dict(r) for r in conn.execute(
        "SELECT * FROM reminders WHERE book_id=? ORDER BY created_at DESC", (book_id,)
    ).fetchall()]
    profile = profile_get(conn, book_id)
    plan = active_plan(conn, book_id)
    calendar_rows = calendar(conn, book_id)
    if plan:
        by_chapter: dict[str, list[str]] = {}
        for unit in plan["units"]:
            if unit["kind"] == "study" and unit["chapterId"]:
                by_chapter.setdefault(unit["chapterId"], []).append(unit["status"])
        for chapter in chapters:
            statuses = by_chapter.get(chapter["id"])
            if not statuses:
                continue
            if statuses and all(s == "completed" for s in statuses):
                chapter["studyStatus"] = "completed"
            elif any(s in ("completed", "in_progress") for s in statuses):
                chapter["studyStatus"] = "in_progress"
    return {
        "book": book_dict(row),
        "coverage": coverage(conn, book_id),
        "chapters": chapters,
        "knowledgePoints": [
            {
                "id": p["id"], "chapterId": p["chapter_id"], "title": p["title"],
                "mastery": round(float(p["mastery"]), 1),
                "effectiveMastery": effective_mastery(p["mastery"], p["last_answered_at"]),
                "attempts": p["attempts"],
                "correctCount": p["correct_count"],
                "wrongCount": p["wrong_count"],
                "streak": p["streak"],
                "distinctQuestions": p["distinct_questions"],
                "status": p["status"],
                "lastResult": p["last_result"],
                "lastAnsweredAt": p["last_answered_at"],
                "reviewDue": p["review_due"],
            }
            for p in points
        ],
        "reviews": [
            {
                "id": r["id"], "chapterId": r["chapter_id"], "dueAt": r["due_at"],
                "intervalDays": r["interval_days"], "status": r["status"],
                "completedAt": r["completed_at"], "lapses": r["lapses"],
                "reason": review_reason(conn, r["chapter_id"]),
            }
            for r in reviews
        ],
        "notes": [
            {
                "id": n["id"], "chapterId": n["chapter_id"], "content": n["content"],
                "tags": jload(n["tags_json"]), "createdAt": n["created_at"],
                "images": [
                    {
                        "id": img["id"],
                        "mime": img["mime"],
                        "url": f"/cs-book-tutor/api/note-image?bookId={book_id}&imageId={img['id']}",
                    }
                    for img in conn.execute(
                        "SELECT id, mime FROM note_images WHERE note_id=? ORDER BY created_at",
                        (n["id"],),
                    ).fetchall()
                ],
            }
            for n in notes
        ],
        "profile": profile,
        "plan": plan,
        "progress": progress_summary(conn, book_id),
        "calendar": calendar_rows,
        "streak": streak(calendar_rows),
        "weeklyTrend": weekly_trend(conn, book_id),
        "estimated": estimated_completion(conn, book_id),
        "reminders": reminders,
    }


# ---------------------------------------------------------------------------
# import
# ---------------------------------------------------------------------------

def import_book(conn: sqlite3.Connection, source_path: str, stored_path: str,
                extracted: ExtractedBook, digest: str) -> dict:
    existing = conn.execute("SELECT id FROM books WHERE digest=?", (digest,)).fetchone()
    if existing:
        return {"bookId": existing["id"], "duplicate": True}
    book_id = book_id_for(extracted.title, digest)
    base = book_id
    n = 2
    while conn.execute("SELECT 1 FROM books WHERE id=?", (book_id,)).fetchone():
        book_id = f"{base}-{n}"
        n += 1
    ts = now_iso()
    conn.execute(
        """INSERT INTO books(id,title,author,edition,format,source_path,stored_path,digest,
        imported_at,page_count,word_count,language,metadata_json,toc_json,analysis_status,updated_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,'pending',?)""",
        (
            book_id, extracted.title, extracted.author, extracted.edition, extracted.fmt,
            source_path, stored_path, digest, ts, extracted.page_count,
            extracted.word_count, extracted.language, jdump(extracted.metadata),
            jdump(extracted.toc), ts,
        ),
    )
    for page_no, page_text in enumerate(extracted.pages, start=1):
        conn.execute(
            "INSERT INTO pages(book_id,page_no,text) VALUES(?,?,?)",
            (book_id, page_no, page_text),
        )
    for idx, ch in enumerate(extracted.chapters):
        chapter_id = f"{book_id}-c{idx + 1:03d}"
        text = ch.text
        conn.execute(
            """INSERT INTO chapters(id,book_id,ordinal,title,level,start_page,end_page,
            char_count,status) VALUES(?,?,?,?,?,?,?,?,'parsed')""",
            (chapter_id, book_id, idx + 1, ch.title, ch.level, ch.start_page, ch.end_page, len(text)),
        )
        for seq, chunk in enumerate(split_chunks(text)):
            chunk_id = f"{chapter_id}-k{seq + 1:03d}"
            conn.execute(
                """INSERT INTO chunks(id,book_id,chapter_id,ordinal,text,page_start,page_end,
                char_start,char_end,analyzed) VALUES(?,?,?,?,?,?,?,?,?,0)""",
                (
                    chunk_id, book_id, chapter_id, seq, chunk["text"],
                    chunk["page_start"], chunk["page_end"], chunk["char_start"], chunk["char_end"],
                ),
            )
    conn.commit()
    return {"bookId": book_id, "duplicate": False}


# ---------------------------------------------------------------------------
# profile / plan
# ---------------------------------------------------------------------------

def profile_get(conn: sqlite3.Connection, book_id: str) -> dict | None:
    row = conn.execute("SELECT * FROM learner_profiles WHERE book_id=?", (book_id,)).fetchone()
    if row is None:
        return None
    return {
        "bookId": row["book_id"],
        "background": row["background"],
        "goal": row["goal"],
        "targetLevel": row["target_level"],
        "dailyMinutes": row["daily_minutes"],
        "learningStyle": row["learning_style"],
        "deadline": row["deadline"],
        "extra": row["extra"],
        "updatedAt": row["updated_at"],
    }


def profile_set(conn: sqlite3.Connection, book_id: str, data: dict) -> dict:
    get_book(conn, book_id)
    daily = int(data.get("dailyMinutes") or 45)
    if not 10 <= daily <= 720:
        raise DomainError("invalid_profile", "dailyMinutes must be between 10 and 720")
    style = data.get("learningStyle") or "balanced"
    if style not in ("theory", "practice", "balanced"):
        raise DomainError("invalid_profile", "learningStyle must be theory, practice, or balanced")
    deadline = (data.get("deadline") or "").strip() or None
    if deadline:
        try:
            parsed = date.fromisoformat(deadline)
        except ValueError as exc:
            raise DomainError("invalid_profile", "deadline must be YYYY-MM-DD") from exc
        if parsed < date.today():
            raise DomainError("invalid_profile", "deadline cannot be in the past")
    conn.execute(
        """INSERT INTO learner_profiles(book_id,background,goal,target_level,daily_minutes,
        learning_style,deadline,extra,updated_at) VALUES(?,?,?,?,?,?,?,?,?)
        ON CONFLICT(book_id) DO UPDATE SET background=excluded.background,goal=excluded.goal,
        target_level=excluded.target_level,daily_minutes=excluded.daily_minutes,
        learning_style=excluded.learning_style,deadline=excluded.deadline,
        extra=excluded.extra,updated_at=excluded.updated_at""",
        (
            book_id, data.get("background"), data.get("goal"), data.get("targetLevel"),
            daily, style, deadline, data.get("extra"), now_iso(),
        ),
    )
    conn.commit()
    return profile_get(conn, book_id)


def active_plan(conn: sqlite3.Connection, book_id: str) -> dict | None:
    row = conn.execute(
        "SELECT * FROM plans WHERE book_id=? ORDER BY created_at DESC LIMIT 1", (book_id,)
    ).fetchone()
    if row is None:
        return None
    return plan_dict(conn, row)


def plan_dict(conn: sqlite3.Connection, row: sqlite3.Row) -> dict:
    units = []
    for u in conn.execute(
        "SELECT * FROM plan_units WHERE plan_id=? ORDER BY day_index, ordinal", (row["id"],)
    ).fetchall():
        units.append({
            "id": u["id"], "planId": u["plan_id"], "bookId": u["book_id"],
            "chapterId": u["chapter_id"], "ordinal": u["ordinal"], "kind": u["kind"],
            "title": u["title"], "minutes": u["minutes"], "dayIndex": u["day_index"],
            "scheduledDate": u["scheduled_date"], "status": u["status"],
            "cursorChar": u["cursor_char"], "startedAt": u["started_at"],
            "completedAt": u["completed_at"], "actualMinutes": u["actual_minutes"],
            "notes": u["notes"],
        })
    days = []
    for u in units:
        if not days or days[-1]["date"] != u["scheduledDate"]:
            days.append({"date": u["scheduledDate"], "minutes": 0, "units": []})
        days[-1]["minutes"] += u["minutes"]
        days[-1]["units"].append(u["id"])
    return {
        "id": row["id"],
        "bookId": row["book_id"],
        "version": row["version"],
        "status": row["status"],
        "rationale": row["rationale"],
        "preferences": jload(row["preferences_json"], {}),
        "createdAt": row["created_at"],
        "confirmedAt": row["confirmed_at"],
        "totalMinutes": row["total_minutes"],
        "pausedAt": row["paused_at"],
        "units": units,
        "days": days,
        "summary": plan_summary(units),
    }


def plan_summary(units: list[dict]) -> dict:
    total = len(units)
    done = sum(1 for u in units if u["status"] == "completed")
    minutes = sum(int(u["minutes"] or 0) for u in units)
    done_minutes = sum(int(u["actualMinutes"] or u["minutes"] or 0) for u in units if u["status"] == "completed")
    return {
        "units": total,
        "completedUnits": done,
        "completion": round(done / total * 100, 1) if total else 0,
        "plannedMinutes": minutes,
        "completedMinutes": done_minutes,
    }


def _dep_graph(chapters: list[dict]) -> list[str]:
    by_id = {c["id"]: c for c in chapters}
    indeg = {c["id"]: 0 for c in chapters}
    edges: dict[str, list[str]] = {c["id"]: [] for c in chapters}
    for c in chapters:
        deps = [d for d in c.get("dependencies", []) if d in by_id and d != c["id"]]
        # Dependencies can be chapter ordinals (1-based) or ids; normalize here.
        for dep in deps:
            edges[dep].append(c["id"])
            indeg[c["id"]] += 1
    ready = sorted([cid for cid, n in indeg.items() if n == 0], key=lambda x: by_id[x]["ordinal"])
    order: list[str] = []
    while ready:
        cid = ready.pop(0)
        order.append(cid)
        for nxt in edges[cid]:
            indeg[nxt] -= 1
            if indeg[nxt] == 0:
                ready.append(nxt)
                ready.sort(key=lambda x: by_id[x]["ordinal"])
    for c in sorted(chapters, key=lambda x: x["ordinal"]):
        if c["id"] not in order:
            order.append(c["id"])
    return order


def _pack_plan_days(units: list[dict], daily: int) -> None:
    """Pack ordered units into days, filling earlier gaps without breaking prerequisites."""
    daily = max(10, int(daily))
    day_minutes: list[int] = []
    study_day: dict[str, int] = {}
    last_session_day: dict[str, int] = {}
    for unit in units:
        chapter_id = unit.get("chapterId")
        kind = unit["kind"]
        if kind == "study" and chapter_id:
            earliest = last_session_day.get(chapter_id, 0)
        elif kind in ("practice", "review") and chapter_id:
            earliest = study_day.get(chapter_id, 0)
        else:
            earliest = max(0, len(day_minutes) - 1) if day_minutes else 0
        day = earliest
        while day < len(day_minutes) and day_minutes[day] + unit["minutes"] > daily:
            day += 1
        if day >= len(day_minutes):
            day_minutes.append(0)
        day_minutes[day] += unit["minutes"]
        unit["day_index"] = day
        if kind == "study" and chapter_id:
            study_day.setdefault(chapter_id, day)
            last_session_day[chapter_id] = day


def generate_plan(conn: sqlite3.Connection, book_id: str, options: dict | None = None) -> dict:
    options = options or {}
    book = get_book(conn, book_id)
    cov = coverage(conn, book_id)
    if not cov["complete"]:
        raise DomainError(
            "analysis_incomplete",
            f"Analyze the whole book before planning ({cov['analyzedChapters']}/{cov['totalChapters']} chapters).",
            cov,
        )
    if book["analysis_status"] != "complete":
        raise DomainError(
            "book_analysis_required",
            "Save the whole-book synthesis (thesis, structure, reading advice) before generating a plan.",
            cov,
        )
    profile = profile_get(conn, book_id)
    if not profile:
        raise DomainError("profile_required", "Set the learner profile before generating a plan.")
    chapters = [chapter_dict(r) for r in conn.execute(
        "SELECT * FROM chapters WHERE book_id=? ORDER BY ordinal", (book_id,)
    ).fetchall()]
    if not chapters:
        raise DomainError("empty_book", "Book has no chapters")

    order_ids = _dep_graph(chapters)
    by_id = {c["id"]: c for c in chapters}
    ordered = [by_id[cid] for cid in order_ids]

    daily = int(options.get("dailyMinutes") or profile["dailyMinutes"] or 45)
    daily = max(10, min(720, daily))
    style = options.get("learningStyle") or profile["learningStyle"] or "balanced"
    deadline = options.get("deadline") or profile["deadline"]
    if options.get("deadline") == "":
        deadline = None

    # Data-derived minutes: length, difficulty, practice, and review margin.
    # Front matter is analyzed for structure but is not a learning objective.
    skip_title = re.compile(
        r"^(about (this|the) book|front matter|license|copyright|title page|"
        r"table of contents|contents|acknowledg(e)?ments?|书名|版权|前言|目录|封底)$",
        re.IGNORECASE,
    )
    skip_review = re.compile(r"(复习题答案|习题答案|答案)\s*$")
    skipped_titles: list[str] = []
    plan_items: list[dict] = []
    for c in ordered:
        title = (c.get("title") or "").strip()
        if (skip_title.match(title) or skip_review.search(title)) and len(ordered) > 1:
            skipped_titles.append(title)
            continue
        difficulty = int(c.get("difficulty") or 3)
        words = max(1, int(c.get("charCount") or 1))
        if book["language"] == "zh":
            reading = words / 520.0
        else:
            reading = words / 1100.0
        base = 15 + reading * (0.75 + 0.18 * difficulty)
        minutes = int(round(max(20, min(360, base)) / 5) * 5)
        if style == "practice" and c.get("needsPractice"):
            minutes = int(minutes * 1.2)
        if style == "theory" and c.get("needsPractice"):
            minutes = int(minutes * 0.95)
        plan_items.append({
            "chapter": c,
            "minutes": minutes,
            "practice": bool(c.get("needsPractice")) and style != "theory",
        })
    if not plan_items:
        for c in ordered:
            plan_items.append({"chapter": c, "minutes": 30, "practice": False})

    # Deadline capacity informs compression, but never silently drops a chapter.
    warnings: list[str] = []
    if deadline:
        try:
            days = (date.fromisoformat(deadline) - date.today()).days + 1
        except ValueError:
            days = 0
        if days > 0:
            capacity = days * daily
            required = sum(i["minutes"] + (30 if i["practice"] else 0) + 15 for i in plan_items)
            if required > capacity and required > 0:
                ratio = capacity / required
                warnings.append(
                    f"截止日期内的可用时间约为 {capacity} 分钟，低于估算的 {required} 分钟；"
                    f"已按 {round(ratio * 100)}% 压缩任务时长，建议增加每日时间或延后截止日期。"
                )
                for item in plan_items:
                    item["minutes"] = max(15, int(item["minutes"] * ratio / 5) * 5)
        else:
            warnings.append("截止日期已过，计划按每日可用时间顺延。")

    # Schedule: study -> optional practice -> short review. Reviews land after
    # the next study day, not as a separate fixed curriculum.
    units: list[dict] = []
    plan_token = uuid.uuid4().hex[:10]
    day = 0
    used = 0
    ordinal = 0

    def add_unit(item: dict, ch: dict | None, kind: str, title: str, minutes: int, chapter_id: str | None):
        nonlocal day, used, ordinal
        minutes = max(10, int(minutes))
        if used + minutes > daily and used > 0:
            day += 1
            used = 0
        ordinal += 1
        scheduled = (date.today() + timedelta(days=day)).isoformat()
        units.append({
            "id": f"u-{plan_token}-{ordinal:04d}", "ordinal": ordinal, "kind": kind, "title": title,
            "minutes": minutes, "dayIndex": day, "scheduledDate": scheduled,
            "chapterId": chapter_id, "status": "pending",
        })
        used += minutes

    for idx, item in enumerate(plan_items):
        ch = item["chapter"]
        # Leave room in a day for the chapter's 30-minute practice block, so
        # large chapters do not create a string of almost-empty days.
        session_cap = max(30, int(daily * 0.65))
        sessions = max(1, int((item["minutes"] + session_cap - 1) // session_cap))
        per_session = max(15, int((item["minutes"] + sessions - 1) // sessions / 5) * 5)
        for session in range(sessions):
            suffix = f"（{session + 1}/{sessions}）" if sessions > 1 else ""
            add_unit(
                item, ch, "study", f"学习：{ch['title']}{suffix}",
                per_session, ch["id"],
            )
        if item["practice"]:
            add_unit(item, ch, "practice", f"编程实践：{ch['title']}", 30, ch["id"])
        if idx % 2 == 1:
            add_unit(item, ch, "review", "阶段性复习与自测", 25, ch["id"])
    add_unit({}, None, "assessment", "全书回顾与综合自测", 60, None)

    total_minutes = sum(u["minutes"] for u in units)
    plan_id = f"p-{plan_token}"
    prev = conn.execute(
        "SELECT * FROM plans WHERE book_id=? ORDER BY created_at DESC LIMIT 1", (book_id,)
    ).fetchone()
    if prev:
        _archive_plan(conn, prev, "重新生成学习计划")
    version = (prev["version"] + 1) if prev else 1
    rationale = (
        f"按知识依赖拓扑排序（{len(ordered)} 章），先修章节优先；"
        f"每章按篇幅与难度估算时长（非等长分配），"
        f"{'含编程实践' if any(i['practice'] for i in plan_items) else '以理论阅读为主'}；"
        f"按每日 {daily} 分钟、学习风格“{style}”排期，插入阶段性复习与综合自测。"
    )
    if skipped_titles:
        rationale += (
            f"已跳过 {len(skipped_titles)} 个非教学单元（版权/目录/前言/复习题答案等），"
            "避免把预算花在没有新知识的页面上；复习题答案请在做完对应章节练习后自行核对。"
        )
    if warnings:
        rationale += " " + " ".join(warnings)
    conn.execute(
        """INSERT INTO plans(id,book_id,version,status,rationale,preferences_json,created_at,total_minutes)
        VALUES(?,?,?,'draft',?,?,?,?)""",
        (
            plan_id, book_id, version, rationale,
            jdump({"dailyMinutes": daily, "learningStyle": style, "deadline": deadline, "warnings": warnings}),
            now_iso(), total_minutes,
        ),
    )
    for u in units:
        conn.execute(
            """INSERT INTO plan_units(id,plan_id,book_id,chapter_id,ordinal,kind,title,minutes,
            day_index,scheduled_date,status) VALUES(?,?,?,?,?,?,?,?,?,?,'pending')""",
            (
                u["id"], plan_id, book_id, u["chapterId"], u["ordinal"], u["kind"],
                u["title"], u["minutes"], u["dayIndex"], u["scheduledDate"],
            ),
        )
    conn.commit()
    return active_plan(conn, book_id)


def _archive_plan(conn: sqlite3.Connection, plan_row: sqlite3.Row, reason: str) -> None:
    plan = plan_dict(conn, plan_row)
    conn.execute(
        """INSERT INTO plan_revisions(id,book_id,plan_id,version,reason,created_at,diff_json,snapshot_json)
        VALUES(?,?,?,?,?,?,?,?)""",
        (
            f"r-{uuid.uuid4().hex[:10]}", plan_row["book_id"], plan_row["id"],
            plan_row["version"], reason, now_iso(),
            jdump({"reason": reason, "kind": "archive"}), jdump(plan),
        ),
    )


def confirm_plan(conn: sqlite3.Connection, book_id: str, plan_id: str | None = None) -> dict:
    row = _plan_row(conn, book_id, plan_id)
    if row["status"] == "archived":
        raise DomainError("plan_archived", "This plan is archived")
    conn.execute(
        "UPDATE plans SET status='active', confirmed_at=COALESCE(confirmed_at,?) WHERE id=?",
        (now_iso(), row["id"]),
    )
    conn.commit()
    return active_plan(conn, book_id)


def _plan_row(conn: sqlite3.Connection, book_id: str, plan_id: str | None = None) -> sqlite3.Row:
    if plan_id:
        row = conn.execute("SELECT * FROM plans WHERE id=? AND book_id=?", (plan_id, book_id)).fetchone()
    else:
        row = conn.execute(
            "SELECT * FROM plans WHERE book_id=? ORDER BY created_at DESC LIMIT 1", (book_id,)
        ).fetchone()
    if row is None:
        raise DomainError("plan_not_found", "No plan exists for this book")
    return row


def pause_plan(conn: sqlite3.Connection, book_id: str, paused: bool = True) -> dict:
    row = _plan_row(conn, book_id)
    if row["status"] not in ("active", "paused", "draft"):
        raise DomainError("plan_not_active", "Only an active or paused plan can be changed")
    status = "paused" if paused else "active"
    conn.execute(
        "UPDATE plans SET status=?, paused_at=? WHERE id=?",
        (status, now_iso() if paused else None, row["id"]),
    )
    conn.commit()
    return active_plan(conn, book_id)


def adjust_plan(conn: sqlite3.Connection, book_id: str, reason: str, changes: list[dict] | None = None,
                daily_minutes: int | None = None) -> dict:
    row = _plan_row(conn, book_id)
    if row["status"] not in ("active", "paused", "draft"):
        raise DomainError("plan_not_active", "Only an active or paused plan can be adjusted")
    before = plan_dict(conn, row)
    _archive_plan(conn, row, reason or "手动调整")
    if daily_minutes:
        daily_minutes = max(10, min(720, int(daily_minutes)))
        conn.execute(
            "UPDATE learner_profiles SET daily_minutes=?, updated_at=? WHERE book_id=?",
            (daily_minutes, now_iso(), book_id),
        )
        daily = daily_minutes
    else:
        daily = int(jload(row["preferences_json"], {}).get("dailyMinutes") or 45)

    # Apply explicit unit changes first.
    by_id = {u["id"]: u for u in before["units"]}
    for change in changes or []:
        uid = change.get("unitId")
        if uid not in by_id:
            continue
        fields = []
        values = []
        for key, column in (("minutes", "minutes"), ("scheduledDate", "scheduled_date"),
                            ("status", "status"), ("title", "title"), ("notes", "notes")):
            if key in change and change[key] is not None:
                fields.append(f"{column}=?")
                values.append(change[key])
        if fields:
            values.append(uid)
            conn.execute(f"UPDATE plan_units SET {', '.join(fields)} WHERE id=?", values)

    # Reflow pending units under the current daily budget, preserving order and
    # completed work. This is a real recalculation, not a label change.
    units = conn.execute(
        "SELECT * FROM plan_units WHERE plan_id=? ORDER BY ordinal", (row["id"],)
    ).fetchall()
    day = 0
    used = 0
    if units:
        first_date = date.today()
        for u in units:
            if u["status"] == "completed":
                day = max(day, int(u["day_index"] or 0))
                continue
            minutes = int(u["minutes"] or 30)
            if used + minutes > daily and used > 0:
                day += 1
                used = 0
            conn.execute(
                "UPDATE plan_units SET day_index=?, scheduled_date=?, status=CASE WHEN status='pending' THEN 'pending' ELSE status END WHERE id=?",
                (day, (first_date + timedelta(days=day)).isoformat(), u["id"]),
            )
            used += minutes
    after = plan_dict(conn, _plan_row(conn, book_id, row["id"]))
    diff = {
        "reason": reason,
        "dailyMinutes": daily,
        "before": {
            "days": len(before["days"]), "totalMinutes": before["totalMinutes"],
            "completion": before["summary"]["completion"],
        },
        "after": {
            "days": len(after["days"]), "totalMinutes": after["totalMinutes"],
            "completion": after["summary"]["completion"],
        },
        "changedUnits": changes or [],
        "version": after["version"],
    }
    conn.execute(
        "UPDATE plan_revisions SET diff_json=? WHERE plan_id=? AND reason=? AND created_at=(SELECT MAX(created_at) FROM plan_revisions WHERE plan_id=?)",
        (jdump(diff), row["id"], reason, row["id"]),
    )
    conn.commit()
    return active_plan(conn, book_id)


# ---------------------------------------------------------------------------
# calendar / stats
# ---------------------------------------------------------------------------

def calendar(conn: sqlite3.Connection, book_id: str, days: int = 120) -> list[dict]:
    start = date.today() - timedelta(days=days - 1)
    logs = conn.execute(
        "SELECT substr(ended_at,1,10) d, COALESCE(SUM(minutes),0) m, COUNT(*) c "
        "FROM study_logs WHERE book_id=? AND substr(ended_at,1,10)>=? GROUP BY d",
        (book_id, start.isoformat()),
    ).fetchall()
    by_day = {r["d"]: (int(r["m"]), int(r["c"])) for r in logs}
    out = []
    for i in range(days):
        d = start + timedelta(days=i)
        minutes, count = by_day.get(d.isoformat(), (0, 0))
        out.append({"date": d.isoformat(), "minutes": minutes, "tasks": count})
    return out


def streak(calendar_rows: list[dict]) -> int:
    by_day = {r["date"]: r["minutes"] for r in calendar_rows}
    current = date.today()
    if by_day.get(current.isoformat(), 0) == 0:
        current -= timedelta(days=1)
    count = 0
    while by_day.get(current.isoformat(), 0) > 0:
        count += 1
        current -= timedelta(days=1)
    return count


def weekly_trend(conn: sqlite3.Connection, book_id: str) -> list[dict]:
    out = []
    today = date.today()
    for i in range(7, -1, -1):
        end = today - timedelta(days=i * 7)
        start = end - timedelta(days=6)
        row = conn.execute(
            "SELECT COALESCE(SUM(minutes),0) m, COUNT(*) c FROM study_logs "
            "WHERE book_id=? AND substr(ended_at,1,10) BETWEEN ? AND ?",
            (book_id, start.isoformat(), end.isoformat()),
        ).fetchone()
        out.append({
            "label": f"{start.month}/{start.day}",
            "start": start.isoformat(),
            "end": end.isoformat(),
            "minutes": int(row["m"] or 0),
            "tasks": int(row["c"] or 0),
        })
    return out


def estimated_completion(conn: sqlite3.Connection, book_id: str) -> dict:
    plan = active_plan(conn, book_id)
    profile = profile_get(conn, book_id)
    daily = int(profile["dailyMinutes"] if profile else 45)
    recent = conn.execute(
        "SELECT COALESCE(SUM(minutes),0) m, COUNT(DISTINCT substr(ended_at,1,10)) d "
        "FROM study_logs WHERE book_id=? AND substr(ended_at,1,10)>=?",
        (book_id, (date.today() - timedelta(days=13)).isoformat()),
    ).fetchone()
    actual_daily = round((recent["m"] or 0) / max(1, recent["d"] or 0), 1)
    active_days = int(recent["d"] or 0)
    speed = actual_daily if active_days >= 2 and actual_daily > 0 else daily
    if not plan:
        return {"estimated": True, "days": None, "date": None, "basis": "尚无已确认计划", "dailyMinutes": speed}
    remaining = 0
    for u in plan["units"]:
        if u["status"] != "completed":
            remaining += int(u["minutes"] or 0)
    if remaining <= 0:
        return {"estimated": True, "days": 0, "date": date.today().isoformat(), "basis": "计划任务已全部完成", "dailyMinutes": speed}
    days = int(-(-remaining // max(10, int(speed))))
    target = date.today() + timedelta(days=days)
    if active_days >= 2 and actual_daily > 0:
        basis = f"按最近 14 天实际日均 {actual_daily} 分钟估算"
    else:
        basis = f"学习记录较少，暂按计划日均 {daily} 分钟估算"
    return {
        "estimated": True, "days": days, "date": target.isoformat(),
        "remainingMinutes": remaining, "dailyMinutes": speed, "basis": basis,
    }


# ---------------------------------------------------------------------------
# reading / units
# ---------------------------------------------------------------------------

def compact_overview(data: dict) -> dict:
    """Small state snapshot for model tools; the full dashboard stays for the UI."""
    plan = data.get("plan")
    return {
        "book": {
            "id": data["book"]["id"],
            "title": data["book"]["title"],
            "author": data["book"].get("author"),
            "format": data["book"].get("format"),
            "pageCount": data["book"].get("pageCount"),
            "analysisStatus": data["book"].get("analysisStatus"),
        },
        "coverage": data["coverage"],
        "plan": {
            "id": plan["id"],
            "version": plan["version"],
            "status": plan["status"],
            "summary": plan["summary"],
            "currentOrdinal": next(
                (u["ordinal"] for u in plan["units"] if u["status"] in ("in_progress", "pending")),
                None,
            ),
        } if plan else None,
        "profile": data.get("profile"),
        "progress": data.get("progress"),
        "counts": {
            "chapters": len(data.get("chapters") or []),
            "knowledgePoints": len(data.get("knowledgePoints") or []),
            "notes": len(data.get("notes") or []),
            "reviewsPending": len([r for r in (data.get("reviews") or []) if r.get("status") == "pending"]),
        },
    }


def learning_context(conn: sqlite3.Connection, book_id: str) -> dict:
    """Small carry-over state for a fresh teaching session (new-session friendly)."""
    last = conn.execute(
        "SELECT score, mastery, evidence, created_at FROM assessments "
        "WHERE book_id=? ORDER BY created_at DESC LIMIT 1",
        (book_id,),
    ).fetchone()
    weak = conn.execute(
        "SELECT kp.id, kp.title, kp.mastery, c.ordinal AS chapter_ordinal, c.title AS chapter_title "
        "FROM knowledge_points kp JOIN chapters c ON c.id=kp.chapter_id "
        "WHERE kp.book_id=? AND kp.attempts>0 AND kp.mastery<70 "
        "ORDER BY kp.mastery ASC LIMIT 3",
        (book_id,),
    ).fetchall()
    notes = conn.execute(
        "SELECT content, chapter_id FROM notes WHERE book_id=? ORDER BY created_at DESC LIMIT 2",
        (book_id,),
    ).fetchall()
    return {
        "lastAssessment": {
            "score": last["score"], "mastery": last["mastery"],
            "evidence": (last["evidence"] or "")[:180],
            "createdAt": last["created_at"],
        } if last else None,
        "weakPoints": [
            {
                "id": r["id"], "title": r["title"],
                "mastery": round(float(r["mastery"]), 1),
                "chapterOrdinal": r["chapter_ordinal"], "chapterTitle": r["chapter_title"],
            }
            for r in weak
        ],
        "recentNotes": [
            {"content": (r["content"] or "")[:120], "chapterId": r["chapter_id"]}
            for r in notes
        ],
    }


def plan_brief(plan: dict) -> dict:
    return {
        "id": plan["id"],
        "version": plan["version"],
        "status": plan["status"],
        "summary": plan["summary"],
        "currentOrdinal": next(
            (u["ordinal"] for u in plan["units"] if u["status"] in ("in_progress", "pending")),
            None,
        ),
    }


def next_task(conn: sqlite3.Connection, book_id: str, include_excerpt: bool = True,
              excerpt_chars: int = 2200) -> dict:
    plan = active_plan(conn, book_id)
    if not plan:
        return {"stage": "no_plan", "message": "先完成全书分析并生成学习计划。"}
    brief = plan_brief(plan)
    if plan["status"] == "draft":
        return {"stage": "plan_pending_confirmation", "plan": brief,
                "message": "计划已生成，等待用户确认后才能开始阅读。"}
    if plan["status"] == "paused":
        return {"stage": "paused", "plan": brief, "message": "计划已暂停。"}
    context = learning_context(conn, book_id)
    due = conn.execute(
        "SELECT r.id, r.due_at, r.chapter_id, c.ordinal, c.title, c.start_page, c.end_page "
        "FROM reviews r JOIN chapters c ON c.id=r.chapter_id "
        "WHERE r.book_id=? AND r.status='pending' AND r.due_at<=? "
        "ORDER BY r.due_at LIMIT 5",
        (book_id, date.today().isoformat()),
    ).fetchall()
    if due:
        review_chapters = []
        for r in due:
            points = conn.execute(
                "SELECT id, title, mastery FROM knowledge_points "
                "WHERE chapter_id=? AND attempts>0 ORDER BY mastery ASC LIMIT 3",
                (r["chapter_id"],),
            ).fetchall()
            review_chapters.append({
                "chapterId": r["chapter_id"],
                "ordinal": r["ordinal"],
                "title": r["title"],
                "startPage": r["start_page"],
                "endPage": r["end_page"],
                "dueAt": r["due_at"],
                "points": [
                    {"id": p["id"], "title": p["title"], "mastery": round(float(p["mastery"]), 1)}
                    for p in points
                ],
            })
        return {
            "stage": "review",
            "plan": brief,
            "review": {
                "dueCount": len(due),
                "minutes": 10,
                "chapters": review_chapters,
            },
            "context": context,
            "instruction": (
                "Review-first protocol: before new content, run a 10-minute retrieval review "
                "on these due chapters and their weak points. Ask 2-3 applied questions, wait for "
                "answers, then call book_assess with correct/total/evidence and pointResults for "
                "the tested point ids. After that, call book_start again to continue the plan."
            ),
        }
    unit = conn.execute(
        "SELECT * FROM plan_units WHERE plan_id=? AND status IN ('in_progress','pending') "
        "ORDER BY CASE status WHEN 'in_progress' THEN 0 ELSE 1 END, ordinal LIMIT 1",
        (plan["id"],),
    ).fetchone()
    if unit is None:
        return {"stage": "complete", "plan": brief, "message": "全部计划任务已完成。"}
    if unit["status"] == "pending":
        conn.execute(
            "UPDATE plan_units SET status='in_progress', started_at=? WHERE id=?",
            (now_iso(), unit["id"]),
        )
        conn.commit()
    row = conn.execute("SELECT * FROM plan_units WHERE id=?", (unit["id"],)).fetchone()
    chapter = None
    if row["chapter_id"]:
        crow = conn.execute("SELECT * FROM chapters WHERE id=?", (row["chapter_id"],)).fetchone()
        if crow:
            chapter = chapter_dict(crow)
            chapter["knowledgePoints"] = [
                {
                    "id": p["id"], "title": p["title"],
                    "mastery": round(float(p["mastery"]), 1),
                    "effectiveMastery": effective_mastery(p["mastery"], p["last_answered_at"]),
                    "attempts": p["attempts"],
                    "status": p["status"],
                    "reviewDue": p["review_due"],
                }
                for p in conn.execute(
                    "SELECT id, title, mastery, last_answered_at, attempts, status, review_due FROM knowledge_points "
                    "WHERE chapter_id=? ORDER BY ordinal",
                    (row["chapter_id"],),
                ).fetchall()
            ]
    excerpt = ""
    if chapter and include_excerpt:
        chars = max(1200, min(6000, int(excerpt_chars or 2200)))
        excerpt = read_chapter(conn, book_id, chapter["id"], int(row["cursor_char"] or 0), chars)["text"]
    return {
        "stage": "studying",
        "plan": brief,
        "context": context,
        "unit": {
            "id": row["id"], "kind": row["kind"], "title": row["title"],
            "minutes": row["minutes"], "status": row["status"],
            "scheduledDate": row["scheduled_date"], "cursorChar": row["cursor_char"],
            "notes": row["notes"],
        },
        "chapter": chapter,
        "excerpt": excerpt,
        "instruction": (
            "Token-saving protocol: teach one small idea from this excerpt, cite pages, "
            "give one concrete example, then ask one question. Do not restate the whole excerpt; "
            "call book_read only when you need a specific later page. "
            "Only call book_assess after the learner answers."
        ),
    }


def read_chapter(conn: sqlite3.Connection, book_id: str, chapter_id: str,
                 offset: int = 0, limit: int = 6000) -> dict:
    row = conn.execute(
        "SELECT * FROM chapters WHERE id=? AND book_id=?", (chapter_id, book_id)
    ).fetchone()
    if row is None:
        raise DomainError("chapter_not_found", "Chapter not found")
    chunks = conn.execute(
        "SELECT * FROM chunks WHERE chapter_id=? ORDER BY ordinal", (chapter_id,)
    ).fetchall()
    full = "\n\n".join(c["text"] for c in chunks)
    offset = max(0, min(int(offset or 0), len(full)))
    limit = max(500, min(int(limit or 6000), 12000))
    text = full[offset:offset + limit]
    return {
        "chapterId": chapter_id,
        "title": row["title"],
        "offset": offset,
        "nextOffset": offset + len(text),
        "totalChars": len(full),
        "eof": offset + len(text) >= len(full),
        "text": text,
        "keyPoints": jload(row["key_points"]),
        "knowledgePoints": [
            {
                "id": p["id"], "title": p["title"],
                "mastery": round(float(p["mastery"]), 1),
                "effectiveMastery": effective_mastery(p["mastery"], p["last_answered_at"]),
                "attempts": p["attempts"],
                "status": p["status"],
                "reviewDue": p["review_due"],
            }
            for p in conn.execute(
                "SELECT id, title, mastery, last_answered_at, attempts, status, review_due FROM knowledge_points "
                "WHERE chapter_id=? ORDER BY ordinal",
                (chapter_id,),
            ).fetchall()
        ],
        "summary": row["summary"],
    }


def complete_unit(conn: sqlite3.Connection, book_id: str, unit_id: str, minutes: int | None = None,
                  notes: str | None = None) -> dict:
    row = conn.execute(
        "SELECT * FROM plan_units WHERE id=? AND book_id=?", (unit_id, book_id)
    ).fetchone()
    if row is None:
        raise DomainError("unit_not_found", "Plan unit not found")
    already = row["status"] == "completed"
    actual = int(minutes) if minutes is not None else int(row["minutes"] or 0)
    actual = max(0, min(600, actual))
    if not already:
        conn.execute(
            "UPDATE plan_units SET status='completed', completed_at=?, actual_minutes=?, notes=? WHERE id=?",
            (now_iso(), actual, notes, unit_id),
        )
        conn.execute(
            """INSERT INTO study_logs(id,book_id,chapter_id,unit_id,kind,minutes,started_at,ended_at,notes)
            VALUES(?,?,?,?,?,?,?,?,?)""",
            (
                f"l-{uuid.uuid4().hex[:10]}", book_id, row["chapter_id"], unit_id,
                row["kind"], actual, row["started_at"], now_iso(), notes,
            ),
        )
        if row["chapter_id"]:
            if row["kind"] in ("study",):
                remaining = conn.execute(
                    "SELECT COUNT(*) FROM plan_units WHERE plan_id=? AND chapter_id=? AND kind='study' AND status!='completed'",
                    (row["plan_id"], row["chapter_id"]),
                ).fetchone()[0]
                study_status = "completed" if remaining == 0 else "in_progress"
                conn.execute(
                    "UPDATE chapters SET study_status=? WHERE id=?", (study_status, row["chapter_id"])
                )
            elif row["kind"] == "review":
                conn.execute(
                    "UPDATE reviews SET status='completed', completed_at=? WHERE book_id=? AND chapter_id=?",
                    (now_iso(), book_id, row["chapter_id"]),
                )
    conn.commit()
    return {"completed": True, "alreadyCompleted": already,
            "next": next_task(conn, book_id, include_excerpt=False)}


def _days_since(iso_value: str | None) -> float:
    if not iso_value:
        return 9999.0
    try:
        then = datetime.fromisoformat(iso_value)
        if then.tzinfo is None:
            then = then.astimezone()
        return max(0.0, (datetime.now().astimezone() - then).total_seconds() / 86400.0)
    except Exception:
        return 9999.0


def effective_mastery(mastery: float, last_answered_at: str | None) -> float:
    """Display/review confidence decays only after a long unreviewed gap."""
    days = _days_since(last_answered_at)
    if days <= 30:
        return round(float(mastery or 0), 1)
    decay = max(0.70, 1.0 - (days - 30.0) / 365.0 * 0.45)
    return round(float(mastery or 0) * decay, 1)


def point_status(attempts: int, mastery: float, streak: int, distinct_questions: int) -> str:
    if attempts <= 0:
        return "unlearned"
    if attempts < 2:
        return "introduced"
    if mastery >= 85 and streak >= 3 and distinct_questions >= 4:
        return "proficient"
    if mastery >= 70 and streak >= 2 and distinct_questions >= 3:
        return "mastered"
    if mastery >= 45:
        return "learning"
    return "introduced"


def review_interval_days(mastery: float, streak: int) -> int:
    if mastery < 40:
        return 1
    if mastery < 60:
        return 2
    if mastery < 75:
        return 4
    if mastery < 90:
        return 7
    return 14 if streak < 3 else 21


def point_history(conn: sqlite3.Connection, book_id: str, point_id: str, limit: int = 20) -> dict:
    point = conn.execute(
        "SELECT * FROM knowledge_points WHERE id=? AND book_id=?", (point_id, book_id)
    ).fetchone()
    if point is None:
        raise DomainError("point_not_found", "Knowledge point not found")
    limit = max(1, min(100, int(limit or 20)))
    attempts = conn.execute(
        "SELECT correct, difficulty, question_key, mastery_before, mastery_after, weight, created_at "
        "FROM point_attempts WHERE point_id=? ORDER BY created_at DESC LIMIT ?",
        (point_id, limit),
    ).fetchall()
    why = (
        f"当前掌握度 {round(float(point['mastery']), 1)}%，状态 {point['status']}；"
        f"答对 {point['correct_count']} 次、答错 {point['wrong_count']} 次，"
        f"连续答对 {point['streak']} 次、不同题目 {point['distinct_questions']} 道；"
        f"下次建议复习 {point['review_due'] or '未安排'}。"
    )
    return {
        "point": {
            "id": point["id"], "title": point["title"],
            "mastery": round(float(point["mastery"]), 1),
            "effectiveMastery": effective_mastery(point["mastery"], point["last_answered_at"]),
            "status": point["status"], "attempts": point["attempts"],
            "correctCount": point["correct_count"], "wrongCount": point["wrong_count"],
            "streak": point["streak"], "distinctQuestions": point["distinct_questions"],
            "lastResult": point["last_result"], "lastAnsweredAt": point["last_answered_at"],
            "reviewDue": point["review_due"],
        },
        "reason": why,
        "attempts": [
            {
                "correct": bool(a["correct"]), "difficulty": a["difficulty"],
                "questionKey": a["question_key"],
                "before": round(float(a["mastery_before"]), 1),
                "after": round(float(a["mastery_after"]), 1),
                "weight": round(float(a["weight"]), 3),
                "createdAt": a["created_at"],
            }
            for a in attempts
        ],
    }


def review_reason(conn: sqlite3.Connection, chapter_id: str) -> str:
    points = conn.execute(
        "SELECT title, mastery, status, last_answered_at FROM knowledge_points "
        "WHERE chapter_id=? ORDER BY mastery ASC LIMIT 1",
        (chapter_id,),
    ).fetchall()
    if not points:
        return "章节复习到期"
    p = points[0]
    last = (p["last_answered_at"] or "")[:10] or "未记录"
    return (
        f"最弱知识点「{p['title'][:60]}」掌握度 {round(float(p['mastery']), 1)}%，"
        f"状态 {p['status']}，上次答题 {last}"
    )


def assess(conn: sqlite3.Connection, book_id: str, chapter_id: str, correct: int, total: int,
           evidence: str, unit_id: str | None = None, point_results: list[dict] | None = None) -> dict:
    if total <= 0:
        raise DomainError("invalid_assessment", "total must be positive")
    if correct < 0 or correct > total:
        raise DomainError("invalid_assessment", "correct must be between 0 and total")
    if not (evidence or "").strip():
        raise DomainError("evidence_required", "Assessment evidence is required; do not mark mastery without learner answers")
    crow = conn.execute(
        "SELECT * FROM chapters WHERE id=? AND book_id=?", (chapter_id, book_id)
    ).fetchone()
    if crow is None:
        raise DomainError("chapter_not_found", "Chapter not found")
    score = round(correct / total * 100, 1)
    ts = now_iso()
    points = conn.execute(
        "SELECT * FROM knowledge_points WHERE chapter_id=? ORDER BY ordinal", (chapter_id,)
    ).fetchall()
    result_items = {}
    valid_ids = {p["id"] for p in points}
    for item in point_results or []:
        if not isinstance(item, dict) or not item.get("pointId"):
            continue
        pid = str(item["pointId"])
        if pid not in valid_ids:
            continue
        try:
            difficulty = int(item.get("difficulty") or crow["difficulty"] or 3)
        except Exception:
            difficulty = 3
        difficulty = max(1, min(5, difficulty))
        question_key = str(item.get("questionKey") or "").strip()[:200]
        if not question_key:
            digest = hashlib.sha1(f"{pid}|{evidence.strip().lower()}".encode("utf-8")).hexdigest()[:16]
            question_key = f"ev-{digest}"
        result_items[pid] = {
            "correct": bool(item.get("correct")),
            "difficulty": difficulty,
            "questionKey": question_key,
        }
    if points:
        required = min(2, len(points))
        if len(result_items) < required:
            raise DomainError(
                "point_results_required",
                f"This chapter has {len(points)} knowledge points. Pass pointResults for at least "
                f"{required} of the points actually tested; do not mark the whole chapter from one coarse answer.",
                {"validPointIds": sorted(valid_ids)},
            )
        point_changes = []
        for p in points:
            if p["id"] not in result_items:
                continue
            result = result_items[p["id"]]
            correct_flag = result["correct"]
            difficulty = result["difficulty"]
            question_key = result["questionKey"]
            prior = conn.execute(
                "SELECT 1 FROM point_attempts WHERE point_id=? AND question_key=? LIMIT 1",
                (p["id"], question_key),
            ).fetchone()
            same_question = prior is not None
            old_stored = float(p["mastery"] or 0)
            old_effective = effective_mastery(old_stored, p["last_answered_at"])
            novelty = 0.30 if same_question else 1.0
            difficulty_factor = 0.80 + 0.08 * difficulty
            alpha = (0.34 if correct_flag else 0.40) * novelty * difficulty_factor
            alpha = max(0.03, min(0.50, alpha))
            target = 100.0 if correct_flag else 0.0
            new_mastery = round(old_effective + alpha * (target - old_effective), 1)
            new_mastery = max(0.0, min(100.0, new_mastery))
            attempts = p["attempts"] + 1
            correct_count = p["correct_count"] + (1 if correct_flag else 0)
            wrong_count = p["wrong_count"] + (0 if correct_flag else 1)
            streak = p["streak"] + 1 if correct_flag else 0
            distinct = p["distinct_questions"] + (0 if same_question else 1)
            status = point_status(attempts, new_mastery, streak, distinct)
            interval = review_interval_days(new_mastery, streak)
            point_due = (date.today() + timedelta(days=interval)).isoformat()
            conn.execute(
                """UPDATE knowledge_points SET mastery=?, attempts=?, correct_count=?, wrong_count=?,
                streak=?, distinct_questions=?, last_result=?, last_answered_at=?, status=?,
                review_due=?, updated_at=? WHERE id=?""",
                (
                    new_mastery, attempts, correct_count, wrong_count, streak, distinct,
                    "correct" if correct_flag else "wrong", ts, status, point_due, ts, p["id"],
                ),
            )
            conn.execute(
                """INSERT INTO point_attempts(id,book_id,chapter_id,point_id,correct,difficulty,
                question_key,mastery_before,mastery_after,weight,created_at)
                VALUES(?,?,?,?,?,?,?,?,?,?,?)""",
                (
                    f"pa-{uuid.uuid4().hex[:12]}", book_id, chapter_id, p["id"],
                    1 if correct_flag else 0, difficulty, question_key,
                    round(old_effective, 1), new_mastery, round(alpha, 3), ts,
                ),
            )
            point_changes.append({
                "pointId": p["id"],
                "title": p["title"],
                "before": round(old_effective, 1),
                "after": new_mastery,
                "delta": round(new_mastery - old_effective, 1),
                "status": status,
                "streak": streak,
                "reviewDue": point_due,
                "sameQuestion": same_question,
            })
        avg = conn.execute(
            "SELECT COALESCE(AVG(mastery),0) FROM knowledge_points WHERE chapter_id=?",
            (chapter_id,),
        ).fetchone()[0]
        mastery = round(float(avg) * 0.7 + score * 0.3, 1)
    else:
        old = float(crow["mastery"] or 0)
        mastery = round(score if old <= 0 else old * 0.6 + score * 0.4, 1)
        point_changes = []
    conn.execute(
        """INSERT INTO assessments(id,book_id,chapter_id,unit_id,correct,total,score,mastery,
        evidence,point_results_json,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)""",
        (
            f"a-{uuid.uuid4().hex[:10]}", book_id, chapter_id, unit_id, correct, total,
            score, mastery, evidence.strip(), jdump(point_results or []), ts,
        ),
    )
    conn.execute(
        """UPDATE chapters SET mastery=?, questions_total=questions_total+?, 
        questions_correct=questions_correct+?, study_status=CASE WHEN ?>=60 THEN 'completed' ELSE study_status END
        WHERE id=?""",
        (mastery, total, correct, score, chapter_id),
    )
    interval = 1 if score < 70 else 3 if score < 85 else 7
    due = (date.today() + timedelta(days=interval)).isoformat()
    existing = conn.execute(
        "SELECT * FROM reviews WHERE book_id=? AND chapter_id=?", (book_id, chapter_id)
    ).fetchone()
    if existing:
        conn.execute(
            "UPDATE reviews SET due_at=?, interval_days=?, status='pending', completed_at=NULL, lapses=lapses+? WHERE id=?",
            (due, interval, 1 if score < 60 else 0, existing["id"]),
        )
    else:
        conn.execute(
            """INSERT INTO reviews(id,book_id,chapter_id,due_at,interval_days,status) 
            VALUES(?,?,?,?,?,'pending')""",
            (f"rv-{uuid.uuid4().hex[:10]}", book_id, chapter_id, due, interval),
        )
    conn.commit()
    return {
        "score": score,
        "chapterMastery": mastery,
        "reviewDue": due,
        "knowledgePointsUpdated": len(result_items),
        "pointChanges": point_changes,
    }


def note_image_get(conn: sqlite3.Connection, book_id: str, image_id: str) -> dict:
    row = conn.execute(
        "SELECT path, mime FROM note_images WHERE id=? AND book_id=?", (image_id, book_id)
    ).fetchone()
    if row is None:
        raise DomainError("note_image_not_found", "Note image not found")
    return {"path": row["path"], "mime": row["mime"]}


def save_note(conn: sqlite3.Connection, book_id: str, content: str, chapter_id: str | None = None,
              tags: list[str] | None = None, images: list[str] | None = None,
              data_dir: str | None = None) -> dict:
    if not (content or "").strip() and not images:
        raise DomainError("empty_note", "Note content or at least one image is required")
    nid = f"n-{uuid.uuid4().hex[:10]}"
    conn.execute(
        "INSERT INTO notes(id,book_id,chapter_id,content,tags_json,created_at) VALUES(?,?,?,?,?,?)",
        (nid, book_id, chapter_id, (content or "").strip(), jdump(tags or []), now_iso()),
    )
    saved_images = 0
    if images and data_dir:
        image_dir = os.path.join(data_dir, "note-images", book_id)
        os.makedirs(image_dir, exist_ok=True)
        allowed = {"image/png": "png", "image/jpeg": "jpg", "image/webp": "webp"}
        for image in images[:4]:
            if not isinstance(image, str) or not image.startswith("data:image/"):
                continue
            try:
                header, encoded = image.split(",", 1)
                mime = header[5:].split(";", 1)[0].lower()
                if mime not in allowed:
                    continue
                raw = base64.b64decode(encoded, validate=False)
                if not raw or len(raw) > 8 * 1024 * 1024:
                    continue
                image_id = f"ni-{uuid.uuid4().hex[:10]}"
                path = os.path.join(image_dir, f"{image_id}.{allowed[mime]}")
                with open(path, "wb") as handle:
                    handle.write(raw)
                conn.execute(
                    "INSERT INTO note_images(id,note_id,book_id,path,mime,created_at) VALUES(?,?,?,?,?,?)",
                    (image_id, nid, book_id, path, mime, now_iso()),
                )
                saved_images += 1
            except Exception:
                continue
    conn.commit()
    return {"id": nid, "images": saved_images}


def delete_note(conn: sqlite3.Connection, book_id: str, note_id: str) -> dict:
    row = conn.execute(
        "SELECT id FROM notes WHERE id=? AND book_id=?", (note_id, book_id)
    ).fetchone()
    if row is None:
        raise DomainError("note_not_found", "Note not found")
    paths = [r["path"] for r in conn.execute(
        "SELECT path FROM note_images WHERE note_id=? AND book_id=?", (note_id, book_id)
    ).fetchall()]
    conn.execute("DELETE FROM notes WHERE id=?", (note_id,))
    conn.commit()
    for path in paths:
        try:
            os.unlink(path)
        except OSError:
            pass
    return {"deleted": True, "noteId": note_id}


def search(conn: sqlite3.Connection, book_id: str, query: str, limit: int = 8) -> list[dict]:
    query = (query or "").strip()
    if not query:
        return []
    limit = max(1, min(30, int(limit or 8)))
    front_filter = (
        " AND ch.title NOT IN ('前言','目录','版权','书名','封底','Preface','Contents','Copyright','Title Page')"
        " AND ch.title NOT LIKE '%复习题答案%'"
    )
    rows = []
    if re.search(r"[\u3400-\u9fff]", query):
        rows = conn.execute(
            "SELECT c.id, c.chapter_id, c.page_start, c.page_end, c.text, ch.title "
            "FROM chunks c JOIN chapters ch ON ch.id=c.chapter_id "
            "WHERE c.book_id=? AND c.text LIKE ?" + front_filter +
            " ORDER BY ch.ordinal, c.ordinal LIMIT ?",
            (book_id, f"%{query}%", limit),
        ).fetchall()
    else:
        try:
            rows = conn.execute(
                "SELECT c.id, c.chapter_id, c.page_start, c.page_end, c.text, ch.title "
                "FROM chunks_fts f JOIN chunks c ON c.rowid=f.rowid JOIN chapters ch ON ch.id=c.chapter_id "
                "WHERE c.book_id=? AND chunks_fts MATCH ?" + front_filter +
                " ORDER BY ch.ordinal, c.ordinal LIMIT ?",
                (book_id, query, limit),
            ).fetchall()
        except sqlite3.OperationalError:
            rows = conn.execute(
                "SELECT c.id, c.chapter_id, c.page_start, c.page_end, c.text, ch.title "
                "FROM chunks c JOIN chapters ch ON ch.id=c.chapter_id "
                "WHERE c.book_id=? AND c.text LIKE ?" + front_filter +
                " ORDER BY ch.ordinal, c.ordinal LIMIT ?",
                (book_id, f"%{query}%", limit),
            ).fetchall()
    out = []
    title_rows = conn.execute(
        "SELECT id, title, start_page, end_page FROM chapters WHERE book_id=? AND title LIKE ?"
        + front_filter.replace("ch.title", "title") +
        " ORDER BY ordinal LIMIT ?",
        (book_id, f"%{query}%", limit),
    ).fetchall()
    for r in title_rows:
        out.append({
            "chunkId": None, "chapterId": r["id"], "chapterTitle": r["title"],
            "pageStart": r["start_page"], "pageEnd": r["end_page"],
            "snippet": f"章节标题匹配：{r['title']}",
        })
    for r in rows:
        if len(out) >= limit:
            break
        text = r["text"]
        pos = text.lower().find(query.lower())
        if pos >= 0:
            start = max(0, pos - 120)
            snippet = text[start:start + 320]
        else:
            snippet = text[:320]
        out.append({
            "chunkId": r["id"], "chapterId": r["chapter_id"], "chapterTitle": r["title"],
            "pageStart": r["page_start"], "pageEnd": r["page_end"],
            "snippet": snippet.replace("\n", " "),
        })
    return out[:limit]


def delete_book(conn: sqlite3.Connection, book_id: str) -> dict:
    get_book(conn, book_id)
    conn.execute("DELETE FROM books WHERE id=?", (book_id,))
    conn.commit()
    return {"deleted": True, "bookId": book_id}