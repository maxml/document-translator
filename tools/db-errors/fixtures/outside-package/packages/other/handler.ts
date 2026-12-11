// Fixture of the product check db-errors.
// It compares a library code and must be refused.
export function isDuplicate(error: { code?: string }): boolean {
  return error.code === 'P2002';
}
