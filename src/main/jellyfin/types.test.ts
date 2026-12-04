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
  enum?: unknown[]
  nullable?: boolean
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

/** The JSON types a TypeScript field type stands for, where it is a primitive. */
const PRIMITIVE: Record<string, string[]> = {
  string: ['string'],
  boolean: ['boolean'],
  number: ['number', 'integer']
}

/** A property's JSON type; an enum without one is Jellyfin's way of writing a string enum. */
function jsonType(property: JsonSchema): string | undefined {
  return property.type ?? (property.enum === undefined ? undefined : 'string')
}

/** A field's type without its `| null`, and whether it had one. */
function nullable(type: string): { base: string; nullable: boolean } {
  return type.endsWith(' | null')
    ? { base: type.slice(0, -' | null'.length), nullable: true }
    : { base: type, nullable: false }
}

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
          const { base, nullable: orNull } = nullable(field.type)
          assert.equal(property.nullable === true, orNull, `${t.schema}.${field.name} | null`)
          const expected = PRIMITIVE[base]
          if (expected !== undefined)
            assert.ok(expected.includes(jsonType(property) ?? ''), `${t.schema}.${field.name}`)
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
    assert.ok(!PRIMITIVE[t.fields[1].type].includes(jsonType(props[t.fields[1].name]) ?? ''))
  })

  test('an enum reads as a string, an integer as a number, and a null is held to nullable', () => {
    const item = documents[0].schemas.BaseItemDto.properties ?? {}
    assert.equal(jsonType(item.Type), 'string')
    assert.ok(PRIMITIVE.number.includes(jsonType(item.IndexNumber) ?? ''))
    assert.deepEqual(nullable('number | null'), { base: 'number', nullable: true })
    assert.equal(item.Id.nullable === true, nullable('string').nullable)
    assert.notEqual(item.Name.nullable === true, nullable('string').nullable)
  })
})
