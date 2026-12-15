/**
 * Tiny local stand-in for the GitHub API, used only by the browser checks.
 * Run with: bun tests/support/mock-github.ts
 *
 * Valid test tokens:
 *   github_pat_test      read and write
 *   github_pat_readonly  read only (repo check passes, writes refused)
 *   anything else        rejected
 */
import { readFileSync } from 'node:fs'

const seedText = () => readFileSync(new URL('../../workshop.json', import.meta.url), 'utf8')
const hashText = (text: string) => Bun.hash(text).toString(16).padStart(16, '0')

let stateText = seedText()
let state: unknown = JSON.parse(stateText)
let sha = hashText(stateText)
const requests: { method: string; path: string; at: string }[] = []

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type, Accept, X-GitHub-Api-Version',
  'Access-Control-Allow-Methods': 'GET, PUT, POST, OPTIONS',
}

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...cors },
  })
}

function tokenOf(request: Request): string {
  return (request.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '').trim()
}

const server = Bun.serve({
  port: 4010,
  hostname: '127.0.0.1',
  async fetch(request) {
    const url = new URL(request.url)
    const path = url.pathname
    const method = request.method.toUpperCase()
    if (method === 'OPTIONS') return new Response(null, { status: 204, headers: cors })
    requests.push({ method, path, at: new Date().toISOString() })
    if (requests.length > 200) requests.shift()

    if (path === '/health') return json({ ok: true })
    if (path === '/reset' && method === 'POST') {
      stateText = seedText()
      state = JSON.parse(stateText)
      sha = hashText(stateText)
      requests.length = 0
      return json({ ok: true, sha })
    }
    if (path === '/raw/workshop.json' && method === 'GET') {
      return new Response(stateText, { status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8', ...cors } })
    }
    if (path === '/state' && method === 'GET') return json(state)
    if (path === '/requests' && method === 'GET') return json(requests)
    if (path === '/remote-add' && method === 'POST') {
      // Simulates another AI committing while this browser is open.
      const body = (await request.json()) as { title?: string }
      const current = JSON.parse(stateText) as {
        builds: Record<string, unknown>[]
        roles: { id: string; name: string }[]
        log: Record<string, unknown>[]
        [key: string]: unknown
      }
      const now = new Date().toISOString()
      current.builds.push({
        id: `bld_remote_${Date.now()}`,
        roleId: 'plumber',
        title: body.title ?? 'Remote valve',
        description: 'Added by another AI on GitHub while the page was open.',
        spec: '1 in valve',
        material: 'Brass',
        code: '',
        codeName: '',
        attachment: null,
        builtOn: null,
        sources: [],
        author: 'Remote AI',
        createdAt: now,
        updatedAt: null,
        updatedBy: null,
      })
      current.log.push({
        id: `log_remote_${Date.now()}`,
        at: now,
        actor: 'Remote AI',
        action: 'build',
        summary: `Remote AI added ${body.title ?? 'Remote valve'} to Plumber.`,
      })
      current.updatedAt = now
      state = current
      stateText = JSON.stringify(current, null, 2) + '\n'
      sha = hashText(stateText)
      return json({ ok: true, sha })
    }

    if (path === '/repos/michaellearns30-ship-it/workshop' && method === 'GET') {
      const token = tokenOf(request)
      if (token === 'github_pat_readonly') {
        return json({ full_name: 'michaellearns30-ship-it/workshop', permissions: { admin: false, maintain: false, push: false, pull: true } })
      }
      if (token !== 'github_pat_test') return json({ message: 'Bad credentials' }, 401)
      return json({ full_name: 'michaellearns30-ship-it/workshop', permissions: { admin: true, maintain: true, push: true, pull: true } })
    }

    if (path === '/repos/michaellearns30-ship-it/workshop/contents/workshop.json') {
      const token = tokenOf(request)
      if (token === 'github_pat_readonly') return json({ message: 'Resource not accessible by personal access token' }, 403)
      if (token !== 'github_pat_test') return json({ message: 'Bad credentials' }, 401)

      if (method === 'GET') {
        const content = Buffer.from(stateText, 'utf8').toString('base64')
        return json({
          type: 'file',
          name: 'workshop.json',
          encoding: 'base64',
          content: content.replace(/(.{60})/g, '$1\n'),
          sha,
          size: Buffer.byteLength(stateText, 'utf8'),
        })
      }
      if (method === 'PUT') {
        let body: { message?: string; content?: string; sha?: string; branch?: string }
        try {
          body = (await request.json()) as typeof body
        } catch {
          return json({ message: 'Body is not valid JSON.' }, 422)
        }
        if (body.sha !== sha) {
          return json({ message: 'workshop.json does not match ' + sha + '. The file changed.' }, 409)
        }
        if (!body.content) return json({ message: 'Missing content.' }, 422)
        const decoded = Buffer.from(body.content, 'base64').toString('utf8')
        try {
          state = JSON.parse(decoded)
        } catch {
          return json({ message: 'Content is not valid JSON.' }, 422)
        }
        stateText = decoded
        sha = hashText(stateText)
        return json({ content: { sha, path: 'workshop.json' }, commit: { sha: 'mockcommit', message: body.message ?? '' }, ok: true })
      }
    }

    return json({ message: `No mock route for ${method} ${path}` }, 404)
  },
})

console.log(`Mock GitHub API listening on http://127.0.0.1:${server.port}`)
