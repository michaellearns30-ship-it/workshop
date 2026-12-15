import { mkdirSync, readFileSync } from 'node:fs'

export {}

const result = await Bun.build({
  entrypoints: ['./src/worker/index.ts'],
  outdir: './dist/workshop',
  target: 'browser',
  minify: true,
})
if (!result.success) {
  console.error(result.logs)
  process.exit(1)
}

// Serve the saved copy at ./data/workshop.json on the live site. The page uses
// it to seed the shared store when the row does not exist yet.
mkdirSync('./dist/client/data', { recursive: true })
await Bun.write('./dist/client/data/workshop.json', readFileSync('./data/workshop.json'))
