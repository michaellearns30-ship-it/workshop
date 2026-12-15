import { LEDGER_DATA_URL, LEDGER_ID, SUPABASE_KEY, SUPABASE_URL } from '../shared/config'
import { rebaseChanges } from '../shared/merge'
import { normalizeWorkshop } from '../shared/model'
import type { Workshop } from '../shared/types'

const TABLE_URL = `${SUPABASE_URL}/rest/v1/workshop_ledger`
const ROW_QUERY = `${TABLE_URL}?id=eq.${LEDGER_ID}&select=version,data`

export class LedgerError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'LedgerError'
  }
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

function ledgerHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return {
    apikey: SUPABASE_KEY,
    Authorization: `Bearer ${SUPABASE_KEY}`,
    ...extra,
  }
}

async function responseMessage(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as Record<string, unknown>
    const parts = [body.message, body.details, body.hint]
      .filter((part): part is string => typeof part === 'string' && part.trim().length > 0)
      .map((part) => part.trim())
    return parts.join(' ')
  } catch {
    return ''
  }
}

interface LedgerRow {
  workshop: Workshop
  version: number
}

async function getLedgerRow(): Promise<LedgerRow | null> {
  let response: Response
  try {
    response = await fetchWithTimeout(ROW_QUERY, {
      headers: ledgerHeaders({ 'Cache-Control': 'no-cache' }),
      cache: 'no-store',
    })
  } catch (error) {
    throw new LedgerError(`Could not reach the shared store. ${describeError(error)}`)
  }
  if (!response.ok) {
    const message = await responseMessage(response)
    throw new LedgerError(`The shared store refused the read (${response.status})${message ? `: ${message}` : '.'}`)
  }
  let rows: unknown
  try {
    rows = await response.json()
  } catch {
    throw new LedgerError('The shared store sent back text that is not JSON.')
  }
  if (!Array.isArray(rows)) throw new LedgerError('The shared store sent back the wrong row shape.')
  if (!rows.length) return null
  const row = rows[0] as { version?: unknown; data?: unknown }
  let workshop: Workshop
  try {
    workshop = normalizeWorkshop(row.data)
  } catch (error) {
    throw new LedgerError(`The shared workshop data is not valid: ${describeError(error)}`)
  }
  const version = Number(row.version)
  return { workshop, version: Number.isFinite(version) && version > 0 ? version : 1 }
}

async function readSeedWorkshop(): Promise<Workshop> {
  const urls = [`./data/workshop.json?t=${Date.now()}`, `${LEDGER_DATA_URL}?t=${Date.now()}`]
  let lastError = ''
  for (const url of urls) {
    try {
      const response = await fetchWithTimeout(url, { cache: 'no-store' })
      if (!response.ok) throw new Error(`status ${response.status}`)
      return normalizeWorkshop(await response.json())
    } catch (error) {
      lastError = describeError(error)
    }
  }
  throw new LedgerError(
    `The shared workshop row was missing, and the starter file data/workshop.json could not be read from the live site (${lastError}).`,
  )
}

async function seedLedger(): Promise<LedgerRow> {
  const workshop = await readSeedWorkshop()
  let response: Response
  try {
    response = await fetchWithTimeout(TABLE_URL, {
      method: 'POST',
      headers: ledgerHeaders({ 'Content-Type': 'application/json', Prefer: 'return=representation' }),
      body: JSON.stringify({ id: LEDGER_ID, version: 1, data: workshop }),
    })
  } catch (error) {
    throw new LedgerError(`The shared workshop row was missing, and the first save to make it failed: ${describeError(error)}`)
  }
  if (response.ok) return { workshop, version: 1 }
  const status = response.status
  const message = await responseMessage(response)
  // Another visitor may have made the row at the same moment.
  const existing = await getLedgerRow().catch(() => null)
  if (existing) return existing
  throw new LedgerError(
    `The shared workshop row was missing, and the first save to make it failed (${status})${message ? `: ${message}` : '.'}`,
  )
}

/** Read the shared workshop row. If it is not there yet, seed it from data/workshop.json. */
export async function loadLedger(): Promise<LedgerRow> {
  const existing = await getLedgerRow()
  if (existing) return existing
  return seedLedger()
}

/**
 * Save a change with compare-and-swap. The PATCH only matches the version this
 * page loaded. If no row comes back, another visitor saved first: reload the
 * row, replay this page's change on top of it, and try one more time.
 */
export async function commitLedger(
  base: Workshop,
  next: Workshop,
  version: number,
  _message = '',
): Promise<{ workshop: Workshop; version: number; replayed: boolean }> {
  let expectedVersion = version
  let local = next
  let replayed = false
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (attempt > 0) {
      const remote = await getLedgerRow()
      if (!remote) {
        throw new LedgerError('The shared workshop row is gone. Reload the page to make it again.')
      }
      local = rebaseChanges(base, next, remote.workshop, new Date().toISOString())
      expectedVersion = remote.version
      replayed = true
    }
    let response: Response
    try {
      response = await fetchWithTimeout(
        `${TABLE_URL}?id=eq.${LEDGER_ID}&version=eq.${expectedVersion}`,
        {
          method: 'PATCH',
          headers: ledgerHeaders({ 'Content-Type': 'application/json', Prefer: 'return=representation' }),
          body: JSON.stringify({ data: local, version: expectedVersion + 1, updated_at: new Date().toISOString() }),
        },
      )
    } catch (error) {
      throw new LedgerError(`Could not reach the shared store to save. ${describeError(error)}`)
    }
    if (!response.ok) {
      const message = await responseMessage(response)
      throw new LedgerError(`The shared store refused the save (${response.status})${message ? `: ${message}` : '.'}`)
    }
    let rows: unknown
    try {
      rows = await response.json()
    } catch {
      throw new LedgerError('The shared store sent back text that is not JSON after saving.')
    }
    if (Array.isArray(rows) && rows.length > 0) {
      const row = rows[0] as { version?: unknown; data?: unknown }
      const savedVersion = Number(row.version)
      let savedWorkshop = local
      if (row.data !== undefined) {
        try {
          savedWorkshop = normalizeWorkshop(row.data)
        } catch {
          savedWorkshop = local
        }
      }
      return {
        workshop: savedWorkshop,
        version: Number.isFinite(savedVersion) && savedVersion > 0 ? savedVersion : expectedVersion + 1,
        replayed,
      }
    }
    // No row came back, so the version changed. Loop once to reload, replay, and retry.
  }
  throw new LedgerError('Another AI saved first twice while you were saving. Your change was not saved. Try again.')
}
