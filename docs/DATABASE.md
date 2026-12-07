# Database and migrations

The database is SQLite at `~/.dsh/.cs-book-tutor/library.sqlite` (override with the plugin `dataDir` option).

## Versioning

- `PRAGMA user_version` is the schema version.
- `SCHEMA_VERSION = 2` in `py/store.py`.
- Fresh databases are created with the base schema, marked version 1, then migrated to version 2.
- Existing version-1 databases are migrated in place; no table is dropped and no book/plan/progress row is rewritten except additive knowledge-point backfill.
- Migrations run under `BEGIN IMMEDIATE` and roll back on error.
- `connect()` enables foreign keys, WAL, `synchronous=NORMAL` and `busy_timeout=20000`.

## Tables

| Table | Purpose |
|---|---|
| `books` | book metadata, source/stored path, digest, analysis status |
| `chapters` | chapter structure, pages, difficulty, mastery, study status |
| `chunks` | chunked source text used by analysis/read/search |
| `chunks_fts` | FTS5 index over chunk text |
| `pages` | page text and offsets |
| `analysis_cursors` | analysis workflow stage/progress |
| `analysis_reads` | ledger of chunks returned by `book_analysis_next` |
| `knowledge_points` | per-point mastery, counts, streak, status, review date |
| `point_attempts` | append-only evidence history (v2) |
| `assessments` | chapter-level assessment records and point result JSON |
| `reviews` | chapter review schedule |
| `learner_profiles` | goals, daily minutes, style, deadline |
| `plans` / `plan_units` / `plan_revisions` | generated plan and units |
| `study_logs` | actual study minutes |
| `notes` / `note_images` | text notes and screenshot attachments |
| `reminders` | native Schedule reminder mapping |

## Knowledge point v2 fields

Added by migration v2:

- `correct_count`, `wrong_count`
- `streak` (consecutive correct)
- `last_result` (`correct` / `wrong`)
- `last_answered_at`
- `distinct_questions` (distinct `question_key` values)
- `status`: `unlearned`, `introduced`, `learning`, `mastered`, `proficient`

`point_attempts` stores `correct`, `difficulty`, `question_key`, `mastery_before`, `mastery_after`, `weight` and `created_at`. This is the audit trail for every mastery change.

## Mastery model

For each tested point:

1. Start from stored mastery, decayed only after a long unreviewed gap (`effective_mastery`).
2. Compute a novelty factor: a repeated `question_key` gets 0.30 weight; a new question gets 1.0.
3. Scale by difficulty: `0.80 + 0.08 * difficulty` (difficulty 1-5).
4. Move toward 100 (correct) or 0 (wrong) with a bounded step:
   - correct: `0.34 * novelty * difficulty_factor`
   - wrong: `0.40 * novelty * difficulty_factor`
5. Clamp the step to `0.03..0.50`, so one answer cannot jump to 100 and one wrong answer cannot halve mastery.
6. Update counts, streak, distinct question count and status.
7. Schedule review at 1/2/4/7/14/21 days depending on mastery and streak.

Chapter mastery is `70% * average(point mastery) + 30% * latest chapter score`. Statuses need both mastery and evidence:

- `proficient`: mastery >= 85, streak >= 3, distinct questions >= 4
- `mastered`: mastery >= 70, streak >= 2, distinct questions >= 3
- `learning`: mastery >= 45
- `introduced`: attempted but insufficient evidence
- `unlearned`: no attempts

## Backup and rollback

Before a manual migration, copy `library.sqlite` (and the `-wal` file if present) while DSH is stopped. The plugin also keeps a backup under `backups/` when a maintainer runs a manual migration. To roll back, stop DSH and restore the copied database; do not mix a restored DB with a newer schema version.

## Migrating from v1

Automatic on the first Python command after upgrade. The migration:

1. Adds the seven knowledge-point columns with defaults.
2. Creates `point_attempts` and its indexes.
3. Backfills counts from legacy `attempts` and `mastery`.
4. Sets `user_version = 2`.

Legacy points do not have real per-question history; they are marked conservatively and improve/correct from the next real assessment onward.