"""End-to-end backend tests for CS Book Tutor.

These tests exercise the real SQLite database, real chunking, the analysis read
ledger, plan generation, evidence-based mastery and persistence. No LLM is used,
so chapter summaries are test fixtures; the production flow obtains them from
the tutor model after reading the returned source chunks.
"""
from __future__ import annotations

import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
PY = sys.executable
SCRIPT = ROOT / "py" / "booktutor.py"


def run(db: str, data: str, command: str, payload: dict | None = None):
    proc = subprocess.run(
        [PY, str(SCRIPT), "--db", db, "--data-dir", data, command],
        input=json.dumps(payload or {}),
        text=True,
        capture_output=True,
        encoding="utf-8",
        errors="replace",
        timeout=120,
    )
    try:
        parsed = json.loads(proc.stdout.strip().splitlines()[-1])
    except Exception:
        raise AssertionError(f"bad stdout: {proc.stdout}\nstderr: {proc.stderr}")
    return parsed


def make_markdown(path: Path) -> None:
    parts = ["# Test Book: Algorithms in Practice\n\nA test fixture for the backend.\n"]
    for i in range(1, 5):
        parts.append(f"\n# Chapter {i}: Topic {i}\n\n")
        parts.append(
            (f"This is chapter {i}. " * 160)
            + "\n\nA concrete example follows.\n\n"
            + (f"Key idea {i} appears here with code and explanation. " * 180)
        )
    parts.append("\n# Chapter 5: Advanced Topic\n\n" + ("Advanced material about graphs and proofs. " * 220))
    path.write_text("\n".join(parts), encoding="utf-8")


def make_txt(path: Path) -> None:
    path.write_text(
        "Chapter 1: Basics\n\n" + ("Variables and expressions. " * 100)
        + "\n\nChapter 2: Functions\n\n" + ("Functions and parameters. " * 100)
        + "\n\nChapter 3: Recursion\n\n" + ("Recursion needs a base case. " * 100),
        encoding="utf-8",
    )


def make_epub(path: Path) -> None:
    with zipfile.ZipFile(path, "w") as z:
        z.writestr("mimetype", "application/epub+zip")
        z.writestr(
            "META-INF/container.xml",
            """<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
 <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>""",
        )
        z.writestr(
            "OEBPS/content.opf",
            """<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id">
 <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
  <dc:title>EPUB Test Book</dc:title><dc:creator>Test Author</dc:creator><dc:language>en</dc:language>
 </metadata>
 <manifest>
  <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
  <item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/>
  <item id="c2" href="c2.xhtml" media-type="application/xhtml+xml"/>
 </manifest>
 <spine><itemref idref="c1"/><itemref idref="c2"/></spine>
</package>""",
        )
        z.writestr(
            "OEBPS/nav.xhtml",
            """<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body>
<nav epub:type="toc"><ol><li><a href="c1.xhtml">Introduction</a></li><li><a href="c2.xhtml">Lists</a></li></ol></nav>
</body></html>""",
        )
        z.writestr(
            "OEBPS/c1.xhtml",
            "<html><body><h1>Introduction</h1>" + "<p>Programming is a way of thinking.</p>" * 40 + "</body></html>",
        )
        z.writestr(
            "OEBPS/c2.xhtml",
            "<html><body><h1>Lists</h1>" + "<p>A list stores an ordered sequence.</p>" * 50 + "</body></html>",
        )


class BookTutorBackendTest(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="cs-book-tutor-test-"))
        self.data = self.tmp / "data"
        self.db = self.tmp / "library.sqlite"
        self.book = self.tmp / "test-book.md"
        make_markdown(self.book)

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def import_md(self):
        result = run(str(self.db), str(self.data), "import", {"path": str(self.book)})
        self.assertTrue(result["ok"], result)
        return result["data"]["bookId"]

    def analyze_all(self, book_id: str):
        # First prove the ledger refuses a partial chapter save.
        first = run(str(self.db), str(self.data), "analysis_next", {"bookId": book_id, "maxChars": 2500})
        self.assertTrue(first["ok"], first)
        chapter_id = first["data"]["chapter"]["id"]
        partial = run(str(self.db), str(self.data), "save_chapter", {
            "bookId": book_id,
            "chapterId": chapter_id,
            "summary": "partial",
            "keyPoints": ["one"],
            "difficulty": 2,
            "tier": "foundation",
        })
        self.assertFalse(partial["ok"])
        self.assertEqual(partial["error"]["code"], "chapter_not_fully_read")

        analyzed = 0
        guard = 0
        while guard < 200:
            guard += 1
            nxt = run(str(self.db), str(self.data), "analysis_next", {"bookId": book_id, "maxChars": 2500})
            self.assertTrue(nxt["ok"], nxt)
            data = nxt["data"]
            if data["stage"] in ("book_summary", "complete"):
                break
            chapter = data["chapter"]
            # Drain the chapter if it has more chunks.
            while data.get("nextStartChunk") is not None:
                data = run(str(self.db), str(self.data), "analysis_next", {
                    "bookId": book_id,
                    "chapterId": chapter["id"],
                    "startChunk": data["nextStartChunk"],
                    "maxChars": 2500,
                })["data"]
            deps = []
            if analyzed >= 1:
                deps = [f"c{analyzed}"]
            saved = run(str(self.db), str(self.data), "save_chapter", {
                "bookId": book_id,
                "chapterId": chapter["id"],
                "summary": f"Real fixture summary for {chapter['title']}",
                "coreTopics": ["topic-a", "topic-b"],
                "keyPoints": [f"Point {analyzed + 1}.1", f"Point {analyzed + 1}.2", f"Point {analyzed + 1}.3"],
                "difficulty": min(5, 2 + analyzed % 4),
                "tier": "advanced" if analyzed >= 4 else "foundation" if analyzed == 0 else "core",
                "needsPractice": analyzed >= 2,
                "dependencies": deps,
            })
            self.assertTrue(saved["ok"], saved)
            analyzed += 1
        self.assertEqual(analyzed, 5)
        summary = run(str(self.db), str(self.data), "save_book", {
            "bookId": book_id,
            "thesis": "The book builds algorithmic thinking from expressions to recursion.",
            "structureSummary": "Expressions -> functions -> recursion -> advanced graphs.",
            "readingAdvice": "Practice early chapters before advancing.",
            "prerequisiteChains": [["c1", "c2"], ["c2", "c3"]],
            "practiceChapters": ["c3", "c4"],
        })
        self.assertTrue(summary["ok"], summary)
        return analyzed

    def test_full_flow_and_persistence(self):
        book_id = self.import_md()
        overview = run(str(self.db), str(self.data), "overview", {"bookId": book_id})["data"]
        self.assertEqual(overview["coverage"]["totalChapters"], 5)
        self.assertFalse(overview["coverage"]["complete"])

        self.analyze_all(book_id)
        overview = run(str(self.db), str(self.data), "overview", {"bookId": book_id})["data"]
        self.assertEqual(overview["coverage"]["percent"], 100.0)
        self.assertTrue(overview["coverage"]["complete"])
        self.assertEqual(overview["book"]["analysisStatus"], "complete")

        profile = run(str(self.db), str(self.data), "profile_set", {
            "bookId": book_id,
            "background": "Some Python",
            "goal": "Build projects",
            "targetLevel": "apply",
            "dailyMinutes": 60,
            "learningStyle": "practice",
        })
        self.assertTrue(profile["ok"], profile)

        plan = run(str(self.db), str(self.data), "plan_generate", {"bookId": book_id})["data"]["plan"]
        self.assertEqual(plan["status"], "draft")
        self.assertGreaterEqual(len(plan["units"]), 6)
        self.assertEqual(len({u["minutes"] for u in plan["units"] if u["kind"] == "study"}) > 1, True)
        self.assertTrue(any(u["kind"] == "practice" for u in plan["units"]))
        # Dependency order: c1's study unit must precede c2's.
        by_chapter = {}
        for u in plan["units"]:
            if u["kind"] == "study" and u["chapterId"]:
                by_chapter[u["chapterId"]] = u["ordinal"]
        ids = sorted(by_chapter)
        self.assertLess(by_chapter[ids[0]], by_chapter[ids[1]])

        confirmed = run(str(self.db), str(self.data), "plan_confirm", {"bookId": book_id})["data"]["plan"]
        self.assertEqual(confirmed["status"], "active")

        started = run(str(self.db), str(self.data), "next_task", {"bookId": book_id})["data"]
        self.assertEqual(started["stage"], "studying")
        self.assertTrue(started["excerpt"])
        unit = started["unit"]
        chapter = started["chapter"]

        read = run(str(self.db), str(self.data), "read", {
            "bookId": book_id, "chapterId": chapter["id"], "offset": 0, "limit": 900, "unitId": unit["id"],
        })["data"]["chapter"]
        self.assertTrue(read["text"])
        self.assertTrue(read["eof"] or read["nextOffset"] > 0)

        dash = run(str(self.db), str(self.data), "overview", {"bookId": book_id})["data"]
        point_ids = [p["id"] for p in dash["knowledgePoints"] if p["chapterId"] == chapter["id"]][:2]
        assessment = run(str(self.db), str(self.data), "assess", {
            "bookId": book_id,
            "chapterId": chapter["id"],
            "correct": 3,
            "total": 4,
            "evidence": "Learner explained variables and evaluated an expression correctly; missed one precedence case.",
            "unitId": unit["id"],
            "pointResults": [{"pointId": pid, "correct": i == 0} for i, pid in enumerate(point_ids)],
        })["data"]["assessment"]
        self.assertGreater(assessment["chapterMastery"], 0)
        self.assertLessEqual(assessment["chapterMastery"], 100)

        done = run(str(self.db), str(self.data), "complete_unit", {
            "bookId": book_id, "unitId": unit["id"], "minutes": 35, "notes": "Finished the first unit",
        })
        self.assertTrue(done["ok"], done)
        done = done["data"]
        self.assertTrue(done["completed"])

        dash = run(str(self.db), str(self.data), "overview", {"bookId": book_id})["data"]
        self.assertGreater(dash["progress"]["totalMinutes"], 0)
        self.assertGreater(len(dash["calendar"]), 0)
        self.assertTrue(dash["estimated"]["estimated"])
        self.assertGreater(len(dash["knowledgePoints"]), 0)
        self.assertTrue(any(p["attempts"] > 0 for p in dash["knowledgePoints"]))

        # A new process must still see the book, plan and mastery.
        again = run(str(self.db), str(self.data), "overview", {"bookId": book_id})["data"]
        self.assertEqual(again["book"]["title"], "Test Book: Algorithms in Practice")
        self.assertEqual(again["plan"]["status"], "active")
        self.assertGreater(again["chapters"][0]["mastery"], 0)

        adjusted = run(str(self.db), str(self.data), "plan_adjust", {
            "bookId": book_id,
            "reason": "Only 25 minutes on weekdays now",
            "dailyMinutes": 25,
        })["data"]["plan"]
        self.assertEqual(adjusted["status"], "active")
        history = run(str(self.db), str(self.data), "plan_history", {"bookId": book_id})["data"]["revisions"]
        self.assertGreaterEqual(len(history), 1)

        found = run(str(self.db), str(self.data), "search", {"bookId": book_id, "query": "Key idea"})["data"]["results"]
        self.assertGreaterEqual(len(found), 1)

    def test_epub_and_txt(self):
        epub = self.tmp / "test.epub"
        make_epub(epub)
        result = run(str(self.db), str(self.data), "import", {"path": str(epub)})
        self.assertTrue(result["ok"], result)
        book_id = result["data"]["bookId"]
        overview = run(str(self.db), str(self.data), "overview", {"bookId": book_id})["data"]
        self.assertEqual(overview["book"]["format"], "epub")
        self.assertGreaterEqual(overview["coverage"]["totalChapters"], 2)
        self.assertIn("Introduction", [c["title"] for c in overview["chapters"]])

        txt = self.tmp / "test.txt"
        make_txt(txt)
        result = run(str(self.db), str(self.data), "import", {"path": str(txt)})
        self.assertTrue(result["ok"], result)
        book_id = result["data"]["bookId"]
        overview = run(str(self.db), str(self.data), "overview", {"bookId": book_id})["data"]
        self.assertEqual(overview["book"]["format"], "txt")
        self.assertGreaterEqual(overview["coverage"]["totalChapters"], 3)
        # Duplicate import is detected by content hash.
        again = run(str(self.db), str(self.data), "import", {"path": str(txt)})
        self.assertTrue(again["ok"], again)
        self.assertTrue(again["data"]["duplicate"])

    def test_plan_requires_complete_analysis(self):
        book_id = self.import_md()
        run(str(self.db), str(self.data), "profile_set", {
            "bookId": book_id, "background": "b", "goal": "g", "dailyMinutes": 30, "learningStyle": "balanced",
        })
        plan = run(str(self.db), str(self.data), "plan_generate", {"bookId": book_id})
        self.assertFalse(plan["ok"])
        self.assertEqual(plan["error"]["code"], "analysis_incomplete")


if __name__ == "__main__":
    unittest.main(verbosity=2)