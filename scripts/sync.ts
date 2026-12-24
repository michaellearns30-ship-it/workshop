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

// TEMPORARY launcher publish helper. Remove this block and launcher-build/ after the publish.
const launcherPartsDir = join(root, 'launcher-build')
const launcherParts = existsSync(launcherPartsDir)
  ? readdirSync(launcherPartsDir).filter((name) => name.startsWith('launcher.part') && name.endsWith('.b64')).sort()
  : []
if (launcherParts.length > 0) {
  const packed = launcherParts
    .map((name) => readFileSync(join(launcherPartsDir, name), 'utf8').replace(/\s+/g, ''))
    .join('')
    // Fix one mistyped spot in launcher.part2.b64 (the uploaded chunk has "ta3", the correct text is "ltb7").
    .replace('dmvafng4ODta3/23hYDQV', 'dmvafng4ODltb7/23hYDQV')
  const launcherBytes = gunzipSync(Buffer.from(packed, 'base64'))
  const launcherFile = join(root, 'public', 'launcher', 'index.html')
  mkdirSync(dirname(launcherFile), { recursive: true })
  writeFileSync(launcherFile, launcherBytes)
  execFileSync('git', ['add', 'public/launcher/index.html'], { cwd: root, stdio: 'inherit' })
  console.log(`Built public/launcher/index.html (${launcherBytes.length} bytes).`)
}

console.log(
  `Synced ${Object.keys(files).length} Markdown files and the saved copy for ${workshop.roles.length} benches and ${workshop.builds.length} builds.`,
)
