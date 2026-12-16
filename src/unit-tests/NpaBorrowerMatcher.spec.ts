import { describe, expect, it } from '@playwright/test';
import type { NpaBorrower } from '../models/NpaBorrower';
import { matchNpaBorrower, normalizeNpaBorrowerName } from '../services/NpaBorrowerMatcher';

const npa = (id: number, borrowerName: string): NpaBorrower => ({
  id,
  borrowerName,
  normalizedName: borrowerName.trim().toLowerCase(),
  hitCount: 0,
});

describe('NpaBorrowerMatcher', () => {
  it('normalizes accents, punctuation and repeated whitespace', () => {
    expect(normalizeNpaBorrowerName('  José   O’Neil, Jr. '))
      .toBe('jose o neil jr');
  });

  it('matches equivalent borrower-name presentation without fuzzy matching', () => {
    expect(matchNpaBorrower('Jane  Doe', [npa(1, 'JANE-DOE')]))
      .toEqual({ kind: 'MATCH', borrower: npa(1, 'JANE-DOE') });
    expect(matchNpaBorrower('Jane Doe', [npa(1, 'Jane Doe-Smith')]))
      .toEqual({ kind: 'NONE' });
  });

  it('returns ambiguous instead of selecting one of multiple canonical matches', () => {
    const result = matchNpaBorrower('Jane Doe', [
      npa(1, 'Jane-Doe'),
      npa(2, 'Jane Doe'),
    ]);
    expect(result.kind).toBe('AMBIGUOUS');
    if (result.kind === 'AMBIGUOUS') {
      expect(result.borrowers.map((borrower) => borrower.id)).toEqual([1, 2]);
    }
  });

  it('does not match a blank borrower name', () => {
    expect(matchNpaBorrower('   ', [npa(1, 'Jane Doe')])).toEqual({ kind: 'NONE' });
  });
});
