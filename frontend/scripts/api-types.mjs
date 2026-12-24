// Writes src/api/schema.ts from the committed docs/openapi.json, or with
// --check fails when it is out of date.
import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import openapiTS, { astToString } from 'openapi-typescript'

const SPEC = new URL('../../docs/openapi.json', import.meta.url)
const OUTPUT = new URL('../src/api/schema.ts', import.meta.url)
const HEADER = `// Generated from docs/openapi.json by \`npm run api:types\`. Do not edit.

`

const spec = JSON.parse(await readFile(SPEC, 'utf8'))
const generated = (HEADER + astToString(await openapiTS(spec))).replaceAll('\r\n', '\n')

if (process.argv.includes('--check')) {
  const committed = await readFile(OUTPUT, 'utf8').catch(() => '')
  if (committed.replaceAll('\r\n', '\n') !== generated) {
    console.error('src/api/schema.ts is out of date. Run `npm run api:types` and commit it.')
    process.exit(1)
  }
  console.log('src/api/schema.ts is up to date')
} else {
  await writeFile(OUTPUT, generated)
  console.log(`wrote ${fileURLToPath(OUTPUT)}`)
}
