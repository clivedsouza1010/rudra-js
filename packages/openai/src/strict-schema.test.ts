import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { generatedSpecSchema } from '@rudra-js/core';
import { strictJsonSchema } from './strict-schema.js';

type Node = { [key: string]: unknown };

const SUPPORTED = new Set([
  'type',
  'properties',
  'required',
  'additionalProperties',
  'items',
  'enum',
  'anyOf',
  'description',
]);

function schemaNodes(node: unknown, found: Node[] = []): Node[] {
  if (typeof node !== 'object' || node === null) return found;
  const schema = node as Node;
  found.push(schema);
  for (const child of Object.values((schema['properties'] as Node | undefined) ?? {})) {
    schemaNodes(child, found);
  }
  for (const child of (schema['anyOf'] as unknown[] | undefined) ?? []) schemaNodes(child, found);
  if (schema['items'] !== undefined) schemaNodes(schema['items'], found);
  return found;
}

describe("core's spec schema, as OpenAI's strict mode gets it", () => {
  const nodes = schemaNodes(strictJsonSchema(generatedSpecSchema));

  it('uses only keywords strict mode accepts', () => {
    const used = new Set(nodes.flatMap((node) => Object.keys(node)));
    expect([...used].filter((keyword) => !SUPPORTED.has(keyword))).toEqual([]);
  });

  it('closes every object and requires every property, as strict mode demands', () => {
    const objects = nodes.filter((node) => node['type'] === 'object');
    expect(objects.length).toBeGreaterThan(5);
    for (const object of objects) {
      expect(object['additionalProperties']).toBe(false);
      expect((object['required'] as string[]).toSorted()).toEqual(
        Object.keys(object['properties'] as Node).toSorted(),
      );
    }
  });

  it('keeps all six block kinds as choices', () => {
    const blocks = (strictJsonSchema(generatedSpecSchema) as { properties: { blocks: Node } })
      .properties.blocks;
    const kinds = ((blocks['items'] as Node)['anyOf'] as Node[]).map(
      (block) => ((block['properties'] as Node)['kind'] as Node)['enum'],
    );
    expect(kinds).toEqual([['hero'], ['grid'], ['carousel'], ['banner'], ['copy'], ['bundle']]);
  });
});

describe('the rewrite', () => {
  it('turns a literal into a one-value enum and keeps its type', () => {
    expect(strictJsonSchema(z.object({ n: z.literal(3) }))).toMatchObject({
      properties: { n: { type: 'number', enum: [3] } },
    });
  });

  it('leaves a property that happens to be named like a keyword alone', () => {
    const schema = strictJsonSchema(z.object({ const: z.string(), oneOf: z.string() }));
    expect(schema).toMatchObject({
      properties: { const: { type: 'string' }, oneOf: { type: 'string' } },
      required: ['const', 'oneOf'],
    });
  });

  it('drops the $schema line', () => {
    expect(strictJsonSchema(z.object({ a: z.string() }))).not.toHaveProperty('$schema');
  });
});
