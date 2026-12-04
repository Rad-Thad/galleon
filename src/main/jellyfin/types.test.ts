import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { readdirSync, readFileSync } from 'node:fs'

/**
 * `types.ts` against Jellyfin's own API description, for every Jellyfin
 * version under `schema/`: the one check that a belief about somebody else's
 * server matches what that server says about itself. The schema an interface
 * stands for is the last backticked name in its doc comment.
 */

interface JsonSchema {
  type?: string
  properties?: Record<string, JsonSchema>
  allOf?: JsonSchema[]
  $ref?: string
}

const schemaDir = new URL('../../../schema/', import.meta.url)
const documents = readdirSync(schemaDir)
  .filter((name) => name.startsWith('jellyfin-') && name.endsWith('.json'))
  .map((name) => {
    const parsed = JSON.parse(readFileSync(new URL(name, schemaDir), 'utf8')) as {
      info: { version: string }
      components: { schemas: Record<string, JsonSchema> }
    }
    return { name, schemas: parsed.components.schemas }
  })

interface Transcription {
  name: string
  schema: string
  fields: { name: string; type: string }[]
}

/** Each documented interface in `types.ts`, with its fields. */
function transcriptions(source: string): Transcription[] {
  const found: Transcription[] = []
  const pattern = /\/\*\*([\s\S]*?)\*\/\s*export interface (\w+) \{([^}]*)\}/g
  for (const [, doc, name, body] of source.matchAll(pattern)) {
    const schemas = [...doc.matchAll(/`(\w+)`/g)].map((m) => m[1])
    const schema = schemas[schemas.length - 1]
    if (schema === undefined) continue
    const fields = [...body.matchAll(/^\s*(\w+)\??:\s*([^\n]+)$/gm)].map(([, field, type]) => ({
      name: field,
      type: type.trim()
    }))
    found.push({ name, schema, fields })
  }
  return found
}

/** The JSON type a TypeScript field type stands for, where it is a primitive. */
const PRIMITIVE: Record<string, string> = { string: 'string', boolean: 'boolean', number: 'number' }

const source = readFileSync(new URL('./types.ts', import.meta.url), 'utf8')

describe('Jellyfin types against its API description', () => {
  test('there is a pinned description, and every interface in types.ts names its schema', () => {
    assert.ok(documents.length > 0)
    const interfaces = [...source.matchAll(/export interface (\w+)/g)].map((m) => m[1])
    assert.deepEqual(
      transcriptions(source).map((t) => t.name),
      interfaces
    )
  })

  for (const { name: file, schemas } of documents) {
    for (const t of transcriptions(source)) {
      test(`${t.name} is ${t.schema} in ${file}`, () => {
        const schema = schemas[t.schema]
        assert.ok(schema?.properties, `${t.schema} is not in ${file}`)
        for (const field of t.fields) {
          const property: JsonSchema | undefined = schema.properties[field.name]
          assert.ok(property, `${t.schema}.${field.name} is not in ${file}`)
          const expected = PRIMITIVE[field.type]
          if (expected !== undefined)
            assert.equal(property.type, expected, `${t.schema}.${field.name}`)
        }
      })
    }
  }

  test('a field the schema lacks, or of another type, is caught', () => {
    const [t] = transcriptions(
      '/** (`QuickConnectResult`) */\nexport interface X {\n  Codes: string\n  Secret: boolean\n}'
    )
    const props = documents[0].schemas[t.schema].properties ?? {}
    assert.equal(props[t.fields[0].name], undefined)
    assert.notEqual(props[t.fields[1].name].type, PRIMITIVE[t.fields[1].type])
  })
})
