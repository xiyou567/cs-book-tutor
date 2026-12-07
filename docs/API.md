# Tool and HTTP API

## Model-facing tools

| Tool | Purpose |
|---|---|
| `book_library` | list books / compact state for one book (`full: true` for full overview) |
| `book_import` | import a local PDF/EPUB/Markdown/TXT |
| `book_analysis_next` | read the next real analysis chunk batch |
| `book_save_chapter_analysis` | save one chapter analysis after all its chunks were read |
| `book_save_book_analysis` | save whole-book synthesis |
| `book_search` | full-text search with chapter/page locations |
| `book_read` | read a bounded window of one chapter, with knowledge-point ids |
| `book_start` | current task; returns `stage=review` when a review is due |
| `book_assess` | record a real answer with 2-4 point results |
| `book_point_history` | mastery, review reason and per-attempt history for one point |
| `book_complete_unit` | mark a plan unit complete and log actual minutes |
| `book_note` | save a text/screenshot note |
| `book_set_profile` | save learner profile |
| `book_plan` | generate/confirm/adjust/pause/status |
| `book_reminder` | create/list/pause/resume/delete native reminders |

All tools validate required fields, types and id patterns before the Python backend runs.

## HTTP API

Base: `/cs-book-tutor/api`

Auth: `X-CS-Book-Tutor-Token: <token>` on every request. `<img>` URLs may use `?token=`.

| Method | Route | Notes |
|---|---|---|
| GET | `/bootstrap` | books, active book, compact state |
| GET | `/book?bookId=` | full book overview |
| GET | `/chapter?bookId=&chapterId=&offset=&limit=` | chapter text window |
| GET | `/search?bookId=&q=` | search |
| GET | `/point-history?bookId=&pointId=` | mastery/review reason and per-attempt history |
| GET | `/note-image?bookId=&imageId=` | note image bytes (token required) |
| POST | `/import-upload` | raw file body, `x-filename` header |
| POST | `/import-path` | `{ path }` |
| POST | `/profile` | learner profile |
| POST | `/plan/generate` | generate draft |
| POST | `/plan/confirm` | confirm draft |
| POST | `/plan/replan` | adjust plan |
| POST | `/plan/pause` | pause/resume |
| POST | `/note` | text + up to 4 data-URL images |
| POST | `/note/delete` | `{ bookId, noteId }` |
| POST | `/complete` | complete unit |
| POST | `/delete-book` | `{ bookId }` only; server resolves storage |
| POST | `/reminder` | create native reminder |
| POST | `/reminder/delete` | delete reminder |
| POST | `/reminder/toggle` | pause/resume reminder |

Errors use `{ ok: false, error: { code, message, details? } }`. `401` means missing/invalid token; `400` invalid input; `413` upload too large.

## Security headers

API responses set `Cache-Control: no-store`, `X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer`. CORS is not enabled.