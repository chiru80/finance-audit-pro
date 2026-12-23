import { it, expect } from 'vitest';
import { reportPages } from '../../../supabase/functions/_shared/report-pages';
it('includes every payment even when the server caps the returned rows', async () => {
  const source = Array.from({ length: 1051 }, (_, i) => i);
  const rows = await reportPages({
    range: async (from, to) => ({
      count: source.length,
      data: source.slice(from, Math.min(from + 100, to + 1)),
      error: null,
    }),
  });
  expect(rows).toEqual(source);
});
it('does not publish an incomplete total when a report page fails', async () => {
  await expect(
    reportPages({ range: async () => ({ data: null, error: { message: 'Unavailable' } }) }),
  ).rejects.toThrow('Unavailable');
});
