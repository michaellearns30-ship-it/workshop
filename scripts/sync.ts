import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { normalizeWorkshop } from '../src/shared/model'
import { renderWorkshopMarkdown } from '../src/shared/markdown'

const root = process.cwd()
const sourcePath = join(root, 'workshop.json')

let workshop
try {
  workshop = normalizeWorkshop(JSON.parse(readFileSync(sourcePath, 'utf8')))
} catch (error) {
  console.error(`Could not read workshop.json: ${error instanceof Error ? error.message : String(error)}`)
  process.exit(1)
}

const files = renderWorkshopMarkdown(workshop)

for (const dir of ['roles', 'builds']) {
  rmSync(join(root, dir), { recursive: true, force: true })
  mkdirSync(join(root, dir), { recursive: true })
}

for (const [relative, content] of Object.entries(files)) {
  const target = join(root, relative)
  mkdirSync(dirname(target), { recursive: true })
  writeFileSync(target, content.endsWith('\n') ? content : content + '\n')
}

const snapshot = JSON.stringify(workshop, null, 2) + '\n'
mkdirSync(join(root, 'data'), { recursive: true })
writeFileSync(join(root, 'data', 'workshop.json'), snapshot)

console.log(
  `Synced ${Object.keys(files).length} Markdown files and the saved copy for ${workshop.roles.length} benches and ${workshop.builds.length} builds.`,
)

// TEMPORARY launcher publish helper. Remove this block and launcher-build/ after the publish.
const launcherBuildDir = join(root, 'launcher-build')
const patchParts = existsSync(launcherBuildDir)
  ? readdirSync(launcherBuildDir).filter((name) => name.startsWith('activity.patch') && name.endsWith('.b64')).sort()
  : []
if (patchParts.length > 0) {
  const packedPatch = patchParts.map((name) => readFileSync(join(launcherBuildDir, name), 'utf8').replace(/\s+/g, '')).join('')
  const patchBytes = gunzipSync(Buffer.from(packedPatch, 'base64'))
  const patchPath = join(launcherBuildDir, 'apply.patch')
  writeFileSync(patchPath, patchBytes)
  execFileSync('git', ['apply', '--whitespace=nowarn', patchPath], { cwd: root, stdio: 'inherit' })
  const rel = 'android/app/src/main/java/com/mike/ailauncher/MainActivity.java'
  execFileSync('git', ['add', rel], { cwd: root, stdio: 'inherit' })
  console.log(`Applied launcher pane patch from ${patchParts.length} chunk(s)`)
}
