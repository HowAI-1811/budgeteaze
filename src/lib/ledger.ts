import { format, getDate, parseISO } from 'date-fns';
import type { CreditCard, Subscription, Transaction } from '../types';

// Older Log Payment entries allowed custom descriptions and had no source ID.
const paymentNote = 'Auto-added from Log Payment — covers charges on this statement not already itemized in the ledger.';

/** Keep legacy card and subscription rows in backups, outside ledger calculations. */
export const getLedgerTransactions = (
  transactions: Transaction[],
  subscriptions: Pick<Subscription, 'id'>[],
  cards: Pick<CreditCard, 'appliedPurchaseKeys'>[],
): Transaction[] => {
  // Include deleted subscriptions so their old charges never become manual bills.
  const subscriptionIds = new Set(subscriptions.map(s => s.id));
  // A partial backup can retain the card's purchase history without its subscription.
  for (const card of cards) {
    for (const key of card.appliedPurchaseKeys ?? []) {
      const purchase = /^(.+):\d{4}-(?:0[1-9]|1[0-2])$/.exec(key);
      if (purchase) subscriptionIds.add(purchase[1]);
    }
  }
  return transactions.filter(t => {
    if (t.accountType === 'credit_card') return false;
    if (t.recurringId && subscriptionIds.has(t.recurringId)) return false;
    return !(t.type === 'debit' && t.category === 'Credit Card' && t.notes === paymentNote);
  });
};

/** Project only manual recurring series when opening a month or restoring data. */
export const addMissingRecurringEntries = (
  transactions: Transaction[],
  subscriptions: Pick<Subscription, 'id'>[],
  month: Date,
  cards: Pick<CreditCard, 'appliedPurchaseKeys'>[],
): Transaction[] => {
  const ledger = getLedgerTransactions(transactions, subscriptions, cards);
  const seriesIds = new Set(ledger.filter(t => t.isRecurring && t.recurringId).map(t => t.recurringId!));
  const monthKey = format(month, 'yyyy-MM');
  const newEntries: Transaction[] = [];

  for (const id of seriesIds) {
    const series = ledger.filter(t => t.recurringId === id);
    if (series.some(t => t.date.startsWith(monthKey))) continue;

    const [template] = series.sort((a, b) => parseISO(b.date).getTime() - parseISO(a.date).getTime());
    const day = getDate(parseISO(template.date));
    const date = format(new Date(month.getFullYear(), month.getMonth(), day), 'yyyy-MM-dd');
    newEntries.push({ ...template, id: crypto.randomUUID(), date, paid: false });
  }

  return newEntries.length ? [...transactions, ...newEntries] : transactions;
};
