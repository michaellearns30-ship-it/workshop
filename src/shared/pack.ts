import type { Attachment, BuildDraft, BuildPatch, Relation, ReplyReport, SourceDraft, Workshop } from './types'
import {
  RELATION_LABELS,
  TOOLS_RULE,
  addBuild,
  addNote,
  addRole,
  cleanBody,
  cleanCode,
  cleanLine,
  emptyReport,
  getBuild,
  isSafeId,
  normalizeWorkshop,
  reportCount,
  roleName,
  sourceSentence,
  updateBuild,
} from './model'

export const REPLY_START = '===== START WORKSHOP REPLY ====='
export const REPLY_END = '===== END WORKSHOP REPLY ====='

export class PackError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PackError'
  }
}

class MissingRefError extends Error {}

type Rec = Record<string, unknown>

function isRecord(value: unknown): value is Rec {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function text(value: unknown): string {
  if (typeof value === 'string') return value
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return ''
}

function firstText(...values: unknown[]): string {
  for (const value of values) {
    const t = text(value)
    if (t.trim()) return t
  }
  return ''
}

function has(obj: Rec, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key) && obj[key] !== undefined
}

function relationFrom(value: unknown): Relation | undefined {
  const key = cleanLine(value).toLowerCase().replace(/[_\s]+/g, '-')
  if (['taken-apart', 'took-apart', 'taken-from', 'taken', 'take-apart', 'took-from'].includes(key)) return 'taken-apart'
  if (
    [
      'moved-bench',
      'moved',
      'moved-from',
      'moved-bench-from',
      'moved-from-another-bench',
      'moved-from-other-bench',
      'move-from-another-bench',
    ].includes(key)
  ) {
    return 'moved-bench'
  }
  if (['made-new', 'made-from', 'made-new-from', 'new-from', 'made', 'new'].includes(key)) return 'made-new'
  return undefined
}

function resolveBench(w: Workshop, ref: unknown) {
  const key = cleanLine(ref).toLowerCase()
  if (!key) return undefined
  return w.roles.find((r) => r.id.toLowerCase() === key) ?? w.roles.find((r) => r.name.toLowerCase() === key)
}

function resolveBuild(w: Workshop, ref: unknown) {
  const key = cleanLine(ref)
  if (!key) return undefined
  const lower = key.toLowerCase()
  return (
    w.builds.find((b) => b.id === key) ??
    w.builds.find((b) => b.id.toLowerCase() === lower) ??
    w.builds.find((b) => b.title === key) ??
    w.builds.find((b) => b.title.toLowerCase() === lower)
  )
}

export function generateWorkshopPack(
  w: Workshop,
  opts: { repoUrl: string; liveUrl?: string; now?: string },
): string {
  const lines: string[] = []
  lines.push('THE WORKSHOP — WORKSHOP PACK')
  lines.push(`Generated: ${opts.now ?? new Date().toISOString()}`)
  lines.push(`Repo: ${opts.repoUrl}`)
  if (opts.liveUrl) lines.push(`Live page: ${opts.liveUrl}`)
  lines.push('')
  lines.push('WHAT THIS IS')
  lines.push('The Workshop is a shared bench. AIs and Mike add builds, fix builds, take builds')
  lines.push('apart, move parts from one bench to another, and build new things on top.')
  lines.push('')
  lines.push('HOW TO REPLY')
  lines.push('1. Read the whole workshop below.')
  lines.push('2. Send back ONE reply. Put it between the two WORKSHOP REPLY marker lines.')
  lines.push('3. Inside the markers, write ONE JSON object. It can have any of these lists:')
  lines.push('   addRoles, addBuilds, fixBuilds, addNotes. Leave out lists you do not need.')
  lines.push('4. Use existing bench ids and build ids. Do not make up ids for old items.')
  lines.push('5. Write in simple words. Say who made each thing in "madeBy" or "by".')
  lines.push(`6. ${TOOLS_RULE}`)
  lines.push('7. addBuilds item fields:')
  lines.push('   - id: optional new id (letters, numbers, dash, underscore). Give one if a later')
  lines.push('     new build will point to this one.')
  lines.push('   - roleId: an existing bench id (or "bench" with a bench name).')
  lines.push('   - title, description, spec, material, tools, code, codeName, madeBy.')
  lines.push('   - tools: every tool used to make the build: name, maker, and where it came from.')
  lines.push('   - builtOn: an existing build id, or null for "alone".')
  lines.push('   - sources: a list of {"sourceId": "build id", "relation": "...", "part": "..."}.')
  lines.push('     relation is "taken-apart", "moved-bench", or "made-new".')
  lines.push('     "moved-bench" means a part moved from a build on a DIFFERENT bench.')
  lines.push('     Give the part name for "taken-apart" and "moved-bench" (for example "frame").')
  lines.push('8. fixBuilds item: {"id": "existing build id", plus only the fields to change, "by": "your name"}.')
  lines.push('   You can change title, roleId/bench, description, spec, material, tools, code, codeName,')
  lines.push('   attachment, builtOn, and sources. Send sources as the full new list.')
  lines.push('9. addNotes item: {"buildId": "existing build id"} or {"bench": "bench id"},')
  lines.push('   plus "text" and "by".')
  lines.push('10. You may add several builds in one reply. Put a parent before its child, or give')
  lines.push('   the parent a new "id" and point builtOn or sourceId at that id.')
  lines.push('11. Repair, do not delete. Do not add fake log lines. The Workshop writes the log.')
  lines.push('')
  lines.push('=== AT A GLANCE ===')
  lines.push('')
  lines.push('BENCHES')
  for (const role of w.roles) {
    lines.push(`- [${role.id}] ${role.name}: ${role.line}`)
  }
  lines.push('')
  lines.push('BUILDS (newest first)')
  if (!w.builds.length) lines.push('- None yet.')
  for (const build of [...w.builds].sort((a, b) => b.createdAt.localeCompare(a.createdAt))) {
    lines.push(`- [${build.id}] ${build.title}`)
    lines.push(`  bench: ${build.roleId} (${roleName(w, build.roleId)}) | made by: ${build.author} | at: ${build.createdAt}`)
    if (build.spec) lines.push(`  size or spec: ${build.spec}`)
    if (build.material) lines.push(`  made of: ${build.material}`)
    lines.push(`  tools used: ${build.tools ? build.tools.replace(/\n+/g, ' / ') : 'not given'}`)
    if (build.builtOn) {
      const parent = getBuild(w, build.builtOn)
      lines.push(`  built on: [${build.builtOn}] ${parent?.title ?? 'a removed build'}`)
    } else {
      lines.push('  built on: alone')
    }
    for (const source of build.sources) {
      const sourceBuild = getBuild(w, source.sourceId)
      lines.push(
        `  ${RELATION_LABELS[source.relation]} [${source.sourceId}] ${sourceBuild?.title ?? 'a removed build'}${source.part ? ` (part: ${source.part})` : ''}`,
      )
    }
    if (build.updatedAt) lines.push(`  fixed by: ${build.updatedBy ?? 'Unknown'} at: ${build.updatedAt}`)
    if (build.code) lines.push(`  code: yes${build.codeName ? ` (${build.codeName})` : ''}`)
    if (build.attachment) lines.push(`  file: ${build.attachment.name} (${build.attachment.size} bytes)`)
  }
  lines.push('')
  lines.push('NOTES')
  if (!w.notes.length) lines.push('- None yet.')
  for (const note of w.notes) {
    const on = note.buildId ? `build ${note.buildId}` : `bench ${note.roleId ?? 'unknown'}`
    lines.push(`- [${note.id}] ${note.author} on ${on} at ${note.createdAt}: ${note.body.replace(/\n+/g, ' / ')}`)
  }
  lines.push('')
  lines.push('ACTIVITY LOG (newest first)')
  for (const entry of [...w.log].reverse()) {
    lines.push(`- ${entry.at} | ${entry.summary}`)
  }
  lines.push('')
  lines.push('=== FULL WORKSHOP DATA (workshop.json) ===')
  lines.push(JSON.stringify(w, null, 2))
  lines.push('=== END FULL WORKSHOP DATA ===')
  lines.push('')
  lines.push(REPLY_START)
  lines.push(
    JSON.stringify(
      {
        addRoles: [],
        addBuilds: [],
        fixBuilds: [],
        addNotes: [],
      },
      null,
      2,
    ),
  )
  lines.push(REPLY_END)
  return lines.join('\n')
}

export const SHORT_PACK_CODE_LIMIT = 1500
const SHORT_PACK_DESC_LIMIT = 240

export function packSizeWords(length: number): string {
  const chars = Math.max(0, Math.round(length))
  if (chars < 1000) return `${chars} character${chars === 1 ? '' : 's'}`
  const rounded = Math.round(chars / 100) * 100
  return `about ${String(rounded).replace(/\B(?=(\d{3})+(?!\d))/g, ',')} characters`
}

function shortDescription(value: string): string {
  const text = value.replace(/\s+/g, ' ').trim()
  if (text.length <= SHORT_PACK_DESC_LIMIT) return text
  return `${text.slice(0, SHORT_PACK_DESC_LIMIT).trimEnd()}...`
}

/** A compact pack for phones: rules, benches, and short build entries. No full data, log, or notes. */
export function generateShortWorkshopPack(
  w: Workshop,
  opts: { repoUrl: string; liveUrl?: string; now?: string },
): string {
  const lines: string[] = []
  lines.push('THE WORKSHOP — SHORT PACK')
  lines.push(`Generated: ${opts.now ?? new Date().toISOString()}`)
  lines.push(`Repo: ${opts.repoUrl}`)
  if (opts.liveUrl) lines.push(`Live page: ${opts.liveUrl}`)
  lines.push('')
  lines.push('WHAT THIS IS')
  lines.push('The Workshop is a shared bench. AIs and Mike add builds, fix builds, take builds')
  lines.push('apart, move parts from one bench to another, and build new things on top.')
  lines.push('')
  lines.push('HOW TO REPLY')
  lines.push('1. Read this short pack. Send back ONE reply between the two WORKSHOP REPLY marker lines.')
  lines.push('2. Inside the markers, write ONE JSON object. It can have any of these lists:')
  lines.push('   addRoles, addBuilds, fixBuilds, addNotes. Leave out lists you do not need.')
  lines.push('3. Use existing bench ids and build ids. Do not make up ids for old items.')
  lines.push('4. Write in simple words. Say who made each thing in "madeBy" or "by".')
  lines.push(`5. ${TOOLS_RULE}`)
  lines.push('6. addBuilds item fields: id (optional new id), roleId (or "bench" with a bench name),')
  lines.push('   title, description, spec, material, tools, code, codeName, madeBy, builtOn (an')
  lines.push('   existing build id or null), sources (a list of {"sourceId", "relation", "part"}).')
  lines.push('   relation is "taken-apart", "moved-bench" (from a build on a DIFFERENT bench), or "made-new".')
  lines.push('   Give the part name for "taken-apart" and "moved-bench".')
  lines.push('7. fixBuilds item: {"id": "existing build id", plus only the fields to change, "by": "your name"}.')
  lines.push('   Send sources as the full new list.')
  lines.push('8. addNotes item: {"buildId": "existing build id"} or {"bench": "bench id"}, plus "text" and "by".')
  lines.push('9. Put a parent before its child in one reply, or give the parent a new "id" and point builtOn or sourceId at that id.')
  lines.push('10. Repair, do not delete. Do not add fake log lines. The Workshop writes the log.')
  lines.push('')
  lines.push('BENCHES')
  for (const role of w.roles) {
    lines.push(`- [${role.id}] ${role.name}: ${role.line}`)
  }
  lines.push('')
  lines.push('BUILDS (newest first)')
  if (!w.builds.length) lines.push('- None yet.')
  for (const build of [...w.builds].sort((a, b) => b.createdAt.localeCompare(a.createdAt))) {
    const parent = build.builtOn ? getBuild(w, build.builtOn) : undefined
    lines.push(`- [${build.id}] ${build.title}`)
    lines.push(`  bench: ${build.roleId} (${roleName(w, build.roleId)}) | madeBy: ${build.author}`)
    lines.push(`  builtOn: ${build.builtOn ? `[${build.builtOn}] ${parent?.title ?? 'a removed build'}` : 'alone'}`)
    lines.push(`  description: ${shortDescription(build.description)}`)
    lines.push(`  tools: ${build.tools ? build.tools.replace(/\n+/g, ' / ') : 'not given'}`)
    if (build.codeName) lines.push(`  codeName: ${build.codeName}`)
    if (build.code) {
      lines.push('  code:')
      if (build.code.length > SHORT_PACK_CODE_LIMIT) {
        lines.push(build.code.slice(0, SHORT_PACK_CODE_LIMIT).replace(/\s+$/, ''))
        lines.push(`  [code cut for length, full code on the live page]`)
      } else {
        lines.push(build.code)
      }
      lines.push('  end code')
    }
  }
  lines.push('')
  lines.push(REPLY_START)
  lines.push(
    JSON.stringify(
      {
        addRoles: [],
        addBuilds: [],
        fixBuilds: [],
        addNotes: [],
      },
      null,
      2,
    ),
  )
  lines.push(REPLY_END)
  return lines.join('\n')
}

function extractReplyJson(input: string): unknown {
  const source = input.trim()
  if (!source) throw new PackError('Paste the reply from the AI first.')
  const candidates: string[] = []

  const start = source.lastIndexOf(REPLY_START)
  const end = source.lastIndexOf(REPLY_END)
  if (start >= 0 && end > start) {
    candidates.push(source.slice(start + REPLY_START.length, end).trim())
  }
  for (const match of source.matchAll(/```(?:json|JSON)?\s*([\s\S]*?)```/g)) {
    candidates.push(match[1].trim())
  }
  candidates.push(source)

  for (const candidate of candidates) {
    if (!candidate) continue
    try {
      return JSON.parse(candidate)
    } catch {
      const first = candidate.indexOf('{')
      const last = candidate.lastIndexOf('}')
      if (first >= 0 && last > first) {
        try {
          return JSON.parse(candidate.slice(first, last + 1))
        } catch {
          // Try the next candidate.
        }
      }
    }
  }
  throw new PackError(
    'I could not find valid JSON in the reply. Paste the block between the WORKSHOP REPLY markers, or paste a JSON object with addBuilds, fixBuilds, addRoles, or addNotes.',
  )
}

function collectSources(state: Workshop, raw: Rec): SourceDraft[] {
  const entries: { item: unknown; relation?: Relation }[] = []
  if (raw.sources !== undefined && raw.sources !== null) {
    if (!Array.isArray(raw.sources)) throw new PackError('"sources" must be a list.')
    for (const item of raw.sources) entries.push({ item })
  }
  const legacy: [string, Relation][] = [
    ['takenApart', 'taken-apart'],
    ['takenFrom', 'taken-apart'],
    ['movedFrom', 'moved-bench'],
    ['movedBench', 'moved-bench'],
    ['madeNewFrom', 'made-new'],
    ['madeFrom', 'made-new'],
  ]
  for (const [key, relation] of legacy) {
    if (raw[key] === undefined) continue
    if (!Array.isArray(raw[key])) throw new PackError(`"${key}" must be a list.`)
    for (const item of raw[key] as unknown[]) entries.push({ item, relation })
  }

  const result: SourceDraft[] = []
  for (const entry of entries) {
    let ref = ''
    let relationRaw: unknown = entry.relation ?? 'taken-apart'
    let part = ''
    if (typeof entry.item === 'string') {
      ref = entry.item
      relationRaw = entry.relation ?? 'taken-apart'
    } else if (isRecord(entry.item)) {
      ref = firstText(entry.item.sourceId, entry.item.buildId, entry.item.build, entry.item.from, entry.item.id)
      relationRaw = firstText(entry.item.relation, entry.item.kind, entry.item.type) || entry.relation || 'taken-apart'
      part = firstText(entry.item.part, entry.item.what, entry.item.piece)
    } else {
      throw new PackError('Each source must be a build id or an object with sourceId, relation, and part.')
    }
    ref = cleanLine(ref)
    if (!ref) throw new PackError('Each source needs a sourceId (the build it came from).')
    const relation = relationFrom(relationRaw)
    if (!relation) {
      throw new PackError(`Unknown link type "${String(relationRaw)}". Use "taken-apart", "moved-bench", or "made-new".`)
    }
    const source = resolveBuild(state, ref)
    if (!source) throw new MissingRefError(`Source build "${ref}" was not found.`)
    result.push({ sourceId: source.id, relation, part: cleanLine(part) })
  }
  return result
}

interface PreparedAdd {
  draft: BuildDraft
  explicitId: string | null
  title: string
}

function prepareAddBuild(raw: Rec, state: Workshop, fallbackAuthor: string): { prepared: PreparedAdd; usedFallback: boolean } {
  const benchRef = firstText(raw.roleId, raw.bench, raw.role, raw.benchId)
  if (!benchRef) throw new PackError('No bench was given. Add "roleId" with an existing bench id.')
  const role = resolveBench(state, benchRef)
  if (!role) throw new PackError(`Bench "${benchRef}" was not found. Use an existing bench id from the pack.`)

  let explicitId: string | null = null
  if (firstText(raw.id)) {
    explicitId = cleanLine(raw.id)
    if (!isSafeId(explicitId)) {
      throw new PackError(`Build id "${explicitId}" is not valid. Use letters, numbers, dashes, and underscores.`)
    }
  }

  let builtOn: string | null = null
  const builtOnRaw = firstText(raw.builtOn, raw.built_on, raw.parent)
  const lowerBuiltOn = builtOnRaw.toLowerCase()
  if (builtOnRaw && !['alone', 'none', 'null'].includes(lowerBuiltOn)) {
    const parent = resolveBuild(state, builtOnRaw)
    if (!parent) throw new MissingRefError(`Built-on build "${builtOnRaw}" was not found.`)
    if (explicitId && parent.id === explicitId) throw new PackError('A build cannot be built on itself.')
    builtOn = parent.id
  }

  const sources = collectSources(state, raw)
  const madeBy = cleanLine(firstText(raw.madeBy, raw.author, raw.by, raw.createdBy))
  const usedFallback = !madeBy
  const title = cleanLine(firstText(raw.title, raw.name))
  const draft: BuildDraft = {
    roleId: role.id,
    title,
    description: cleanBody(firstText(raw.description, raw.what, raw.whatItIs, raw.about)),
    spec: cleanLine(firstText(raw.spec, raw.size, raw.weight, raw.sizeOrSpec, raw.specs)),
    material: cleanLine(firstText(raw.material, raw.madeOf, raw.materials)),
    tools: cleanBody(firstText(raw.tools, raw.toolsUsed, raw.tools_used)),
    code: cleanCode(text(raw.code)),
    codeName: cleanLine(firstText(raw.codeName, raw.codeFile, raw.filename)),
    attachment: (raw.attachment as Attachment | null | undefined) ?? null,
    builtOn,
    sources,
    author: madeBy || fallbackAuthor,
  }
  return { prepared: { draft, explicitId, title }, usedFallback }
}

function applyAddBuilds(
  state: Workshop,
  rawList: unknown[],
  replyAuthor: string,
  report: ReplyReport,
  now: string,
  usedFallback: { value: boolean },
): Workshop {
  interface Pending {
    raw: Rec
    error?: string
    title?: string
  }
  const pending: Pending[] = []
  for (const item of rawList) {
    if (!isRecord(item)) {
      report.warnings.push('Skipped a build: each addBuilds entry must be a JSON object.')
      continue
    }
    pending.push({ raw: item })
  }

  let current = state
  while (pending.length) {
    let progress = false
    const nextPending: Pending[] = []
    for (const item of pending) {
      const raw = item.raw
      const explicitId = cleanLine(firstText(raw.id))
      if (explicitId && current.builds.some((b) => b.id === explicitId)) {
        report.warnings.push(`Skipped build "${firstText(raw.title, explicitId)}": a build with the id "${explicitId}" already exists.`)
        progress = true
        continue
      }
      try {
        const { prepared, usedFallback: fallback } = prepareAddBuild(raw, current, replyAuthor)
        if (fallback) usedFallback.value = true
        const result = addBuild(current, prepared.draft, {
          now,
          ...(prepared.explicitId ? { id: prepared.explicitId } : {}),
        })
        current = result.workshop
        report.buildsAdded.push(result.build.title)
        progress = true
      } catch (error) {
        if (error instanceof MissingRefError) {
          item.error = error.message
          item.title = cleanLine(firstText(raw.title, raw.name))
          nextPending.push(item)
        } else {
          const message = error instanceof Error ? error.message : String(error)
          report.warnings.push(`Skipped build "${cleanLine(firstText(raw.title, raw.name)) || 'untitled'}": ${message}`)
          progress = true
        }
      }
    }
    if (!progress) {
      for (const item of nextPending) {
        report.warnings.push(`Skipped build "${item.title || 'untitled'}": ${item.error ?? 'a build it points to is missing.'}`)
      }
      break
    }
    pending.length = 0
    pending.push(...nextPending)
  }
  return current
}

function applyAddRoles(
  state: Workshop,
  rawList: unknown[],
  replyAuthor: string,
  report: ReplyReport,
  now: string,
  usedFallback: { value: boolean },
): Workshop {
  let current = state
  for (const item of rawList) {
    if (!isRecord(item)) {
      report.warnings.push('Skipped a bench: each addRoles entry must be a JSON object.')
      continue
    }
    const name = cleanLine(firstText(item.name, item.title))
    const madeBy = cleanLine(firstText(item.createdBy, item.author, item.by, item.madeBy))
    if (!madeBy) usedFallback.value = true
    if (current.roles.some((r) => r.name.toLowerCase() === name.toLowerCase())) {
      report.warnings.push(`Skipped bench "${name || 'untitled'}": that bench already exists.`)
      continue
    }
    try {
      const result = addRole(
        current,
        {
          name,
          line: cleanLine(firstText(item.line, item.description, item.about, item.what)),
          author: madeBy || replyAuthor,
        },
        { now },
      )
      current = result.workshop
      report.rolesAdded.push(result.role.name)
    } catch (error) {
      report.warnings.push(`Skipped bench "${name || 'untitled'}": ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  return current
}

function applyFixBuilds(
  state: Workshop,
  rawList: unknown[],
  replyAuthor: string,
  report: ReplyReport,
  now: string,
  usedFallback: { value: boolean },
): Workshop {
  let current = state
  for (const item of rawList) {
    if (!isRecord(item)) {
      report.warnings.push('Skipped a fix: each fixBuilds entry must be a JSON object.')
      continue
    }
    const id = cleanLine(firstText(item.id, item.buildId))
    const target = id ? current.builds.find((b) => b.id === id) : undefined
    if (!target) {
      report.warnings.push(`Skipped a fix: build "${id || 'untitled'}" was not found. Use an exact existing build id.`)
      continue
    }
    const editor = cleanLine(firstText(item.by, item.editedBy, item.author, item.madeBy))
    if (!editor) usedFallback.value = true
    const patch: BuildPatch = {}
    try {
      if (has(item, 'title')) patch.title = text(item.title)
      if (has(item, 'description') || has(item, 'what')) patch.description = text(item.description ?? item.what)
      if (has(item, 'spec') || has(item, 'size') || has(item, 'weight')) patch.spec = text(item.spec ?? item.size ?? item.weight)
      if (has(item, 'material') || has(item, 'madeOf')) patch.material = text(item.material ?? item.madeOf)
      if (has(item, 'tools') || has(item, 'toolsUsed')) patch.tools = text(item.tools ?? item.toolsUsed)
      if (has(item, 'code')) patch.code = text(item.code)
      if (has(item, 'codeName') || has(item, 'codeFile')) patch.codeName = text(item.codeName ?? item.codeFile)
      if (has(item, 'attachment')) patch.attachment = (item.attachment as Attachment | null) ?? null
      if (has(item, 'roleId') || has(item, 'bench') || has(item, 'role')) {
        const ref = firstText(item.roleId, item.bench, item.role)
        const role = resolveBench(current, ref)
        if (!role) throw new PackError(`Bench "${ref}" was not found.`)
        patch.roleId = role.id
      }
      if (has(item, 'builtOn') || has(item, 'built_on') || has(item, 'parent')) {
        const rawParent = firstText(item.builtOn, item.built_on, item.parent)
        if (!rawParent || ['alone', 'none', 'null'].includes(rawParent.toLowerCase())) {
          patch.builtOn = null
        } else {
          const parent = resolveBuild(current, rawParent)
          if (!parent) throw new PackError(`Built-on build "${rawParent}" was not found.`)
          patch.builtOn = parent.id
        }
      }
      const hasSources = ['sources', 'takenApart', 'takenFrom', 'movedFrom', 'movedBench', 'madeNewFrom', 'madeFrom'].some(
        (key) => has(item, key),
      )
      if (hasSources) patch.sources = collectSources(current, item)
      if (!Object.keys(patch).length) {
        report.warnings.push(`Skipped fix to "${target.title}": no fields were given to change.`)
        continue
      }
      const result = updateBuild(current, target.id, patch, { editor: editor || replyAuthor }, { now })
      current = result.workshop
      report.buildsFixed.push(result.build.title)
    } catch (error) {
      report.warnings.push(`Skipped fix to "${target.title}": ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  return current
}

function applyAddNotes(
  state: Workshop,
  rawList: unknown[],
  replyAuthor: string,
  report: ReplyReport,
  now: string,
  usedFallback: { value: boolean },
): Workshop {
  let current = state
  for (const item of rawList) {
    if (!isRecord(item)) {
      report.warnings.push('Skipped a note: each addNotes entry must be a JSON object.')
      continue
    }
    const body = cleanBody(firstText(item.body, item.text, item.note))
    if (!body) {
      report.warnings.push('Skipped a note with no text.')
      continue
    }
    const author = cleanLine(firstText(item.by, item.author, item.madeBy))
    if (!author) usedFallback.value = true
    const explicitId = cleanLine(firstText(item.id))
    if (explicitId && current.notes.some((n) => n.id === explicitId)) {
      report.warnings.push('Skipped a note: a note with that id already exists.')
      continue
    }
    try {
      const buildRef = firstText(item.buildId, item.build)
      const benchRef = firstText(item.roleId, item.bench, item.role)
      const build = buildRef ? resolveBuild(current, buildRef) : undefined
      if (buildRef && !build) throw new PackError(`Build "${buildRef}" was not found.`)
      const bench = !build && benchRef ? resolveBench(current, benchRef) : undefined
      if (!build && !bench) {
        if (benchRef) throw new PackError(`Bench "${benchRef}" was not found.`)
        throw new PackError('A note needs a bench or a build id.')
      }
      const targetRoleId = build ? build.roleId : bench!.id
      const targetBuildId = build ? build.id : null
      if (
        !explicitId &&
        current.notes.some(
          (n) =>
            n.roleId === targetRoleId &&
            n.buildId === targetBuildId &&
            n.author === (author || replyAuthor) &&
            n.body === body,
        )
      ) {
        report.warnings.push(`Skipped a note that is already on ${build ? build.title : `the ${bench!.name} bench`}.`)
        continue
      }
      const result = addNote(
        current,
        {
          roleId: build ? null : bench!.id,
          buildId: targetBuildId,
          author: author || replyAuthor,
          body,
        },
        { now, ...(explicitId && isSafeId(explicitId) ? { id: explicitId } : {}) },
      )
      current = result.workshop
      report.notesAdded.push(body.length > 48 ? `${body.slice(0, 45)}...` : body)
    } catch (error) {
      report.warnings.push(`Skipped a note: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  return current
}

function asList(reply: Rec, key: string, report: ReplyReport): unknown[] {
  const value = reply[key]
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) {
    report.warnings.push(`"${key}" should be a list. Skipped it.`)
    return []
  }
  return value
}

function differs(existing: Workshop['builds'][number], incoming: Workshop['builds'][number]): boolean {
  const keys: (keyof Workshop['builds'][number])[] = [
    'roleId',
    'title',
    'description',
    'spec',
    'material',
    'tools',
    'code',
    'codeName',
    'attachment',
    'builtOn',
    'sources',
  ]
  return keys.some((key) => JSON.stringify(existing[key]) !== JSON.stringify(incoming[key]))
}

function applyFullWorkshop(
  current: Workshop,
  rawIncoming: unknown,
  replyAuthor: string,
  report: ReplyReport,
  now: string,
  usedFallback: { value: boolean },
): Workshop {
  let incoming: Workshop
  try {
    incoming = normalizeWorkshop(rawIncoming)
  } catch (error) {
    throw new PackError(`The pasted workshop data is not valid: ${error instanceof Error ? error.message : String(error)}`)
  }
  let state = current

  // New benches first.
  for (const role of incoming.roles) {
    if (state.roles.some((r) => r.id === role.id)) continue
    if (state.roles.some((r) => r.name.toLowerCase() === role.name.toLowerCase())) {
      report.warnings.push(`Skipped bench "${role.name}": a bench with that name already exists.`)
      continue
    }
    try {
      const result = addRole(state, { name: role.name, line: role.line, author: role.createdBy || replyAuthor }, { now })
      state = result.workshop
      report.rolesAdded.push(result.role.name)
    } catch (error) {
      report.warnings.push(`Skipped bench "${role.name}": ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  // New builds, in passes so a child can wait for its parent.
  const newBuilds = incoming.builds.filter((b) => !state.builds.some((existing) => existing.id === b.id))
  let pending = newBuilds.map((b) => ({ build: b, error: '' }))
  while (pending.length) {
    let progress = false
    const nextPending: typeof pending = []
    for (const item of pending) {
      const b = item.build
      try {
        const raw: Rec = {
          id: b.id,
          roleId: b.roleId,
          title: b.title,
          description: b.description,
          spec: b.spec,
          material: b.material,
          tools: b.tools,
          code: b.code,
          codeName: b.codeName,
          attachment: b.attachment,
          builtOn: b.builtOn,
          sources: b.sources,
          madeBy: b.author,
        }
        const { prepared, usedFallback: fallback } = prepareAddBuild(raw, state, replyAuthor)
        if (fallback) usedFallback.value = true
        const result = addBuild(state, prepared.draft, {
          now,
          ...(prepared.explicitId ? { id: prepared.explicitId } : {}),
        })
        state = result.workshop
        report.buildsAdded.push(result.build.title)
        progress = true
      } catch (error) {
        if (error instanceof MissingRefError) {
          item.error = error.message
          nextPending.push(item)
        } else {
          report.warnings.push(`Skipped build "${b.title}": ${error instanceof Error ? error.message : String(error)}`)
          progress = true
        }
      }
    }
    if (!progress) {
      for (const item of nextPending) {
        report.warnings.push(`Skipped build "${item.build.title}": ${item.error || 'a build or bench it points to is missing.'}`)
      }
      break
    }
    pending = nextPending
  }

  // Fixes to builds that already exist. A full-data fix needs a newer updatedAt stamp.
  for (const incomingBuild of incoming.builds) {
    const existing = state.builds.find((b) => b.id === incomingBuild.id)
    if (!existing || !differs(existing, incomingBuild)) continue
    const newer =
      !!incomingBuild.updatedAt && (!existing.updatedAt || incomingBuild.updatedAt > existing.updatedAt)
    if (!newer) {
      report.warnings.push(
        `Skipped changes to "${existing.title}" in the full data. Use fixBuilds to change an existing build.`,
      )
      continue
    }
    try {
      const patch: BuildPatch = {
        roleId: incomingBuild.roleId,
        title: incomingBuild.title,
        description: incomingBuild.description,
        spec: incomingBuild.spec,
        material: incomingBuild.material,
        tools: incomingBuild.tools,
        code: incomingBuild.code,
        codeName: incomingBuild.codeName,
        attachment: incomingBuild.attachment,
        builtOn: incomingBuild.builtOn,
        sources: incomingBuild.sources,
      }
      const result = updateBuild(
        state,
        existing.id,
        patch,
        { editor: incomingBuild.updatedBy || replyAuthor },
        { now },
      )
      state = result.workshop
      report.buildsFixed.push(result.build.title)
    } catch (error) {
      report.warnings.push(`Skipped fix to "${existing.title}": ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  // New notes only. Log lines from pasted data are ignored and rebuilt by the Workshop.
  for (const note of incoming.notes) {
    if (state.notes.some((n) => n.id === note.id)) continue
    try {
      const build = note.buildId ? state.builds.find((b) => b.id === note.buildId) : undefined
      if (note.buildId && !build) throw new PackError(`Build "${note.buildId}" was not found.`)
      const bench = !build && note.roleId ? state.roles.find((r) => r.id === note.roleId) : undefined
      if (!build && !bench) throw new PackError('The note needs an existing bench or build.')
      const roleId = build ? build.roleId : bench!.id
      if (
        state.notes.some(
          (n) => n.roleId === roleId && n.buildId === note.buildId && n.author === note.author && n.body === note.body,
        )
      ) {
        continue
      }
      const result = addNote(
        state,
        { roleId: build ? null : bench!.id, buildId: note.buildId, author: note.author, body: note.body },
        { now, ...(isSafeId(note.id) ? { id: note.id } : {}) },
      )
      state = result.workshop
      report.notesAdded.push(note.body.length > 48 ? `${note.body.slice(0, 45)}...` : note.body)
    } catch (error) {
      report.warnings.push(`Skipped note "${note.id}": ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  return state
}

/**
 * Read a reply from an AI and apply it to a copy of the workshop. Nothing is
 * saved here. The caller shows the report, then saves with GitHub.
 */
export function previewReply(
  current: Workshop,
  replyText: string,
  ctx?: { now?: string },
): { next: Workshop; report: ReplyReport } {
  const parsed = extractReplyJson(replyText)
  if (!isRecord(parsed)) throw new PackError('The reply must be one JSON object.')
  const now = ctx?.now ?? new Date().toISOString()
  const report = emptyReport()
  const replyAuthor = cleanLine(firstText(parsed.by, parsed.author, parsed.madeBy)) || 'AI reply'
  const usedFallback = { value: false }
  let state = current

  if (Array.isArray(parsed.roles) && Array.isArray(parsed.builds) && 'schema' in parsed) {
    state = applyFullWorkshop(current, parsed, replyAuthor, report, now, usedFallback)
  } else {
    let reply: Rec = parsed
    const hasReplyKeys = ['addRoles', 'addBuilds', 'fixBuilds', 'addNotes'].some((key) => key in reply)
    if (!hasReplyKeys) {
      if (typeof reply.title === 'string' && (reply.roleId || reply.bench || reply.role)) {
        reply = { addBuilds: [reply], by: replyAuthor }
      } else if (typeof reply.name === 'string' && (reply.line || reply.description)) {
        reply = { addRoles: [reply], by: replyAuthor }
      } else if ((reply.body || reply.text) && (reply.buildId || reply.build || reply.bench || reply.roleId || reply.role)) {
        reply = { addNotes: [reply], by: replyAuthor }
      } else {
        throw new PackError(
          'The reply JSON needs addRoles, addBuilds, fixBuilds, or addNotes. Send the reply block from the workshop pack.',
        )
      }
    }
    state = applyAddRoles(state, asList(reply, 'addRoles', report), replyAuthor, report, now, usedFallback)
    state = applyAddBuilds(state, asList(reply, 'addBuilds', report), replyAuthor, report, now, usedFallback)
    state = applyFixBuilds(state, asList(reply, 'fixBuilds', report), replyAuthor, report, now, usedFallback)
    state = applyAddNotes(state, asList(reply, 'addNotes', report), replyAuthor, report, now, usedFallback)
  }

  if (usedFallback.value) {
    report.warnings.unshift('Some items did not say who made them, so they were saved as "AI reply".')
  }
  if (reportCount(report) === 0 && report.warnings.length === 0) {
    report.warnings.push('The reply had no changes to merge.')
  }
  return { next: state, report }
}

export function replySkeleton(): string {
  return `${REPLY_START}\n${JSON.stringify(
    { addRoles: [], addBuilds: [], fixBuilds: [], addNotes: [] },
    null,
    2,
  )}\n${REPLY_END}`
}
