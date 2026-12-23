import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { buildOpenApi } from '../../../apps/api/src/integrations/openapi.ts';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const doc = buildOpenApi() as Json;
const generated = readFileSync(join(import.meta.dirname, '../src/generated.ts'), 'utf8');
const python = readFileSync(join(import.meta.dirname, '../../sdk-python/src/hrvoice/_generated.py'), 'utf8');

describe('the SDK types come from the API description', () => {
  it('has every /v1 operation and every schema of the description (run `pnpm --filter @hrvoice/sdk generate` after a change)', () => {
    const operations = Object.entries(doc['paths'] as Json)
      .filter(([path]) => path.startsWith('/v1/'))
      .flatMap(([path, ops]) => Object.keys(ops as Json).map((m) => `'${m.toUpperCase()} ${path}'`));
    expect(operations.filter((o) => !generated.includes(`${o}: {`))).toEqual([]);
    const names = Object.keys(doc['components']['schemas'] as Json).map((n) => (n === 'Error' ? 'ErrorBody' : n));
    expect(names.filter((n) => !generated.includes(`export type ${n} = `))).toEqual([]);
    expect(names.filter((n) => !python.includes(`class ${n}(TypedDict)`))).toEqual([]);
  });
});
