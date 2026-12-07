/**
 * CS Book Tutor — Host half.
 *
 * Responsibilities:
 *  - local Python/SQLite backend (parsing, analysis ledger, plans, progress);
 *  - model-facing book_* tools that keep the agent on the teaching protocol;
 *  - HTTP API consumed by the Web Client panel;
 *  - native DSH Schedule reminders;
 *  - a bundled runtime skill plus a small prompt pointer.
 */
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { spawn } from 'node:child_process'
import { createWriteStream, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const SCRIPT = path.join(HERE, '..', 'py', 'booktutor.py')
const SKILL_PATH = path.join(HERE, '..', 'skills', 'cs-book-tutor', 'SKILL.md')
const API_PREFIX = '/cs-book-tutor/api'
const MAX_UPLOAD_BYTES = 1024 * 1024 * 1024

export const name = 'cs-book-tutor'
export const inject = ['tools', 'skills', 'systemPrompt', 'webServer']

function dshHome() {
  return process.env.DSH_HOME || path.join(homedir(), '.dsh')
}

function resolvePython(config) {
  const candidates = [
    config?.pythonPath,
    process.env.CST_PYTHON,
    path.join(dshHome(), 'dsh-runtimes', 'dsh-primary-runtime', 'dependencies', 'python', 'python.exe'),
    path.join(dshHome(), 'dsh-runtimes', 'dsh-primary-runtime', 'dependencies', 'python', 'bin', 'python3'),
  ].filter(Boolean)
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate
  }
  return process.platform === 'win32' ? 'python' : 'python3'
}

function ensureDir(dir) {
  mkdirSync(dir, { recursive: true })
  return dir
}

function loadOrCreateApiToken(dataDir) {
  const tokenPath = path.join(dataDir, 'api-token')
  try {
    const existing = readFileSync(tokenPath, 'utf8').trim()
    if (/^[a-f0-9]{64}$/.test(existing)) return existing
  } catch {
    /* first launch */
  }
  const token = randomBytes(32).toString('hex')
  writeFileSync(tokenPath, token, { encoding: 'utf8', mode: 0o600 })
  return token
}

function tokenMatches(provided, expected) {
  if (typeof provided !== 'string' || !provided || provided.length !== expected.length) return false
  try {
    return timingSafeEqual(Buffer.from(provided, 'utf8'), Buffer.from(expected, 'utf8'))
  } catch {
    return false
  }
}

function apiAuthorized(req, url, token) {
  const header = req.headers['x-cs-book-tutor-token']
  const queryToken = url.searchParams.get('token')
  return tokenMatches(header, token) || tokenMatches(queryToken, token)
}

export function isPathInside(root, target, allowRoot = false) {
  const resolvedRoot = path.resolve(String(root || ''))
  const resolvedTarget = path.resolve(String(target || ''))
  const relative = path.relative(resolvedRoot, resolvedTarget)
  if (!relative) return allowRoot
  return !relative.startsWith('..') && !path.isAbsolute(relative)
}

function jsonText(value) {
  return JSON.stringify(value, null, 2)
}

function asToolError(error) {
  const wrapped = new Error(error?.message || String(error))
  wrapped.code = error?.code || 'cs_book_tutor_error'
  if (error?.details) wrapped.details = error.details
  return wrapped
}

function runProcess(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    let settled = false
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: options.env,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    let size = 0
    let stderrSize = 0
    const maxBuffer = options.maxBuffer || 16 * 1024 * 1024
    const maxStderr = 1024 * 1024
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      try { child.kill('SIGKILL') } catch { /* already gone */ }
      reject(Object.assign(new Error(`Book backend timed out after ${options.timeout || 180000} ms`), {
        code: 'backend_timeout',
        stderr,
      }))
    }, options.timeout || 180000)
    const finish = (error, result) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (error) reject(error)
      else resolve(result)
    }
    child.stdout.on('data', (chunk) => {
      size += chunk.length
      if (size > maxBuffer) {
        try { child.kill('SIGKILL') } catch { /* already gone */ }
        finish(Object.assign(new Error('Book backend output exceeded the buffer limit'), {
          code: 'backend_output_too_large',
          stderr,
        }))
        return
      }
      stdout += chunk.toString('utf8')
    })
    child.stderr.on('data', (chunk) => {
      stderrSize += chunk.length
      if (stderrSize > maxStderr) {
        try { child.kill('SIGKILL') } catch { /* already gone */ }
        finish(Object.assign(new Error('Book backend stderr exceeded the buffer limit'), {
          code: 'backend_stderr_too_large',
        }))
        return
      }
      stderr += chunk.toString('utf8')
    })
    child.on('error', (error) => finish(error))
    child.on('close', (code) => {
      if (code === 0) finish(null, { stdout, stderr })
      else {
        finish(Object.assign(new Error(stderr.trim() || `Book backend exited with code ${code}`), {
          code: 'backend_process_error',
          exitCode: code,
          stdout,
          stderr,
        }))
      }
    })
    child.stdin.on('error', () => { /* the child may exit before reading stdin */ })
    child.stdin.end(typeof options.input === 'string' ? options.input : JSON.stringify(options.input ?? {}))
  })
}

class Backend {
  constructor(config) {
    this.dataDir = ensureDir(path.resolve(config?.dataDir || path.join(dshHome(), '.cs-book-tutor')))
    this.dbPath = path.join(this.dataDir, 'library.sqlite')
    this.python = resolvePython(config)
    this.script = SCRIPT
    this.maxChars = Number(config?.maxAnalysisChars || 14000)
    this.maxConcurrent = Math.max(1, Math.min(8, Number(config?.maxConcurrent || 3)))
    this.active = 0
    this.waiters = []
  }

  async _acquire() {
    if (this.active < this.maxConcurrent) {
      this.active += 1
      return
    }
    await new Promise((resolve) => this.waiters.push(resolve))
    this.active += 1
  }

  _release() {
    this.active = Math.max(0, this.active - 1)
    const next = this.waiters.shift()
    if (next) next()
  }

  async run(command, args = {}, options = {}) {
    await this._acquire()
    try {
      return await this._runUnlocked(command, args, options)
    } finally {
      this._release()
    }
  }

  async _runUnlocked(command, args = {}, options = {}) {
    const payload = JSON.stringify(args ?? {})
    const env = {
      ...process.env,
      PYTHONUTF8: '1',
      PYTHONIOENCODING: 'utf-8',
      PYTHONDONTWRITEBYTECODE: '1',
    }
    const { stdout } = await runProcess(
      this.python,
      [this.script, '--db', this.dbPath, '--data-dir', this.dataDir, command],
      {
        cwd: this.dataDir,
        env,
        input: payload,
        timeout: options.timeout ?? 180000,
        maxBuffer: 64 * 1024 * 1024,
      },
    )
    const line = String(stdout).trim().split(/\r?\n/).filter(Boolean).pop() || '{}'
    let parsed
    try {
      parsed = JSON.parse(line)
    } catch {
      throw new Error(`Book backend returned non-JSON output: ${line.slice(0, 400)}`)
    }
    if (!parsed.ok) {
      const err = new Error(parsed.error?.message || 'Book backend failed')
      err.code = parsed.error?.code || 'backend_error'
      err.details = parsed.error?.details
      err.trace = parsed.error?.trace
      throw err
    }
    return parsed.data
  }
}

function localTimezone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Shanghai'
  } catch {
    return 'Asia/Shanghai'
  }
}

function schedulePrompt(book, kind) {
  const label = {
    study: '每日学习',
    review: '错题与知识复习',
    test: '阶段性测试',
    weekly_report: '每周学习报告',
    task: '学习任务',
  }[kind] || '学习提醒'
  return (
    `[CS Book Tutor] ${label}：打开《${book?.title || '当前书籍'}》（bookId: ${book?.id || ''}）。` +
    '先调用 book_library 获取当前任务；如果是复习或测试，调用 book_start 并检查 reviews/待复习知识点；' +
    '按 cs-book-tutor 技能带我完成本次任务，不要一次性把书讲完。'
  )
}

function buildTiming(input) {
  const tz = input.timeZone || localTimezone()
  const kind = input.kind || 'daily'
  const time = input.time || '20:00'
  if (kind === 'daily') {
    return { kind: 'daily', daily: { time: `${time}:00`, time_zone: tz } }
  }
  if (kind === 'weekly') {
    const weekdays = (input.weekdays?.length ? input.weekdays : [1, 3, 5])
      .map(Number)
      .filter((n) => Number.isInteger(n) && n >= 1 && n <= 7)
    return {
      kind: 'weekly',
      weekly: { time: `${time}:00`, time_zone: tz, weekdays: weekdays.length ? weekdays : [1] },
    }
  }
  if (kind === 'once') {
    const minutes = Math.max(1, Number(input.afterMinutes || 60))
    return { kind: 'after', after_seconds: Math.round(minutes * 60) }
  }
  return { kind: 'daily', daily: { time: `${time}:00`, time_zone: tz } }
}

function toJsonSchemaValue(spec) {
  if (!spec || typeof spec !== 'object') return {}
  const { required, ...rest } = spec
  const out = { ...rest }
  if (out.type === 'array' && out.items) out.items = toJsonSchemaValue(out.items)
  if (out.type === 'object' && out.properties) {
    const properties = {}
    const requiredKeys = []
    for (const [key, value] of Object.entries(out.properties)) {
      const { required: childRequired, ...child } = value || {}
      properties[key] = toJsonSchemaValue(child)
      if (childRequired) requiredKeys.push(key)
    }
    out.properties = properties
    if (requiredKeys.length) out.required = requiredKeys
    if (typeof out.additionalProperties !== 'boolean') out.additionalProperties = true
  }
  return out
}

function toParametersSchema(parameters) {
  const properties = {}
  const required = []
  const stringLimits = {
    bookId: 120, chapterId: 160, unitId: 160, noteId: 160, imageId: 160,
    reminderId: 160, query: 200, evidence: 5000, summary: 12000,
    content: 20000, title: 200, reason: 1000, path: 4096,
  }
  for (const [key, value] of Object.entries(parameters || {})) {
    const { required: isRequired, ...rest } = value || {}
    const converted = toJsonSchemaValue(rest)
    if (converted.type === 'string') {
      if (stringLimits[key]) converted.maxLength = stringLimits[key]
      if (/Id$/.test(key) && !converted.pattern) converted.pattern = '^[A-Za-z0-9._-]{1,160}$'
    }
    properties[key] = converted
    if (isRequired) required.push(key)
  }
  return {
    type: 'object',
    properties,
    ...(required.length ? { required } : {}),
    additionalProperties: true,
  }
}

function validateJsonValue(value, schema, pathName, errors) {
  if (!schema || typeof schema !== 'object') return
  if (schema.enum && !schema.enum.includes(value)) {
    errors.push(`${pathName} must be one of: ${schema.enum.join(', ')}`)
    return
  }
  if (schema.type === 'string') {
    if (typeof value !== 'string') { errors.push(`${pathName} must be a string`); return }
    if (schema.minLength !== undefined && value.length < schema.minLength) errors.push(`${pathName} is too short`)
    if (schema.maxLength !== undefined && value.length > schema.maxLength) errors.push(`${pathName} is too long`)
    if (schema.pattern) {
      try {
        if (!new RegExp(schema.pattern).test(value)) errors.push(`${pathName} has an invalid format`)
      } catch { /* malformed pattern is an authoring bug, not caller input */ }
    }
    return
  }
  if (schema.type === 'integer' || schema.type === 'number') {
    if (typeof value !== 'number' || !Number.isFinite(value)) { errors.push(`${pathName} must be a number`); return }
    if (schema.type === 'integer' && !Number.isInteger(value)) errors.push(`${pathName} must be an integer`)
    if (schema.minimum !== undefined && value < schema.minimum) errors.push(`${pathName} is below the minimum`)
    if (schema.maximum !== undefined && value > schema.maximum) errors.push(`${pathName} is above the maximum`)
    return
  }
  if (schema.type === 'boolean') {
    if (typeof value !== 'boolean') errors.push(`${pathName} must be a boolean`)
    return
  }
  if (schema.type === 'array') {
    if (!Array.isArray(value)) { errors.push(`${pathName} must be an array`); return }
    if (schema.minItems !== undefined && value.length < schema.minItems) errors.push(`${pathName} has too few items`)
    if (schema.maxItems !== undefined && value.length > schema.maxItems) errors.push(`${pathName} has too many items`)
    if (schema.items) value.forEach((item, index) => validateJsonValue(item, schema.items, `${pathName}[${index}]`, errors))
    return
  }
  if (schema.type === 'object') {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      errors.push(`${pathName} must be an object`)
      return
    }
    const properties = schema.properties || {}
    for (const key of schema.required || []) {
      if (!(key in value)) errors.push(`${pathName}.${key} is required`)
    }
    for (const [key, child] of Object.entries(value)) {
      if (properties[key]) validateJsonValue(child, properties[key], `${pathName}.${key}`, errors)
      else if (schema.additionalProperties === false) errors.push(`${pathName}.${key} is not allowed`)
    }
  }
}

function validateToolArgs(schema, args) {
  const errors = []
  validateJsonValue(args && typeof args === 'object' ? args : {}, schema, 'arguments', errors)
  return errors.length ? errors.slice(0, 3).join('; ') : null
}

function rawTool(tool) {
  const parameters = toParametersSchema(tool.parameters)
  return {
    name: tool.name,
    description: tool.description,
    parameters,
    output: {
      schema: { type: 'object', additionalProperties: true },
      render(_args, value) {
        return [{ type: 'text', text: JSON.stringify(value, null, 2) }]
      },
    },
    async execute(args, exec) {
      const issue = validateToolArgs(parameters, args)
      if (issue) {
        throw Object.assign(new Error(`Invalid tool arguments: ${issue}`), { code: 'invalid_arguments' })
      }
      return tool.execute(args, exec)
    },
  }
}

function makeTools(service) {
  const tools = []

  tools.push({
    name: 'book_library',
    description:
      'List every imported CS book with analysis coverage, plan status and progress. ' +
      'Use bookId values exactly as returned. With bookId, returns a compact state snapshot ' +
      'by default; set full=true only when the full chapter/note/knowledge-point list is needed.',
    parameters: {
      bookId: { type: 'string', description: 'Optional book id to return a compact overview.' },
      full: { type: 'boolean', description: 'Return the full overview. Token-heavy; use only when needed.' },
    },
    
    async execute(args) {
      if (args.bookId) {
        return args.full ? service.overview(args.bookId) : service.compactOverview(args.bookId)
      }
      return { books: await service.listBooks() }
    },
  })

  tools.push({
    name: 'book_import',
    description:
      'Import one local PDF, EPUB, Markdown or TXT file into its own persistent learning space. ' +
      'Returns metadata, detected table of contents, chapters and analysis coverage. ' +
      'Importing does NOT analyze the book; call book_analysis_next next.',
    parameters: {
      path: { type: 'string', required: true, description: 'Absolute path to the book file.' },
    },
    
    async execute(args) {
      return service.importPath(args.path)
    },
  })

  tools.push({
    name: 'book_analysis_next',
    description:
      'Read the next real source batch for whole-book analysis. Returns actual chapter chunks with ' +
      'page/section ranges. This is the only supported way to read for analysis; it records every ' +
      'returned chunk in a read ledger. Continue until stage is book_summary or complete.',
    parameters: {
      bookId: { type: 'string', required: true },
      chapterId: { type: 'string', description: 'Optional specific chapter id.' },
      startChunk: { type: 'integer', description: 'Chunk ordinal from nextStartChunk.' },
      maxChars: { type: 'integer', description: 'Approximate text budget, 2500-24000.' },
    },
    
    async execute(args) {
      return service.backend.run('analysis_next', {
        bookId: args.bookId,
        chapterId: args.chapterId,
        startChunk: args.startChunk ?? 0,
        maxChars: args.maxChars ?? service.backend.maxChars,
      })
    },
  })

  tools.push({
    name: 'book_save_chapter_analysis',
    description:
      'Persist the AI analysis of ONE chapter after reading all of its source chunks. ' +
      'The backend rejects the save unless every chunk of that chapter was actually returned by ' +
      'book_analysis_next. Include real summaries, key points, difficulty, tier, practice need and ' +
      'prerequisite chapter ids.',
    parameters: {
      bookId: { type: 'string', required: true },
      chapterId: { type: 'string', required: true },
      summary: { type: 'string', required: true, description: 'What this chapter actually teaches.' },
      coreTopics: { type: 'array', items: { type: 'string' }, description: 'Core topic names.' },
      keyPoints: { type: 'array', items: { type: 'string' }, description: 'Testable knowledge points.' },
      difficulty: { type: 'integer', description: '1 (easiest) to 5 (hardest).' },
      tier: { type: 'string', enum: ['foundation', 'core', 'advanced'] },
      needsPractice: { type: 'boolean' },
      dependencies: {
        type: 'array',
        items: { type: 'string' },
        description: 'Prerequisite chapter ids or ordinals.',
      },
    },
    
    async execute(args) {
      return service.backend.run('save_chapter', args)
    },
  })

  tools.push({
    name: 'book_save_book_analysis',
    description:
      'Save the whole-book synthesis after every chapter is analyzed. Required: thesis, ' +
      'structureSummary, readingAdvice. Optional: bookSummary, prerequisiteChains, practiceChapters. ' +
      'This is what turns coverage into a complete analysis.',
    parameters: {
      bookId: { type: 'string', required: true },
      thesis: { type: 'string', required: true, description: 'The book’s central argument and purpose.' },
      structureSummary: { type: 'string', required: true, description: 'How the chapters form a knowledge structure, including prerequisite chains.' },
      readingAdvice: { type: 'string', required: true, description: 'How this particular reader should approach the book.' },
      bookSummary: { type: 'string' },
      prerequisiteChains: { type: 'array', items: { type: 'array', items: { type: 'string' } } },
      practiceChapters: { type: 'array', items: { type: 'string' } },
    },
    
    async execute(args) {
      return service.backend.run('save_book', args)
    },
  })

  tools.push({
    name: 'book_set_profile',
    description:
      'Save the learner profile for one book. Ask the learner first: background, goal, target level, ' +
      'daily minutes, theory/practice preference, and optional deadline. The plan generator uses these answers.',
    parameters: {
      bookId: { type: 'string', required: true },
      background: { type: 'string', required: true, description: 'Current knowledge and experience.' },
      goal: { type: 'string', required: true, description: 'Why the learner reads this book.' },
      targetLevel: { type: 'string', description: 'Desired depth, e.g. understand / apply / build.' },
      dailyMinutes: { type: 'integer', required: true, description: 'Realistic minutes per day.' },
      learningStyle: { type: 'string', enum: ['theory', 'practice', 'balanced'], required: true },
      deadline: { type: 'string', description: 'YYYY-MM-DD, optional.' },
      extra: { type: 'string' },
    },
    
    async execute(args) {
      return service.backend.run('profile_set', args)
    },
  })

  tools.push({
    name: 'book_plan',
    description:
      'Manage the dynamically generated study plan. action=generate creates a DRAFT from actual ' +
      'chapter analysis + learner profile (dependency order, uneven time, practice and reviews). ' +
      'action=confirm activates a draft only after the user confirms. action=adjust reflows and ' +
      'records a revision. action=pause pauses/resumes. action=status reads the current plan.',
    parameters: {
      action: { type: 'string', enum: ['generate', 'confirm', 'adjust', 'pause', 'status'], required: true },
      bookId: { type: 'string', required: true },
      dailyMinutes: { type: 'integer' },
      learningStyle: { type: 'string', enum: ['theory', 'practice', 'balanced'] },
      deadline: { type: 'string' },
      reason: { type: 'string', description: 'Required for adjust.' },
      paused: { type: 'boolean' },
      changes: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: true,
          properties: {
            unitId: { type: 'string' },
            minutes: { type: 'integer' },
            scheduledDate: { type: 'string' },
            status: { type: 'string' },
          },
        },
      },
    },
    
    async execute(args) {
      if (args.action === 'generate') {
        return service.backend.run('plan_generate', args)
      }
      if (args.action === 'confirm') {
        return service.backend.run('plan_confirm', { bookId: args.bookId })
      }
      if (args.action === 'adjust') {
        return service.backend.run('plan_adjust', args)
      }
      if (args.action === 'pause') {
        return service.backend.run('plan_pause', { bookId: args.bookId, paused: args.paused !== false })
      }
      return service.compactOverview(args.bookId)
    },
  })

  tools.push({
    name: 'book_start',
    description:
      'Get the current study task and its real source excerpt with page/section references. '
      + 'Returns plan_pending_confirmation until the user confirms the plan, and returns stage=review '
      + 'when spaced-repetition items are due; do those first. Use this at the start of every teaching '
      + 'turn and when resuming after a break. context carries last assessment, weak points and notes.',
    parameters: {
      bookId: { type: 'string', required: true },
      excerptChars: {
        type: 'integer',
        description: 'Token-saving source window, 1200-6000. Default 2200; use book_read for later pages.',
      },
      includeExcerpt: { type: 'boolean', description: 'Set false to fetch only the task without source text.' },
    },
    
    async execute(args) {
      return service.backend.run('next_task', {
        bookId: args.bookId,
        excerptChars: args.excerptChars ?? 2200,
        includeExcerpt: args.includeExcerpt !== false,
      })
    },
  })

  tools.push({
    name: 'book_read',
    description:
      'Read a bounded window of one chapter’s real text around a character offset. Use page/section ' +
      'markers in the returned text for citations. Pass unitId to persist the learner’s reading position.',
    parameters: {
      bookId: { type: 'string', required: true },
      chapterId: { type: 'string', required: true },
      offset: { type: 'integer', description: 'Start character offset (default 0).' },
      limit: { type: 'integer', description: 'Chars to return, 500-12000. Default 2500 for token saving.' },
      unitId: { type: 'string' },
    },
    
    async execute(args) {
      return service.backend.run('read', args)
    },
  })

  tools.push({
    name: 'book_complete_unit',
    description:
      'Mark one plan unit completed and log the actual study minutes. Only call after the learner ' +
      'finished the task. This does NOT raise mastery; use book_assess for evidence-based mastery.',
    parameters: {
      bookId: { type: 'string', required: true },
      unitId: { type: 'string', required: true },
      minutes: { type: 'integer', description: 'Actual minutes spent.' },
      notes: { type: 'string' },
    },
    
    async execute(args) {
      return service.backend.run('complete_unit', args)
    },
  })

  tools.push({
    name: 'book_assess',
    description:
      'Record a real comprehension check AFTER the learner answers. Requires correct/total and a ' +
      'verbatim-ish evidence summary of the learner’s answers. Computes chapter mastery and schedules ' +
      'review; never call it just because time was spent reading. pointResults is REQUIRED for a chapter ' +
      'with knowledge points: map 2-4 actually-tested point ids to correct/incorrect, and include a ' +
      'stable questionKey per question plus difficulty 1-5. A coarse chapter score without point evidence is rejected.',
    parameters: {
      bookId: { type: 'string', required: true },
      chapterId: { type: 'string', required: true },
      correct: { type: 'integer', required: true },
      total: { type: 'integer', required: true },
      evidence: { type: 'string', required: true, description: 'What the learner actually answered.' },
      unitId: { type: 'string' },
      pointResults: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            pointId: { type: 'string', required: true },
            correct: { type: 'boolean', required: true },
            difficulty: { type: 'integer', description: 'Question difficulty 1-5; higher has more evidence weight.' },
            questionKey: { type: 'string', description: 'Stable key for this question; repeated keys do not inflate mastery.' },
          },
        },
      },
    },
    
    async execute(args) {
      return service.backend.run('assess', args)
    },
  })

  tools.push({
    name: 'book_point_history',
    description:
      "Read one knowledge point's mastery, status, review reason and per-attempt history. " +
      'Use this when the learner asks why a point is weak or why it is due for review.',
    parameters: {
      bookId: { type: 'string', required: true },
      pointId: { type: 'string', required: true },
      limit: { type: 'integer', description: 'Recent attempts, 1-100. Default 20.' },
    },
    async execute(args) {
      return service.backend.run('point_history', args)
    },
  })

  tools.push({
    name: 'book_search',
    description:
      'Full-text search the real book content across chapters (SQLite FTS5 for Latin text, substring ' +
      'search for CJK). Returns snippets with page/section locations for citations.',
    parameters: {
      bookId: { type: 'string', required: true },
      query: { type: 'string', required: true },
      limit: { type: 'integer' },
    },
    
    async execute(args) {
      return service.backend.run('search', args)
    },
  })

  tools.push({
    name: 'book_note',
    description: 'Save a note in the book’s own learning space. Notes survive restarts.',
    parameters: {
      bookId: { type: 'string', required: true },
      content: { type: 'string', required: true },
      chapterId: { type: 'string' },
      tags: { type: 'array', items: { type: 'string' } },
    },
    
    async execute(args) {
      return service.backend.run('note_add', args)
    },
  })

  tools.push({
    name: 'book_reminder',
    description:
      'Create, list, pause, resume or delete native DSH Schedule reminders for this book: daily study, ' +
      'review, stage test or weekly report. The schedule really runs while DSH is open; use list to inspect it.',
    parameters: {
      action: { type: 'string', enum: ['create', 'list', 'delete', 'pause', 'resume'], required: true },
      bookId: { type: 'string', required: true },
      kind: { type: 'string', enum: ['daily', 'weekly', 'once'], description: 'Timing kind for create.' },
      preset: { type: 'string', enum: ['study', 'review', 'test', 'weekly_report', 'task'] },
      time: { type: 'string', description: 'HH:MM for daily/weekly.' },
      timeZone: { type: 'string' },
      weekdays: { type: 'array', items: { type: 'integer' }, description: 'ISO weekdays 1-7.' },
      afterMinutes: { type: 'integer', description: 'For kind=once.' },
      title: { type: 'string' },
      prompt: { type: 'string' },
      reminderId: { type: 'string', description: 'For delete.' },
    },
    
    async execute(args, exec) {
      if (args.action === 'create') {
        return service.createReminder({ ...args, sessionId: exec.agent?.id })
      }
      if (args.action === 'delete') {
        return service.deleteReminder(args.bookId, args.reminderId)
      }
      if (args.action === 'pause' || args.action === 'resume') {
        return service.setReminderActive(args.bookId, args.reminderId, args.action === 'resume')
      }
      return service.listReminders(args.bookId)
    },
  })

  return tools
}

function readBody(req, limit = MAX_UPLOAD_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limit) {
        reject(Object.assign(new Error('Request body too large'), { code: 'body_too_large' }))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

function sendJson(res, status, value) {
  const body = JSON.stringify(value)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
  })
  res.end(body)
}

export function apply(ctx, config = {}) {
  const backend = new Backend(config)
  const apiToken = loadOrCreateApiToken(backend.dataDir)
  const service = {
    backend,

    async listBooks() {
      return (await backend.run('list')).books
    },

    async overview(bookId) {
      return backend.run('overview', { bookId })
    },

    async compactOverview(bookId) {
      return backend.run('overview', { bookId, compact: true })
    },

    async importPath(filePath) {
      const result = await backend.run('import', { path: filePath }, { timeout: 900000 })
      if (result.overview) {
        result.book = result.overview.book
        result.coverage = result.overview.coverage
        result.chapters = result.overview.chapters
        delete result.overview
      }
      return result
    },

    async importUpload(filename, buffer) {
      const base = path.basename(filename || 'book.pdf').replace(/[^A-Za-z0-9._\- \u4e00-\u9fff]/g, '_')
      const uploadDir = ensureDir(path.join(backend.dataDir, 'uploads'))
      const target = path.join(uploadDir, `${Date.now()}-${base}`)
      writeFileSync(target, buffer)
      try {
        return await service.importPath(target)
      } finally {
        try {
          unlinkSync(target)
        } catch {
          /* keep the original if cleanup fails */
        }
      }
    },

    async saveUpload(readable, filename) {
      const base = path.basename(filename || 'book.pdf').replace(/[^A-Za-z0-9._\- \u4e00-\u9fff+()\[\]]/g, '_')
      const uploadDir = ensureDir(path.join(backend.dataDir, 'uploads', String(Date.now())))
      const target = path.join(uploadDir, base)
      let total = 0
      const guard = (chunk) => {
        total += chunk.length
        if (total > MAX_UPLOAD_BYTES) {
          readable.destroy(Object.assign(new Error('File exceeds the 1 GB import limit'), {
            code: 'body_too_large',
          }))
        }
      }
      readable.on('data', guard)
      try {
        await pipeline(readable, createWriteStream(target, { flags: 'wx' }))
        return target
      } catch (error) {
        try { unlinkSync(target) } catch { /* partial file already gone */ }
        throw error
      } finally {
        readable.off?.('data', guard)
      }
    },

    async scheduleService() {
      return ctx.get('schedule')
    },

    async createReminder(input) {
      const book = await backend.run('overview', { bookId: input.bookId })
      const schedule = await service.scheduleService()
      if (!schedule) {
        throw Object.assign(new Error('DSH Schedule service is unavailable in this profile'), {
          code: 'schedule_unavailable',
        })
      }
      const timing = buildTiming(input)
      const title = (input.title || `${input.preset === 'review' ? '复习' : input.preset === 'test' ? '阶段测试' : input.preset === 'weekly_report' ? '每周报告' : '阅读'}提醒 · ${book.book.title}`).slice(0, 120)
      const prompt = (input.prompt || schedulePrompt(book.book, input.preset || 'study')).slice(0, 4000)
      const request = { title, prompt, timing }
      if (input.sessionId) {
        request.target = { kind: 'session', sessionId: input.sessionId }
      } else {
        request.target = { kind: 'new_once', create: { cwd: process.cwd() } }
      }
      const entry = await schedule.create(request, input.sessionId)
      const saved = await backend.run('reminder_save', {
        bookId: input.bookId,
        scheduleId: entry.id,
        kind: input.preset || 'study',
        title,
        timing,
      })
      return {
        reminderId: saved.reminderId,
        scheduleId: entry.id,
        title,
        timing,
        scheduledAt: entry.scheduledAt,
        status: entry.status,
      }
    },

    async listReminders(bookId) {
      const data = await backend.run('overview', { bookId })
      const schedule = await service.scheduleService()
      let catalog = []
      if (schedule) {
        try {
          catalog = await schedule.catalog()
        } catch {
          catalog = []
        }
      }
      const byId = new Map(catalog.map((entry) => [entry.id, entry]))
      return {
        reminders: data.reminders.map((reminder) => {
          const entry = byId.get(reminder.schedule_id)
          return {
            ...reminder,
            scheduleStatus: entry?.status || 'unknown',
            scheduledAt: entry?.scheduledAt || null,
            timing: (() => {
              try {
                return JSON.parse(reminder.timing_json)
              } catch {
                return {}
              }
            })(),
          }
        }),
      }
    },

    async deleteReminder(bookId, reminderId) {
      const data = await backend.run('overview', { bookId })
      const reminder = data.reminders.find((item) => item.id === reminderId)
      if (!reminder) throw Object.assign(new Error('Reminder not found'), { code: 'reminder_not_found' })
      const schedule = await service.scheduleService()
      if (schedule) {
        try {
          await schedule.edit({ id: reminder.schedule_id, action: 'delete' })
        } catch {
          /* deleting a schedule that already ended is still a successful local delete */
        }
      }
      await backend.run('reminder_delete', { reminderId })
      return { deleted: true, reminderId }
    },

    async setReminderActive(bookId, reminderId, active) {
      const data = await backend.run('overview', { bookId })
      const reminder = data.reminders.find((item) => item.id === reminderId)
      if (!reminder) throw Object.assign(new Error('Reminder not found'), { code: 'reminder_not_found' })
      const schedule = await service.scheduleService()
      if (!schedule) throw Object.assign(new Error('DSH Schedule service is unavailable'), { code: 'schedule_unavailable' })
      const entry = await schedule.edit({
        id: reminder.schedule_id,
        action: 'update',
        patch: { active: Boolean(active) },
      })
      return { reminderId, scheduleId: reminder.schedule_id, status: entry.status }
    },

    async handleApi(req, res) {
      const url = new URL(req.url || '/', 'http://127.0.0.1')
      const route = url.pathname.slice(API_PREFIX.length).replace(/^\/+/, '')
      if (!apiAuthorized(req, url, apiToken)) {
        sendJson(res, 401, {
          ok: false,
          error: { code: 'unauthorized', message: 'Missing or invalid CS Book Tutor API token' },
        })
        return
      }
      try {
        if (req.method === 'GET' && route === 'bootstrap') {
          const books = await service.listBooks()
          sendJson(res, 200, {
            ok: true,
            data: {
              books,
              version: '1.1.0',
              api: API_PREFIX,
            },
          })
          return
        }
        if (req.method === 'GET' && route === 'book') {
          const bookId = url.searchParams.get('bookId') || ''
          const data = await service.overview(bookId)
          try {
            data.reminders = (await service.listReminders(bookId)).reminders
          } catch {
            /* the dashboard still works if Schedule is unavailable */
          }
          sendJson(res, 200, { ok: true, data })
          return
        }
        if (req.method === 'GET' && route === 'chapter') {
          const bookId = url.searchParams.get('bookId') || ''
          const chapterId = url.searchParams.get('chapterId') || ''
          const offset = Number(url.searchParams.get('offset') || 0)
          const limit = Number(url.searchParams.get('limit') || 6000)
          const data = await backend.run('read', { bookId, chapterId, offset, limit })
          sendJson(res, 200, { ok: true, data })
          return
        }
        if (req.method === 'GET' && route === 'search') {
          const bookId = url.searchParams.get('bookId') || ''
          const query = url.searchParams.get('q') || ''
          sendJson(res, 200, {
            ok: true,
            data: await backend.run('search', { bookId, query, limit: 10 }),
          })
          return
        }
        if (req.method === 'GET' && route === 'point-history') {
          const bookId = url.searchParams.get('bookId') || ''
          const pointId = url.searchParams.get('pointId') || ''
          if (!/^[A-Za-z0-9._-]{1,160}$/.test(bookId) || !/^[A-Za-z0-9._-]{1,160}$/.test(pointId)) {
            sendJson(res, 400, { ok: false, error: { code: 'invalid_argument', message: 'Invalid book or point id' } })
            return
          }
          sendJson(res, 200, {
            ok: true,
            data: await backend.run('point_history', { bookId, pointId, limit: 30 }),
          })
          return
        }
        if (req.method === 'GET' && route === 'note-image') {
          const bookId = url.searchParams.get('bookId') || ''
          const imageId = url.searchParams.get('imageId') || ''
          const meta = await backend.run('note_image_get', { bookId, imageId })
          const imagesRoot = realpathSync(path.resolve(backend.dataDir, 'note-images'))
          const imagePath = realpathSync(path.resolve(String(meta.path || '')))
          const imageRelative = path.relative(imagesRoot, imagePath)
          if (!imageRelative || !isPathInside(imagesRoot, imagePath)) {
            sendJson(res, 404, { ok: false, error: { code: 'note_image_not_found', message: 'Image not found' } })
            return
          }
          const data = readFileSync(imagePath)
          res.writeHead(200, {
            'Content-Type': meta.mime,
            'Content-Length': data.length,
            'Cache-Control': 'private, max-age=86400',
            'X-Content-Type-Options': 'nosniff',
          })
          res.end(data)
          return
        }
        if (req.method !== 'POST') {
          sendJson(res, 405, { ok: false, error: { code: 'method_not_allowed', message: 'Use GET or POST' } })
          return
        }

        if (route === 'import-upload') {
          const filename = (req.headers['x-filename'] || 'book.pdf').toString()
          let decoded = 'book.pdf'
          try { decoded = decodeURIComponent(filename) } catch { decoded = filename }
          const target = await service.saveUpload(req, decoded)
          try {
            const data = await service.importPath(target)
            sendJson(res, 200, { ok: true, data })
          } finally {
            try { rmSync(path.dirname(target), { recursive: true, force: true }) } catch { /* already cleaned */ }
          }
          return
        }

        const body = JSON.parse((await readBody(req, 32 * 1024 * 1024)).toString('utf8') || '{}')
        const idFields = ['bookId', 'chapterId', 'unitId', 'noteId', 'imageId', 'reminderId']
        for (const key of idFields) {
          if (body[key] !== undefined && body[key] !== null && body[key] !== '') {
            if (typeof body[key] !== 'string' || !/^[A-Za-z0-9._-]{1,160}$/.test(body[key])) {
              throw Object.assign(new Error(`Invalid ${key}`), { code: 'invalid_argument' })
            }
          }
        }
        if (body.path !== undefined && (typeof body.path !== 'string' || body.path.length > 4096)) {
          throw Object.assign(new Error('Invalid path'), { code: 'invalid_argument' })
        }
        if (body.content !== undefined && (typeof body.content !== 'string' || body.content.length > 20000)) {
          throw Object.assign(new Error('Note content is too long'), { code: 'invalid_argument' })
        }
        if (body.images !== undefined) {
          if (!Array.isArray(body.images) || body.images.length > 4) {
            throw Object.assign(new Error('At most 4 note images are allowed'), { code: 'invalid_argument' })
          }
          for (const image of body.images) {
            if (typeof image !== 'string' || image.length > 12 * 1024 * 1024) {
              throw Object.assign(new Error('Invalid note image'), { code: 'invalid_argument' })
            }
          }
        }
        if (body.dailyMinutes !== undefined) {
          const minutes = Number(body.dailyMinutes)
          if (!Number.isFinite(minutes) || minutes < 10 || minutes > 720) {
            throw Object.assign(new Error('dailyMinutes must be between 10 and 720'), { code: 'invalid_argument' })
          }
        }
        if (body.reason !== undefined && (typeof body.reason !== 'string' || body.reason.length > 1000)) {
          throw Object.assign(new Error('Invalid adjustment reason'), { code: 'invalid_argument' })
        }
        if (route === 'import-path') {
          sendJson(res, 200, { ok: true, data: await service.importPath(body.path) })
          return
        }
        if (route === 'profile') {
          sendJson(res, 200, { ok: true, data: await backend.run('profile_set', body) })
          return
        }
        if (route === 'plan/confirm') {
          sendJson(res, 200, {
            ok: true,
            data: await backend.run('plan_confirm', { bookId: body.bookId }),
          })
          return
        }
        if (route === 'plan/replan') {
          sendJson(res, 200, {
            ok: true,
            data: await backend.run('plan_adjust', {
              bookId: body.bookId,
              reason: body.reason || '用户修改学习时间或目标',
              dailyMinutes: body.dailyMinutes,
              changes: body.changes || [],
            }),
          })
          return
        }
        if (route === 'plan/pause') {
          sendJson(res, 200, {
            ok: true,
            data: await backend.run('plan_pause', { bookId: body.bookId, paused: body.paused !== false }),
          })
          return
        }
        if (route === 'plan/generate') {
          sendJson(res, 200, {
            ok: true,
            data: await backend.run('plan_generate', body),
          })
          return
        }
        if (route === 'note') {
          sendJson(res, 200, { ok: true, data: await backend.run('note_add', body) })
          return
        }
        if (route === 'note/delete') {
          sendJson(res, 200, {
            ok: true,
            data: await backend.run('note_delete', {
              bookId: body.bookId,
              noteId: body.noteId,
            }),
          })
          return
        }
        if (route === 'complete') {
          sendJson(res, 200, { ok: true, data: await backend.run('complete_unit', body) })
          return
        }
        if (route === 'delete-book') {
          const bookId = String(body.bookId || '')
          if (!/^[A-Za-z0-9._-]{1,100}$/.test(bookId)) {
            sendJson(res, 400, { ok: false, error: { code: 'invalid_book_id', message: 'Invalid book id' } })
            return
          }
          const storage = await backend.run('book_storage', { bookId })
          const booksRoot = realpathSync(path.resolve(backend.dataDir, 'books'))
          const storedPath = realpathSync(path.resolve(String(storage.storedPath || '')))
          const relative = path.relative(booksRoot, storedPath)
          const safeStored = isPathInside(booksRoot, storedPath)
            && relative.split(path.sep).length >= 2
          if (!safeStored) {
            sendJson(res, 400, {
              ok: false,
              error: { code: 'unsafe_storage_path', message: 'Book storage path is outside the plugin library' },
            })
            return
          }
          const data = await backend.run('delete_book', { bookId })
          try {
            rmSync(path.dirname(storedPath), { recursive: true, force: true })
          } catch {
            /* database deletion already succeeded */
          }
          const noteImagesRoot = path.resolve(backend.dataDir, 'note-images')
          const noteDir = path.resolve(noteImagesRoot, bookId)
          if (path.relative(noteImagesRoot, noteDir) === bookId) {
            try {
              rmSync(noteDir, { recursive: true, force: true })
            } catch {
              /* no note images or already cleaned */
            }
          }
          sendJson(res, 200, { ok: true, data })
          return
        }
        if (route === 'reminder') {
          sendJson(res, 200, {
            ok: true,
            data: await service.createReminder({ ...body, sessionId: body.sessionId }),
          })
          return
        }
        if (route === 'reminder/delete') {
          sendJson(res, 200, {
            ok: true,
            data: await service.deleteReminder(body.bookId, body.reminderId),
          })
          return
        }
        if (route === 'reminder/toggle') {
          sendJson(res, 200, {
            ok: true,
            data: await service.setReminderActive(body.bookId, body.reminderId, body.active !== false),
          })
          return
        }
        sendJson(res, 404, { ok: false, error: { code: 'not_found', message: `Unknown API route: ${route}` } })
      } catch (error) {
        const status = error?.code === 'body_too_large' ? 413 : 400
        sendJson(res, status, {
          ok: false,
          error: {
            code: error?.code || 'api_error',
            message: error?.message || String(error),
            details: error?.details,
          },
        })
      }
    },
  }

  // Native tool registration.
  for (const tool of makeTools(service)) {
    ctx.effect(() => ctx.tools.register(rawTool(tool)), `cs-book-tutor tool ${tool.name}`)
  }

  // HTTP API for the visual Client panel.
  ctx.effect(
    () => ctx.webServer.register({ kind: 'prefix', path: API_PREFIX, handler: service.handleApi }),
    'cs-book-tutor web api',
  )

  // The page's boot table and the API share one per-install token. It is not a
  // model credential; it prevents another local web page from driving the API.
  const rootContext = ctx.root ?? ctx
  if (typeof rootContext.on === 'function') {
    ctx.effect(
      () =>
        rootContext.on('webserver/index-inject', (table) => {
          if (!Array.isArray(table)) return
          table.push({
            kind: 'script',
            placement: 'body',
            text: `window.__CS_BOOK_TUTOR_TOKEN__=${JSON.stringify(apiToken)};`,
          })
        }),
      'cs-book-tutor api token injection',
    )
  }

  // Runtime skill: the teaching protocol is available through the skill tool and
  // is also discoverable in the session catalog.
  try {
    const skillText = readFileSync(SKILL_PATH, 'utf8')
    ctx.effect(
      () =>
        ctx.skills.register({
          name: 'cs-book-tutor',
          description:
            'Whole-book AI reading tutor for computer science books: analyze the entire book first, ' +
            'build a personalized plan from the learner profile, teach with source citations and ' +
            'comprehension checks, and adapt progress with evidence-based mastery.',
          content: skillText,
          source: 'bundled',
          invocation: { modelInvocable: true, userInvocable: true },
        }),
      'cs-book-tutor skill',
    )
  } catch (error) {
    ctx.logger?.warn?.(`[cs-book-tutor] failed to load skill: ${error.message}`)
  }

  // A short always-on pointer so the agent loads the full protocol before acting.
  ctx.effect(
    () =>
      ctx.systemPrompt.section({
        name: 'cs-book-tutor:pointer',
        order: 870,
        text:
          'CS Book Tutor is installed. When the user imports or studies a computer-science book, ' +
          'load the cs-book-tutor skill before calling book_* tools. Never claim the whole book is ' +
          'analyzed until book_analysis_next reaches book_summary/complete; never raise mastery ' +
          'without a real learner answer recorded through book_assess.',
      }),
    'cs-book-tutor prompt pointer',
  )

  ctx.logger?.info?.(`[cs-book-tutor] ready · data=${backend.dataDir} · python=${backend.python}`)
}