# Architecture

CS Book Tutor is split into four layers with one SQLite database as the source of truth.

```text
DSH session / model
  └─ Host tools (book_*)          lib/index.js
       └─ Python CLI              py/booktutor.py
            ├─ parsing            py/extract.py
            ├─ analysis ledger    py/analysis.py
            └─ persistence        py/store.py  ── SQLite
  └─ Web Client panel             client.js
       └─ authenticated HTTP      /cs-book-tutor/api/*
  └─ Skill protocol               skills/cs-book-tutor/SKILL.md
```

## Host (`lib/index.js`)

- Registers the `book_*` tools with raw JSON schemas plus a shared argument validator.
- Spawns the Python CLI with a JSON request on stdin and a JSON result on stdout.
- Serializes Python work with a bounded concurrency pool (default 3).
- Serves the Web panel API under `/cs-book-tutor/api`.
- Injects a per-install API token into the DSH page and requires it on every API route.
- Registers native Schedule reminders through the DSH Schedule service.
- Registers the bundled skill and a short system-prompt pointer.

The Host never parses books and never computes mastery itself; those are deterministic Python responsibilities.

## Python (`py/`)

- `extract.py`: PDF/EPUB/Markdown/TXT extraction, TOC inference, page/location mapping, resource limits.
- `analysis.py`: whole-book analysis workflow and the read ledger. A chapter analysis cannot be saved until every chunk was returned by `book_analysis_next`.
- `store.py`: schema/migrations, import, plans, knowledge points, mastery, reviews, notes, search, compact payloads.
- `booktutor.py`: CLI dispatcher. One command per JSON request.

## Client (`client.js`)

- Plain ES module loaded through `window.__ModuleLoader__.load`.
- React UI injected at `conversation.composer.dock`.
- Uses only the local API, DSH theme tokens and CSS; no large UI dependency.
- Reads the injected API token lazily and sends it as `X-CS-Book-Tutor-Token`.
- Note images are rendered with a token query parameter because `<img>` cannot set headers.

## Skill (`skills/cs-book-tutor/SKILL.md`)

The skill is the teaching protocol: analyze before teaching, cite pages, ask one question at a time, record only real answers, keep review-first behavior, and use the backend's compact state payloads.

## Data flow

1. Import copies the source into `books/<bookId>/`, extracts chapters/chunks/pages, and stores metadata.
2. Analysis reads chunks in batches; the ledger records every returned chunk.
3. Chapter analysis saves summaries, key points and knowledge points.
4. Plan generation uses real chapter lengths, difficulty, dependencies, profile and deadline.
5. Teaching calls `book_start`; if a review is due it returns a review task first.
6. Learner answers; the model calls `book_assess` with per-point evidence.
7. The backend deterministically updates point mastery, attempt history and review dates.
8. The Client reads compact overviews; UI never invents progress.

## Trust boundaries

| Boundary | Rule |
|---|---|
| Browser → API | Token required on every route; no wildcard CORS |
| API → filesystem | Paths resolved and checked inside plugin data directories |
| Host → Python | JSON stdin/stdout, timeout, bounded stdout/stderr, concurrency limit |
| PDF/EPUB parser | Page/entry/size limits, unsafe EPUB paths rejected |
| Model → mastery | Model supplies evidence only; mastery formula and review dates are backend-owned |

## Compatibility

- DSH Desktop `0.2.2-rc.5` and the `desktop` profile were used for development.
- The plugin uses the Host `tools`, `skills`, `systemPrompt`, `webServer` and optional `schedule` services.
- SQLite schema v2 is migrated automatically from v1; see `docs/DATABASE.md`.