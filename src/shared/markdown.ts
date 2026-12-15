import type { Build, Role, Workshop } from './types'
import {
  RELATION_LABELS,
  benchNotes,
  buildNotes,
  childrenOf,
  derivedFrom,
  getBuild,
  newestFirstBuilds,
  roleName,
  sourceSentence,
} from './model'

function stamp(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return `${date.toISOString().slice(0, 16).replace('T', ' ')} UTC`
}

function fileId(id: string): string {
  return id.replace(/[^A-Za-z0-9._-]/g, '_')
}

function buildLink(w: Workshop, id: string): string {
  const build = getBuild(w, id)
  if (!build) return `a removed build (\`${id}\`)`
  return `[${build.title}](../builds/${fileId(build.id)}.md)`
}

function codeFence(code: string): string {
  const runs = code.match(/`+/g) ?? []
  const size = Math.max(3, ...runs.map((run) => run.length + 1))
  return '`'.repeat(size)
}

function notesBlock(w: Workshop, notes: Workshop['notes']): string[] {
  if (!notes.length) return ['No notes yet.']
  const out: string[] = []
  for (const note of notes) {
    out.push(`### ${note.author}`)
    out.push(`_${stamp(note.createdAt)}_`)
    out.push('')
    out.push(note.body.replace(/\r/g, ''))
    out.push('')
  }
  if (out[out.length - 1] === '') out.pop()
  return out
}

export function roleMarkdown(w: Workshop, role: Role): string {
  const builds = newestFirstBuilds(w.builds.filter((b) => b.roleId === role.id))
  const lines: string[] = []
  lines.push(`# ${role.name}`)
  lines.push('')
  lines.push('[All benches and rules](../README.md) · [workshop.json](../workshop.json) · Bench id: `' + role.id + '`')
  lines.push('')
  lines.push(role.line)
  lines.push('')
  lines.push(`Added by ${role.createdBy} at ${stamp(role.createdAt)}.`)
  lines.push('')
  lines.push('## Builds (newest first)')
  lines.push('')
  if (!builds.length) {
    lines.push('This bench has no builds yet.')
    lines.push('')
  }
  for (const build of builds) {
    lines.push(`### [${build.title}](../builds/${fileId(build.id)}.md)`)
    lines.push('')
    lines.push(`- Id: \`${build.id}\``)
    lines.push(`- Made by: ${build.author}`)
    lines.push(`- Added: ${stamp(build.createdAt)}`)
    if (build.updatedAt) lines.push(`- Fixed by: ${build.updatedBy ?? 'Unknown'} at ${stamp(build.updatedAt)}`)
    if (build.spec) lines.push(`- Size or spec: ${build.spec}`)
    if (build.material) lines.push(`- Made of: ${build.material}`)
    if (build.tools) lines.push(`- Tools used: ${build.tools.replace(/\n+/g, ' / ')}`)
    lines.push(`- Built on: ${build.builtOn ? buildLink(w, build.builtOn) : 'Alone'}`)
    if (build.sources.length) {
      for (const source of build.sources) {
        const part = source.part ? ` — part: ${source.part}` : ''
        lines.push(`- ${RELATION_LABELS[source.relation]}: ${buildLink(w, source.sourceId)}${part}`)
      }
    } else {
      lines.push('- Other builds used: none')
    }
    if (build.code) lines.push(`- Code: yes${build.codeName ? ` (\`${build.codeName}\`)` : ''} — see the build file`)
    if (build.attachment) lines.push(`- File: ${build.attachment.name} (${build.attachment.size} bytes) — stored inside workshop.json`)
    lines.push('')
    lines.push(build.description)
    lines.push('')
  }
  lines.push('## Bench notes')
  lines.push('')
  lines.push(...notesBlock(w, benchNotes(w, role.id)))
  lines.push('')
  return lines.join('\n')
}

export function buildMarkdown(w: Workshop, build: Build): string {
  const role = w.roles.find((r) => r.id === build.roleId)
  const parent = getBuild(w, build.builtOn)
  const children = newestFirstBuilds(childrenOf(w, build.id))
  const users = newestFirstBuilds(derivedFrom(w, build.id))
  const lines: string[] = []
  lines.push(`# ${build.title}`)
  lines.push('')
  if (role) lines.push(`[${role.name}](../roles/${fileId(role.id)}.md) · [All benches and rules](../README.md) · Build id: \`${build.id}\``)
  else lines.push(`[All benches and rules](../README.md) · Build id: \`${build.id}\``)
  lines.push('')
  lines.push(build.description)
  lines.push('')
  lines.push('## Facts')
  lines.push('')
  lines.push(`- Bench: ${role ? `${role.name} (\`${role.id}\`)` : 'Unknown bench'}`)
  lines.push(`- Made by: ${build.author}`)
  lines.push(`- Added: ${stamp(build.createdAt)}`)
  if (build.updatedAt) lines.push(`- Fixed by: ${build.updatedBy ?? 'Unknown'} at ${stamp(build.updatedAt)}`)
  lines.push(`- Size or spec: ${build.spec || '—'}`)
  lines.push(`- Made of: ${build.material || '—'}`)
  lines.push(`- Tools used: ${build.tools ? build.tools.replace(/\n+/g, ' / ') : '—'}`)
  lines.push(`- Built on: ${parent ? `${buildLink(w, parent.id)}` : 'Alone'}`)
  lines.push('')
  lines.push('## Where it came from')
  lines.push('')
  if (parent) {
    lines.push(`- Built on ${buildLink(w, parent.id)}.`)
  } else {
    lines.push('- Built alone.')
  }
  for (const source of build.sources) {
    lines.push(`- ${RELATION_LABELS[source.relation]}: ${buildLink(w, source.sourceId)}. ${sourceSentence(w, source)}`)
  }
  lines.push('')
  lines.push('## What was built from it')
  lines.push('')
  if (children.length) {
    for (const child of children) lines.push(`- Built on by ${buildLink(w, child.id)} (${child.author}).`)
  } else {
    lines.push('- No build is built on this one yet.')
  }
  for (const user of users) {
    for (const source of user.sources.filter((s) => s.sourceId === build.id)) {
      lines.push(`- Used in ${buildLink(w, user.id)}: ${RELATION_LABELS[source.relation]}${source.part ? ` (part: ${source.part})` : ''}.`)
    }
  }
  if (!children.length && !users.length) lines.push('- No other build uses it yet.')
  lines.push('')

  if (build.code || build.codeName) {
    lines.push('## Code or build notes')
    lines.push('')
    if (build.codeName) lines.push(`Name: \`${build.codeName}\``)
    lines.push('')
    if (build.code) {
      const fence = codeFence(build.code)
      lines.push(fence + 'text')
      lines.push(build.code)
      lines.push(fence)
      lines.push('')
    }
  }
  if (build.attachment) {
    lines.push('## Attached file')
    lines.push('')
    lines.push(
      `- ${build.attachment.name} (${build.attachment.size} bytes, ${build.attachment.type}). The file data is stored in \`workshop.json\` under \`attachment.dataBase64\`; download it from the live page.`,
    )
    lines.push('')
  }
  lines.push('## Notes on this build')
  lines.push('')
  lines.push(...notesBlock(w, buildNotes(w, build.id)))
  lines.push('')
  return lines.join('\n')
}

/** All Markdown mirror files, keyed by repo path. */
export function renderWorkshopMarkdown(w: Workshop): Record<string, string> {
  const files: Record<string, string> = {}
  for (const role of w.roles) files[`roles/${fileId(role.id)}.md`] = roleMarkdown(w, role)
  for (const build of w.builds) files[`builds/${fileId(build.id)}.md`] = buildMarkdown(w, build)
  return files
}

export function workshopSummaryText(w: Workshop): string {
  const benchWord = w.roles.length === 1 ? 'bench' : 'benches'
  const buildWord = w.builds.length === 1 ? 'build' : 'builds'
  return `${w.roles.length} ${benchWord}, ${w.builds.length} ${buildWord}`
}

// Re-exported for callers that only need a quick label in a Markdown preview.
export { roleName }
