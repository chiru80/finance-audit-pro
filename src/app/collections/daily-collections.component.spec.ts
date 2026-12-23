import { it, expect } from 'vitest';
import { totals } from './daily-collections.component';
import { chatId, message, type Dispatch } from '../../../supabase/functions/_shared/dispatch';

it('counts advance money separately from progress on due installments', () => {
  const row = {
    customer_id: '1',
    village_id: null,
    name: 'Sample',
    today: '2026-12-21',
    due: 20000,
    overdue: 10000,
    covered: 30000,
    collected: 70000,
  };
  expect(totals([row])).toEqual({
    due: 20000,
    covered: 30000,
    target: 50000,
    collected: 70000,
    percent: 60,
  });
  expect(totals([]).percent).toEqual(0);
});

const job: Dispatch = {
  event_key: 'receipt:abc',
  profile_id: 'owner',
  kind: 'receipt',
  phone: '9876543210',
  language: 'en',
  day: '2026-12-21',
  amount: 12345,
  balance: 55555,
  receipt_id: 'abc',
};
it('formats Indian local and international WhatsApp numbers', () => {
  expect(chatId('9876543210')).toEqual('919876543210@c.us');
  expect(chatId('+919876543210')).toEqual('919876543210@c.us');
  expect(() => chatId('invalid')).toThrow();
});
it.each(['receipt', 'due', 'overdue', 'statement', 'summary'] as const)(
  'formats %s in English and Telugu',
  (kind) => {
    const english = message({ ...job, kind });
    const telugu = message({ ...job, kind, language: 'te' });
    expect(english).toContain('₹123.45');
    expect(telugu).toMatch(/[\u0C00-\u0C7F]/);
    expect(telugu).toContain(job.day);
    expect(english).not.toContain(job.phone);
    expect(english.includes('₹555.55')).toBe(['statement', 'summary'].includes(kind));
  },
);
