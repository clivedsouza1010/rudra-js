import { z } from 'zod';

type Schema = { [key: string]: unknown };

// io: 'output' closes every object, which strict mode needs. Strict mode also rejects oneOf.
// const and $schema aren't on the documented lists, so they become a one-value enum and nothing.
export function strictJsonSchema(schema: z.ZodType): Schema {
  const { $schema: _dialect, ...rest } = z.toJSONSchema(schema, { io: 'output' }) as Schema;
  return rewrite(rest);
}

function rewrite(node: Schema): Schema {
  const out: Schema = {};
  for (const [key, value] of Object.entries(node)) {
    if (key === 'properties') out[key] = mapValues(value as Record<string, Schema>);
    else if (key === 'items') out[key] = rewrite(value as Schema);
    else if (key === 'anyOf' || key === 'oneOf') out['anyOf'] = (value as Schema[]).map(rewrite);
    else if (key === 'const') out['enum'] = [value];
    else out[key] = value;
  }
  return out;
}

function mapValues(properties: Record<string, Schema>): Schema {
  return Object.fromEntries(
    Object.entries(properties).map(([name, child]) => [name, rewrite(child)]),
  );
}
