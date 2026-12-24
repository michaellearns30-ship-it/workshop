import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'

const root = process.cwd()
const dir = 'launcher-build'
const target = 'public/launcher/index.html'
const prefix = 'launcher.part'

const files = existsSync(dir)
  ? readdirSync(dir)
      .filter((n) => n.startsWith(prefix) && n.endsWith('.b64'))
      .sort()
  : []

if (files.length === 0) {
  console.error('No chunks found in ' + dir)
  process.exit(1)
}

const b64 = files
  .map((n) => readFileSync(dir + '/' + n, 'utf8').replace(/\s+/g, ''))
  .join('')
const buf = gunzipSync(Buffer.from(b64, 'base64'))
writeFileSync(target, buf)
execFileSync('git', ['add', target], { cwd: root, stdio: 'inherit' })
console.log(`Assembled ${files.length} chunks -> ${target} (${buf.length} bytes)`)
