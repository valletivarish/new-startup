/** A list of strings as one Postgres array literal, so a whole set can travel as a single parameter. */
export function pgArray(values: readonly (string | null)[]): string {
  return `{${values.map((v) => (v === null ? 'NULL' : `"${v.split('\u0000').join('').replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`)).join(',')}}`;
}
