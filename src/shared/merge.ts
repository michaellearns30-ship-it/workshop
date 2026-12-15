import type { Build, Note, Role, Workshop } from './types'
import { normalizeWorkshop } from './model'

function byId<T extends { id: string }>(items: T[]): Map<string, T> {
  return new Map(items.map((item) => [item.id, item]))
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

/**
 * Move one set of local changes onto the newest copy of the workshop.
 *
 * `base` is the copy this browser loaded. `local` is what this browser wants
 * to save. `remote` is what is in GitHub now. Adds, fixes, and deletes made
 * since `base` are replayed on `remote`, so another AI's new builds are kept.
 */
export function rebaseChanges(
  base: Workshop,
  local: Workshop,
  remote: Workshop,
  now = new Date().toISOString(),
): Workshop {
  const out = structuredClone(remote)
  const baseRoles = byId(base.roles)
  const baseBuilds = byId(base.builds)
  const baseNotes = byId(base.notes)
  const baseLogIds = new Set(base.log.map((entry) => entry.id))

  // Benches added on this browser.
  for (const role of local.roles) {
    if (!baseRoles.has(role.id) && !out.roles.some((r) => r.id === role.id)) {
      out.roles.push(structuredClone(role))
    }
  }

  const localBuildIds = new Set(local.builds.map((b) => b.id))
  const deletedBuildIds = new Set(base.builds.filter((b) => !localBuildIds.has(b.id)).map((b) => b.id))
  const localNoteIds = new Set(local.notes.map((n) => n.id))
  const deletedNoteIds = new Set(base.notes.filter((n) => !localNoteIds.has(n.id)).map((n) => n.id))

  // Builds added on this browser.
  for (const build of local.builds) {
    if (!baseBuilds.has(build.id) && !out.builds.some((b) => b.id === build.id)) {
      out.builds.push(structuredClone(build))
    }
  }

  // Builds fixed on this browser. The local fix wins if both sides fixed the same build.
  for (const build of local.builds) {
    const before = baseBuilds.get(build.id)
    if (!before || same(before, build)) continue
    const index = out.builds.findIndex((b) => b.id === build.id)
    if (index >= 0) out.builds[index] = structuredClone(build)
  }

  // Builds removed on this browser, plus any links that pointed at them.
  if (deletedBuildIds.size) {
    out.builds = out.builds.filter((b) => !deletedBuildIds.has(b.id))
    for (const build of out.builds) {
      let touched = false
      if (build.builtOn && deletedBuildIds.has(build.builtOn)) {
        build.builtOn = null
        touched = true
      }
      const before = build.sources.length
      build.sources = build.sources.filter((source) => !deletedBuildIds.has(source.sourceId))
      if (build.sources.length !== before) touched = true
      if (touched) {
        build.updatedAt = now
        build.updatedBy = 'Workshop merge'
      }
    }
    out.notes = out.notes.filter((note) => !note.buildId || !deletedBuildIds.has(note.buildId))
  }

  // Notes added or removed on this browser.
  out.notes = out.notes.filter((note) => !deletedNoteIds.has(note.id))
  for (const note of local.notes) {
    if (!baseNotes.has(note.id) && !out.notes.some((n) => n.id === note.id)) {
      out.notes.push(structuredClone(note))
    }
  }

  // The log is append-only. Keep both sides' new lines, in time order.
  const outLogIds = new Set(out.log.map((entry) => entry.id))
  for (const entry of local.log) {
    if (!baseLogIds.has(entry.id) && !outLogIds.has(entry.id)) {
      out.log.push(structuredClone(entry))
      outLogIds.add(entry.id)
    }
  }
  out.log = out.log
    .map((entry, index) => ({ entry, index }))
    .sort((a, b) => a.entry.at.localeCompare(b.entry.at) || a.index - b.index)
    .map((item) => item.entry)

  out.updatedAt = now
  return normalizeWorkshop(out)
}

// Kept here for callers that want a typed list of the collections a merge can touch.
export type MergeCollection = Role | Build | Note
