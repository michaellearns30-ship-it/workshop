export type Relation = 'taken-apart' | 'moved-bench' | 'made-new'

export interface SourceLink {
  sourceId: string
  relation: Relation
  part: string
}

export interface Attachment {
  name: string
  type: string
  size: number
  dataBase64: string
}

export interface Role {
  id: string
  name: string
  line: string
  createdAt: string
  createdBy: string
}

export interface Build {
  id: string
  roleId: string
  title: string
  description: string
  spec: string
  material: string
  tools: string
  code: string
  codeName: string
  attachment: Attachment | null
  builtOn: string | null
  sources: SourceLink[]
  author: string
  createdAt: string
  updatedAt: string | null
  updatedBy: string | null
}

export interface Note {
  id: string
  roleId: string | null
  buildId: string | null
  author: string
  body: string
  createdAt: string
}

export type LogAction = 'open' | 'bench' | 'build' | 'fix' | 'remove' | 'note' | 'merge'

export interface LogEntry {
  id: string
  at: string
  actor: string
  action: LogAction
  summary: string
}

export interface Workshop {
  schema: 1
  updatedAt: string
  roles: Role[]
  builds: Build[]
  notes: Note[]
  log: LogEntry[]
}

export interface SourceDraft {
  sourceId: string
  relation: Relation
  part: string
}

export interface BuildDraft {
  roleId: string
  title: string
  description: string
  spec: string
  material: string
  tools: string
  code: string
  codeName: string
  attachment: Attachment | null
  builtOn: string | null
  sources: SourceDraft[]
  author: string
}

export type BuildPatch = Partial<Omit<BuildDraft, 'author'>>

export interface NewRoleInput {
  name: string
  line: string
  author: string
}

export interface NewNoteInput {
  roleId?: string | null
  buildId?: string | null
  author: string
  body: string
}

export interface Ctx {
  now?: string
  id?: string
}

export interface ReplyReport {
  rolesAdded: string[]
  buildsAdded: string[]
  buildsFixed: string[]
  notesAdded: string[]
  warnings: string[]
}
