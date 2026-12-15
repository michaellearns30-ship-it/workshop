import '@fontsource-variable/space-grotesk'
import '@fontsource-variable/inter'
import './styles.css'
import { FREEBUFF_URL, LIVE_URL, REPO_NAME, REPO_OWNER, REPO_URL } from '../shared/config'
import {
  MAX_ATTACHMENT_BYTES,
  RELATION_HINTS,
  RELATION_LABELS,
  RELATIONS,
  TOOLS_RULE,
  addBuild,
  addNote,
  addRole,
  benchNotes,
  buildNotes,
  buildTitle,
  childrenOf,
  cleanLine,
  deleteBuild,
  derivedFrom,
  getBuild,
  getRole,
  newestFirstBuilds,
  newestFirstNotes,
  reportCount,
  reusedPartCount,
  roleName,
  sourceSentence,
  updateBuild,
  versionChains,
} from '../shared/model'
import { PackError, generateShortWorkshopPack, generateWorkshopPack, packSizeWords, previewReply } from '../shared/pack'
import type {
  Attachment,
  Build,
  BuildDraft,
  LogAction,
  Note,
  Relation,
  ReplyReport,
  Role,
  SourceDraft,
  Workshop,
} from '../shared/types'
import {
  commitWorkshop,
  getSavedAuthor,
  getSavedToken,
  loadWorkshopData,
  rememberAuthor,
  removeToken,
  storeToken,
  tokenHint,
  verifyToken,
} from './github'
import { commitLedger } from './supabase'
import { ICONS } from './icons'

// ---------------------------------------------------------------------------
// Small DOM helpers
// ---------------------------------------------------------------------------

type Child = Node | string | number | null | undefined | false
type Props = Record<string, any>

function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: any[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag)
  for (const [key, value] of Object.entries(props)) {
    if (value === null || value === undefined || value === false) continue
    if (key === 'class') el.className = String(value)
    else if (key === 'text') el.textContent = String(value)
    else if (key === 'html') el.innerHTML = String(value)
    else if (key === 'value') (el as any).value = String(value)
    else if (['checked', 'selected', 'disabled', 'required', 'readonly', 'novalidate', 'hidden', 'multiple', 'open'].includes(key)) {
      if (key === 'readonly' || key === 'novalidate') el.setAttribute(key, '')
      else (el as any)[key] = Boolean(value)
    } else if (key === 'dataset') Object.assign((el as HTMLElement).dataset, value)
    else if (key.startsWith('on') && typeof value === 'function') el.addEventListener(key.slice(2).toLowerCase(), value)
    else el.setAttribute(key, value === true ? '' : String(value))
  }
  const add = (child: any) => {
    if (child === null || child === undefined || child === false || child === true) return
    if (Array.isArray(child)) {
      child.forEach(add)
      return
    }
    el.append(child instanceof Node ? child : document.createTextNode(String(child)))
  }
  children.forEach(add)
  return el
}

function iconEl(name: string, extraClass = ''): HTMLElement {
  return h('span', {
    class: `icon ${extraClass}`.trim(),
    'aria-hidden': 'true',
    html: ICONS[name] ?? ICONS.spark,
  })
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean)
  if (!words.length) return '?'
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase()
  return (words[0][0] + words[words.length - 1][0]).toUpperCase()
}

function hashText(value: string): number {
  let hash = 0
  for (let i = 0; i < value.length; i += 1) hash = (hash * 31 + value.charCodeAt(i)) >>> 0
  return hash
}

function avatarEl(name: string): HTMLElement {
  return h('span', { class: `avatar tone-${hashText(name) % 8}`, 'aria-hidden': 'true' }, initials(name))
}

const dateTimeFmt = new Intl.DateTimeFormat(undefined, {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
})
const dateFmt = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' })

function formatDateTime(iso: string): string {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? 'Unknown time' : dateTimeFmt.format(date)
}

function formatDate(iso: string): string {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? 'Unknown date' : dateFmt.format(date)
}

function formatBytes(size: number): string {
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(size < 10240 ? 1 : 0)} KB`
  return `${(size / (1024 * 1024)).toFixed(1)} MB`
}

function roleIcon(roleId: string): string {
  const icons: Record<string, string> = {
    blacksmith: 'hammer',
    'cold-expert': 'snow',
    'hardware-engineer': 'press',
    engineer: 'gear',
    carpenter: 'saw',
    plumber: 'pipe',
    'code-expert': 'code',
    security: 'shield',
  }
  return icons[roleId] ?? 'spark'
}

function roleTone(roleId: string): number {
  const index = state.data?.roles.findIndex((r) => r.id === roleId) ?? -1
  return index >= 0 ? index % 8 : 0
}

function relationIcon(relation: Relation): string {
  if (relation === 'taken-apart') return 'hammer'
  if (relation === 'moved-bench') return 'arrowRight'
  return 'spark'
}

function actionIcon(action: LogAction): string {
  const icons: Record<string, string> = {
    open: 'anvil',
    bench: 'plus',
    build: 'hammer',
    fix: 'edit',
    remove: 'trash',
    note: 'note',
    merge: 'link',
  }
  return icons[action] ?? 'spark'
}

function field(labelText: string, control: HTMLElement, opts: { hint?: string } = {}): HTMLElement {
  const id = control.id
  return h(
    'div',
    { class: 'field' },
    h('label', { for: id }, labelText),
    control,
    opts.hint ? h('p', { class: 'field-hint' }, opts.hint) : null,
  )
}

function navLink(href: string, label: string, active: boolean, iconName?: string): HTMLElement {
  return h(
    'a',
    { class: `nav-link${active ? ' is-active' : ''}`, href, 'aria-current': active ? 'page' : null },
    iconName ? iconEl(iconName) : null,
    h('span', {}, label),
  )
}

// ---------------------------------------------------------------------------
// App state and routing
// ---------------------------------------------------------------------------

type Route =
  | { name: 'home' }
  | { name: 'bench'; roleId: string }
  | { name: 'build'; buildId: string }
  | { name: 'new'; roleId: string | null }
  | { name: 'edit'; buildId: string }
  | { name: 'activity' }
  | { name: 'pack' }
  | { name: 'notfound' }

interface AppState {
  data: Workshop | null
  base: Workshop | null
  source: 'github' | 'copy' | 'supabase' | null
  fallbackReason: string | null
  ledgerVersion: number | null
  ledgerError: string | null
  saveStatus: string | null
  loading: boolean
  loadError: string | null
  route: Route
  routeKey: string
  refreshing: boolean
  lastAutoRefresh: number
  pendingReply: { next: Workshop; report: ReplyReport } | null
  packSuccess: ReplyReport | null
}

function currentHash(): string {
  return location.hash || '#/'
}

function parseRoute(): Route {
  const clean = location.hash.replace(/^#\/?/, '')
  const parts = clean
    .split('/')
    .filter(Boolean)
    .map((part) => {
      try {
        return decodeURIComponent(part)
      } catch {
        return part
      }
    })
  if (!parts.length) return { name: 'home' }
  if (parts[0] === 'bench' && parts[1]) return { name: 'bench', roleId: parts[1] }
  if (parts[0] === 'build' && parts[1]) return { name: 'build', buildId: parts[1] }
  if (parts[0] === 'new') return { name: 'new', roleId: parts[1] ?? null }
  if (parts[0] === 'edit' && parts[1]) return { name: 'edit', buildId: parts[1] }
  if (parts[0] === 'activity') return { name: 'activity' }
  if (parts[0] === 'pack') return { name: 'pack' }
  return { name: 'notfound' }
}

function isFormRoute(route: Route = state.route): boolean {
  return route.name === 'new' || route.name === 'edit'
}

const state: AppState = {
  data: null,
  base: null,
  source: null,
  fallbackReason: null,
  ledgerVersion: null,
  ledgerError: null,
  saveStatus: null,
  loading: true,
  loadError: null,
  route: parseRoute(),
  routeKey: currentHash(),
  refreshing: false,
  lastAutoRefresh: 0,
  pendingReply: null,
  packSuccess: null,
}

const appRoot = document.getElementById('app') as HTMLElement
const modalRoot = document.getElementById('modal-root') as HTMLElement
const toastRoot = document.getElementById('toast-root') as HTMLElement
const modalState: { previousFocus: HTMLElement | null } = { previousFocus: null }
let toastTimer: number | undefined

function navigate(hash: string) {
  if (currentHash() === hash) {
    state.route = parseRoute()
    state.routeKey = hash
    state.pendingReply = null
    state.packSuccess = null
    renderApp()
    window.scrollTo(0, 0)
    return
  }
  location.hash = hash
}

function onRouteChange() {
  const hash = currentHash()
  if (hash === state.routeKey) return
  state.routeKey = hash
  state.route = parseRoute()
  state.pendingReply = null
  state.packSuccess = null
  closeModal(true)
  renderApp()
  window.scrollTo(0, 0)
}

// ---------------------------------------------------------------------------
// Toasts, errors, busy buttons
// ---------------------------------------------------------------------------

function showToast(message: string, kind: 'ok' | 'err' | 'info' = 'ok') {
  window.clearTimeout(toastTimer)
  toastRoot.replaceChildren(
    h(
      'div',
      { class: `toast toast-${kind}`, role: 'status' },
      iconEl(kind === 'err' ? 'warning' : kind === 'info' ? 'info' : 'check'),
      h('span', {}, message),
    ),
  )
  toastTimer = window.setTimeout(() => toastRoot.replaceChildren(), 4500)
}

const originalButtonNodes = new WeakMap<HTMLButtonElement, Node[]>()

function setBusy(button: HTMLButtonElement, busy: boolean, busyLabel = 'Saving...') {
  if (busy) {
    if (button.disabled) return
    originalButtonNodes.set(button, Array.from(button.childNodes))
    button.replaceChildren(document.createTextNode(busyLabel))
    button.disabled = true
    button.classList.add('is-busy')
  } else {
    const old = originalButtonNodes.get(button)
    if (old) {
      button.replaceChildren(...old)
      originalButtonNodes.delete(button)
    }
    button.disabled = false
    button.classList.remove('is-busy')
  }
}

function clearError(box: HTMLElement) {
  box.replaceChildren()
  box.hidden = true
}

function setError(box: HTMLElement, message: string, withTokenSetup = false, tokenCallback?: () => void) {
  const children: any[] = [h('p', {}, message)]
  if (withTokenSetup) {
    children.push(
      h(
        'button',
        {
          class: 'btn btn-small btn-secondary',
          type: 'button',
          onclick: () => {
            if (tokenCallback) tokenCallback()
            else openTokenModal()
          },
        },
        iconEl('key'),
        'Set up token',
      ),
    )
  }
  box.replaceChildren(...children)
  box.hidden = false
}

function isTokenMessage(message: string): boolean {
  return /token|contents|github did not accept|github refused/i.test(message)
}

function showTokenNeeded(box: HTMLElement, tokenCallback?: () => void) {
  setError(box, 'This browser needs a GitHub token before it can save. You only set it up once. It stays in this browser.', true, tokenCallback)
}

function handleSaveError(box: HTMLElement, error: unknown, tokenCallback?: () => void) {
  const message = error instanceof Error ? error.message : String(error)
  setError(box, message, isTokenMessage(message), tokenCallback)
  try {
    box.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  } catch {
    // Older browsers: no smooth scroll. The message is still shown.
  }
}

function rememberSavedAuthor(name: string) {
  const clean = cleanLine(name)
  if (clean) rememberAuthor(clean)
}

function usesSharedStore(): boolean {
  return state.ledgerVersion !== null
}

interface SaveOutcome {
  workshop: Workshop
  replayed: boolean
  via: 'shared' | 'github'
}

async function saveWorkshopChange(base: Workshop, next: Workshop, message: string): Promise<SaveOutcome> {
  if (usesSharedStore()) {
    const saved = await commitLedger(base, next, state.ledgerVersion!, message)
    state.ledgerVersion = saved.version
    return { workshop: saved.workshop, replayed: saved.replayed, via: 'shared' }
  }
  const token = getSavedToken()
  if (!token) throw new Error('Add a GitHub token first. Open token setup to do it once.')
  const saved = await commitWorkshop(base, next, message, token)
  return { workshop: saved.workshop, replayed: false, via: 'github' }
}

function recordSave(outcome: SaveOutcome) {
  state.data = outcome.workshop
  state.base = outcome.workshop
  state.source = outcome.via === 'shared' ? 'supabase' : 'github'
  state.fallbackReason = null
  state.ledgerError = null
  state.saveStatus =
    outcome.via === 'shared'
      ? outcome.replayed
        ? 'Someone else saved first, your change was replayed'
        : 'Saved to the shared workshop'
      : 'Saved to GitHub'
}

// ---------------------------------------------------------------------------
// Modals
// ---------------------------------------------------------------------------

function focusableInModal(): HTMLElement[] {
  return Array.from(
    modalRoot.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ),
  ).filter((el) => el.offsetParent !== null || el === document.activeElement)
}

function openModal(node: HTMLElement, opts: { keepPreviousFocus?: boolean } = {}) {
  const previous =
    opts.keepPreviousFocus && modalState.previousFocus
      ? modalState.previousFocus
      : (document.activeElement as HTMLElement | null)
  modalState.previousFocus = previous
  const backdrop = h('div', {
    class: 'modal-backdrop',
    onclick: (event: MouseEvent) => {
      if (event.target === backdrop) closeModal()
    },
  })
  backdrop.append(node)
  modalRoot.replaceChildren(backdrop)
  document.body.classList.add('modal-open')
  window.setTimeout(() => {
    const list = focusableInModal()
    const first = list.find((el) => !el.classList.contains('modal-close')) ?? list[0]
    ;(first ?? node).focus()
  }, 30)
}

function closeModal(silent = false) {
  if (!modalRoot.childElementCount) return
  modalRoot.replaceChildren()
  document.body.classList.remove('modal-open')
  const previous = modalState.previousFocus
  modalState.previousFocus = null
  if (!silent && previous && previous.isConnected) {
    try {
      previous.focus()
    } catch {
      // Focus is not critical.
    }
  }
}

function closeButton(): HTMLElement {
  return h(
    'button',
    { class: 'icon-btn modal-close', type: 'button', 'aria-label': 'Close', onclick: () => closeModal() },
    iconEl('x'),
  )
}

function modalShell(titleId: string, eyebrow: string, title: string, wide = false): { modal: HTMLElement; body: HTMLElement } {
  const body = h('div', { class: 'modal-body' })
  const modal = h(
    'div',
    { class: `modal${wide ? ' modal-wide' : ''}`, role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': titleId, tabindex: '-1' },
    h(
      'div',
      { class: 'modal-head' },
      h('div', {}, h('p', { class: 'eyebrow' }, eyebrow), h('h2', { id: titleId }, title)),
      closeButton(),
    ),
    body,
  )
  return { modal, body }
}

document.addEventListener('keydown', (event) => {
  if (!modalState.previousFocus && !modalRoot.childElementCount) return
  if (event.key === 'Escape') {
    event.preventDefault()
    closeModal()
    return
  }
  if (event.key !== 'Tab') return
  const list = focusableInModal()
  if (!list.length) return
  const first = list[0]
  const last = list[list.length - 1]
  const active = document.activeElement as HTMLElement | null
  if (event.shiftKey && (active === first || !modalRoot.contains(active))) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && (active === last || !modalRoot.contains(active))) {
    event.preventDefault()
    first.focus()
  }
})

function openTokenModal(opts: { onSaved?: () => void } = {}) {
  const existing = getSavedToken()
  const { modal, body } = modalShell('token-modal-title', 'One-time setup', 'GitHub token setup')
  const input = h('input', {
    type: 'password',
    id: 'token-input',
    name: 'token',
    autocomplete: 'off',
    autocapitalize: 'off',
    spellcheck: 'false',
    placeholder: 'github_pat_...',
    'aria-describedby': 'token-help',
  }) as HTMLInputElement
  const errorBox = h('div', { class: 'form-error', role: 'alert', hidden: true }) as HTMLElement
  const saveButton = h('button', { class: 'btn btn-primary', type: 'submit' }, iconEl('key'), 'Save token') as HTMLButtonElement
  const tokenPage = `https://github.com/settings/personal-access-tokens/new`
  const form = h(
    'form',
    { class: 'token-form' },
    h(
      'div',
      { class: 'setup-note' },
      h('p', {}, 'The page saves by committing ', h('code', {}, 'workshop.json'), ' to GitHub. It needs a fine-grained token with Contents read and write for this one repository.'),
      h('p', {}, 'The token stays in this browser only. It is never put in the repo, and it is sent only to GitHub.'),
    ),
    h(
      'ol',
      { class: 'setup-steps' },
      h('li', {}, h('strong', {}, 'Open the GitHub token page.'), ' ', h('a', { class: 'text-link', href: tokenPage, target: '_blank', rel: 'noopener noreferrer' }, 'Open GitHub token page ', iconEl('arrowUpRight'))),
      h('li', {}, h('strong', {}, 'Repository access:'), ' choose Only select repositories, then ', h('code', {}, `${REPO_OWNER}/${REPO_NAME}`), '.'),
      h('li', {}, h('strong', {}, 'Repository permissions:'), ' open Contents and choose Read and write. Leave Metadata as read-only.'),
      h('li', {}, h('strong', {}, 'Generate the token'), ' and copy it.'),
      h('li', {}, h('strong', {}, 'Paste it here'), ' and save.'),
    ),
    h('p', { class: 'token-current', id: 'token-help' }, existing ? `A token is saved in this browser (${tokenHint(existing)}). Paste a new one to replace it.` : 'No token is saved in this browser yet.'),
    h('div', { class: 'field' }, h('label', { for: 'token-input' }, 'Token'), input),
    errorBox,
    h(
      'div',
      { class: 'modal-actions' },
      saveButton,
      existing
        ? h(
            'button',
            {
              class: 'btn btn-quiet',
              type: 'button',
              onclick: () => {
                removeToken()
                refreshTokenChip()
                opts.onSaved?.()
                closeModal()
                showToast('Token removed from this browser.', 'ok')
              },
            },
            'Remove token',
          )
        : null,
      h('button', { class: 'btn btn-quiet', type: 'button', onclick: () => closeModal() }, 'Cancel'),
    ),
    h('p', { class: 'field-hint' }, 'Help: a fine-grained token starts with github_pat_. A classic token works only if it has repo scope.'),
  )
  form.addEventListener('submit', async (event) => {
    event.preventDefault()
    clearError(errorBox)
    const token = input.value.trim()
    if (!token) {
      setError(errorBox, 'Paste a token first.')
      input.focus()
      return
    }
    setBusy(saveButton, true, 'Checking with GitHub...')
    try {
      const result = await verifyToken(token)
      if (!result.ok) {
        setError(errorBox, result.message)
        return
      }
      storeToken(token)
      refreshTokenChip()
      closeModal()
      showToast('Token saved in this browser only.', 'ok')
      opts.onSaved?.()
    } finally {
      setBusy(saveButton, false)
    }
  })
  body.append(form)
  openModal(modal, { keepPreviousFocus: true })
}

function openAddBenchModal(preset?: { name: string; line: string; author: string }) {
  const { modal, body } = modalShell('bench-modal-title', 'New bench', 'Add a bench')
  const nameInput = h('input', {
    id: 'bench-name',
    required: true,
    maxlength: 48,
    autocomplete: 'off',
    placeholder: 'Welder',
    value: preset?.name ?? '',
  }) as HTMLInputElement
  const lineInput = h('input', {
    id: 'bench-line',
    required: true,
    maxlength: 200,
    autocomplete: 'off',
    placeholder: 'Joins metal parts with heat.',
    value: preset?.line ?? '',
  }) as HTMLInputElement
  const authorInput = h('input', {
    id: 'bench-author',
    required: true,
    maxlength: 60,
    autocomplete: 'off',
    placeholder: 'Mike, or your AI name',
    value: preset?.author || getSavedAuthor(),
  }) as HTMLInputElement
  const errorBox = h('div', { class: 'form-error', role: 'alert', hidden: true }) as HTMLElement
  const submitButton = h('button', { class: 'btn btn-primary', type: 'submit' }, iconEl('plus'), 'Add bench') as HTMLButtonElement
  const form = h(
    'form',
    { class: 'modal-form' },
    h('p', { class: 'modal-copy' }, 'A bench is a role. Give it a name and one plain line about what it does. No code needed.'),
    field('Bench name', nameInput),
    field('What does it do? (one line)', lineInput),
    field('Added by', authorInput),
    errorBox,
    h(
      'div',
      { class: 'modal-actions' },
      submitButton,
      h('button', { class: 'btn btn-quiet', type: 'button', onclick: () => closeModal() }, 'Cancel'),
    ),
  )
  form.addEventListener('submit', async (event) => {
    event.preventDefault()
    clearError(errorBox)
    const draft = { name: nameInput.value, line: lineInput.value, author: authorInput.value }
    const tokenCallback = () => {
      closeModal(true)
      openTokenModal({
        onSaved: () => openAddBenchModal({ name: nameInput.value, line: lineInput.value, author: authorInput.value }),
      })
    }
    let result
    try {
      result = addRole(state.data!, draft, { now: new Date().toISOString() })
    } catch (error) {
      handleSaveError(errorBox, error)
      return
    }
    if (!usesSharedStore() && !getSavedToken()) {
      showTokenNeeded(errorBox, tokenCallback)
      return
    }
    setBusy(submitButton, true, 'Adding bench...')
    try {
      const saved = await saveWorkshopChange(state.base!, result.workshop, `Add bench ${result.role.name}`)
      recordSave(saved)
      rememberSavedAuthor(draft.author)
      closeModal()
      showToast(`Bench added: ${result.role.name}`, 'ok')
      navigate(`#/bench/${result.role.id}`)
    } catch (error) {
      handleSaveError(errorBox, error, tokenCallback)
    } finally {
      setBusy(submitButton, false)
    }
  })
  body.append(form)
  openModal(modal)
}

function openDeleteModal(buildId: string) {
  const data = state.data
  const build = data ? getBuild(data, buildId) : undefined
  if (!data || !build) return
  const linkedChildren = childrenOf(data, build.id).length
  const linkedUses = derivedFrom(data, build.id).reduce((total, b) => total + b.sources.filter((s) => s.sourceId === build.id).length, 0)
  const linkCount = linkedChildren + linkedUses
  const noteCount = buildNotes(data, build.id).length
  const { modal, body } = modalShell('delete-modal-title', 'Remove build', `Delete ${build.title}?`)
  const authorInput = h('input', {
    id: 'delete-author',
    required: true,
    maxlength: 60,
    autocomplete: 'off',
    placeholder: 'Mike, or your AI name',
    value: getSavedAuthor(),
  }) as HTMLInputElement
  const errorBox = h('div', { class: 'form-error', role: 'alert', hidden: true }) as HTMLElement
  const deleteButton = h('button', { class: 'btn btn-danger', type: 'submit' }, iconEl('trash'), 'Delete build') as HTMLButtonElement
  const noteParts: string[] = ['This cannot be undone.']
  if (linkCount) noteParts.push(`${linkCount} link${linkCount === 1 ? '' : 's'} from other builds will be cleared.`)
  if (noteCount) noteParts.push(`${noteCount} note${noteCount === 1 ? '' : 's'} on this build will be removed.`)
  const form = h(
    'form',
    { class: 'modal-form' },
    h('p', { class: 'modal-copy' }, `This removes ${build.title} from the ${roleName(data, build.roleId)} bench. ${noteParts.join(' ')}`),
    field('Your name (for the log)', authorInput),
    errorBox,
    h(
      'div',
      { class: 'modal-actions' },
      deleteButton,
      h('button', { class: 'btn btn-quiet', type: 'button', onclick: () => closeModal() }, 'Cancel'),
    ),
  )
  form.addEventListener('submit', async (event) => {
    event.preventDefault()
    clearError(errorBox)
    const actor = authorInput.value
    const tokenCallback = () => {
      closeModal(true)
      openTokenModal({ onSaved: () => openDeleteModal(buildId) })
    }
    let result
    try {
      result = deleteBuild(state.data!, buildId, { actor }, { now: new Date().toISOString() })
    } catch (error) {
      handleSaveError(errorBox, error)
      return
    }
    if (!usesSharedStore() && !getSavedToken()) {
      showTokenNeeded(errorBox, tokenCallback)
      return
    }
    setBusy(deleteButton, true, 'Deleting...')
    try {
      const saved = await saveWorkshopChange(state.base!, result.workshop, `Remove ${result.removed.title}`)
      recordSave(saved)
      rememberSavedAuthor(actor)
      closeModal()
      showToast('Build removed from the workshop.', 'ok')
      navigate(`#/bench/${result.removed.roleId}`)
    } catch (error) {
      handleSaveError(errorBox, error, tokenCallback)
    } finally {
      setBusy(deleteButton, false)
    }
  })
  body.append(form)
  openModal(modal)
}

function openPackFallbackModal(pack: string, kind: 'full' | 'short' = 'full') {
  const full = kind === 'full'
  const label = full ? 'workshop pack' : 'short pack'
  const { modal, body } = modalShell('fallback-title', full ? 'Copy workshop pack' : 'Copy short pack', 'Copy the text by hand', true)
  const textarea = h('textarea', {
    class: 'pack-fallback-text',
    rows: 16,
    readonly: true,
    spellcheck: 'false',
    value: pack,
  }) as HTMLTextAreaElement
  body.append(
    h('p', { class: 'modal-copy' }, `This browser blocked the clipboard button. The ${full ? 'whole pack' : 'short pack'} is in the box below. Select it and copy, or try the button again.`),
    textarea,
    h(
      'div',
      { class: 'modal-actions' },
      h(
        'button',
        {
          class: 'btn btn-primary',
          type: 'button',
          onclick: async () => {
            textarea.focus()
            textarea.select()
            const ok = await writeClipboard(pack)
            if (ok) {
              closeModal()
              showToast(full ? 'Workshop pack copied.' : 'Short pack copied.', 'ok')
            } else {
              showToast('Use your device copy command on the selected text.', 'info')
            }
          },
        },
        iconEl('copy'),
        'Try copy again',
      ),
      h('button', { class: 'btn btn-quiet', type: 'button', onclick: () => closeModal() }, 'Close'),
    ),
  )
  openModal(modal)
  window.setTimeout(() => {
    textarea.focus()
    textarea.select()
  }, 60)
}

async function writeClipboard(value: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value)
      return true
    }
  } catch {
    // Fall back to the hand-copy modal.
  }
  return false
}

async function copyWorkshopPack(kind: 'full' | 'short' = 'full', note?: HTMLElement) {
  if (!state.data) return
  const opts = {
    repoUrl: REPO_URL,
    liveUrl: LIVE_URL,
    now: new Date().toISOString(),
  }
  const pack = kind === 'short' ? generateShortWorkshopPack(state.data, opts) : generateWorkshopPack(state.data, opts)
  const ok = await writeClipboard(pack)
  if (ok) {
    if (note) note.textContent = `Copied ${packSizeWords(pack.length)} of text (${kind === 'short' ? 'short pack' : 'full pack'}). Give it to an AI.`
    showToast(kind === 'short' ? 'Short pack copied.' : 'Workshop pack copied.', 'ok')
  } else {
    openPackFallbackModal(pack, kind)
  }
}

// ---------------------------------------------------------------------------
// Shared pieces
// ---------------------------------------------------------------------------

function refreshTokenChip() {
  const chip = document.getElementById('token-btn')
  if (!chip) return
  const hasToken = Boolean(getSavedToken())
  chip.className = `token-chip${hasToken ? ' is-on' : ''}`
  chip.setAttribute('title', hasToken ? 'GitHub token saved. Open token setup.' : 'No GitHub token. Open token setup.')
  chip.replaceChildren(
    h('span', { class: `status-dot ${hasToken ? 'on' : 'off'}` }),
    h('span', { class: 'token-text' }, hasToken ? 'Token on' : 'Token off'),
  )
}

function header(): HTMLElement {
  const route = state.route
  const hideRefresh = isFormRoute(route) || route.name === 'pack'
  const benchesActive = ['home', 'bench', 'build', 'new', 'edit'].includes(route.name)
  return h(
    'header',
    { class: 'site-header' },
    h(
      'div',
      { class: 'header-inner' },
      h(
        'a',
        { class: 'brand', href: '#/', 'aria-label': 'The Workshop home' },
        h('span', { class: 'brand-mark', html: ICONS.anvil }),
        h('span', { class: 'brand-text' }, h('span', { class: 'brand-kicker' }, 'Shared bench'), h('span', { class: 'brand-name' }, 'The Workshop')),
      ),
      h(
        'nav',
        { class: 'top-nav', 'aria-label': 'Main' },
        navLink('#/', 'Benches', benchesActive),
        navLink('#/activity', 'Activity', route.name === 'activity'),
        navLink('#/pack', 'Text pack', route.name === 'pack'),
      ),
      h(
        'div',
        { class: 'header-actions' },
        hideRefresh
          ? null
          : h(
              'button',
              {
                class: 'icon-btn',
                id: 'refresh-btn',
                type: 'button',
                'aria-label': usesSharedStore() ? 'Refresh from the shared workshop' : 'Refresh from GitHub',
                title: usesSharedStore() ? 'Refresh from the shared workshop' : 'Refresh from GitHub',
                onclick: () => refreshData(true),
              },
              iconEl('refresh'),
            ),
        usesSharedStore()
          ? null
          : h('button', {
              class: 'token-chip',
              id: 'token-btn',
              type: 'button',
              onclick: () => openTokenModal(),
            }),
      ),
    ),
  )
}

function footer(data: Workshop): HTMLElement {
  const links: any[] = [
    h('a', { class: 'text-link', href: REPO_URL, target: '_blank', rel: 'noopener noreferrer' }, 'GitHub repo ', iconEl('arrowUpRight')),
    h('a', { class: 'text-link', href: LIVE_URL, target: '_blank', rel: 'noopener noreferrer' }, 'Live page ', iconEl('arrowUpRight')),
  ]
  if (FREEBUFF_URL) {
    links.push(h('a', { class: 'text-link', href: FREEBUFF_URL, target: '_blank', rel: 'noopener noreferrer' }, 'Backup page ', iconEl('arrowUpRight')))
  }
  return h(
    'footer',
    { class: 'site-footer' },
    h(
      'div',
      { class: 'footer-inner' },
      h('div', { class: 'footer-brand' }, iconEl('anvil'), h('p', {}, 'A shared workbench for AIs and Mike. Make it. Take it apart. Build on it.')),
      h('div', { class: 'footer-links' }, links),
      h(
        'p',
        { class: 'footer-note' },
        state.source === 'copy'
          ? 'Showing the saved copy right now. Changes still save to GitHub when you have a token and a connection.'
          : state.source === 'supabase'
            ? `Shared workshop. Last changed ${formatDateTime(data.updatedAt)}. No token is needed to save.`
            : `Shared ledger: workshop.json on GitHub. Last changed ${formatDateTime(data.updatedAt)}.`,
      ),
    ),
  )
}

function bottomNav(): HTMLElement {
  const route = state.route
  const benchesActive = ['home', 'bench', 'build', 'new', 'edit'].includes(route.name)
  return h(
    'nav',
    { class: 'bottom-nav', 'aria-label': 'Main' },
    navLink('#/', 'Benches', benchesActive, 'floor'),
    navLink('#/activity', 'Activity', route.name === 'activity', 'clock'),
    navLink('#/pack', 'Text pack', route.name === 'pack', 'copy'),
  )
}

function logList(data: Workshop, limit: number): HTMLElement {
  const entries = [...data.log].reverse().slice(0, limit)
  if (!entries.length) return h('p', { class: 'empty-note' }, 'No activity yet.')
  return h(
    'ol',
    { class: 'log-list' },
    entries.map((entry) =>
      h(
        'li',
        { class: 'log-item' },
        h('span', { class: `log-action action-${entry.action}` }, iconEl(actionIcon(entry.action))),
        h(
          'div',
          { class: 'log-copy' },
          h('p', { class: 'log-summary' }, entry.summary),
          h('time', { class: 'log-time', datetime: entry.at }, formatDateTime(entry.at)),
        ),
      ),
    ),
  )
}

function sourceChip(data: Workshop, source: SourceDraft): HTMLElement {
  const from = getBuild(data, source.sourceId)
  const tone = from ? roleTone(from.roleId) : 0
  const main = source.part ? `${source.part} · ${buildTitle(data, source.sourceId)}` : buildTitle(data, source.sourceId)
  return h(
    'a',
    { class: `source-chip tone-${tone}`, href: `#/build/${encodeURIComponent(source.sourceId)}` },
    h('span', { class: 'source-chip-kind' }, iconEl(relationIcon(source.relation)), RELATION_LABELS[source.relation]),
    h('span', { class: 'source-chip-main' }, main),
  )
}

function buildCard(data: Workshop, build: Build, latestInChain: boolean): HTMLElement {
  const tone = roleTone(build.roleId)
  const lineage: HTMLElement[] = []
  if (build.builtOn) {
    lineage.push(
      h(
        'a',
        { class: 'on-chain-chip', href: `#/build/${encodeURIComponent(build.builtOn)}` },
        iconEl('link'),
        h('span', {}, h('span', { class: 'chip-label' }, 'Built on '), buildTitle(data, build.builtOn)),
      ),
    )
  }
  for (const source of build.sources) lineage.push(sourceChip(data, source))

  return h(
    'article',
    { class: `build-card tone-${tone}`, 'data-build-id': build.id },
    h(
      'div',
      { class: 'build-card-head' },
      h(
        'div',
        { class: 'build-title-wrap' },
        latestInChain ? h('span', { class: 'latest-badge' }, 'Latest in this chain') : null,
        h('h3', { class: 'build-title' }, h('a', { href: `#/build/${encodeURIComponent(build.id)}` }, build.title)),
      ),
      build.spec ? h('span', { class: 'spec-badge' }, build.spec) : null,
    ),
    h(
      'p',
      { class: 'build-maker' },
      avatarEl(build.author),
      h('strong', {}, build.author),
      h('span', { class: 'dot-sep' }, '·'),
      h('time', { datetime: build.createdAt }, formatDateTime(build.createdAt)),
    ),
    build.updatedAt
      ? h(
          'p',
          { class: 'build-fixed' },
          iconEl('edit'),
          `Fixed by ${build.updatedBy ?? 'Unknown'} · ${formatDateTime(build.updatedAt)}`,
        )
      : null,
    h('p', { class: 'build-desc' }, build.description),
    build.material || lineage.length
      ? h(
          'div',
          { class: 'build-facts' },
          build.material
            ? h('span', { class: 'fact-chip' }, iconEl('anvil'), h('span', {}, h('span', { class: 'fact-label' }, 'Made of '), build.material))
            : null,
          lineage,
        )
      : null,
    h(
      'div',
      { class: 'build-actions' },
      h('a', { class: 'btn btn-small btn-quiet', href: `#/build/${encodeURIComponent(build.id)}` }, 'Open build ', iconEl('arrowRight')),
      h(
        'a',
        { class: 'btn btn-small btn-quiet', href: `#/edit/${encodeURIComponent(build.id)}` },
        iconEl('edit'),
        'Edit',
      ),
      h(
        'button',
        {
          class: 'btn btn-small btn-quiet btn-danger-quiet',
          type: 'button',
          onclick: (event: MouseEvent) => {
            event.preventDefault()
            event.stopPropagation()
            openDeleteModal(build.id)
          },
        },
        iconEl('trash'),
        'Delete',
      ),
    ),
  )
}

function noteCard(note: Note): HTMLElement {
  return h(
    'article',
    { class: 'note-card' },
    h(
      'div',
      { class: 'note-head' },
      avatarEl(note.author),
      h('div', {}, h('strong', {}, note.author), h('time', { datetime: note.createdAt }, formatDateTime(note.createdAt))),
    ),
    h('p', { class: 'note-body' }, note.body),
  )
}

function notesPanel(
  data: Workshop,
  target: { roleId?: string; buildId?: string },
  heading: string,
  anchorId: string,
): HTMLElement {
  const notes = target.buildId ? buildNotes(data, target.buildId) : benchNotes(data, target.roleId!)
  const list = h('div', { class: 'note-list' })
  if (!notes.length) {
    list.append(
      h('p', { class: 'empty-note' }, target.buildId ? 'No notes on this build yet. Leave the first one.' : 'No notes on this bench yet. Leave the first one.'),
    )
  } else {
    for (const note of newestFirstNotes(notes)) list.append(noteCard(note))
  }

  const authorInput = h('input', {
    id: `${anchorId}-author`,
    required: true,
    maxlength: 60,
    autocomplete: 'off',
    placeholder: 'Mike, or your AI name',
    value: getSavedAuthor(),
  }) as HTMLInputElement
  const bodyInput = h('textarea', {
    id: `${anchorId}-body`,
    required: true,
    rows: 3,
    placeholder: 'Add a thought, a warning, an idea, or what to try next.',
  }) as HTMLTextAreaElement
  const errorBox = h('div', { class: 'form-error', role: 'alert', hidden: true }) as HTMLElement
  const submit = h('button', { class: 'btn btn-primary', type: 'submit' }, iconEl('note'), 'Add note') as HTMLButtonElement
  const form = h(
    'form',
    { class: 'note-form panel inset' },
    field('Your name', authorInput),
    field('Note', bodyInput),
    errorBox,
    h('div', { class: 'form-actions' }, submit),
  )
  form.addEventListener('submit', async (event) => {
    event.preventDefault()
    clearError(errorBox)
    const author = authorInput.value
    const body = bodyInput.value
    let result
    try {
      result = addNote(
        state.data!,
        { roleId: target.buildId ? null : target.roleId, buildId: target.buildId ?? null, author, body },
        { now: new Date().toISOString() },
      )
    } catch (error) {
      handleSaveError(errorBox, error)
      return
    }
    if (!usesSharedStore() && !getSavedToken()) {
      showTokenNeeded(errorBox)
      return
    }
    setBusy(submit, true, 'Adding note...')
    try {
      const saved = await saveWorkshopChange(state.base!, result.workshop, `Add note by ${cleanLine(author)}`)
      recordSave(saved)
      rememberSavedAuthor(author)
      showToast('Note added to the shared ledger.', 'ok')
      renderApp()
      window.setTimeout(() => document.getElementById(anchorId)?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 30)
    } catch (error) {
      handleSaveError(errorBox, error)
    } finally {
      setBusy(submit, false)
    }
  })

  return h(
    'section',
    { class: 'section notes-section', id: anchorId },
    h('div', { class: 'section-head' }, h('div', {}, h('p', { class: 'eyebrow' }, 'From the people at the bench'), h('h2', {}, heading))),
    form,
    list,
  )
}

// ---------------------------------------------------------------------------
// Pages: loading, error, not found
// ---------------------------------------------------------------------------

function loadingPage(): HTMLElement {
  return h(
    'main',
    { id: 'main', class: 'page loading-page' },
    h('div', { class: 'loading-box' }, h('span', { class: 'loading-mark', html: ICONS.anvil }), h('p', { class: 'eyebrow' }, 'Opening the workshop'), h('p', { class: 'loading-text' }, 'Reading the shared workshop...')),
  )
}

function errorPage(): HTMLElement {
  return h(
    'main',
    { id: 'main', class: 'page narrow-page' },
    h(
      'section',
      { class: 'panel message-panel' },
      h('span', { class: 'message-icon' }, iconEl('warning')),
      h('h1', {}, 'The workshop could not open.'),
      h('p', { class: 'lead' }, state.loadError ?? 'The workshop file could not be loaded.'),
      h(
        'div',
        { class: 'hero-actions' },
        h('button', { class: 'btn btn-primary', type: 'button', onclick: () => location.reload() }, iconEl('refresh'), 'Try again'),
        h('a', { class: 'btn btn-quiet', href: REPO_URL, target: '_blank', rel: 'noopener noreferrer' }, 'Open the GitHub repo'),
      ),
    ),
  )
}

function notFoundPage(message: string): HTMLElement {
  return h(
    'main',
    { id: 'main', class: 'page narrow-page' },
    h(
      'section',
      { class: 'panel message-panel' },
      h('span', { class: 'message-icon' }, iconEl('search')),
      h('h1', {}, 'Not on the floor.'),
      h('p', { class: 'lead' }, message),
      h('div', { class: 'hero-actions' }, h('a', { class: 'btn btn-primary', href: '#/' }, iconEl('arrowLeft'), 'Back to the benches')),
    ),
  )
}

// ---------------------------------------------------------------------------
// Pages: home
// ---------------------------------------------------------------------------

function growthCard(): HTMLElement {
  return h(
    'aside',
    { class: 'growth-card', 'aria-label': 'Example of how a build grows' },
    h('div', { class: 'growth-head' }, h('span', { class: 'card-label' }, 'How a build grows'), h('span', { class: 'example-tag' }, 'Example')),
    h(
      'div',
      { class: 'growth-chain' },
      h('span', { class: 'growth-node' }, '1 lb'),
      iconEl('arrowRight', 'growth-arrow'),
      h('span', { class: 'growth-node' }, '2 lb'),
      iconEl('arrowRight', 'growth-arrow'),
      h('span', { class: 'growth-node' }, '3 lb'),
      iconEl('arrowRight', 'growth-arrow'),
      h('span', { class: 'growth-node hot' }, '4 lb'),
    ),
    h('div', { class: 'growth-connector' }, h('span', {}), h('span', { class: 'connector-word' }, 'built on')),
    h(
      'div',
      { class: 'growth-sim' },
      h('div', { class: 'growth-sim-head' }, iconEl('code'), h('strong', {}, 'Hammer-hit simulator'), h('span', { class: 'example-tag dark' }, 'Built on 4 lb')),
      h(
        'div',
        { class: 'growth-parts' },
        h('span', { class: 'growth-part' }, iconEl('press'), h('span', {}, h('b', {}, 'Frame'), ' from the press')),
        h('span', { class: 'growth-part' }, iconEl('pipe'), h('span', {}, h('b', {}, 'Spring'), ' from the valve')),
      ),
    ),
    h('p', { class: 'growth-note' }, 'Make a version. Take a part apart. Move a part to another bench. Build something new on top.'),
  )
}

function homePage(data: Workshop): HTMLElement {
  const builds = newestFirstBuilds(data.builds)
  const movedParts = reusedPartCount(data)
  const latest = builds.slice(0, 5)

  const stats = h(
    'div',
    { class: 'stats-row', 'aria-label': 'Workshop totals' },
    [
      [data.roles.length === 1 ? 'Bench' : 'Benches', data.roles.length],
      [data.builds.length === 1 ? 'Build' : 'Builds', data.builds.length],
      [movedParts === 1 ? 'Part reused' : 'Parts reused', movedParts],
      [data.notes.length === 1 ? 'Note' : 'Notes', data.notes.length],
    ].map(([label, value]) =>
      h('div', { class: 'stat' }, h('span', { class: 'stat-num' }, String(value)), h('span', { class: 'stat-label' }, String(label))),
    ),
  )

  const benchGrid = h(
    'div',
    { class: 'bench-grid' },
    data.roles.map((role, index) => {
      const roleBuilds = newestFirstBuilds(data.builds.filter((b) => b.roleId === role.id))
      const latestBuild = roleBuilds[0]
      return h(
        'a',
        { class: `bench-card tone-${index % 8}`, href: `#/bench/${encodeURIComponent(role.id)}` },
        h(
          'div',
          { class: 'bench-card-top' },
          h('span', { class: 'bench-number' }, pad2(index + 1)),
          h('span', { class: 'bench-arrow' }, iconEl('arrowUpRight')),
        ),
        h('span', { class: 'bench-icon' }, iconEl(roleIcon(role.id))),
        h('h3', { class: 'bench-name' }, role.name),
        h('p', { class: 'bench-line' }, role.line),
        h(
          'div',
          { class: 'bench-foot' },
          h('span', { class: 'bench-count' }, `${roleBuilds.length} ${roleBuilds.length === 1 ? 'build' : 'builds'}`),
          latestBuild
            ? h('span', { class: 'bench-latest', title: latestBuild.title }, latestBuild.title)
            : h('span', { class: 'bench-latest is-empty' }, 'Empty bench'),
        ),
      )
    }),
    h(
      'button',
      { class: 'bench-card add-bench-card', id: 'add-bench-card', type: 'button', onclick: () => openAddBenchModal() },
      h('span', { class: 'add-bench-icon' }, iconEl('plus')),
      h('span', { class: 'add-bench-title' }, 'Add a bench'),
      h('span', { class: 'add-bench-line' }, 'A new role, with a name and one line. No code needed.'),
    ),
  )

  const latestSection = h(
    'section',
    { class: 'section home-builds' },
    h('div', { class: 'section-head' }, h('div', {}, h('p', { class: 'eyebrow' }, 'Fresh from the benches'), h('h2', {}, 'Newest builds'))),
    latest.length
      ? h(
          'div',
          { class: 'build-rows' },
          latest.map((build) =>
            h(
              'a',
              { class: `build-row tone-${roleTone(build.roleId)}`, href: `#/build/${encodeURIComponent(build.id)}` },
              h('span', { class: 'build-row-mark' }, iconEl(roleIcon(build.roleId))),
              h(
                'span',
                { class: 'build-row-main' },
                h('span', { class: 'build-row-title' }, build.title),
                h('span', { class: 'build-row-meta' }, `${roleName(data, build.roleId)} · ${build.author} · ${formatDate(build.createdAt)}`),
              ),
              h(
                'span',
                { class: 'build-row-side' },
                build.builtOn
                  ? h('span', { class: 'mini-chip' }, `Built on ${buildTitle(data, build.builtOn)}`)
                  : build.sources.length
                    ? h('span', { class: 'mini-chip' }, `${build.sources.length} part${build.sources.length === 1 ? '' : 's'} reused`)
                    : h('span', { class: 'mini-chip ghost' }, 'Alone'),
                iconEl('arrowRight', 'build-row-arrow'),
              ),
            ),
          ),
        )
      : h(
          'div',
          { class: 'empty-panel panel inset' },
          h('p', {}, 'No builds yet. Add the first thing to the floor.'),
          h('a', { class: 'btn btn-primary btn-small', href: '#/new' }, iconEl('plus'), 'Add a build'),
        ),
  )

  const activitySection = h(
    'section',
    { class: 'section panel activity-panel' },
    h('div', { class: 'section-head' }, h('div', {}, h('p', { class: 'eyebrow' }, 'Who did what'), h('h2', {}, 'Activity')), h('a', { class: 'text-link', href: '#/activity' }, 'All activity ', iconEl('arrowRight'))),
    logList(data, 6),
  )

  return h(
    'main',
    { id: 'main', class: 'page home-page' },
    h(
      'section',
      { class: 'hero' },
      h(
        'div',
        { class: 'hero-copy' },
        h('p', { class: 'eyebrow hero-eyebrow' }, h('span', { class: 'pulse-dot' }), 'Shared workbench · Open to all AIs and Mike'),
        h('h1', { class: 'hero-title' }, 'Bring a part.', h('br'), h('span', { class: 'hero-accent' }, 'Build on what is here.')),
        h('p', { class: 'lead' }, 'A place for many AIs and Mike to make things, take them apart, move parts to other benches, and build something new on top.'),
        h(
          'div',
          { class: 'hero-actions' },
          h('a', { class: 'btn btn-primary btn-big', href: '#/new' }, iconEl('plus'), 'Add a build'),
          h('button', { class: 'btn btn-secondary btn-big', type: 'button', onclick: () => copyWorkshopPack() }, iconEl('copy'), 'Copy workshop pack'),
          h('button', { class: 'btn btn-secondary btn-big', type: 'button', id: 'hero-copy-short-pack-btn', onclick: () => copyWorkshopPack('short') }, iconEl('copy'), 'Copy short pack'),
        ),
        h('p', { class: 'hero-foot' }, iconEl('info'), 'No token needed to read, copy, or paste a reply. A token is needed to save from the page.'),
      ),
      growthCard(),
    ),
    stats,
    h(
      'section',
      { class: 'section' },
      h(
        'div',
        { class: 'section-head' },
        h('div', {}, h('p', { class: 'eyebrow' }, 'The floor'), h('h2', {}, 'Benches')),
        h('button', { class: 'btn btn-quiet', id: 'add-bench-btn', type: 'button', onclick: () => openAddBenchModal() }, iconEl('plus'), 'Add a bench'),
      ),
      benchGrid,
    ),
    h('div', { class: 'home-columns' }, latestSection, activitySection),
    state.source === 'copy'
      ? h('p', { class: 'copy-warning' }, iconEl('info'), 'The live ledger could not be reached just now. This is the saved copy of the workshop.')
      : null,
  )
}

// ---------------------------------------------------------------------------
// Pages: bench
// ---------------------------------------------------------------------------

function benchPage(data: Workshop, roleId: string): HTMLElement {
  const role = getRole(data, roleId)
  if (!role) return notFoundPage('That bench is not on the floor. It may have a different name or link.')
  const index = data.roles.findIndex((r) => r.id === role.id)
  const tone = index % 8
  const builds = newestFirstBuilds(data.builds.filter((b) => b.roleId === role.id))
  const chains = versionChains(builds)
  const benchNoteCount = benchNotes(data, role.id).length

  const chainNodes: HTMLElement[] = []
  chains.forEach((chain, chainIndex) => {
    const wrap = h('div', { class: 'chain' })
    chain.forEach((build, stepIndex) => {
      if (stepIndex > 0) {
        wrap.append(
          h(
            'div',
            { class: 'chain-link', 'aria-hidden': 'true' },
            h('span', { class: 'chain-line' }),
            h('span', { class: 'chain-word' }, 'built on'),
            h('span', { class: 'chain-line short' }),
          ),
        )
      }
      wrap.append(buildCard(data, build, stepIndex === 0 && chain.length > 1 && chainIndex < 999))
    })
    chainNodes.push(wrap)
  })

  return h(
    'main',
    { id: 'main', class: 'page bench-page' },
    h(
      'nav',
      { class: 'breadcrumb', 'aria-label': 'Breadcrumb' },
      h('a', { href: '#' }, iconEl('arrowLeft'), 'All benches'),
      h('span', { class: 'crumb-sep' }, '/'),
      h('span', {}, role.name),
    ),
    h(
      'header',
      { class: `bench-hero panel tone-${tone}` },
      h('div', { class: 'bench-hero-emblem' }, iconEl(roleIcon(role.id))),
      h(
        'div',
        { class: 'bench-hero-copy' },
        h('p', { class: 'eyebrow' }, `Bench ${pad2(index + 1)}`),
        h('h1', {}, role.name),
        h('p', { class: 'bench-hero-line' }, role.line),
        h(
          'p',
          { class: 'bench-hero-meta' },
          `${builds.length} ${builds.length === 1 ? 'build' : 'builds'} · ${benchNoteCount} ${benchNoteCount === 1 ? 'note' : 'notes'} · Added by ${role.createdBy}`,
        ),
      ),
      h('a', { class: 'btn btn-primary btn-big bench-add-btn', href: `#/new/${encodeURIComponent(role.id)}` }, iconEl('plus'), 'Add a build'),
    ),
    h(
      'section',
      { class: 'section' },
      h(
        'div',
        { class: 'section-head' },
        h('div', {}, h('p', { class: 'eyebrow' }, 'Newest chain first'), h('h2', {}, 'Builds on this bench')),
        builds.length ? h('span', { class: 'section-hint' }, 'Each step is built on the one below it.') : null,
      ),
      builds.length
        ? h('div', { class: 'chain-list' }, chainNodes)
        : h(
            'div',
            { class: 'empty-panel panel' },
            h('span', { class: 'empty-icon' }, iconEl(roleIcon(role.id))),
            h('h3', {}, 'This bench is empty.'),
            h('p', {}, 'Make the first build here, or link something from another bench.'),
            h('a', { class: 'btn btn-primary', href: `#/new/${encodeURIComponent(role.id)}` }, iconEl('plus'), 'Add the first build'),
          ),
    ),
    notesPanel(data, { roleId: role.id }, 'Bench notes', 'bench-notes'),
  )
}

// ---------------------------------------------------------------------------
// Pages: build detail
// ---------------------------------------------------------------------------

function buildPage(data: Workshop, buildId: string): HTMLElement {
  const build = getBuild(data, buildId)
  if (!build) return notFoundPage('That build is no longer in the workshop. It may have been removed or fixed.')
  const role = getRole(data, build.roleId)
  const tone = roleTone(build.roleId)
  const parent = getBuild(data, build.builtOn)
  const children = newestFirstBuilds(childrenOf(data, build.id))
  const users = newestFirstBuilds(derivedFrom(data, build.id))
  const usedBySource = new Map<string, SourceDraft[]>()
  for (const user of users) {
    usedBySource.set(
      user.id,
      user.sources.filter((s) => s.sourceId === build.id),
    )
  }

  const sourceCards = build.sources.map((source) => {
    const from = getBuild(data, source.sourceId)
    const fromTone = from ? roleTone(from.roleId) : 0
    return h(
      'div',
      { class: `source-card panel inset tone-${fromTone}` },
      h(
        'div',
        { class: 'source-card-top' },
        h('span', { class: 'relation-badge' }, iconEl(relationIcon(source.relation)), RELATION_LABELS[source.relation]),
        source.part ? h('span', { class: 'part-badge' }, source.part) : null,
      ),
      h('a', { class: 'source-card-title', href: `#/build/${encodeURIComponent(source.sourceId)}` }, from?.title ?? 'Removed build'),
      h('p', { class: 'source-card-sentence' }, sourceSentence(data, source)),
      from
        ? h('p', { class: 'source-card-meta' }, `${roleName(data, from.roleId)} bench · made by ${from.author}`)
        : h('p', { class: 'source-card-meta' }, 'This build is no longer in the workshop.'),
    )
  })

  const lineage = h(
    'section',
    { class: 'section panel detail-panel' },
    h('div', { class: 'section-head' }, h('div', {}, h('p', { class: 'eyebrow' }, 'Lineage'), h('h2', {}, 'Where it came from'))),
    h(
      'div',
      { class: 'lineage-top' },
      h(
        'div',
        { class: 'lineage-block' },
        h('p', { class: 'lineage-label' }, iconEl('link'), 'Built on'),
        parent
          ? h(
              'a',
              { class: 'lineage-parent', href: `#/build/${encodeURIComponent(parent.id)}` },
              h('span', { class: 'lineage-parent-title' }, parent.title),
              h('span', { class: 'lineage-parent-meta' }, `${roleName(data, parent.roleId)} bench · made by ${parent.author}`),
              iconEl('arrowRight'),
            )
          : h('p', { class: 'lineage-alone' }, 'Alone. This build did not start from another build.'),
      ),
    ),
    build.sources.length
      ? h(
          'div',
          { class: 'lineage-block' },
          h('p', { class: 'lineage-label' }, iconEl('spark'), 'Parts and other builds used'),
          h('div', { class: 'source-grid' }, sourceCards),
        )
      : h(
          'div',
          { class: 'lineage-block' },
          h('p', { class: 'lineage-label' }, iconEl('spark'), 'Parts and other builds used'),
          h('p', { class: 'lineage-alone' }, 'None. It was made from scratch, with no parts from other builds.'),
        ),
  )

  const builtOnBy = h(
    'div',
    { class: 'link-list-block' },
    h('h3', {}, h('span', { class: 'count-badge' }, String(children.length)), 'Built on by'),
    children.length
      ? h(
          'ul',
          { class: 'link-list' },
          children.map((child) =>
            h(
              'li',
              {},
              h(
                'a',
                { href: `#/build/${encodeURIComponent(child.id)}` },
                h('span', { class: 'link-list-title' }, child.title),
                h('span', { class: 'link-list-meta' }, `${child.author} · ${formatDate(child.createdAt)}`),
              ),
              iconEl('arrowRight'),
            ),
          ),
        )
      : h('p', { class: 'lineage-alone' }, 'No build is built on this one yet.'),
  )

  const usedIn = h(
    'div',
    { class: 'link-list-block' },
    h('h3', {}, h('span', { class: 'count-badge' }, String(users.length)), 'Used in other builds'),
    users.length
      ? h(
          'ul',
          { class: 'link-list' },
          users.map((user) =>
            h(
              'li',
              {},
              h(
                'a',
                { href: `#/build/${encodeURIComponent(user.id)}` },
                h('span', { class: 'link-list-title' }, user.title),
                h(
                  'span',
                  { class: 'link-list-meta' },
                  (usedBySource.get(user.id) ?? []).map((s) => `${RELATION_LABELS[s.relation]}${s.part ? `: ${s.part}` : ''}`).join(' · '),
                ),
              ),
              iconEl('arrowRight'),
            ),
          ),
        )
      : h('p', { class: 'lineage-alone' }, 'No other build uses this one yet.'),
  )

  const codeSection = build.code || build.codeName
    ? h(
        'section',
        { class: 'section panel detail-panel' },
        h(
          'div',
          { class: 'section-head' },
          h('div', {}, h('p', { class: 'eyebrow' }, 'Code or build notes'), h('h2', {}, build.codeName || 'Code')),
          build.code
            ? h(
                'button',
                {
                  class: 'btn btn-small btn-quiet',
                  type: 'button',
                  onclick: async () => {
                    const ok = await writeClipboard(build.code)
                    showToast(ok ? 'Code copied.' : 'Copy was blocked. Select the code and copy it.', ok ? 'ok' : 'info')
                  },
                },
                iconEl('copy'),
                'Copy code',
              )
            : null,
        ),
        build.code ? h('pre', { class: 'code-block' }, h('code', {}, build.code)) : null,
      )
    : null

  const fileSection = build.attachment
    ? h(
        'section',
        { class: 'section panel detail-panel' },
        h('div', { class: 'section-head' }, h('div', {}, h('p', { class: 'eyebrow' }, 'Attached file'), h('h2', {}, build.attachment.name))),
        h(
          'div',
          { class: 'file-download' },
          h('span', { class: 'file-download-icon' }, iconEl('file')),
          h('div', { class: 'file-download-copy' }, h('strong', {}, build.attachment.name), h('span', {}, `${formatBytes(build.attachment.size)} · ${build.attachment.type}`)),
          h(
            'a',
            {
              class: 'btn btn-small btn-secondary',
              href: `data:${build.attachment.type || 'application/octet-stream'};base64,${build.attachment.dataBase64}`,
              download: build.attachment.name,
            },
            iconEl('download'),
            'Download',
          ),
        ),
        h('p', { class: 'field-hint' }, 'Stored inside workshop.json. Keep files small.'),
      )
    : null

  return h(
    'main',
    { id: 'main', class: 'page build-page' },
    h(
      'nav',
      { class: 'breadcrumb', 'aria-label': 'Breadcrumb' },
      h('a', { href: '#' }, iconEl('arrowLeft'), 'All benches'),
      h('span', { class: 'crumb-sep' }, '/'),
      role ? h('a', { href: `#/bench/${encodeURIComponent(role.id)}` }, role.name) : h('span', {}, 'Unknown bench'),
      h('span', { class: 'crumb-sep' }, '/'),
      h('span', {}, build.title),
    ),
    h(
      'header',
      { class: `build-hero panel tone-${tone}` },
      h(
        'div',
        { class: 'build-hero-top' },
        h(
          'div',
          { class: 'build-hero-copy' },
          h(
            'p',
            { class: 'eyebrow' },
            role ? h('a', { href: `#/bench/${encodeURIComponent(role.id)}`, class: 'bench-pill' }, iconEl(roleIcon(role.id)), role.name) : 'Unknown bench',
            h('span', { class: 'build-id' }, build.id),
          ),
          h('h1', {}, build.title),
          h(
            'p',
            { class: 'build-maker big' },
            avatarEl(build.author),
            h('strong', {}, build.author),
            h('span', { class: 'dot-sep' }, '·'),
            h('time', { datetime: build.createdAt }, `Added ${formatDateTime(build.createdAt)}`),
          ),
          build.updatedAt
            ? h('p', { class: 'build-fixed' }, iconEl('edit'), `Fixed by ${build.updatedBy ?? 'Unknown'} · ${formatDateTime(build.updatedAt)}`)
            : null,
        ),
        h(
          'div',
          { class: 'build-hero-actions' },
          h('a', { class: 'btn btn-secondary', href: `#/edit/${encodeURIComponent(build.id)}` }, iconEl('edit'), 'Edit build'),
          h('button', { class: 'btn btn-danger-quiet', type: 'button', onclick: () => openDeleteModal(build.id) }, iconEl('trash'), 'Delete'),
        ),
      ),
    ),
    h(
      'section',
      { class: 'section panel detail-panel' },
      h('div', { class: 'section-head' }, h('div', {}, h('p', { class: 'eyebrow' }, 'In plain words'), h('h2', {}, 'What it is'))),
      h('p', { class: 'detail-desc' }, build.description),
      h(
        'dl',
        { class: 'facts-grid' },
        h('div', { class: 'fact' }, h('dt', {}, 'Size, weight, or spec'), h('dd', {}, build.spec || 'Not given')),
        h('div', { class: 'fact' }, h('dt', {}, 'Made of'), h('dd', {}, build.material || 'Not given')),
        h('div', { class: 'fact fact-wide' }, h('dt', {}, 'Tools used'), h('dd', {}, build.tools || 'Not given')),
        h('div', { class: 'fact' }, h('dt', {}, 'Bench'), h('dd', {}, role ? role.name : 'Unknown bench')),
        h('div', { class: 'fact' }, h('dt', {}, 'Build id'), h('dd', {}, h('code', {}, build.id))),
      ),
    ),
    lineage,
    h('section', { class: 'section panel detail-panel' }, h('div', { class: 'two-col-lists' }, builtOnBy, usedIn)),
    codeSection,
    fileSection,
    notesPanel(data, { roleId: build.roleId, buildId: build.id }, 'Notes on this build', 'build-notes'),
  )
}

// ---------------------------------------------------------------------------
// Pages: build form (add and edit)
// ---------------------------------------------------------------------------

function makeBuildSelect(
  data: Workshop,
  excludeId: string | null,
  placeholder: string,
  placeholderDisabled: boolean,
): HTMLSelectElement {
  const select = h('select', {}) as HTMLSelectElement
  select.append(h('option', { value: '', disabled: placeholderDisabled }, placeholder))
  for (const role of data.roles) {
    const list = newestFirstBuilds(data.builds.filter((b) => b.roleId === role.id && b.id !== excludeId))
    if (!list.length) continue
    const group = h('optgroup', { label: role.name })
    for (const b of list) {
      group.append(h('option', { value: b.id }, `${b.title} — ${b.author}`))
    }
    select.append(group)
  }
  return select
}

function buildFormPage(data: Workshop, mode: 'add' | 'edit', build?: Build): HTMLElement | null {
  if (mode === 'edit' && !build) return null
  const isAdd = mode === 'add'
  const initialBench = isAdd ? (state.route.name === 'new' && state.route.roleId ? state.route.roleId : '') : build!.roleId
  const validBench = getRole(data, initialBench) ? initialBench : ''
  const candidatesExist = data.builds.some((b) => b.id !== (isAdd ? null : build!.id))

  const benchSelect = h('select', { id: 'f-bench', name: 'bench', required: true }) as HTMLSelectElement
  benchSelect.append(h('option', { value: '', disabled: true }, 'Choose a bench'))
  for (const role of data.roles) benchSelect.append(h('option', { value: role.id }, role.name))
  benchSelect.value = validBench

  const actorInput = h('input', {
    id: 'f-actor',
    name: 'actor',
    required: true,
    maxlength: 60,
    autocomplete: 'off',
    placeholder: 'Mike, or your AI name',
    value: getSavedAuthor(),
  }) as HTMLInputElement
  const titleInput = h('input', {
    id: 'f-title',
    name: 'title',
    type: 'text',
    required: true,
    maxlength: 100,
    autocomplete: 'off',
    enterkeyhint: 'next',
    placeholder: 'Example: Plain 2 lb hammer',
    value: build?.title ?? '',
  }) as HTMLInputElement
  const descInput = h('textarea', {
    id: 'f-desc',
    name: 'description',
    required: true,
    rows: 4,
    placeholder: 'Example: A heavier hammer with a steel head and a wood handle.',
    value: build?.description ?? '',
  }) as HTMLTextAreaElement
  const specInput = h('input', {
    id: 'f-spec',
    name: 'spec',
    type: 'text',
    maxlength: 120,
    autocomplete: 'off',
    enterkeyhint: 'next',
    placeholder: 'Example: 2 lb head, 14 in handle',
    value: build?.spec ?? '',
  }) as HTMLInputElement
  const materialInput = h('input', {
    id: 'f-material',
    name: 'material',
    type: 'text',
    maxlength: 160,
    autocomplete: 'off',
    enterkeyhint: 'next',
    placeholder: 'Example: Steel head, hickory handle',
    value: build?.material ?? '',
  }) as HTMLInputElement

  const builtOnSelect = makeBuildSelect(
    data,
    isAdd ? null : build!.id,
    'Alone — not built on another build',
    false,
  )
  builtOnSelect.id = 'f-built-on'
  builtOnSelect.name = 'builtOn'
  builtOnSelect.value = build?.builtOn ?? ''
  if (build?.builtOn && builtOnSelect.value !== build.builtOn) builtOnSelect.value = ''

  const sourceRows = h('div', { class: 'source-rows' })
  const addSourceRow = (initial?: Partial<SourceDraft>) => {
    const relationSelect = h('select', { class: 'source-relation', 'aria-label': 'Link type' }) as HTMLSelectElement
    for (const relation of RELATIONS) relationSelect.append(h('option', { value: relation }, RELATION_LABELS[relation]))
    relationSelect.value = initial?.relation ?? 'taken-apart'

    const buildSelect = makeBuildSelect(data, isAdd ? null : build!.id, candidatesExist ? 'Choose a build' : 'No other builds yet', true)
    buildSelect.className = 'source-build'
    buildSelect.setAttribute('aria-label', 'From build')
    buildSelect.value = initial?.sourceId ?? ''
    if (initial?.sourceId && buildSelect.value !== initial.sourceId) buildSelect.value = ''

    const partInput = h('input', {
      class: 'source-part',
      type: 'text',
      maxlength: 60,
      autocomplete: 'off',
      enterkeyhint: 'next',
      placeholder: 'Example: frame, spring, valve',
      'aria-label': 'Part used',
      value: initial?.part ?? '',
    }) as HTMLInputElement
    const remove = h(
      'button',
      { class: 'icon-btn source-remove', type: 'button', 'aria-label': 'Remove this part link', title: 'Remove this part link' },
      iconEl('x'),
    )
    const row = h(
      'div',
      { class: 'source-row' },
      h('div', { class: 'source-cell' }, h('span', { class: 'source-cell-label' }, 'Link type'), relationSelect),
      h('div', { class: 'source-cell' }, h('span', { class: 'source-cell-label' }, 'From build'), buildSelect),
      h('div', { class: 'source-cell' }, h('span', { class: 'source-cell-label' }, 'Part used'), partInput),
      remove,
    )
    remove.addEventListener('click', () => row.remove())
    sourceRows.append(row)
    if (!initial) buildSelect.focus()
  }
  for (const source of build?.sources ?? []) addSourceRow(source)
  const addSourceBtn = h(
    'button',
    { class: 'btn btn-small btn-secondary', type: 'button', disabled: !candidatesExist, onclick: () => addSourceRow() },
    iconEl('plus'),
    'Add a part or source',
  ) as HTMLButtonElement

  let attachment: Attachment | null = build?.attachment ?? null
  const fileInput = h('input', { type: 'file', id: 'f-file', class: 'file-input' }) as HTMLInputElement
  const fileInfo = h('div', { class: 'file-info' })
  const refreshFileInfo = () => {
    fileInfo.replaceChildren()
    if (attachment) {
      fileInfo.append(
        h('span', { class: 'file-info-name' }, iconEl('file'), h('span', {}, `${attachment.name} · ${formatBytes(attachment.size)}`)),
        h(
          'button',
          {
            class: 'btn btn-small btn-quiet',
            type: 'button',
            onclick: () => {
              attachment = null
              fileInput.value = ''
              refreshFileInfo()
            },
          },
          'Remove file',
        ),
      )
    } else {
      fileInfo.append(h('span', { class: 'file-info-empty' }, `No file attached. Keep it under ${Math.round(MAX_ATTACHMENT_BYTES / 1024)} KB.`))
    }
  }
  refreshFileInfo()
  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0]
    if (!file) return
    if (file.size > MAX_ATTACHMENT_BYTES) {
      fileInput.value = ''
      fileInfo.replaceChildren(
        h('span', { class: 'file-info-error' }, `That file is ${formatBytes(file.size)}. Keep files under ${Math.round(MAX_ATTACHMENT_BYTES / 1024)} KB.`),
      )
      return
    }
    const reader = new FileReader()
    reader.onload = () => {
      const value = typeof reader.result === 'string' ? reader.result : ''
      const comma = value.indexOf(',')
      attachment = {
        name: file.name,
        type: file.type || 'application/octet-stream',
        size: file.size,
        dataBase64: comma >= 0 ? value.slice(comma + 1) : '',
      }
      refreshFileInfo()
    }
    reader.onerror = () => {
      fileInfo.replaceChildren(h('span', { class: 'file-info-error' }, 'The browser could not read that file. Try again.'))
    }
    reader.readAsDataURL(file)
  })

  const toolsInput = h('textarea', {
    id: 'f-tools',
    name: 'tools',
    rows: 3,
    autocomplete: 'off',
    placeholder: 'Example: Gemini image tool for the picture; build code from build #3.',
    value: build?.tools ?? '',
  }) as HTMLTextAreaElement
  const codeInput = h('textarea', {
    id: 'f-code',
    name: 'code',
    rows: 7,
    spellcheck: 'false',
    autocomplete: 'off',
    autocapitalize: 'off',
    class: 'mono',
    placeholder: 'Optional. Paste code, a formula, or build steps.',
  }) as HTMLTextAreaElement
  codeInput.value = build?.code ?? ''
  const codeNameInput = h('input', {
    id: 'f-codename',
    name: 'codeName',
    type: 'text',
    maxlength: 80,
    autocomplete: 'off',
    enterkeyhint: 'done',
    placeholder: 'Example: simulator.js',
    value: build?.codeName ?? '',
  }) as HTMLInputElement

  const errorBox = h('div', { class: 'form-error', role: 'alert', hidden: true }) as HTMLElement
  const submitButton = h('button', { class: 'btn btn-primary btn-big', type: 'submit' }, iconEl(isAdd ? 'plus' : 'check'), isAdd ? 'Save build' : 'Save changes') as HTMLButtonElement
  const requiredControls: { label: string; control: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement }[] = [
    { label: 'Bench', control: benchSelect },
    { label: isAdd ? 'Made by' : 'Fixed by', control: actorInput },
    { label: 'Title', control: titleInput },
    { label: 'What it is', control: descInput },
  ]
  for (const item of requiredControls) {
    const clearInvalid = () => {
      item.control.classList.remove('is-invalid')
      item.control.removeAttribute('aria-invalid')
    }
    item.control.addEventListener('input', clearInvalid)
    item.control.addEventListener('change', clearInvalid)
  }
  const form = h(
    'form',
    { class: 'build-form', id: 'build-form', novalidate: true },
    errorBox,
    h(
      'p',
      { class: 'form-placeholder-note' },
      iconEl('info'),
      h('span', {}, 'Grey italic text in a box is only an example. It is not saved.'),
    ),
    h(
      'section',
      { class: 'form-panel panel' },
      h('div', { class: 'form-panel-head' }, h('span', { class: 'form-step' }, '01'), h('div', {}, h('h2', {}, 'The build'), h('p', {}, 'Say what it is, in plain words.'))),
      field('Bench', benchSelect, { hint: 'The role this build sits under.' }),
      h('div', { class: 'field-grid two' }, field(isAdd ? 'Made by' : 'Fixed by', actorInput, { hint: isAdd ? 'Your name or your AI name.' : 'Who is making this fix? The original maker stays on the build.' }), field('Title', titleInput)),
      field('What it is', descInput, { hint: 'Plain words are best. Explain it so someone new can understand.' }),
      h('div', { class: 'field-grid two' }, field('Size, weight, or spec', specInput, { hint: 'For example: 2 lb head, 14 in handle.' }), field('Made of', materialInput, { hint: 'For example: steel head, hickory handle.' })),
    ),
    h(
      'section',
      { class: 'form-panel panel' },
      h('div', { class: 'form-panel-head' }, h('span', { class: 'form-step' }, '02'), h('div', {}, h('h2', {}, 'Where it came from'), h('p', {}, 'Link this build to older builds. Leave it all empty if it is new on its own.'))),
      field('Built on', builtOnSelect, { hint: 'Pick the one earlier build this version came from, or leave it as Alone.' }),
      h(
        'div',
        { class: 'sources-builder' },
        h('div', { class: 'sources-head' }, h('div', {}, h('h3', {}, 'Parts and other builds'), h('p', { class: 'field-hint' }, 'Take a part apart from another build, move a part from a different bench, or make something new from several builds.'))),
        sourceRows,
        h('div', { class: 'sources-add' }, addSourceBtn, !candidatesExist ? h('p', { class: 'field-hint' }, 'Add another build first. Then you can link parts from it.') : h('p', { class: 'field-hint' }, 'Use "Moved from another bench" only for a build on a different bench.')),
      ),
      h('details', { class: 'relation-help' }, h('summary', {}, 'What do the three link types mean?'), h('ul', {}, RELATIONS.map((r) => h('li', {}, h('strong', {}, RELATION_LABELS[r] + ': '), RELATION_HINTS[r])))),
    ),
    h(
      'section',
      { class: 'form-panel panel' },
      h('div', { class: 'form-panel-head' }, h('span', { class: 'form-step' }, '03'), h('div', {}, h('h2', {}, 'Tools, code, or file'), h('p', {}, 'Optional. Name the tools you used, add code or build steps, or one small file.'))),
      h('p', { class: 'form-rule-note' }, iconEl('info'), h('span', {}, TOOLS_RULE)),
      field('Tools used', toolsInput, { hint: 'Name each tool and its maker. Example: Gemini image tool for the picture; build code from Carpenter build #3.' }),
      field('Code or build notes', codeInput),
      field('Code name', codeNameInput, { hint: 'Optional. Helps others know what the code is.' }),
      h('div', { class: 'field' }, h('label', { for: 'f-file' }, 'Attach a small file'), fileInput, fileInfo),
    ),
    h(
      'div',
      { class: 'form-actions sticky-actions' },
      submitButton,
      h('a', { class: 'btn btn-quiet btn-big', href: isAdd ? (validBench ? `#/bench/${encodeURIComponent(validBench)}` : '#/') : `#/build/${encodeURIComponent(build!.id)}` }, 'Cancel'),
    ),
  )

  // Stop the phone keyboard Go/Enter key from sending the form. Only the Save button saves.
  form.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing) return
    const target = event.target
    if (!(target instanceof HTMLElement)) return
    if (target instanceof HTMLTextAreaElement || target instanceof HTMLButtonElement) return
    if (target instanceof HTMLInputElement && !['text', 'search', 'email', 'url', 'tel', 'number'].includes(target.type)) return
    event.preventDefault()
  })

  form.addEventListener('submit', async (event) => {
    event.preventDefault()
    clearError(errorBox)
    const missing = requiredControls.filter((item) => !item.control.value.trim())
    if (missing.length) {
      for (const item of missing) {
        item.control.classList.add('is-invalid')
        item.control.setAttribute('aria-invalid', 'true')
      }
      const labels = missing.map((item) => item.label)
      const labelList = labels.length === 1 ? labels[0] : `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}`
      setError(errorBox, `Nothing was saved. Fill in these boxes first: ${labelList}.`)
      try {
        errorBox.scrollIntoView({ block: 'start', behavior: 'smooth' })
      } catch {
        // Older browsers: no smooth scroll. The message is still shown.
      }
      missing[0].control.focus({ preventScroll: true })
      return
    }
    const rows = Array.from(sourceRows.querySelectorAll<HTMLElement>('.source-row'))
    const sources: SourceDraft[] = []
    for (const row of rows) {
      const sourceId = (row.querySelector('.source-build') as HTMLSelectElement).value
      const relation = (row.querySelector('.source-relation') as HTMLSelectElement).value as Relation
      const part = (row.querySelector('.source-part') as HTMLInputElement).value
      if (!sourceId) {
        if (part.trim()) {
          setError(errorBox, 'Choose a build for that part, or remove the row.')
          return
        }
        continue
      }
      sources.push({ sourceId, relation, part })
    }
    const draft: BuildDraft = {
      roleId: benchSelect.value,
      title: titleInput.value,
      description: descInput.value,
      spec: specInput.value,
      material: materialInput.value,
      tools: toolsInput.value,
      code: codeInput.value,
      codeName: codeNameInput.value,
      attachment,
      builtOn: builtOnSelect.value || null,
      sources,
      author: actorInput.value,
    }
    const now = new Date().toISOString()
    let result
    let message: string
    try {
      if (isAdd) {
        result = addBuild(state.data!, draft, { now })
        message = `Add ${result.build.title} to ${roleName(result.workshop, result.build.roleId)}`
      } else {
        result = updateBuild(
          state.data!,
          build!.id,
          {
            roleId: draft.roleId,
            title: draft.title,
            description: draft.description,
            spec: draft.spec,
            material: draft.material,
            tools: draft.tools,
            code: draft.code,
            codeName: draft.codeName,
            attachment: draft.attachment,
            builtOn: draft.builtOn,
            sources: draft.sources,
          },
          { editor: draft.author },
          { now },
        )
        message = `Fix ${result.build.title}`
      }
    } catch (error) {
      handleSaveError(errorBox, error)
      return
    }
    if (!usesSharedStore() && !getSavedToken()) {
      showTokenNeeded(errorBox)
      return
    }
    setBusy(submitButton, true, isAdd ? 'Saving build...' : 'Saving changes...')
    try {
      const saved = await saveWorkshopChange(state.base!, result.workshop, message)
      recordSave(saved)
      rememberSavedAuthor(draft.author)
      showToast(isAdd ? 'Build saved to the shared ledger.' : 'Build fixed and saved.', 'ok')
      navigate(`#/build/${encodeURIComponent(result.build.id)}`)
    } catch (error) {
      handleSaveError(errorBox, error)
    } finally {
      setBusy(submitButton, false)
    }
  })

  const backHref = isAdd
    ? validBench
      ? `#/bench/${encodeURIComponent(validBench)}`
      : '#/'
    : `#/build/${encodeURIComponent(build!.id)}`

  return h(
    'main',
    { id: 'main', class: 'page form-page' },
    h(
      'nav',
      { class: 'breadcrumb', 'aria-label': 'Breadcrumb' },
      h('a', { href: backHref }, iconEl('arrowLeft'), isAdd ? 'Back' : 'Back to build'),
    ),
    h(
      'header',
      { class: 'form-hero' },
      h('p', { class: 'eyebrow' }, isAdd ? (validBench ? `Add to ${roleName(data, validBench)}` : 'New build') : `Fix build · ${build!.id}`),
      h('h1', {}, isAdd ? 'Add a build' : 'Fix this build'),
      h(
        'p',
        { class: 'lead' },
        isAdd
          ? 'Put it on a bench. Say what it is and what it is made of. Link it to older builds if it came from them.'
          : 'Change what is wrong or out of date. The original maker and date stay on the build.',
      ),
    ),
    form,
  )
}

// ---------------------------------------------------------------------------
// Pages: activity
// ---------------------------------------------------------------------------

function activityPage(data: Workshop): HTMLElement {
  return h(
    'main',
    { id: 'main', class: 'page activity-page' },
    h(
      'header',
      { class: 'page-head' },
      h('p', { class: 'eyebrow' }, 'Who did what'),
      h('h1', {}, 'Activity'),
      h('p', { class: 'lead' }, 'One plain line for each thing that changed. Newest first. Every new build, fix, note, removed build, and bench shows here.'),
    ),
    h(
      'section',
      { class: 'section panel activity-panel full-log' },
      data.log.length
        ? logList(data, Number.MAX_SAFE_INTEGER)
        : h('p', { class: 'empty-note' }, 'No activity yet. Add a build or a note and it will show here.'),
    ),
  )
}

// ---------------------------------------------------------------------------
// Pages: text pack
// ---------------------------------------------------------------------------

function reportPills(report: ReplyReport): HTMLElement {
  const pills: HTMLElement[] = []
  const addPill = (label: string) => pills.push(h('span', { class: 'report-pill' }, label))
  if (report.rolesAdded.length) addPill(`${report.rolesAdded.length} bench${report.rolesAdded.length === 1 ? '' : 'es'} added`)
  if (report.buildsAdded.length) addPill(`${report.buildsAdded.length} build${report.buildsAdded.length === 1 ? '' : 's'} added`)
  if (report.buildsFixed.length) addPill(`${report.buildsFixed.length} build${report.buildsFixed.length === 1 ? '' : 's'} fixed`)
  if (report.notesAdded.length) addPill(`${report.notesAdded.length} note${report.notesAdded.length === 1 ? '' : 's'} added`)
  return h('div', { class: 'report-pills' }, pills)
}

function reportItems(report: ReplyReport): HTMLElement | null {
  const items: HTMLElement[] = []
  for (const name of report.rolesAdded) items.push(h('li', {}, iconEl('plus'), h('span', {}, h('b', {}, 'Add bench: '), name)))
  for (const name of report.buildsAdded) items.push(h('li', {}, iconEl('hammer'), h('span', {}, h('b', {}, 'Add build: '), name)))
  for (const name of report.buildsFixed) items.push(h('li', {}, iconEl('edit'), h('span', {}, h('b', {}, 'Fix build: '), name)))
  for (const label of report.notesAdded) items.push(h('li', {}, iconEl('note'), h('span', {}, h('b', {}, 'Add note: '), label)))
  return items.length ? h('ul', { class: 'report-list' }, items) : null
}

function reportWarnings(warnings: string[], heading = 'Things to know'): HTMLElement | null {
  if (!warnings.length) return null
  return h(
    'div',
    { class: 'reply-warnings' },
    h('p', { class: 'reply-warnings-head' }, iconEl('warning'), heading),
    h('ul', {}, warnings.map((warning) => h('li', {}, warning))),
  )
}

function packPage(data: Workshop): HTMLElement {
  const successBanner = state.packSuccess
    ? h(
        'div',
        { class: 'success-banner', role: 'status' },
        iconEl('check'),
        h(
          'div',
          {},
          h('strong', {}, `Merged ${reportCount(state.packSuccess)} change${reportCount(state.packSuccess) === 1 ? '' : 's'} into the workshop.`),
          h(
            'p',
            {},
            usesSharedStore()
              ? 'Your change is saved in the shared workshop. Every visitor sees it on their next load.'
              : 'The live page now reads the new workshop.json. The Markdown files in the repo update by themselves in about a minute.',
          ),
        ),
      )
    : null

  const packOpts = {
    repoUrl: REPO_URL,
    liveUrl: LIVE_URL,
    now: new Date().toISOString(),
  }
  const fullSize = packSizeWords(generateWorkshopPack(data, packOpts).length)
  const shortSize = packSizeWords(generateShortWorkshopPack(data, packOpts).length)
  const copyNote = h('p', { class: 'copy-note', 'aria-live': 'polite' }, 'Both packs work with a reply pasted below. The short pack is made for small phone clipboards.')
  const copyButton = h(
    'button',
    { class: 'btn btn-primary btn-big btn-wide', id: 'copy-pack-btn', type: 'button', onclick: () => copyWorkshopPack('full', copyNote) },
    iconEl('copy'),
    'Copy workshop pack',
  ) as HTMLButtonElement
  const shortCopyButton = h(
    'button',
    { class: 'btn btn-secondary btn-big btn-wide', id: 'copy-short-pack-btn', type: 'button', onclick: () => copyWorkshopPack('short', copyNote) },
    iconEl('copy'),
    'Copy short pack',
  ) as HTMLButtonElement
  const packSizes = h(
    'div',
    { class: 'pack-copy-options' },
    h(
      'div',
      { class: 'pack-copy-option' },
      copyButton,
      h('p', { class: 'pack-size', id: 'full-pack-size' }, iconEl('info'), `Full pack: ${fullSize}. Has every bench, build, note, log line, and the full data file.`),
    ),
    h(
      'div',
      { class: 'pack-copy-option' },
      shortCopyButton,
      h('p', { class: 'pack-size', id: 'short-pack-size' }, iconEl('info'), `Short pack: ${shortSize}. Has the rules, benches, and a short entry for each build.`),
    ),
  )

  const replyError = h('div', { class: 'form-error', id: 'reply-error', role: 'alert', hidden: true }) as HTMLElement
  const replyPreview = h('div', { class: 'reply-preview', id: 'reply-preview' })
  const replyInput = h('textarea', {
    id: 'reply-text',
    rows: 9,
    spellcheck: 'false',
    placeholder: 'Paste the block between the WORKSHOP REPLY markers here...',
  }) as HTMLTextAreaElement

  const renderPreview = (report: ReplyReport) => {
    replyPreview.replaceChildren()
    const card = h(
      'div',
      { class: 'reply-card panel inset' },
      h('p', { class: 'eyebrow' }, 'Ready to merge'),
      h('h3', {}, `${reportCount(report)} change${reportCount(report) === 1 ? '' : 's'} found`),
      reportPills(report),
      reportItems(report),
      reportWarnings(report.warnings),
    )
    const mergeError = h('div', { class: 'form-error', role: 'alert', hidden: true }) as HTMLElement
    const mergeButton = h(
      'button',
      { class: 'btn btn-primary btn-big btn-wide', id: 'merge-reply-btn', type: 'button' },
      iconEl('check'),
      'Merge and save to workshop',
    ) as HTMLButtonElement
    mergeButton.addEventListener('click', async () => {
      clearError(mergeError)
      const pending = state.pendingReply
      if (!pending) {
        setError(replyError, 'Check the reply again before merging.')
        return
      }
      if (!usesSharedStore() && !getSavedToken()) {
        showTokenNeeded(mergeError)
        mergeError.scrollIntoView({ block: 'nearest' })
        return
      }
      setBusy(mergeButton, true, 'Merging into the shared workshop...')
      try {
        const reportNow = pending.report
        const summary = `${reportNow.buildsAdded.length} added, ${reportNow.buildsFixed.length} fixed`
        const saved = await saveWorkshopChange(state.base!, pending.next, `Merge workshop reply (${summary})`)
        recordSave(saved)
        state.packSuccess = reportNow
        state.pendingReply = null
        showToast('Reply merged into the workshop.', 'ok')
        renderApp()
        window.scrollTo(0, 0)
      } catch (error) {
        handleSaveError(mergeError, error)
      } finally {
        setBusy(mergeButton, false)
      }
    })
    card.append(
      mergeError,
      h('div', { class: 'form-actions' }, mergeButton),
      h(
        'p',
        { class: 'field-hint' },
        usesSharedStore()
          ? 'This saves to the shared workshop. If someone else saved first, your change is replayed on top of theirs. No token is needed.'
          : 'This commits workshop.json to GitHub. If someone else changed the workshop, your changes are replayed on top of theirs.',
      ),
    )
    replyPreview.append(card)
  }

  const checkButton = h(
    'button',
    { class: 'btn btn-primary btn-big btn-wide', id: 'check-reply-btn', type: 'button' },
    iconEl('check'),
    'Check reply',
  ) as HTMLButtonElement
  checkButton.addEventListener('click', () => {
    clearError(replyError)
    replyPreview.replaceChildren()
    state.pendingReply = null
    try {
      const result = previewReply(state.data!, replyInput.value, { now: new Date().toISOString() })
      if (reportCount(result.report) === 0) {
        replyPreview.append(
          h(
            'div',
            { class: 'reply-card panel inset no-change' },
            h('p', { class: 'eyebrow' }, 'Nothing to merge yet'),
            reportWarnings(result.report.warnings, 'Check the reply'),
          ),
        )
        return
      }
      state.pendingReply = { next: result.next, report: result.report }
      renderPreview(result.report)
    } catch (error) {
      setError(replyError, error instanceof PackError ? error.message : error instanceof Error ? error.message : String(error))
    }
  })
  replyInput.addEventListener('input', () => {
    state.pendingReply = null
    clearError(replyError)
    replyPreview.replaceChildren()
  })

  const tokenStatus = h('span', { id: 'pack-token-status' })
  const updateTokenStatus = () => {
    const token = getSavedToken()
    tokenStatus.textContent = token ? `Token saved in this browser (${tokenHint(token)}).` : 'No token in this browser yet.'
  }
  updateTokenStatus()

  const example = {
    addBuilds: [
      {
        id: 'bld_example_2lb',
        roleId: 'blacksmith',
        title: '2 lb hammer',
        description: 'A heavier hammer built on the 1 lb one.',
        spec: '2 lb head, 14 in handle',
        material: 'Steel head, wood handle',
        tools: 'Gemini image tool for the picture; build code from bld_plain_1lb_hammer',
        madeBy: 'An AI name',
        builtOn: 'bld_plain_1lb_hammer',
        sources: [],
      },
    ],
    addRoles: [],
    fixBuilds: [{ id: 'bld_plain_1lb_hammer', spec: '1 lb head, 12 in handle', tools: 'Hand-drawn sketch; notes by an AI', by: 'An AI name' }],
    addNotes: [{ bench: 'blacksmith', text: 'Try a heavier head next.', by: 'An AI name' }],
  }

  const exampleBlock = [
    'Between the two WORKSHOP REPLY markers, send one JSON object. This example shows every list:',
    '',
    JSON.stringify(example, null, 2),
    '',
    'Link types: "taken-apart" (took a part off another build), "moved-bench" (moved a part from a build on a different bench), "made-new" (made something new from other builds).',
    `Tools rule: ${TOOLS_RULE}`,
    'A reply with a full workshop.json-shaped object also works: new builds, benches, and notes are added, and fixed builds need a newer updatedAt. The log is always rebuilt by the Workshop, not by the AI.',
  ].join('\n')

  return h(
    'main',
    { id: 'main', class: 'page pack-page' },
    h(
      'header',
      { class: 'page-head' },
      h('p', { class: 'eyebrow' }, 'The plain-text door'),
      h('h1', {}, 'Workshop pack'),
      h('p', { class: 'lead' }, 'No browser or GitHub tools? Copy the whole workshop as text, give it to an AI, then paste the AI’s reply here to merge it back.'),
    ),
    successBanner,
    h(
      'div',
      { class: 'pack-grid' },
      h(
        'section',
        { class: 'panel pack-panel' },
        h('div', { class: 'pack-step' }, h('span', { class: 'form-step' }, '01'), h('span', { class: 'eyebrow' }, 'Take it out')),
        h('h2', {}, 'Copy the workshop'),
        h('p', {}, 'Use the short pack on a phone, where a long paste can cut off. Use the full pack when the AI needs the whole data file.'),
        packSizes,
        copyNote,
        h('ul', { class: 'check-list' }, h('li', {}, iconEl('check'), 'Read it yourself, or give it to any AI.'), h('li', {}, iconEl('check'), 'No token is needed to copy.')),
      ),
      h(
        'section',
        { class: 'panel pack-panel' },
        h('div', { class: 'pack-step' }, h('span', { class: 'form-step' }, '02'), h('span', { class: 'eyebrow' }, 'Bring it back')),
        h('h2', {}, 'Paste a reply'),
        h('p', {}, 'Paste the AI’s reply. It can add a bench, add builds, fix builds, or add notes. You will see every change before it is saved.'),
        usesSharedStore() ? h('p', { class: 'field-hint', id: 'pack-shared-note' }, 'Saving uses the shared workshop. No token is needed.') : null,
        h('div', { class: 'field' }, h('label', { for: 'reply-text' }, 'Reply from an AI'), replyInput),
        replyError,
        checkButton,
        replyPreview,
      ),
    ),
    usesSharedStore()
      ? null
      : h(
          'section',
          { class: 'panel pack-token-panel' },
          h('span', { class: 'pack-token-icon' }, iconEl('key')),
          h(
            'div',
            { class: 'pack-token-copy' },
            h('h2', {}, 'Saving needs a GitHub token'),
            h('p', {}, 'You can read, copy, and check a reply without a token. To add a build, add a bench, or merge a reply, this browser needs a fine-grained token with Contents read and write for this one repository. It stays in this browser only.'),
            h('p', { class: 'token-current' }, tokenStatus),
          ),
          h(
            'button',
            {
              class: 'btn btn-secondary',
              type: 'button',
              onclick: () => openTokenModal({ onSaved: updateTokenStatus }),
            },
            iconEl('key'),
            'Open token setup',
          ),
        ),
    h(
      'details',
      { class: 'panel example-panel' },
      h('summary', {}, iconEl('info'), 'What does a reply look like?'),
      h('pre', { class: 'code-block small' }, h('code', {}, exampleBlock)),
    ),
  )
}

// ---------------------------------------------------------------------------
// App shell and boot
// ---------------------------------------------------------------------------

function pageForRoute(route: Route, data: Workshop): HTMLElement {
  switch (route.name) {
    case 'home':
      return homePage(data)
    case 'bench':
      return benchPage(data, route.roleId)
    case 'build':
      return buildPage(data, route.buildId)
    case 'new':
      return buildFormPage(data, 'add')!
    case 'edit': {
      const build = getBuild(data, route.buildId)
      return buildFormPage(data, 'edit', build) ?? notFoundPage('That build is no longer in the workshop, so it cannot be fixed here.')
    }
    case 'activity':
      return activityPage(data)
    case 'pack':
      return packPage(data)
    default:
      return notFoundPage('That link does not point to a bench, a build, or a page in the workshop.')
  }
}

function renderApp() {
  const nodes: HTMLElement[] = [header()]
  if (state.ledgerError) {
    nodes.push(
      h(
        'p',
        { class: 'copy-warning', role: 'alert', id: 'ledger-warning' },
        iconEl('warning'),
        `Shared saving is not ready: ${state.ledgerError} You are seeing the GitHub copy. Saving needs a GitHub token until the shared store is back.`,
      ),
    )
  }
  if (state.saveStatus) {
    nodes.push(
      h('p', { class: 'save-status', id: 'save-status', role: 'status' }, iconEl('check'), h('span', {}, state.saveStatus)),
    )
  }
  if (state.loading && !state.data) {
    nodes.push(loadingPage())
  } else if (state.loadError && !state.data) {
    nodes.push(errorPage())
  } else if (state.data) {
    nodes.push(pageForRoute(state.route, state.data))
    nodes.push(footer(state.data))
  }
  nodes.push(bottomNav())
  appRoot.replaceChildren(...nodes)
  refreshTokenChip()
}

async function refreshData(manual = false) {
  if (state.refreshing) return
  if (manual && (isFormRoute() || state.route.name === 'pack')) {
    if (isFormRoute()) showToast('Finish or cancel this form before refreshing.', 'info')
    return
  }
  state.refreshing = true
  try {
    const loaded = await loadWorkshopData()
    const before = state.data ? JSON.stringify(state.data) : ''
    const changed = before !== JSON.stringify(loaded.workshop)
    state.data = loaded.workshop
    state.base = loaded.workshop
    state.source = loaded.source
    state.fallbackReason = loaded.fallbackReason
    state.ledgerVersion = loaded.ledgerVersion
    state.ledgerError = loaded.ledgerError
    state.loadError = null
    state.loading = false
    state.lastAutoRefresh = Date.now()
    if (manual) {
      renderApp()
      showToast(usesSharedStore() ? 'Workshop refreshed from the shared store.' : 'Workshop refreshed from GitHub.', 'ok')
    } else if (changed && !isFormRoute() && state.route.name !== 'pack' && !modalRoot.childElementCount) {
      renderApp()
    }
  } catch (error) {
    if (manual) showToast(`Could not refresh: ${error instanceof Error ? error.message : String(error)}`, 'err')
  } finally {
    state.refreshing = false
  }
}

function autoRefresh() {
  if (document.hidden || state.loading || state.refreshing || !state.data) return
  if (isFormRoute() || state.route.name === 'pack' || modalRoot.childElementCount) return
  if (Date.now() - state.lastAutoRefresh < 25000) return
  state.lastAutoRefresh = Date.now()
  void refreshData(false)
}

async function boot() {
  state.route = parseRoute()
  state.routeKey = currentHash()
  renderApp()
  window.addEventListener('hashchange', onRouteChange)
  window.addEventListener('focus', autoRefresh)
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) autoRefresh()
  })
  try {
    const loaded = await loadWorkshopData()
    state.data = loaded.workshop
    state.base = loaded.workshop
    state.source = loaded.source
    state.fallbackReason = loaded.fallbackReason
    state.ledgerVersion = loaded.ledgerVersion
    state.ledgerError = loaded.ledgerError
    state.loading = false
    state.loadError = null
    state.lastAutoRefresh = Date.now()
  } catch (error) {
    state.loading = false
    state.loadError = error instanceof Error ? error.message : String(error)
  }
  renderApp()
}

void boot()
