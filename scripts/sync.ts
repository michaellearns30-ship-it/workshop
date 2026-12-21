import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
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

// Temporary step: add the Quad Lab card to the Buffy Drawer Tools tab.
const drawerPath = join(root, 'public', 'drawer.html')
const drawer = readFileSync(drawerPath, 'utf8')
if (!drawer.includes('name: "Quad Lab"')) {
  const marker = '  const APPS = [\n    // Tools\n'
  if (!drawer.includes(marker)) {
    console.error('Could not find the APPS tools list in public/drawer.html')
    process.exit(1)
  }
  const quadLab =
    '    { name: "Quad Lab", note: "Quad mesh editor. Import a GLB, OBJ, STL or PLY model, run Auto Mesh to lower the points, keep quads.", url: "https://chess-qan4in.freebuff.site/quad-lab/", group: "tools" },\n'
  writeFileSync(drawerPath, drawer.replace(marker, marker + quadLab))
  execFileSync('git', ['add', 'public/drawer.html'], { cwd: root, stdio: 'inherit' })
  console.log('Added the Quad Lab card to public/drawer.html.')
}
