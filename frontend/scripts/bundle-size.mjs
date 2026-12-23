// Prints the size of the built files, as a Markdown table (CI puts it in the
// job summary).
import { readdir, readFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'

const DIST = fileURLToPath(new URL('../dist', import.meta.url))
const kB = (bytes) => `${(bytes / 1000).toFixed(1)} kB`

const names = (await readdir(DIST, { recursive: true, withFileTypes: true }))
  .filter((entry) => entry.isFile())
  .map((entry) => relative(DIST, join(entry.parentPath, entry.name)).replaceAll('\\', '/'))
  .sort()

const total = { raw: 0, gzip: 0 }
console.log('| File | Size | Gzip |\n|---|--:|--:|')
for (const name of names) {
  const content = await readFile(join(DIST, name))
  const gzip = gzipSync(content).length
  total.raw += content.length
  total.gzip += gzip
  console.log(`| ${name} | ${kB(content.length)} | ${kB(gzip)} |`)
}
console.log(`| **Total** | **${kB(total.raw)}** | **${kB(total.gzip)}** |`)
