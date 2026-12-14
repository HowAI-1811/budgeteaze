import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Transaction } from '../types';
import { addMissingRecurringEntries, getLedgerTransactions } from './ledger';

const manual: Transaction = {
  id: 'manual', description: 'Streaming', amount: 15, type: 'debit',
  date: '2026-05-15', isRecurring: true, recurringId: 'manual-series', paid: true,
};
const subscriptions = [
  { id: 'sub', cardId: 'card' },
  { id: 'deleted', deletedAt: '2026-06-01' },
];
const charges = [
  { ...manual, id: 'linked', recurringId: 'sub' },
  { ...manual, id: 'old', recurringId: 'deleted', paid: false },
];

test('legacy subscription entries stay out of the ledger even after deletion or restore', () => {
  const saved = [manual, ...charges];
  const backup = JSON.stringify({ transactions: saved, subscriptions });
  const restored = JSON.parse(backup);
  assert.deepEqual(getLedgerTransactions(restored.transactions, restored.subscriptions, []), [manual]);
  assert.equal(JSON.stringify(restored), backup);
});

test('custom payment labels are excluded only with the old card payment marker', () => {
  const bill: Transaction = {
    id: 'bill', description: 'Groceries', type: 'debit', category: 'Credit Card',
    amount: 25, date: '2026-05-10', paid: true,
  };
  const generated = {
    ...bill, id: 'payment',
    notes: 'Auto-added from Log Payment — covers charges on this statement not already itemized in the ledger.',
  };
  const similar = { ...bill, id: 'similar', description: 'Visa — other charges' };
  assert.deepEqual(getLedgerTransactions([generated, bill, similar], [], []), [bill, similar]);
});

test('opening a month carries forward only manual bills and preserves all saved history', () => {
  const month = new Date(2026, 5, 1);
  const saved = [manual, ...charges];
  const result = addMissingRecurringEntries(saved, subscriptions, month, []);
  assert.deepEqual(result.slice(0, saved.length), saved);
  assert.equal(result.length, saved.length + 1);
  const entry = result.at(-1)!;
  assert.notEqual(entry.id, manual.id);
  assert.deepEqual(entry, { ...manual, id: entry.id, date: '2026-06-15', paid: false });
  assert.equal(addMissingRecurringEntries(result, subscriptions, month, []), result);
});

test('the retired Card toggle cannot seed a new month, even when the payee matches a manual bill', () => {
  const card = { ...manual, id: 'legacy', recurringId: 'legacy-series', accountType: 'credit_card' as const };
  const saved = [card, manual];
  const next = addMissingRecurringEntries(saved, [], new Date(2027, 0, 1), []);
  assert.deepEqual(next.map(t => t.recurringId), ['legacy-series', 'manual-series', 'manual-series']);
  assert.deepEqual(getLedgerTransactions(next, [], []).map(t => t.id), [manual.id, next[2].id]);
});

test('card purchase history prevents a missing subscription from returning after rollback or restore', () => {
  const cards = [{ appliedPurchaseKeys: ['sub:2026-05', 'manual-series:invalid'] }];
  let saved = [manual, charges[0]];
  for (const month of [new Date(2026, 11, 1), new Date(2027, 0, 1), new Date(2027, 1, 1), new Date(2026, 11, 1)]) {
    saved = addMissingRecurringEntries(JSON.parse(JSON.stringify(saved)), [], month, cards);
  }
  assert.equal(saved.filter(t => t.recurringId === 'sub').length, 1);
  assert.deepEqual(getLedgerTransactions(saved, [], cards).map(t => t.date), [
    '2026-05-15', '2026-12-15', '2027-01-15', '2027-02-15',
  ]);
});
