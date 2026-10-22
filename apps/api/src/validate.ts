/**
 * Zod validation at the API boundary. Every request body and parameter is
 * parsed before use; failures become the standard validation error envelope.
 */

import { z } from 'zod';
import { ApiError } from './errors.js';

export function parse<T extends z.ZodType>(schema: T, input: unknown): z.infer<T> {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw ApiError.validation(
      result.error.issues.map((i) => ({
        field: i.path.join('.') || '(body)',
        message: i.message,
      })),
    );
  }
  return result.data;
}

/**
 * Free text a person types into a search box: trimmed, 1 to 120 characters, no control characters
 * (a NUL cannot be stored in or compared against Postgres text, and would be a 500).
 */
export const searchText = () =>
  z
    .string()
    .trim()
    .min(1)
    .max(120)
    // eslint-disable-next-line no-control-regex
    .refine((v) => !/[\u0000-\u001f\u007f]/.test(v), 'Search text can’t contain control characters');
