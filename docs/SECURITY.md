# Security notes

## API authentication

- On install the Host creates `~/.dsh/.cs-book-tutor/api-token` (64 hex chars, mode `0600` on systems that honor it).
- Every `/cs-book-tutor/api/*` request must send `X-CS-Book-Tutor-Token` or `?token=`.
- The Host injects the same token into the DSH page as `window.__CS_BOOK_TUTOR_TOKEN__`.
- The token is a local CSRF/unauthorized-client guard, not a replacement for DSH account auth. Keep DSH itself on loopback or a trusted private network.
- The API has no `Access-Control-Allow-Origin: *`; cross-origin browser access is not granted.
- To rotate the token, stop DSH and delete `api-token`; it is regenerated on next start.

## Path safety

- Book deletion no longer trusts a client-supplied path. The Host asks the database for `stored_path`, resolves it, and requires it to be inside `<dataDir>/books` with at least one child directory.
- Note image reads must resolve inside `<dataDir>/note-images`.
- Note image deletion and book deletion remove only validated descendants.
- Uploads are written to a fresh `uploads/<timestamp>/` directory with `wx` (no overwrite).
- Local path import is available only to an authenticated client and only for supported extensions and files up to 1 GB.

## Resource limits

| Resource | Limit |
|---|---|
| Upload / imported book | 1 GB |
| PDF pages | 5000 |
| EPUB entries | 5000 |
| EPUB uncompressed size | 512 MB |
| EPUB single entry | 64 MB |
| Backend stdout | 16 MB |
| Backend stderr | 1 MB |
| Concurrent Python jobs | 3 (configurable `maxConcurrent` 1-8) |
| Default tool timeout | 180 s |
| API JSON body | 32 MB |
| Note images | 4 per note, 12 MB encoded each |
| Note text | 20,000 chars |
| Tool id arguments | `^[A-Za-z0-9._-]{1,160}$` |

## Input validation

- Host tools use a shared recursive validator for required fields, types, enums, arrays, objects, string lengths and id patterns.
- Every API body is re-checked by the Host for id fields, paths, note text, image count/size, daily minutes and adjustment reasons.
- The Python backend re-checks book/chapter/point existence, evidence, point ownership, ranges and note/image content.
- SQL is parameterized throughout. No user string is interpolated into SQL.

## Process safety

- Python is spawned with a bounded stdout/stderr collector and a timeout; the child is killed on timeout or buffer overflow.
- A concurrency pool prevents unbounded parallel parser processes.
- Python receives JSON through stdin; no shell interpolation.
- Error payloads omit tokens. Do not put secrets in book titles, notes or evidence.

## What this does not protect against

- A malicious user who already controls the Windows account can read the SQLite database and token file.
- Exposing DSH to the public internet without a reverse proxy, TLS and authentication is not supported.
- PDF/EPUB parsing still runs third-party parsers; resource limits reduce but do not eliminate parser bugs.
- Scanned PDFs are rejected, not OCR'd.

## Reporting

This is a local-first plugin; if you find a security issue, open an issue in the repository without including private book content or tokens.