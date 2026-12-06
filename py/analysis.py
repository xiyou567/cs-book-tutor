"""Whole-book analysis workflow.

The tutor model reads real source chunks through analysis_next(); every returned
chunk is recorded in analysis_reads. save_chapter_analysis() refuses to mark a
chapter analyzed until every chunk of that chapter has actually been requested.
This makes coverage an auditable fact rather than a claim.
"""
from __future__ import annotations

import json
import uuid
from datetime import datetime

from store import (
    DomainError,
    chapter_dict,
    coverage,
    get_book,
    jdump,
    jload,
    now_iso,
)


def _chapter_row(conn, book_id, chapter_id):
    row = conn.execute(
        "SELECT * FROM chapters WHERE id=? AND book_id=?", (chapter_id, book_id)
    ).fetchone()
    if row is None:
        raise DomainError("chapter_not_found", "Chapter not found")
    return row


def analysis_next(conn, book_id: str, chapter_id: str | None = None,
                  start_chunk: int = 0, max_chars: int = 14000) -> dict:
    book = get_book(conn, book_id)
    max_chars = max(2500, min(24000, int(max_chars or 14000)))
    cov = coverage(conn, book_id)
    if book["analysis_status"] == "pending":
        conn.execute(
            "UPDATE books SET analysis_status='analyzing', updated_at=? WHERE id=?",
            (now_iso(), book_id),
        )
        conn.commit()

    if chapter_id:
        crow = _chapter_row(conn, book_id, chapter_id)
    else:
        crow = conn.execute(
            "SELECT * FROM chapters WHERE book_id=? AND status!='analyzed' ORDER BY ordinal LIMIT 1",
            (book_id,),
        ).fetchone()
        if crow is None:
            if cov["complete"] and book["analysis_status"] != "complete":
                return {
                    "stage": "book_summary",
                    "coverage": cov,
                    "book": {
                        "id": book["id"], "title": book["title"],
                        "analysisStatus": book["analysis_status"],
                    },
                    "chapters": [
                        {
                            "id": r["id"], "ordinal": r["ordinal"], "title": r["title"],
                            "summary": r["summary"], "difficulty": r["difficulty"],
                            "tier": r["tier"], "needsPractice": bool(r["needs_practice"]),
                            "dependencies": jload(r["dependencies"]),
                        }
                        for r in conn.execute(
                            "SELECT * FROM chapters WHERE book_id=? ORDER BY ordinal", (book_id,)
                        ).fetchall()
                    ],
                    "instruction": (
                        "All chapters are analyzed. Write the whole-book synthesis now with "
                        "book_save_book_analysis (thesis, structureSummary, readingAdvice, "
                        "prerequisiteChains, practiceChapters), then ask the learner profile questions."
                    ),
                }
            return {
                "stage": "complete",
                "coverage": cov,
                "book": {"id": book["id"], "title": book["title"], "analysisStatus": book["analysis_status"]},
                "instruction": "Analysis is complete. Continue with profile questions and plan generation.",
            }
        chapter_id = crow["id"]
        start_chunk = 0

    chunks = conn.execute(
        "SELECT * FROM chunks WHERE chapter_id=? AND ordinal>=? ORDER BY ordinal",
        (chapter_id, max(0, int(start_chunk or 0))),
    ).fetchall()
    if not chunks:
        return {
            "stage": "chapter_ready",
            "chapter": chapter_dict(crow),
            "coverage": coverage(conn, book_id),
            "instruction": "All chunks of this chapter have been returned. Save its analysis now.",
        }

    selected = []
    total = 0
    cursor = int(start_chunk or 0)
    for c in chunks:
        if selected and total + len(c["text"]) > max_chars:
            break
        selected.append(c)
        total += len(c["text"])
        cursor = c["ordinal"] + 1
    total_chunks = conn.execute(
        "SELECT COUNT(*) FROM chunks WHERE chapter_id=?", (chapter_id,)
    ).fetchone()[0]
    # Record the read ledger for every chunk actually returned.
    ts = now_iso()
    for c in selected:
        conn.execute(
            "INSERT OR REPLACE INTO analysis_reads(book_id,chapter_id,chunk_id,read_at) VALUES(?,?,?,?)",
            (book_id, chapter_id, c["id"], ts),
        )
    conn.execute(
        """INSERT INTO analysis_cursors(book_id,chapter_id,next_chunk) VALUES(?,?,?)
        ON CONFLICT(book_id,chapter_id) DO UPDATE SET next_chunk=excluded.next_chunk""",
        (book_id, chapter_id, cursor),
    )
    conn.commit()

    payload_chunks = []
    for c in selected:
        payload_chunks.append({
            "chunkId": c["id"],
            "ordinal": c["ordinal"],
            "pageStart": c["page_start"],
            "pageEnd": c["page_end"],
            "text": c["text"],
        })
    remaining = max(0, total_chunks - len(
        conn.execute(
            "SELECT DISTINCT chunk_id FROM analysis_reads WHERE book_id=? AND chapter_id=?",
            (book_id, chapter_id),
        ).fetchall()
    ))
    return {
        "stage": "read_chapter",
        "book": {"id": book["id"], "title": book["title"], "author": book["author"], "format": book["format"]},
        "chapter": chapter_dict(crow),
        "chunks": payload_chunks,
        "startChunk": int(start_chunk or 0),
        "nextStartChunk": cursor if cursor < total_chunks else None,
        "chapterChunkCount": total_chunks,
        "chapterChunksRemaining": remaining,
        "chapterReady": remaining == 0,
        "coverage": coverage(conn, book_id),
        "instruction": (
            "Read these source chunks and extract real structure: core topics, key points, "
            "difficulty 1-5, tier foundation/core/advanced, whether programming practice is "
            "needed, and prerequisite chapter IDs. Do not summarize from the table of contents "
            "alone. If nextStartChunk is not null, call analysis_next again with it before saving."
        ),
    }


def save_chapter_analysis(conn, book_id: str, chapter_id: str, payload: dict) -> dict:
    crow = _chapter_row(conn, book_id, chapter_id)
    summary = (payload.get("summary") or "").strip()
    if not summary:
        raise DomainError("summary_required", "A chapter summary is required")
    core_topics = [str(x).strip() for x in (payload.get("coreTopics") or []) if str(x).strip()]
    key_points = [str(x).strip() for x in (payload.get("keyPoints") or []) if str(x).strip()]
    if not key_points:
        raise DomainError("key_points_required", "At least one key point is required")
    difficulty = int(payload.get("difficulty") or 3)
    if not 1 <= difficulty <= 5:
        raise DomainError("invalid_difficulty", "difficulty must be 1-5")
    tier = payload.get("tier") or "core"
    if tier not in ("foundation", "core", "advanced"):
        raise DomainError("invalid_tier", "tier must be foundation, core, or advanced")

    # Normalize dependency references: chapter id, ordinal, or 'c12'.
    all_chapters = conn.execute(
        "SELECT id, ordinal FROM chapters WHERE book_id=?", (book_id,)
    ).fetchall()
    by_id = {r["id"]: r["id"] for r in all_chapters}
    by_ordinal = {str(r["ordinal"]): r["id"] for r in all_chapters}
    deps = []
    for raw in payload.get("dependencies") or []:
        key = str(raw).strip()
        if not key:
            continue
        normalized = by_id.get(key) or by_ordinal.get(key) or by_ordinal.get(key.lstrip("cC"))
        if normalized and normalized != chapter_id and normalized not in deps:
            deps.append(normalized)

    # Integrity: every chunk must have appeared in an analysis_next response.
    total_chunks = conn.execute(
        "SELECT COUNT(*) FROM chunks WHERE chapter_id=?", (chapter_id,)
    ).fetchone()[0]
    read_chunks = conn.execute(
        "SELECT COUNT(DISTINCT chunk_id) FROM analysis_reads WHERE book_id=? AND chapter_id=?",
        (book_id, chapter_id),
    ).fetchone()[0]
    if read_chunks < total_chunks:
        raise DomainError(
            "chapter_not_fully_read",
            f"Only {read_chunks}/{total_chunks} source chunks have been read for this chapter. "
            "Call book_analysis_next until chapterReady is true.",
            {"readChunks": read_chunks, "totalChunks": total_chunks},
        )

    ts = now_iso()
    conn.execute(
        """UPDATE chapters SET summary=?, core_topics=?, key_points=?, difficulty=?, tier=?,
        needs_practice=?, dependencies=?, status='analyzed', analyzed_at=? WHERE id=?""",
        (
            summary, jdump(core_topics), jdump(key_points), difficulty, tier,
            1 if payload.get("needsPractice") else 0, jdump(deps), ts, chapter_id,
        ),
    )
    conn.execute("UPDATE chunks SET analyzed=1 WHERE chapter_id=?", (chapter_id,))
    conn.execute("DELETE FROM knowledge_points WHERE chapter_id=?", (chapter_id,))
    for idx, point in enumerate(key_points):
        conn.execute(
            """INSERT INTO knowledge_points(id,book_id,chapter_id,ordinal,title,mastery,attempts,updated_at)
            VALUES(?,?,?,?,?,0,0,?)""",
            (f"kp-{uuid.uuid4().hex[:10]}", book_id, chapter_id, idx, point, ts),
        )
    cov = coverage(conn, book_id)
    conn.execute(
        "UPDATE books SET analysis_status=?, updated_at=? WHERE id=?",
        ("analyzing" if not cov["complete"] else "analyzing", ts, book_id),
    )
    conn.commit()
    return {
        "saved": True,
        "chapter": chapter_dict(_chapter_row(conn, book_id, chapter_id)),
        "coverage": cov,
        "nextStage": "book_summary" if cov["complete"] else "chapters",
    }


def save_book_analysis(conn, book_id: str, payload: dict) -> dict:
    book = get_book(conn, book_id)
    cov = coverage(conn, book_id)
    if not cov["complete"]:
        raise DomainError(
            "analysis_incomplete",
            f"Cannot synthesize the whole book before every chapter is analyzed "
            f"({cov['analyzedChapters']}/{cov['totalChapters']}).",
            cov,
        )
    thesis = (payload.get("thesis") or "").strip()
    structure = (payload.get("structureSummary") or "").strip()
    advice = (payload.get("readingAdvice") or "").strip()
    if not thesis or not structure or not advice:
        raise DomainError(
            "book_analysis_required",
            "thesis, structureSummary and readingAdvice are all required",
        )
    ts = now_iso()
    conn.execute(
        """UPDATE books SET thesis=?, book_summary=?, structure_summary=?, reading_advice=?,
        analysis_status='complete', updated_at=? WHERE id=?""",
        (
            thesis, (payload.get("bookSummary") or structure).strip(), structure, advice, ts, book_id,
        ),
    )
    conn.commit()
    return {
        "saved": True,
        "analysisStatus": "complete",
        "coverage": cov,
        "nextStage": "profile",
        "book": {
            "id": book["id"], "title": book["title"], "thesis": thesis,
            "structureSummary": structure, "readingAdvice": advice,
        },
    }