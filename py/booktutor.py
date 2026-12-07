#!/usr/bin/env python3
"""CS Book Tutor local backend.

Usage:
  python booktutor.py --db <library.sqlite> --data-dir <data> <command> [--json JSON]

The command reads a JSON object from stdin when --json is omitted. Every command
prints exactly one JSON object on stdout so the DSH Host can treat this process
as a small, explicit API.
"""
from __future__ import annotations

import argparse
import json
import os
import shutil
import sys
import traceback
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parent / "vendor"))

from analysis import analysis_next, save_book_analysis, save_chapter_analysis  # noqa: E402
from extract import ExtractError, book_id_for, extract_book, file_digest, safe_name  # noqa: E402
from store import (  # noqa: E402
    DomainError,
    adjust_plan,
    active_plan,
    assess,
    complete_unit,
    compact_overview,
    confirm_plan,
    connect,
    coverage,
    delete_book,
    delete_note,
    book_storage,
    point_history,
    ensure_schema,
    generate_plan,
    get_book,
    import_book,
    list_books,
    next_task,
    now_iso,
    note_image_get,
    overview,
    pause_plan,
    profile_get,
    profile_set,
    read_chapter,
    save_note,
    search,
)


def _data_paths(data_dir: str) -> tuple[str, str]:
    data = Path(data_dir).expanduser().resolve()
    data.mkdir(parents=True, exist_ok=True)
    return str(data / "library.sqlite"), str(data)


def _resolve_source(path: str) -> str:
    if not path:
        raise DomainError("path_required", "A book file path is required")
    expanded = os.path.expandvars(os.path.expanduser(path.strip().strip('"')))
    target = Path(expanded)
    if not target.is_absolute():
        target = (Path.cwd() / target).resolve()
    if not target.exists():
        raise DomainError("file_not_found", f"File not found: {target}")
    if not target.is_file():
        raise DomainError("not_a_file", f"Not a file: {target}")
    if target.suffix.lower() not in (".pdf", ".epub", ".md", ".markdown", ".txt"):
        raise DomainError("unsupported_format", "Supported formats: PDF, EPUB, Markdown, TXT")
    size = target.stat().st_size
    if size > 1024 * 1024 * 1024:
        raise DomainError("file_too_large", "Book file exceeds the 1 GB import limit")
    if size <= 0:
        raise DomainError("empty_file", "Book file is empty")
    return str(target)


def cmd_import(conn, data_dir: str, args: dict) -> dict:
    source = _resolve_source(args.get("path", ""))
    digest = file_digest(source)
    existing = conn.execute("SELECT id FROM books WHERE digest=?", (digest,)).fetchone()
    if existing:
        return {
            "duplicate": True,
            "bookId": existing["id"],
            "overview": overview(conn, existing["id"]),
        }
    extracted = extract_book(source)
    candidate = book_id_for(extracted.title, digest)
    final = candidate
    n = 2
    while conn.execute("SELECT 1 FROM books WHERE id=?", (final,)).fetchone():
        final = f"{candidate}-{n}"
        n += 1
    book_dir = Path(data_dir) / "books" / final
    book_dir.mkdir(parents=True, exist_ok=True)
    suffix = Path(source).suffix.lower()
    stored = book_dir / f"source{suffix}"
    if Path(source).resolve() != stored.resolve():
        shutil.copy2(source, stored)
    result = import_book(conn, source, str(stored), extracted, digest)
    book_id = result["bookId"]
    return {
        "duplicate": bool(result.get("duplicate")),
        "bookId": book_id,
        "overview": overview(conn, book_id),
    }


def _must_book(conn, args: dict) -> str:
    book_id = (args.get("bookId") or "").strip()
    if not book_id:
        raise DomainError("book_id_required", "bookId is required")
    get_book(conn, book_id)
    return book_id


def dispatch(conn, data_dir: str, command: str, args: dict) -> dict:
    if command == "import":
        return cmd_import(conn, data_dir, args)
    if command == "list":
        return {"books": list_books(conn)}
    if command in ("overview", "dashboard", "book"):
        book_id = _must_book(conn, args)
        data = overview(conn, book_id)
        if args.get("compact"):
            return compact_overview(data)
        if args.get("includeText"):
            data["chapters"] = [
                {**ch, "textPreview": read_chapter(conn, book_id, ch["id"], 0, 800)["text"]}
                for ch in data["chapters"]
            ]
        return data
    if command == "coverage":
        return coverage(conn, _must_book(conn, args))
    if command == "book_storage":
        return book_storage(conn, _must_book(conn, args))
    if command == "point_history":
        return point_history(
            conn, _must_book(conn, args), args.get("pointId", ""), int(args.get("limit") or 20)
        )
    if command == "analysis_next":
        return analysis_next(
            conn,
            _must_book(conn, args),
            args.get("chapterId"),
            int(args.get("startChunk") or 0),
            int(args.get("maxChars") or 14000),
        )
    if command == "save_chapter":
        return save_chapter_analysis(conn, _must_book(conn, args), args.get("chapterId", ""), args)
    if command == "save_book":
        return save_book_analysis(conn, _must_book(conn, args), args)
    if command == "profile_set":
        return {"profile": profile_set(conn, _must_book(conn, args), args)}
    if command == "profile_get":
        return {"profile": profile_get(conn, _must_book(conn, args))}
    if command == "plan_generate":
        return {"plan": generate_plan(conn, _must_book(conn, args), args)}
    if command == "plan_confirm":
        return {"plan": confirm_plan(conn, _must_book(conn, args), args.get("planId"))}
    if command == "plan_pause":
        return {"plan": pause_plan(conn, _must_book(conn, args), bool(args.get("paused", True)))}
    if command == "plan_adjust":
        return {
            "plan": adjust_plan(
                conn,
                _must_book(conn, args),
                (args.get("reason") or "").strip(),
                args.get("changes") or [],
                args.get("dailyMinutes"),
            )
        }
    if command == "next_task":
        return next_task(
            conn,
            _must_book(conn, args),
            bool(args.get("includeExcerpt", True)),
            int(args.get("excerptChars") or 2200),
        )
    if command == "read":
        book_id = _must_book(conn, args)
        result = read_chapter(
            conn,
            book_id,
            args.get("chapterId", ""),
            int(args.get("offset") or 0),
            int(args.get("limit") or 2500),
        )
        unit_id = args.get("unitId")
        if unit_id:
            row = conn.execute(
                "SELECT * FROM plan_units WHERE id=? AND book_id=?", (unit_id, book_id)
            ).fetchone()
            if row is not None:
                conn.execute(
                    "UPDATE plan_units SET cursor_char=?, status=CASE WHEN status='pending' THEN 'in_progress' ELSE status END WHERE id=?",
                    (result["nextOffset"], unit_id),
                )
                conn.commit()
        return {"chapter": result}
    if command == "complete_unit":
        return complete_unit(
            conn,
            _must_book(conn, args),
            args.get("unitId", ""),
            args.get("minutes"),
            args.get("notes"),
        )
    if command == "assess":
        return {
            "assessment": assess(
                conn,
                _must_book(conn, args),
                args.get("chapterId", ""),
                int(args.get("correct") or 0),
                int(args.get("total") or 0),
                args.get("evidence", ""),
                args.get("unitId"),
                args.get("pointResults") or [],
            )
        }
    if command == "note_add":
        return {
            "note": save_note(
                conn,
                _must_book(conn, args),
                args.get("content", ""),
                args.get("chapterId"),
                args.get("tags") or [],
                args.get("images") or [],
                data_dir,
            )
        }
    if command == "note_delete":
        return delete_note(
            conn, _must_book(conn, args), args.get("noteId", "")
        )
    if command == "note_image_get":
        return note_image_get(
            conn, _must_book(conn, args), args.get("imageId", "")
        )
    if command == "search":
        return {
            "results": search(
                conn,
                _must_book(conn, args),
                args.get("query", ""),
                int(args.get("limit") or 8),
            )
        }
    if command == "delete_book":
        return delete_book(conn, _must_book(conn, args))
    if command == "reminder_save":
        book_id = _must_book(conn, args)
        schedule_id = (args.get("scheduleId") or "").strip()
        if not schedule_id:
            raise DomainError("schedule_id_required", "scheduleId is required")
        import uuid
        reminder_id = f"rm-{uuid.uuid4().hex[:10]}"
        conn.execute(
            """INSERT INTO reminders(id,book_id,schedule_id,kind,title,timing_json,active,created_at)
            VALUES(?,?,?,?,?,?,1,?)""",
            (
                reminder_id, book_id, schedule_id, args.get("kind") or "custom",
                args.get("title") or "阅读提醒",
                json.dumps(args.get("timing") or {}, ensure_ascii=False), now_iso(),
            ),
        )
        conn.commit()
        return {"reminderId": reminder_id, "scheduleId": schedule_id}
    if command == "reminder_delete":
        reminder_id = args.get("reminderId")
        row = conn.execute("SELECT * FROM reminders WHERE id=?", (reminder_id,)).fetchone()
        if row is None:
            raise DomainError("reminder_not_found", "Reminder not found")
        conn.execute("DELETE FROM reminders WHERE id=?", (reminder_id,))
        conn.commit()
        return {"deleted": True, "scheduleId": row["schedule_id"]}
    if command == "plan_history":
        book_id = _must_book(conn, args)
        rows = conn.execute(
            "SELECT * FROM plan_revisions WHERE book_id=? ORDER BY created_at DESC LIMIT 20",
            (book_id,),
        ).fetchall()
        return {
            "revisions": [
                {
                    "id": r["id"], "version": r["version"], "reason": r["reason"],
                    "createdAt": r["created_at"], "diff": json.loads(r["diff_json"] or "{}"),
                }
                for r in rows
            ]
        }
    raise DomainError("unknown_command", f"Unknown command: {command}")


def main() -> int:
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass
    parser = argparse.ArgumentParser()
    parser.add_argument("--db", required=True)
    parser.add_argument("--data-dir", required=True)
    parser.add_argument("command")
    parser.add_argument("--json", default=None)
    ns = parser.parse_args()

    raw = sys.stdin.read()
    if ns.json:
        raw = ns.json
    try:
        args = json.loads(raw) if raw.strip() else {}
        if not isinstance(args, dict):
            raise ValueError("JSON payload must be an object")
    except Exception as exc:
        print(json.dumps({"ok": False, "error": {"code": "bad_json", "message": str(exc)}}, ensure_ascii=False))
        return 2

    conn = None
    try:
        conn = connect(ns.db)
        ensure_schema(conn)
        data = dispatch(conn, ns.data_dir, ns.command, args)
        print(json.dumps({"ok": True, "data": data}, ensure_ascii=False))
        return 0
    except (DomainError, ExtractError) as exc:
        code = getattr(exc, "code", "extract_error")
        details = getattr(exc, "details", {})
        print(json.dumps({
            "ok": False,
            "error": {"code": code, "message": str(exc), "details": details},
        }, ensure_ascii=False))
        return 1
    except Exception as exc:  # pragma: no cover - last resort
        print(json.dumps({
            "ok": False,
            "error": {
                "code": "internal_error",
                "message": str(exc),
                "trace": traceback.format_exc(limit=4),
            },
        }, ensure_ascii=False))
        return 1
    finally:
        if conn is not None:
            try:
                conn.close()
            except Exception:
                pass


if __name__ == "__main__":
    raise SystemExit(main())