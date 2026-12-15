import type {
  Attachment,
  Build,
  BuildDraft,
  BuildPatch,
  Ctx,
  LogAction,
  LogEntry,
  NewNoteInput,
  NewRoleInput,
  Note,
  Relation,
  ReplyReport,
  Role,
  SourceDraft,
  SourceLink,
  Workshop,
} from './types'

export const MAX_ATTACHMENT_BYTES = 256 * 1024
export const RELATIONS: Relation[] = ['taken-apart', 'moved-bench', 'made-new']
export const RELATION_LABELS: Record<Relation, string> = {
  'taken-apart': 'Took apart from',
  'moved-bench': 'Moved from another bench',
  'made-new': 'Made new from',
}
export const RELATION_HINTS: Record<Relation, string> = {
  'taken-apart': 'Took a part off another build.',
  'moved-bench': 'Moved a part from a build on another bench.',
  'made-new': 'Built something new from one or more builds.',
}
export const TOOLS_RULE =
  'Write down every tool you used to make this build: its name, who made it, and where it came from. If you used code or a part from another build, name that build and its id. Never hide a tool.'
const ACTIONS: LogAction[] = ['open', 'bench', 'build', 'fix', 'remove', 'note', 'merge']

type Rec = Record<string, unknown>

function isRecord(value: unknown): value is Rec {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function isIso(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

export function cleanLine(value: unknown): string {
  return str(value).replace(/\s+/g, ' ').trim()
}

export function cleanBody(value: unknown): string {
  return str(value).replace(/\r\n?/g, '\n').trim()
}

export function cleanCode(value: unknown): string {
  return str(value).replace(/\r\n?/g, '\n').replace(/^\n+|\s+$/g, '')
}

export function slugify(value: string): string {
  const slug = value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
  return slug || 'item'
}

export function isSafeId(value: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(value)
}

function randomPart(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto
  if (c && typeof c.randomUUID === 'function') return c.randomUUID().replace(/-/g, '').slice(0, 8)
  return Math.random().toString(36).slice(2, 10)
}

function newId(prefix: string): string {
  return `${prefix}_${randomPart()}`
}

function nowIso(ctx?: Ctx): string {
  return ctx?.now ?? new Date().toISOString()
}

function uniqueRoleId(roles: Role[], name: string): string {
  const base = slugify(name)
  const taken = new Set(roles.map((r) => r.id))
  if (!taken.has(base)) return base
  let n = 2
  while (taken.has(`${base}-${n}`)) n += 1
  return `${base}-${n}`
}

function uniqueBuildId(builds: Build[], title: string): string {
  const base = `bld_${slugify(title).replace(/-/g, '_').slice(0, 28) || 'build'}`
  const taken = new Set(builds.map((b) => b.id))
  let id = `${base}_${randomPart().slice(0, 6)}`
  while (taken.has(id)) id = `${base}_${randomPart().slice(0, 6)}`
  return id
}

function isRelation(value: unknown): value is Relation {
  return typeof value === 'string' && (RELATIONS as string[]).includes(value)
}

function cleanAttachment(raw: unknown): Attachment | null {
  if (raw === null || raw === undefined) return null
  if (!isRecord(raw)) throw new Error('The file data is not valid.')
  const name = cleanLine(raw.name).slice(0, 120) || 'file'
  const type = cleanLine(raw.type).slice(0, 100) || 'application/octet-stream'
  const dataBase64 = str(raw.dataBase64).replace(/\s+/g, '')
  if (!dataBase64) throw new Error('The file is empty.')
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(dataBase64)) throw new Error('The file data is not valid base64.')
  const size = typeof raw.size === 'number' && Number.isFinite(raw.size) ? Math.max(0, Math.floor(raw.size)) : 0
  if (size > MAX_ATTACHMENT_BYTES || dataBase64.length > Math.ceil((MAX_ATTACHMENT_BYTES * 4) / 3) + 8) {
    throw new Error(`The file is too big. Keep files under ${Math.round(MAX_ATTACHMENT_BYTES / 1024)} KB.`)
  }
  return { name, type, size: Math.min(size, MAX_ATTACHMENT_BYTES), dataBase64 }
}

/** Make sure a loaded file has the expected shape. Throws a plain error when it is not a workshop file. */
export function normalizeWorkshop(raw: unknown): Workshop {
  if (!isRecord(raw)) throw new Error('The workshop file is not a JSON object.')
  if (raw.schema !== 1) throw new Error('The workshop file must use "schema": 1.')
  if (!Array.isArray(raw.roles) || !Array.isArray(raw.builds)) {
    throw new Error('The workshop file needs "roles" and "builds" lists.')
  }
  const now = new Date().toISOString()
  const fallbackTime = isIso(raw.updatedAt) ? raw.updatedAt : now

  const roles: Role[] = raw.roles.map((item, index) => {
    if (!isRecord(item)) throw new Error(`Bench ${index + 1} in the workshop file is not an object.`)
    const id = cleanLine(item.id)
    const name = cleanLine(item.name)
    if (!id || !name) throw new Error(`Bench ${index + 1} needs an "id" and a "name".`)
    return {
      id,
      name,
      line: cleanLine(item.line),
      createdAt: isIso(item.createdAt) ? item.createdAt : fallbackTime,
      createdBy: cleanLine(item.createdBy) || 'Workshop',
    }
  })

  const builds: Build[] = raw.builds.map((item, index) => {
    if (!isRecord(item)) throw new Error(`Build ${index + 1} in the workshop file is not an object.`)
    const id = cleanLine(item.id)
    const title = cleanLine(item.title)
    if (!id || !title) throw new Error(`Build ${index + 1} needs an "id" and a "title".`)
    const sourcesRaw = Array.isArray(item.sources) ? item.sources : []
    const sources: SourceLink[] = []
    for (const source of sourcesRaw) {
      if (!isRecord(source)) continue
      const sourceId = cleanLine(source.sourceId)
      if (!sourceId) continue
      if (!isRelation(source.relation)) {
        throw new Error(`Build "${title}" has an unknown part link "${String(source.relation)}". Use "taken-apart", "moved-bench", or "made-new".`)
      }
      sources.push({ sourceId, relation: source.relation, part: cleanLine(source.part) })
    }
    let attachment: Attachment | null = null
    try {
      attachment = cleanAttachment(item.attachment)
    } catch {
      attachment = null
    }
    return {
      id,
      roleId: cleanLine(item.roleId),
      title,
      description: cleanBody(item.description),
      spec: cleanLine(item.spec),
      material: cleanLine(item.material),
      tools: cleanBody(item.tools),
      code: cleanCode(item.code),
      codeName: cleanLine(item.codeName),
      attachment,
      builtOn: cleanLine(item.builtOn) || null,
      sources,
      author: cleanLine(item.author) || 'Unknown',
      createdAt: isIso(item.createdAt) ? item.createdAt : fallbackTime,
      updatedAt: isIso(item.updatedAt) ? item.updatedAt : null,
      updatedBy: cleanLine(item.updatedBy) || null,
    }
  })

  const notesRaw = Array.isArray(raw.notes) ? raw.notes : []
  const notes: Note[] = notesRaw.map((item, index) => {
    if (!isRecord(item)) throw new Error(`Note ${index + 1} in the workshop file is not an object.`)
    const id = cleanLine(item.id)
    if (!id) throw new Error(`Note ${index + 1} needs an "id".`)
    return {
      id,
      roleId: cleanLine(item.roleId) || null,
      buildId: cleanLine(item.buildId) || null,
      author: cleanLine(item.author) || 'Unknown',
      body: cleanBody(item.body),
      createdAt: isIso(item.createdAt) ? item.createdAt : fallbackTime,
    }
  })

  const logRaw = Array.isArray(raw.log) ? raw.log : []
  const log: LogEntry[] = []
  for (const item of logRaw) {
    if (!isRecord(item)) continue
    const summary = cleanLine(item.summary)
    if (!summary) continue
    const action = (ACTIONS as string[]).includes(str(item.action)) ? (item.action as LogAction) : 'build'
    log.push({
      id: cleanLine(item.id) || newId('log'),
      at: isIso(item.at) ? item.at : fallbackTime,
      actor: cleanLine(item.actor) || 'Unknown',
      action,
      summary,
    })
  }
  log.sort((a, b) => a.at.localeCompare(b.at))

  const workshop: Workshop = {
    schema: 1,
    updatedAt: fallbackTime,
    roles,
    builds,
    notes,
    log,
  }
  assertUniqueIds(workshop)
  return workshop
}

function assertUniqueIds(w: Workshop) {
  const check = <T extends { id: string }>(items: T[], label: string) => {
    const seen = new Set<string>()
    for (const item of items) {
      if (seen.has(item.id)) throw new Error(`The workshop file has two ${label} entries with the id "${item.id}".`)
      seen.add(item.id)
    }
  }
  check(w.roles, 'bench')
  check(w.builds, 'build')
  check(w.notes, 'note')
  check(w.log, 'log')
}

export function getRole(w: Workshop, id: string | null | undefined): Role | undefined {
  return id ? w.roles.find((r) => r.id === id) : undefined
}

export function getBuild(w: Workshop, id: string | null | undefined): Build | undefined {
  return id ? w.builds.find((b) => b.id === id) : undefined
}

export function roleName(w: Workshop, id: string): string {
  return getRole(w, id)?.name ?? 'Unknown bench'
}

export function buildTitle(w: Workshop, id: string): string {
  return getBuild(w, id)?.title ?? 'a removed build'
}

export function newestFirstBuilds(builds: Build[]): Build[] {
  return builds
    .map((build, index) => ({ build, index }))
    .sort((a, b) => b.build.createdAt.localeCompare(a.build.createdAt) || b.index - a.index)
    .map((item) => item.build)
}

export function newestFirstNotes(notes: Note[]): Note[] {
  return notes
    .map((note, index) => ({ note, index }))
    .sort((a, b) => b.note.createdAt.localeCompare(a.note.createdAt) || b.index - a.index)
    .map((item) => item.note)
}

export function childrenOf(w: Workshop, id: string): Build[] {
  return w.builds.filter((b) => b.builtOn === id)
}

export function derivedFrom(w: Workshop, id: string): Build[] {
  return w.builds.filter((b) => b.sources.some((s) => s.sourceId === id))
}

export function benchNotes(w: Workshop, roleId: string): Note[] {
  return w.notes.filter((n) => n.roleId === roleId && !n.buildId)
}

export function buildNotes(w: Workshop, buildId: string): Note[] {
  return w.notes.filter((n) => n.buildId === buildId)
}

export function reusedPartCount(w: Workshop): number {
  return w.builds.reduce((total, b) => total + b.sources.length, 0)
}

/**
 * Split a bench's builds into version chains. Each chain starts with a newest
 * build that has no children on this bench and walks down through "built on"
 * links, so the newest version is always first. A shared parent can appear in
 * more than one chain when a build branches.
 */
export function versionChains(builds: Build[]): Build[][] {
  if (!builds.length) return []
  const byId = new Map(builds.map((b) => [b.id, b]))
  const children = new Map<string, Build[]>()
  for (const b of builds) {
    if (b.builtOn && byId.has(b.builtOn)) {
      const list = children.get(b.builtOn) ?? []
      list.push(b)
      children.set(b.builtOn, list)
    }
  }
  const leaves = newestFirstBuilds(builds.filter((b) => !(children.get(b.id)?.length)))
  const chains: Build[][] = []
  const covered = new Set<string>()

  const walk = (start: Build): Build[] => {
    const chain = [start]
    const seen = new Set([start.id])
    let cur = start
    while (cur.builtOn && byId.has(cur.builtOn) && !seen.has(cur.builtOn)) {
      const parent = byId.get(cur.builtOn)!
      chain.push(parent)
      seen.add(parent.id)
      cur = parent
    }
    return chain
  }

  for (const leaf of leaves) {
    const chain = walk(leaf)
    chains.push(chain)
    for (const b of chain) covered.add(b.id)
  }
  // Any builds left over are in a loop. Show each as its own chain so nothing is hidden.
  for (const b of newestFirstBuilds(builds)) {
    if (covered.has(b.id)) continue
    const chain = walk(b)
    chains.push(chain)
    for (const item of chain) covered.add(item.id)
  }
  return chains
}

/** Build a human sentence for one part link. */
export function sourceSentence(w: Workshop, source: SourceLink): string {
  const from = getBuild(w, source.sourceId)
  const title = from?.title ?? 'a removed build'
  if (source.relation === 'taken-apart') {
    return source.part ? `Took the ${source.part} from ${title}.` : `Took parts from ${title}.`
  }
  if (source.relation === 'moved-bench') {
    const bench = from ? roleName(w, from.roleId) : 'another bench'
    return source.part
      ? `Moved the ${source.part} from ${title} on the ${bench} bench.`
      : `Moved a part from ${title} on the ${bench} bench.`
  }
  return source.part ? `Made new from ${title} (${source.part}).` : `Made new from ${title}.`
}

export function sourceShort(w: Workshop, source: SourceLink): string {
  const from = getBuild(w, source.sourceId)
  const title = from?.title ?? 'a removed build'
  if (source.relation === 'taken-apart') return `Took ${source.part || 'a part'} from ${title}`
  if (source.relation === 'moved-bench') {
    const bench = from ? roleName(w, from.roleId) : 'another bench'
    return `Moved ${source.part || 'a part'} from ${title} (${bench})`
  }
  return `Made new from ${title}${source.part ? ` (${source.part})` : ''}`
}

function builtOnReaches(builds: Build[], startId: string, targetId: string): boolean {
  let cur = builds.find((b) => b.id === startId)
  const seen = new Set<string>()
  while (cur) {
    if (cur.id === targetId) return true
    if (!cur.builtOn || seen.has(cur.id)) return false
    seen.add(cur.id)
    cur = builds.find((b) => b.id === cur!.builtOn)
  }
  return false
}

function validateBuiltOn(builds: Build[], selfId: string | null, parentId: string | null | undefined): string | null {
  const id = cleanLine(parentId)
  if (!id) return null
  if (selfId && id === selfId) throw new Error('A build cannot be built on itself.')
  const parent = builds.find((b) => b.id === id)
  if (!parent) throw new Error('The "Built on" build is not in the workshop. Pick an existing build or choose Alone.')
  if (selfId && builtOnReaches(builds, id, selfId)) {
    throw new Error('That "Built on" choice makes a loop. Pick a build that is not built on this one.')
  }
  return id
}

function cleanSources(builds: Build[], targetRoleId: string, raw: SourceDraft[], selfId: string | null): SourceLink[] {
  const result: SourceLink[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    const sourceId = cleanLine(item.sourceId)
    if (!sourceId) throw new Error('A part row has no source build. Pick a build or remove that row.')
    if (!isRelation(item.relation)) throw new Error('Pick a valid part link type.')
    const source = builds.find((b) => b.id === sourceId)
    if (!source) throw new Error('A part source is no longer in the workshop. Remove that row and try again.')
    if (selfId && sourceId === selfId) throw new Error('A build cannot take a part from itself.')
    if (item.relation === 'moved-bench' && source.roleId === targetRoleId) {
      throw new Error(`"${source.title}" is on the same bench. A part "moved from another bench" must come from a different bench.`)
    }
    const part = cleanLine(item.part)
    if (item.relation !== 'made-new' && !part) {
      throw new Error(`Write what part came from "${source.title}" (for example "frame" or "spring").`)
    }
    const key = `${sourceId}:${item.relation}`
    if (seen.has(key)) throw new Error(`The link to "${source.title}" is listed twice.`)
    seen.add(key)
    result.push({ sourceId, relation: item.relation, part })
  }
  return result
}

function addLog(next: Workshop, actor: string, action: LogAction, summary: string, ctx?: Ctx): LogEntry {
  const entry: LogEntry = {
    id: ctx?.id ? `log_${ctx.id}` : newId('log'),
    at: nowIso(ctx),
    actor,
    action,
    summary: cleanLine(summary),
  }
  next.log.push(entry)
  return entry
}

function addSummary(role: Role, build: Pick<Build, 'title' | 'author' | 'builtOn' | 'sources'>, w: Workshop): string {
  let line = `${build.author} added ${build.title} to ${role.name}`
  if (build.builtOn) line += `, built on ${buildTitle(w, build.builtOn)}`
  if (build.sources.length) {
    line += build.sources.length === 1 ? ', with a part from 1 build' : `, with parts from ${build.sources.length} builds`
  }
  return `${line}.`
}

function joinWords(words: string[]): string {
  if (words.length <= 1) return words[0] ?? ''
  if (words.length === 2) return `${words[0]} and ${words[1]}`
  return `${words.slice(0, -1).join(', ')}, and ${words[words.length - 1]}`
}

export function addRole(
  w: Workshop,
  input: NewRoleInput,
  ctx?: Ctx,
): { workshop: Workshop; role: Role } {
  const name = cleanLine(input.name)
  const line = cleanLine(input.line)
  const author = cleanLine(input.author)
  if (!name) throw new Error('Add a name for the new bench.')
  if (!line) throw new Error('Add one short line about what the bench does.')
  if (!author) throw new Error('Add who is adding this bench.')
  if (name.length > 48) throw new Error('Keep the bench name short (48 letters or less).')
  if (line.length > 200) throw new Error('Keep the bench line short (200 letters or less).')
  if (w.roles.some((r) => r.name.toLowerCase() === name.toLowerCase())) {
    throw new Error(`The ${name} bench already exists.`)
  }
  const now = nowIso(ctx)
  const next = structuredClone(w)
  const role: Role = {
    id: uniqueRoleId(next.roles, name),
    name,
    line,
    createdAt: now,
    createdBy: author,
  }
  next.roles.push(role)
  next.updatedAt = now
  addLog(next, author, 'bench', `${author} added the ${name} bench.`, ctx)
  return { workshop: next, role }
}

export function addBuild(
  w: Workshop,
  draft: BuildDraft,
  ctx?: Ctx,
): { workshop: Workshop; build: Build } {
  const now = nowIso(ctx)
  const next = structuredClone(w)
  const role = next.roles.find((r) => r.id === draft.roleId)
  if (!role) throw new Error('Pick a bench for this build.')
  const title = cleanLine(draft.title)
  if (!title) throw new Error('Add a title for the build.')
  const description = cleanBody(draft.description)
  if (!description) throw new Error('Add a short description in plain words.')
  const author = cleanLine(draft.author)
  if (!author) throw new Error('Add who made it (your name or your AI name).')
  const builtOn = validateBuiltOn(next.builds, null, draft.builtOn)
  const sources = cleanSources(next.builds, role.id, Array.isArray(draft.sources) ? draft.sources : [], null)
  const attachment = cleanAttachment(draft.attachment)

  let id: string
  if (ctx?.id) {
    id = cleanLine(ctx.id)
    if (!isSafeId(id)) throw new Error('A build id can only use letters, numbers, dashes, and underscores (64 characters or less).')
    if (next.builds.some((b) => b.id === id)) throw new Error(`A build with the id "${id}" already exists.`)
  } else {
    id = uniqueBuildId(next.builds, title)
  }

  const build: Build = {
    id,
    roleId: role.id,
    title,
    description,
    spec: cleanLine(draft.spec),
    material: cleanLine(draft.material),
    tools: cleanBody(draft.tools),
    code: cleanCode(draft.code),
    codeName: cleanLine(draft.codeName),
    attachment,
    builtOn,
    sources,
    author,
    createdAt: now,
    updatedAt: null,
    updatedBy: null,
  }
  next.builds.push(build)
  next.updatedAt = now
  addLog(next, author, 'build', addSummary(role, build, next), ctx)
  return { workshop: next, build }
}

function contentOf(build: Build) {
  return {
    roleId: build.roleId,
    title: build.title,
    description: build.description,
    spec: build.spec,
    material: build.material,
    tools: build.tools,
    code: build.code,
    codeName: build.codeName,
    attachment: build.attachment,
    builtOn: build.builtOn,
    sources: build.sources,
  }
}

function contentKey(build: Build): string {
  return JSON.stringify(contentOf(build))
}

export function updateBuild(
  w: Workshop,
  id: string,
  patch: BuildPatch,
  input: { editor: string },
  ctx?: Ctx,
): { workshop: Workshop; build: Build } {
  const editor = cleanLine(input.editor)
  if (!editor) throw new Error('Add who is fixing this build.')
  const now = nowIso(ctx)
  const next = structuredClone(w)
  const index = next.builds.findIndex((b) => b.id === id)
  if (index < 0) throw new Error('That build is no longer in the workshop. Refresh and try again.')
  const current = next.builds[index]

  const roleId = patch.roleId !== undefined ? cleanLine(patch.roleId) : current.roleId
  const role = next.roles.find((r) => r.id === roleId)
  if (!role) throw new Error('Pick a bench for this build.')
  const title = patch.title !== undefined ? cleanLine(patch.title) : current.title
  if (!title) throw new Error('Add a title for the build.')
  const description = patch.description !== undefined ? cleanBody(patch.description) : current.description
  if (!description) throw new Error('Add a short description in plain words.')
  const spec = patch.spec !== undefined ? cleanLine(patch.spec) : current.spec
  const material = patch.material !== undefined ? cleanLine(patch.material) : current.material
  const tools = patch.tools !== undefined ? cleanBody(patch.tools) : current.tools
  const code = patch.code !== undefined ? cleanCode(patch.code) : current.code
  const codeName = patch.codeName !== undefined ? cleanLine(patch.codeName) : current.codeName
  const attachment = patch.attachment !== undefined ? cleanAttachment(patch.attachment) : current.attachment
  const builtOn = patch.builtOn !== undefined ? validateBuiltOn(next.builds, current.id, patch.builtOn) : current.builtOn
  const sources = cleanSources(
    next.builds,
    role.id,
    patch.sources !== undefined ? patch.sources : current.sources,
    current.id,
  )

  const candidate: Build = {
    ...current,
    roleId: role.id,
    title,
    description,
    spec,
    material,
    tools,
    code,
    codeName,
    attachment,
    builtOn,
    sources,
  }
  if (contentKey(candidate) === contentKey(current)) throw new Error('Nothing changed.')

  const changed: string[] = []
  if (title !== current.title) changed.push('title')
  if (description !== current.description) changed.push('description')
  if (spec !== current.spec) changed.push('size or spec')
  if (material !== current.material) changed.push('material')
  if (tools !== current.tools) changed.push('tools used')
  if (code !== current.code || codeName !== current.codeName) changed.push('code')
  if (JSON.stringify(attachment) !== JSON.stringify(current.attachment)) changed.push('file')
  if (role.id !== current.roleId) changed.push('bench')
  if (builtOn !== current.builtOn) changed.push('the built-on link')
  if (JSON.stringify(sources) !== JSON.stringify(current.sources)) changed.push('parts and links')

  candidate.updatedAt = now
  candidate.updatedBy = editor
  next.builds[index] = candidate
  next.updatedAt = now
  addLog(next, editor, 'fix', `${editor} fixed ${title}: changed ${joinWords(changed)}.`, ctx)
  return { workshop: next, build: candidate }
}

export function deleteBuild(
  w: Workshop,
  id: string,
  input: { actor: string },
  ctx?: Ctx,
): { workshop: Workshop; removed: Build; clearedLinks: number } {
  const actor = cleanLine(input.actor)
  if (!actor) throw new Error('Add who is removing this build.')
  const now = nowIso(ctx)
  const next = structuredClone(w)
  const index = next.builds.findIndex((b) => b.id === id)
  if (index < 0) throw new Error('That build is no longer in the workshop. Refresh and try again.')
  const [removed] = next.builds.splice(index, 1)
  const bench = roleName(next, removed.roleId)
  let clearedLinks = 0

  for (const build of next.builds) {
    if (build.builtOn === id) {
      build.builtOn = null
      clearedLinks += 1
    }
    const before = build.sources.length
    build.sources = build.sources.filter((source) => source.sourceId !== id)
    if (build.sources.length !== before) clearedLinks += before - build.sources.length
  }
  next.notes = next.notes.filter((note) => note.buildId !== id)
  next.updatedAt = now
  const tail = clearedLinks ? ` Cleared ${clearedLinks} link${clearedLinks === 1 ? '' : 's'} to it.` : ''
  addLog(next, actor, 'remove', `${actor} removed ${removed.title} from ${bench}.${tail}`, ctx)
  return { workshop: next, removed, clearedLinks }
}

export function addNote(
  w: Workshop,
  input: NewNoteInput,
  ctx?: Ctx,
): { workshop: Workshop; note: Note } {
  const author = cleanLine(input.author)
  const body = cleanBody(input.body)
  if (!author) throw new Error('Add your name or your AI name.')
  if (!body) throw new Error('Write a note first.')
  const now = nowIso(ctx)
  const next = structuredClone(w)
  let roleId: string | null = cleanLine(input.roleId) || null
  let buildId: string | null = cleanLine(input.buildId) || null
  let targetLabel: string

  if (buildId) {
    const build = next.builds.find((b) => b.id === buildId)
    if (!build) throw new Error('That build is no longer in the workshop. Refresh and try again.')
    roleId = build.roleId
    targetLabel = build.title
  } else {
    const role = next.roles.find((r) => r.id === roleId)
    if (!role) throw new Error('Pick a bench or a build for this note.')
    targetLabel = `the ${role.name} bench`
  }

  let id: string
  if (ctx?.id) {
    id = cleanLine(ctx.id)
    if (!isSafeId(id)) throw new Error('A note id can only use letters, numbers, dashes, and underscores.')
    if (next.notes.some((n) => n.id === id)) throw new Error(`A note with the id "${id}" already exists.`)
  } else {
    id = newId('note')
  }
  const note: Note = { id, roleId, buildId, author, body, createdAt: now }
  next.notes.push(note)
  next.updatedAt = now
  addLog(next, author, 'note', `${author} added a note on ${targetLabel}.`, ctx)
  return { workshop: next, note }
}

export function emptyReport(): ReplyReport {
  return { rolesAdded: [], buildsAdded: [], buildsFixed: [], notesAdded: [], warnings: [] }
}

export function reportCount(report: ReplyReport): number {
  return report.rolesAdded.length + report.buildsAdded.length + report.buildsFixed.length + report.notesAdded.length
}
