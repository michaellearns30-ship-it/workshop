import {
  CONTENTS_API_URL,
  RAW_URL,
  REPO_API_URL,
  REPO_BRANCH,
  REPO_NAME,
  REPO_OWNER,
} from '../shared/config'
import { rebaseChanges } from '../shared/merge'
import { cleanLine, normalizeWorkshop } from '../shared/model'
import type { Workshop } from '../shared/types'
import { loadLedger } from './supabase'

export const TOKEN_KEY = 'workshop.githubToken.v1'
export const AUTHOR_KEY = 'workshop.author.v1'

export interface LoadedWorkshop {
  workshop: Workshop
  source: 'github' | 'copy' | 'supabase'
  fallbackReason: string | null
  ledgerVersion: number | null
  ledgerError: string | null
}

function readStorage(key: string): string {
  try {
    return localStorage.getItem(key) ?? ''
  } catch {
    return ''
  }
}

function writeStorage(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, value)
  } catch {
    // Private browsers can block storage. The page still works for this visit.
  }
}

export function getSavedToken(): string {
  return readStorage(TOKEN_KEY).trim()
}

/** Only call this after the token has been checked with GitHub. */
export function storeToken(token: string) {
  writeStorage(TOKEN_KEY, token.trim())
}

export function removeToken() {
  writeStorage(TOKEN_KEY, null)
}

export function getSavedAuthor(): string {
  return cleanLine(readStorage(AUTHOR_KEY))
}

export function rememberAuthor(name: string) {
  const clean = cleanLine(name)
  if (clean) writeStorage(AUTHOR_KEY, clean)
}

export function tokenHint(token: string): string {
  if (!token) return ''
  return `ends in ${token.slice(-4)}`
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

async function fetchWithTimeout(url: string, init: RequestInit = {}, timeoutMs = 15000): Promise<Response> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetch(url, { ...init, signal: controller.signal })
  } finally {
    clearTimeout(timer)
  }
}

function apiHeaders(token: string, extra: Record<string, string> = {}): Record<string, string> {
  return {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'X-GitHub-Api-Version': '2022-11-28',
    ...extra,
  }
}

async function apiMessage(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { message?: unknown }
    return typeof body.message === 'string' ? body.message : ''
  } catch {
    return ''
  }
}

function friendlyApiError(status: number, message: string, doing: 'check' | 'read' | 'save'): string {
  if (status === 401) {
    return 'GitHub did not accept this token. Check that you copied all of it, or make a new token.'
  }
  if (status === 403) {
    return doing === 'check'
      ? 'GitHub refused this token. Set Contents to Read and write for this repository, then try again.'
      : 'GitHub refused this action. Check that the token has Contents set to Read and write for this repository.'
  }
  if (status === 404) {
    return `GitHub could not find ${REPO_OWNER}/${REPO_NAME}. Check that the token can reach this repository.`
  }
  if (status === 409) return 'The workshop changed on GitHub at the same time. Try again.'
  if (status === 422) return `GitHub could not save the change: ${message || 'the file may be too big.'}`
  return `GitHub returned an error (${status})${message ? `: ${message}` : '.'}`
}

export async function loadWorkshopData(): Promise<LoadedWorkshop> {
  // The shared store is the default door. GitHub with a token stays as a backup.
  try {
    const ledger = await loadLedger()
    return {
      workshop: ledger.workshop,
      source: 'supabase',
      fallbackReason: null,
      ledgerVersion: ledger.version,
      ledgerError: null,
    }
  } catch (ledgerFailure) {
    const ledgerError = describeError(ledgerFailure)
    try {
      const response = await fetchWithTimeout(`${RAW_URL}?t=${Date.now()}`, { cache: 'no-store' })
      if (!response.ok) throw new Error(`GitHub returned ${response.status}.`)
      const raw: unknown = await response.json()
      return { workshop: normalizeWorkshop(raw), source: 'github', fallbackReason: null, ledgerVersion: null, ledgerError }
    } catch (liveError) {
      try {
        const response = await fetchWithTimeout(`./data/workshop.json?t=${Date.now()}`, { cache: 'no-store' })
        if (!response.ok) throw new Error(`The saved copy returned ${response.status}.`)
        const raw: unknown = await response.json()
        return {
          workshop: normalizeWorkshop(raw),
          source: 'copy',
          fallbackReason: describeError(liveError),
          ledgerVersion: null,
          ledgerError,
        }
      } catch (copyError) {
        throw new Error(
          `The workshop could not be loaded. Shared store: ${ledgerError} Live ledger: ${describeError(liveError)} Saved copy: ${describeError(copyError)}`,
        )
      }
    }
  }
}

export async function verifyToken(token: string): Promise<{ ok: boolean; message: string }> {
  const clean = token.trim()
  if (!clean) return { ok: false, message: 'Paste a token first.' }
  try {
    const response = await fetchWithTimeout(REPO_API_URL, {
      headers: apiHeaders(clean),
      cache: 'no-store',
    })
    if (!response.ok) {
      return { ok: false, message: friendlyApiError(response.status, await apiMessage(response), 'check') }
    }
    const repo = (await response.json()) as { permissions?: { push?: boolean; admin?: boolean; maintain?: boolean } }
    const permissions = repo.permissions
    if (permissions && !permissions.push && !permissions.admin && !permissions.maintain) {
      return {
        ok: false,
        message: 'This token can read the repo but not write to it. Set Contents to Read and write, then paste it again.',
      }
    }
    return { ok: true, message: `Token works for ${REPO_OWNER}/${REPO_NAME}.` }
  } catch (error) {
    return {
      ok: false,
      message: `Could not reach GitHub to check the token. ${describeError(error)}`,
    }
  }
}

function toBase64(textValue: string): string {
  const bytes = new TextEncoder().encode(textValue)
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

function fromBase64(encoded: string): string {
  const binary = atob(encoded.replace(/\s+/g, ''))
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return new TextDecoder().decode(bytes)
}

interface RemoteFile {
  workshop: Workshop
  sha: string
}

async function readRemoteWithToken(token: string): Promise<RemoteFile> {
  const response = await fetchWithTimeout(`${CONTENTS_API_URL}?ref=${encodeURIComponent(REPO_BRANCH)}&t=${Date.now()}`, {
    headers: apiHeaders(token),
    cache: 'no-store',
  })
  if (!response.ok) {
    throw new Error(friendlyApiError(response.status, await apiMessage(response), 'read'))
  }
  const file = (await response.json()) as { content?: string; encoding?: string; sha?: string }
  if (!file.sha) throw new Error('GitHub did not return the workshop file details.')
  let textValue = ''
  if (file.content && file.encoding === 'base64') {
    textValue = fromBase64(file.content)
  } else {
    // Files over 1 MB have no inline content in the contents response. Read the blob by sha.
    const blobResponse = await fetchWithTimeout(
      `https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/git/blobs/${file.sha}`,
      { headers: apiHeaders(token), cache: 'no-store' },
    )
    if (!blobResponse.ok) {
      throw new Error(friendlyApiError(blobResponse.status, await apiMessage(blobResponse), 'read'))
    }
    const blob = (await blobResponse.json()) as { content?: string; encoding?: string }
    if (!blob.content || blob.encoding !== 'base64') throw new Error('GitHub did not return the workshop file content.')
    textValue = fromBase64(blob.content)
  }
  let raw: unknown
  try {
    raw = JSON.parse(textValue)
  } catch {
    throw new Error('The workshop file on GitHub is not valid JSON. Fix workshop.json before saving from the page.')
  }
  return { workshop: normalizeWorkshop(raw), sha: file.sha }
}

/**
 * Save a change to workshop.json. If GitHub changed since this browser loaded
 * the file, the local change is replayed on top of the newest copy and retried.
 */
export async function commitWorkshop(
  base: Workshop,
  next: Workshop,
  message: string,
  token: string,
): Promise<{ workshop: Workshop; sha: string }> {
  const cleanToken = token.trim()
  if (!cleanToken) throw new Error('Add a GitHub token first. Open token setup to do it once.')
  let lastConflict = ''
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const remote = await readRemoteWithToken(cleanToken)
    const merged = rebaseChanges(base, next, remote.workshop)
    const content = JSON.stringify(merged, null, 2) + '\n'
    const response = await fetchWithTimeout(CONTENTS_API_URL, {
      method: 'PUT',
      headers: apiHeaders(cleanToken, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        message,
        content: toBase64(content),
        sha: remote.sha,
        branch: REPO_BRANCH,
      }),
    })
    if (response.ok) {
      const result = (await response.json().catch(() => ({}))) as { content?: { sha?: string } }
      return { workshop: merged, sha: result.content?.sha ?? '' }
    }
    const apiText = await apiMessage(response)
    if (response.status === 409) {
      lastConflict = apiText
      continue
    }
    throw new Error(friendlyApiError(response.status, apiText, 'save'))
  }
  throw new Error(
    `The workshop kept changing on GitHub while saving${lastConflict ? ` (${lastConflict})` : ''}. Your work is still in this form. Try again.`,
  )
}
