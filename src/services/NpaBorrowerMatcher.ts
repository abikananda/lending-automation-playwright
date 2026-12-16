import type { NpaBorrower } from '../models/NpaBorrower';

export type NpaBorrowerMatch =
  | { kind: 'NONE' }
  | { kind: 'MATCH'; borrower: NpaBorrower }
  | { kind: 'AMBIGUOUS'; borrowers: NpaBorrower[] };

/**
 * Canonicalize presentation differences only. This intentionally does not use
 * fuzzy/substring matching because a false positive can block a legitimate loan.
 */
export function normalizeNpaBorrowerName(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLocaleLowerCase('en')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

export function matchNpaBorrower(name: string, borrowers: NpaBorrower[]): NpaBorrowerMatch {
  const normalized = normalizeNpaBorrowerName(name);
  if (!normalized) return { kind: 'NONE' };

  const matches = borrowers.filter(
    (borrower) => normalizeNpaBorrowerName(borrower.borrowerName) === normalized,
  );

  if (matches.length === 0) return { kind: 'NONE' };
  if (matches.length > 1) return { kind: 'AMBIGUOUS', borrowers: matches };
  const borrower = matches.at(0);
  return borrower ? { kind: 'MATCH', borrower } : { kind: 'NONE' };
}
