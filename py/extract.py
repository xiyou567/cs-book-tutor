"""Book extraction for CS Book Tutor.

Pure-Python extraction for PDF (pypdf), EPUB (stdlib zip/XML/HTML), Markdown and TXT.
The result is a normalized structure consumed by store.py.
"""
from __future__ import annotations

import hashlib
import html
import os
import posixpath
import re
import zipfile
from dataclasses import dataclass, field
from html.parser import HTMLParser
from pathlib import Path
from typing import Iterable
from xml.etree import ElementTree as ET


class ExtractError(Exception):
    """A book could not be parsed."""


MAX_PDF_PAGES = 5000
MAX_EPUB_ENTRIES = 5000
MAX_EPUB_UNCOMPRESSED = 512 * 1024 * 1024
MAX_EPUB_ENTRY = 64 * 1024 * 1024


@dataclass
class ExtractedChapter:
    title: str
    level: int
    start_page: int | None
    end_page: int | None
    text: str


@dataclass
class ExtractedBook:
    title: str
    author: str
    edition: str
    fmt: str
    page_count: int
    word_count: int
    language: str
    toc: list[dict] = field(default_factory=list)
    chapters: list[ExtractedChapter] = field(default_factory=list)
    pages: list[str] = field(default_factory=list)
    metadata: dict = field(default_factory=dict)


# ---------------------------------------------------------------------------
# text helpers
# ---------------------------------------------------------------------------

def clean_text(text: str) -> str:
    text = text.replace("\x00", "").replace("\r\n", "\n").replace("\r", "\n")
    text = text.replace("\u00ad", "")
    text = re.sub(r"[ \t]+\n", "\n", text)
    text = re.sub(r"\n{4,}", "\n\n\n", text)
    return text.strip()


def count_words(text: str) -> int:
    cjk = len(re.findall(r"[\u3400-\u9fff]", text))
    latin = len(re.findall(r"[A-Za-z0-9_]+", text))
    return cjk + latin


def detect_language(text: str) -> str:
    sample = text[:30000]
    cjk = len(re.findall(r"[\u3400-\u9fff]", sample))
    latin = len(re.findall(r"[A-Za-z]", sample))
    if cjk >= 2000 and cjk >= latin * 0.18:
        return "zh"
    return "en"


def safe_name(name: str) -> str:
    name = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", name).strip(" ._")
    return name[:80] or "book"


def book_id_for(title: str, digest: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", title.lower()).strip("-")[:32]
    if not slug:
        slug = "book"
    return f"{slug}-{digest[:10]}"


def file_digest(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for block in iter(lambda: fh.read(1024 * 1024), b""):
            h.update(block)
    return h.hexdigest()


# ---------------------------------------------------------------------------
# PDF
# ---------------------------------------------------------------------------

_CHAPTER_LINE = re.compile(
    r"^\s*(?:chapter|part|section|unit)\s+(?:[0-9]+|[ivxlcdm]+|[a-z]+)\b"
    r"|^\s*第\s*[0-9一二三四五六七八九十百零〇]+\s*[章节篇部]"
    r"|^\s*[0-9]{1,2}(?:\.[0-9]{1,2}){0,2}\s+\S",
    re.IGNORECASE,
)


def _pdf_outline_entries(reader) -> list[dict]:
    entries: list[dict] = []

    def walk(items, level: int) -> None:
        if not isinstance(items, list):
            return
        for item in items:
            if isinstance(item, list):
                walk(item, level + 1)
                continue
            title = getattr(item, "title", None)
            if not title:
                continue
            try:
                page = reader.get_destination_page_number(item) + 1
            except Exception:
                continue
            if page < 1:
                continue
            clean = re.sub(r"\s+", " ", str(title)).strip()
            if clean:
                entries.append({"title": clean, "level": level, "page": page})

    try:
        walk(reader.outline, 1)
    except Exception:
        return []
    return entries


def _choose_outline_level(entries: list[dict]) -> list[dict]:
    if not entries:
        return []
    by_level: dict[int, list[dict]] = {}
    for e in entries:
        by_level.setdefault(e["level"], []).append(e)
    # Prefer a hierarchy level that yields a teachable number of chapters.
    for level in sorted(by_level):
        if 5 <= len(by_level[level]) <= 60:
            chosen = by_level[level]
            break
    else:
        chosen = max(by_level.values(), key=len)
    chosen = sorted(chosen, key=lambda e: (e["page"], e["level"]))
    # Deduplicate pages, preferring the deeper (more specific) entry.
    dedup: dict[int, dict] = {}
    for e in chosen:
        old = dedup.get(e["page"])
        if old is None or e["level"] >= old["level"]:
            dedup[e["page"]] = e
    return [dedup[p] for p in sorted(dedup)]


def _pdf_heuristic_toc(page_texts: list[str]) -> list[dict]:
    found: list[dict] = []
    for idx, text in enumerate(page_texts, start=1):
        if idx <= 3:
            continue
        lines = [ln.strip() for ln in text.splitlines() if ln.strip()]
        for line in lines[:4]:
            if 2 <= len(line) <= 90 and _CHAPTER_LINE.match(line):
                found.append({"title": line, "level": 1, "page": idx})
                break
    # Strip repeats and absurd counts.
    dedup: dict[int, dict] = {}
    for e in found:
        dedup.setdefault(e["page"], e)
    found = [dedup[p] for p in sorted(dedup)]
    if len(found) >= 3:
        return found
    # Last resort: stable page bands. This is real segmentation, never fabricated text.
    total = len(page_texts)
    step = 30 if total > 120 else 20
    bands = []
    for start in range(1, total + 1, step):
        end = min(total, start + step - 1)
        bands.append({"title": f"Pages {start}-{end}", "level": 1, "page": start})
    return bands


def _split_pdf_chapters(page_texts: list[str], toc: list[dict]) -> list[ExtractedChapter]:
    total = len(page_texts)
    chapters: list[ExtractedChapter] = []
    if not toc:
        return [ExtractedChapter("Full text", 1, 1, total, "\n\n".join(page_texts))]

    if toc[0]["page"] > 2:
        front = "\n\n".join(
            f"[Page {p}]\n{page_texts[p - 1]}" for p in range(1, toc[0]["page"])
        )
        if count_words(front) >= 80:
            chapters.append(ExtractedChapter("Front matter", 0, 1, toc[0]["page"] - 1, front))

    for i, entry in enumerate(toc):
        start = max(1, int(entry["page"]))
        end = (int(toc[i + 1]["page"]) - 1) if i + 1 < len(toc) else total
        end = min(total, max(start, end))
        body = "\n\n".join(
            f"[Page {p}]\n{page_texts[p - 1]}" for p in range(start, end + 1)
        )
        if count_words(body) < 10:
            continue
        chapters.append(ExtractedChapter(entry["title"], int(entry.get("level", 1)), start, end, body))
    if not chapters:
        return [ExtractedChapter("Full text", 1, 1, total, "\n\n".join(page_texts))]
    return chapters


def extract_pdf(path: str) -> ExtractedBook:
    try:
        from pypdf import PdfReader
    except Exception as exc:  # pragma: no cover - environment failure
        raise ExtractError(
            "PDF support requires the bundled pypdf library; reinstall the plugin"
        ) from exc

    try:
        reader = PdfReader(path)
        if getattr(reader, "is_encrypted", False):
            try:
                reader.decrypt("")
            except Exception as exc:
                raise ExtractError("PDF is encrypted and cannot be read") from exc
        if len(reader.pages) > MAX_PDF_PAGES:
            raise ExtractError(f"PDF has too many pages (limit {MAX_PDF_PAGES})")
        page_texts = [clean_text(page.extract_text() or "") for page in reader.pages]
    except ExtractError:
        raise
    except Exception as exc:
        raise ExtractError(f"Could not read PDF: {exc}") from exc

    if not any(count_words(t) > 0 for t in page_texts):
        raise ExtractError(
            "This PDF contains no extractable text (it may be a scanned image). "
            "OCR is not supported in this version."
        )

    meta = {}
    try:
        meta = dict(reader.metadata or {})
    except Exception:
        meta = {}
    title = str(meta.get("/Title") or "").strip()
    author = str(meta.get("/Author") or "").strip()
    edition = str(meta.get("/Subject") or "").strip()
    if not title or title.lower().endswith(".pdf"):
        # Many PDFs (including LaTeX builds) leave metadata empty. The cover is
        # still real source material, so use its first title-like line rather
        # than exposing a file name such as "thinkpython2".
        cover_lines = [ln.strip() for ln in (page_texts[0] if page_texts else "").splitlines() if ln.strip()]
        for line in cover_lines[:6]:
            if 3 <= len(line) <= 90 and re.search(r"[A-Za-z\u4e00-\u9fff]", line) \
                    and not re.match(r"(copyright|license|isbn|http|www\.)", line, re.I):
                title = line
                break
        if not title or title.lower().endswith(".pdf"):
            title = Path(path).stem
            title = re.sub(r"^(?:\d{10,}-)", "", title)
            title = re.sub(r"[_\-]\d{6,}$", "", title)
            title = re.sub(r"(可复制|可编辑|高清|扫描版|电子版)", "", title)
            title = title.replace("_", " ").strip(" -_")
    if not author:
        author = "Unknown author"
        for page_text in page_texts[1:4]:
            for line in [ln.strip() for ln in page_text.splitlines() if ln.strip()]:
                if line == title or len(line) > 70:
                    continue
                if re.search(r"(press|edition|publisher|university|college|inc\.?|llc|copyright)", line, re.I):
                    continue
                if re.fullmatch(r"(?:by\s+)?[A-Z][A-Za-z.'\-]+(?:\s+[A-Z][A-Za-z.'\-]+){1,3}", line):
                    author = re.sub(r"^by\s+", "", line)
                    break
            if author != "Unknown author":
                break
    if not edition:
        for line in page_texts[:2]:
            m = re.search(r"(\d+(?:st|nd|rd|th)\s+Edition[^\n]{0,60})", line)
            if m:
                edition = m.group(1).strip()
                break

    toc = _choose_outline_level(_pdf_outline_entries(reader))
    if len(toc) < 3:
        toc = _pdf_heuristic_toc(page_texts)
    chapters = _split_pdf_chapters(page_texts, toc)
    full_text = "\n".join(page_texts)
    word_count = sum(count_words(t) for t in page_texts)
    toc_out = [
        {"title": c.title, "level": c.level, "page": c.start_page}
        for c in chapters
    ]
    return ExtractedBook(
        title=title,
        author=author,
        edition=edition,
        fmt="pdf",
        page_count=len(page_texts),
        word_count=word_count,
        language=detect_language(full_text),
        toc=toc_out,
        chapters=chapters,
        pages=page_texts,
        metadata={"pdf_metadata": {k: str(v) for k, v in meta.items() if k.startswith("/")}},
    )


# ---------------------------------------------------------------------------
# EPUB
# ---------------------------------------------------------------------------

_BLOCK_TAGS = {
    "p", "div", "section", "article", "li", "br", "tr", "td", "th",
    "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "pre", "figcaption",
}
_SKIP_TAGS = {"script", "style", "svg", "math", "noscript"}


class _HTMLText(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.parts: list[str] = []
        self.skip_depth = 0
        self.title_parts: list[str] = []
        self.in_title = False
        self.headings: list[tuple[int, str]] = []
        self._heading_level = 0
        self._heading_buf: list[str] = []

    def handle_starttag(self, tag, attrs):
        tag = tag.lower()
        if tag in _SKIP_TAGS:
            self.skip_depth += 1
            return
        if self.skip_depth:
            return
        if tag == "title":
            self.in_title = True
        if re.fullmatch(r"h[1-3]", tag):
            self._heading_level = int(tag[1])
            self._heading_buf = []
        if tag in _BLOCK_TAGS:
            self.parts.append("\n")

    def handle_endtag(self, tag):
        tag = tag.lower()
        if tag in _SKIP_TAGS:
            self.skip_depth = max(0, self.skip_depth - 1)
            return
        if self.skip_depth:
            return
        if tag == "title":
            self.in_title = False
        if re.fullmatch(r"h[1-3]", tag) and self._heading_level:
            text = re.sub(r"\s+", " ", "".join(self._heading_buf)).strip()
            if text:
                self.headings.append((self._heading_level, text))
            self._heading_level = 0
            self._heading_buf = []
        if tag in _BLOCK_TAGS:
            self.parts.append("\n")

    def handle_data(self, data):
        if self.skip_depth:
            return
        if self.in_title:
            self.title_parts.append(data)
        if self._heading_level:
            self._heading_buf.append(data)
        self.parts.append(data)

    def text(self) -> str:
        raw = "".join(self.parts)
        raw = re.sub(r"[ \t]+", " ", raw)
        raw = re.sub(r" *\n *", "\n", raw)
        return clean_text(raw)


def _epub_text(path: str) -> tuple[list[tuple[str, str]], str, str, dict]:
    try:
        zf = zipfile.ZipFile(path)
    except Exception as exc:
        raise ExtractError(f"Not a valid EPUB archive: {exc}") from exc
    with zf:
        infos = zf.infolist()
        if len(infos) > MAX_EPUB_ENTRIES:
            raise ExtractError(f"EPUB contains too many entries (limit {MAX_EPUB_ENTRIES})")
        total_uncompressed = 0
        for info in infos:
            name = info.filename.replace("\\", "/")
            if name.startswith("/") or ".." in name.split("/"):
                raise ExtractError("EPUB contains an unsafe archive path")
            if info.file_size > MAX_EPUB_ENTRY:
                raise ExtractError("EPUB contains an oversized entry")
            total_uncompressed += info.file_size
            if total_uncompressed > MAX_EPUB_UNCOMPRESSED:
                raise ExtractError("EPUB uncompressed size exceeds the safety limit")
        try:
            container = ET.fromstring(zf.read("META-INF/container.xml"))
        except Exception as exc:
            raise ExtractError("EPUB is missing META-INF/container.xml") from exc
        rootfile = None
        for node in container.iter():
            if node.tag.endswith("rootfile"):
                rootfile = node.attrib.get("full-path")
                break
        if not rootfile:
            raise ExtractError("EPUB container names no package document")
        try:
            opf = ET.fromstring(zf.read(rootfile))
        except Exception as exc:
            raise ExtractError(f"Could not read EPUB package document: {exc}") from exc
        base = posixpath.dirname(rootfile)

        ns = ""
        if opf.tag.startswith("{"):
            ns = opf.tag.split("}", 1)[0] + "}"
        metadata = {}
        for node in opf.iter():
            tag = node.tag.split("}")[-1]
            if tag in {"title", "creator", "language", "publisher", "date"} and node.text:
                metadata.setdefault(tag, node.text.strip())

        manifest = {}
        spine_ids = []
        for node in opf.iter():
            tag = node.tag.split("}")[-1]
            if tag == "item":
                manifest[node.attrib.get("id", "")] = node.attrib
            elif tag == "itemref":
                spine_ids.append(node.attrib.get("idref", ""))

        # Navigation labels from EPUB3 nav or EPUB2 NCX.
        nav_map: dict[str, str] = {}
        nav_path = None
        for item in manifest.values():
            props = item.get("properties", "")
            if "nav" in props.split():
                nav_path = posixpath.normpath(posixpath.join(base, item.get("href", "")))
                break
        if nav_path:
            try:
                nav_root = ET.fromstring(zf.read(nav_path))
                for a in nav_root.iter():
                    if a.tag.endswith("a"):
                        href = a.attrib.get("href", "")
                        label = "".join(a.itertext()).strip()
                        if href and label:
                            nav_map[posixpath.normpath(posixpath.join(posixpath.dirname(nav_path), href.split("#")[0]))] = label
            except Exception:
                pass
        if not nav_map:
            for item in manifest.values():
                if item.get("media-type") == "application/x-dtbncx+xml":
                    try:
                        ncx = ET.fromstring(zf.read(posixpath.normpath(posixpath.join(base, item.get("href", "")))))
                        for point in ncx.iter():
                            if point.tag.endswith("navPoint"):
                                label = ""
                                src = ""
                                for child in point:
                                    if child.tag.endswith("navLabel"):
                                        label = "".join(child.itertext()).strip()
                                    elif child.tag.endswith("content"):
                                        src = child.attrib.get("src", "")
                                if src:
                                    nav_map[posixpath.normpath(posixpath.join(base, src.split("#")[0]))] = label
                    except Exception:
                        pass

        docs: list[tuple[str, str]] = []
        for idref in spine_ids:
            item = manifest.get(idref)
            if not item:
                continue
            href = item.get("href", "")
            if not href:
                continue
            full = posixpath.normpath(posixpath.join(base, href.split("#")[0]))
            if not full.lower().endswith((".xhtml", ".html", ".htm", ".xml")):
                continue
            try:
                raw = zf.read(full).decode("utf-8", errors="replace")
            except KeyError:
                continue
            parser = _HTMLText()
            parser.feed(raw)
            body = parser.text()
            if count_words(body) < 10:
                continue
            heading = next((t for _, t in parser.headings if t), "")
            doc_title = nav_map.get(full) or heading or (parser.title_parts[0].strip() if parser.title_parts else "") or Path(full).stem
            docs.append((doc_title, body))

    return docs, metadata.get("title", ""), metadata.get("creator", ""), metadata


def extract_epub(path: str) -> ExtractedBook:
    docs, meta_title, meta_author, metadata = _epub_text(path)
    if not docs:
        raise ExtractError("EPUB contains no readable text documents")
    # Merge tiny front/back matter into neighbours so the plan does not contain
    # dozens of one-paragraph "chapters".
    merged: list[tuple[str, str]] = []
    for title, body in docs:
        if merged and count_words(body) < 120:
            merged[-1] = (merged[-1][0], merged[-1][1] + "\n\n" + body)
        else:
            merged.append((title, body))
    chapters = [
        ExtractedChapter(title, 1, i + 1, i + 1, f"[Section {i + 1}]\n{body}")
        for i, (title, body) in enumerate(merged)
    ]
    full = "\n".join(body for _, body in merged)
    return ExtractedBook(
        title=meta_title or Path(path).stem,
        author=meta_author or "Unknown author",
        edition=str(metadata.get("date", "")),
        fmt="epub",
        page_count=len(chapters),
        word_count=count_words(full),
        language=detect_language(full),
        toc=[{"title": c.title, "level": 1, "page": c.start_page} for c in chapters],
        chapters=chapters,
        metadata={"epub_metadata": metadata},
    )


# ---------------------------------------------------------------------------
# Markdown / TXT
# ---------------------------------------------------------------------------

_MD_HEADING = re.compile(r"^(#{1,2})\s+(.+?)\s*#*\s*$")
_TXT_HEADING = re.compile(
    r"^(?:chapter|part|section|unit)\s+(?:[0-9]+|[ivxlcdm]+|[a-z]+)\b.*$"
    r"|^第\s*[0-9一二三四五六七八九十百零〇]+\s*[章节篇部].*$"
    r"|^[0-9]{1,2}(?:\.[0-9]{1,2}){0,2}\s+\S.{0,70}$",
    re.IGNORECASE,
)


def _group_text(text: str, size: int = 15000) -> list[str]:
    paragraphs = re.split(r"\n{2,}", text)
    groups: list[str] = []
    current: list[str] = []
    length = 0
    for para in paragraphs:
        para = para.strip()
        if not para:
            continue
        if length + len(para) > size and current:
            groups.append("\n\n".join(current))
            current = []
            length = 0
        current.append(para)
        length += len(para)
    if current:
        groups.append("\n\n".join(current))
    return groups


def _md_chapters(text: str) -> list[tuple[str, str]]:
    lines = text.splitlines()
    headings = []
    for idx, line in enumerate(lines):
        m = _MD_HEADING.match(line)
        if m:
            headings.append((idx, len(m.group(1)), re.sub(r"[*_`]", "", m.group(2)).strip()))
    h1_count = sum(1 for _, level, _ in headings if level == 1)
    split_levels = {1} if h1_count >= 3 else {1, 2}
    out: list[tuple[str, str]] = []
    title = "Preface"
    buf: list[str] = []
    has_heading = False
    for idx, line in enumerate(lines):
        m = _MD_HEADING.match(line)
        if m and len(m.group(1)) in split_levels:
            has_heading = True
            if buf and count_words("\n".join(buf)) >= 20:
                out.append((title, "\n".join(buf).strip()))
            title = re.sub(r"[*_`]", "", m.group(2)).strip()
            buf = []
        else:
            buf.append(line)
    if buf and (count_words("\n".join(buf)) >= 20 or not out):
        out.append((title, "\n".join(buf).strip()))
    if not has_heading:
        groups = _group_text(text)
        return [(f"Part {i + 1}", g) for i, g in enumerate(groups)]
    return out


def _txt_chapters(text: str) -> list[tuple[str, str]]:
    lines = text.splitlines()
    out: list[tuple[str, str]] = []
    title = "Beginning"
    buf: list[str] = []
    found = False
    for line in lines:
        stripped = line.strip()
        is_heading = (
            0 < len(stripped) <= 90
            and _TXT_HEADING.match(stripped)
            and not stripped.endswith((".", ",", ";"))
        )
        if is_heading:
            found = True
            if buf and count_words("\n".join(buf)) >= 20:
                out.append((title, "\n".join(buf).strip()))
            title = stripped
            buf = []
        else:
            buf.append(line)
    if buf and (count_words("\n".join(buf)) >= 20 or not out):
        out.append((title, "\n".join(buf).strip()))
    if not found:
        groups = _group_text(text)
        return [(f"Part {i + 1}", g) for i, g in enumerate(groups)]
    return out


def _plain_book(path: str, fmt: str, text: str) -> ExtractedBook:
    text = clean_text(text)
    if count_words(text) == 0:
        raise ExtractError("The file contains no readable text")
    pairs = _md_chapters(text) if fmt == "md" else _txt_chapters(text)
    pairs = [(t, b) for t, b in pairs if count_words(b) >= 10]
    if not pairs:
        raise ExtractError("No readable chapters were detected")
    chapters = []
    for i, (title, body) in enumerate(pairs):
        chapters.append(
            ExtractedChapter(
                title=title or f"Part {i + 1}",
                level=1,
                start_page=i + 1,
                end_page=i + 1,
                text=f"[Section {i + 1}]\n{body}",
            )
        )
    derived = Path(path).stem.replace("_", " ").replace("-", " ").strip().title()
    generic = re.compile(r"^(about (this|the) book|preface|introduction|contents|table of contents)$", re.I)
    explicit_title = False
    if fmt == "md":
        first = re.search(r"^#\s+(.+)$", text, re.MULTILINE)
        if first:
            candidate = first.group(1).strip()
            if not generic.match(candidate):
                derived = candidate
                explicit_title = True
    if not explicit_title:
        # The license/front-matter often names the actual book in prose.
        named = re.search(r"\b(The [A-Z][A-Za-z0-9'’\-]*(?:\s+[A-Z][A-Za-z0-9'’\-]*){0,4}\s+Book)\b", text[:8000])
        if named:
            derived = named.group(1)
    return ExtractedBook(
        title=derived,
        author="Unknown author",
        edition="",
        fmt=fmt,
        page_count=len(chapters),
        word_count=count_words(text),
        language=detect_language(text),
        toc=[{"title": c.title, "level": 1, "page": c.start_page} for c in chapters],
        chapters=chapters,
    )


def _read_text_file(path: str) -> str:
    raw = Path(path).read_bytes()
    for encoding in ("utf-8-sig", "utf-8", "gb18030", "big5", "utf-16", "latin-1"):
        try:
            return raw.decode(encoding)
        except (UnicodeDecodeError, UnicodeError):
            continue
    return raw.decode("utf-8", errors="replace")


def extract_book(path: str) -> ExtractedBook:
    ext = Path(path).suffix.lower()
    if ext == ".pdf":
        return extract_pdf(path)
    if ext == ".epub":
        return extract_epub(path)
    if ext in (".md", ".markdown"):
        return _plain_book(path, "md", _read_text_file(path))
    if ext == ".txt":
        return _plain_book(path, "txt", _read_text_file(path))
    raise ExtractError("Unsupported format. Use PDF, EPUB, Markdown or TXT.")


# ---------------------------------------------------------------------------
# chunking
# ---------------------------------------------------------------------------

_PAGE_MARK = re.compile(r"\[(?:Page|Section)\s+(\d+)\]")


def split_chunks(text: str, target: int = 3200, hard_max: int = 4800) -> list[dict]:
    """Split text on paragraph boundaries, preserving page/section markers."""
    text = clean_text(text)
    paragraphs = re.split(r"(\n{2,})", text)
    chunks: list[dict] = []
    buf = ""
    page_start = None
    page_end = None
    char_cursor = 0
    chunk_start = 0

    def note_pages(segment: str) -> tuple[int | None, int | None]:
        pages = [int(x) for x in _PAGE_MARK.findall(segment)]
        if not pages:
            return None, None
        return min(pages), max(pages)

    for part in paragraphs:
        if not part:
            continue
        if not buf:
            chunk_start = char_cursor
            page_start, page_end = note_pages(part)
        candidate = buf + part
        if len(candidate) > target and buf:
            p1, p2 = note_pages(part)
            if p1 is not None:
                page_end = p2
            chunks.append({
                "text": buf.strip(),
                "page_start": page_start,
                "page_end": page_end,
                "char_start": chunk_start,
                "char_end": chunk_start + len(buf),
            })
            buf = part
            chunk_start = char_cursor
            page_start, page_end = p1, p2
        else:
            buf = candidate
            p1, p2 = note_pages(part)
            if p1 is not None:
                page_start = p1 if page_start is None else min(page_start, p1)
                page_end = p2 if page_end is None else max(page_end, p2)
        char_cursor += len(part)
        if len(buf) >= hard_max:
            chunks.append({
                "text": buf.strip(),
                "page_start": page_start,
                "page_end": page_end,
                "char_start": chunk_start,
                "char_end": chunk_start + len(buf),
            })
            buf = ""
            page_start = page_end = None
    if buf.strip():
        chunks.append({
            "text": buf.strip(),
            "page_start": page_start,
            "page_end": page_end,
            "char_start": chunk_start,
            "char_end": chunk_start + len(buf),
        })
    return chunks