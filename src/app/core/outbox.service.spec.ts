import { Injector, runInInjectionContext } from '@angular/core';
import { expect, it, vi } from 'vitest';
import { OutboxService, type PendingPayment } from './outbox.service';
import { CollectionService } from '../collection.service';
import { OfflineStatusService } from './offline-status.service';
import { IndexedDbService } from './indexed-db.service';

it('retains the original key and collection date after a lost acknowledgement', async () => {
  let row: PendingPayment | undefined;
  let online = false;
  const db = {
    getAll: async () => (row ? [row] : []),
    put: async (_: string, value: PendingPayment) => {
      row = { ...value, id: 1 };
    },
    delete: async () => {
      row = undefined;
    },
  };
  const recordWeeklyPayment = vi
    .fn()
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ success: true });
  const injector = Injector.create({
    providers: [
      { provide: IndexedDbService, useValue: db },
      { provide: CollectionService, useValue: { recordWeeklyPayment } },
      { provide: OfflineStatusService, useValue: { isOnline: () => online } },
    ],
  });
  const queue = runInInjectionContext(injector, () => new OutboxService());
  await queue.enqueue({
    customerId: 'c',
    method: 'cash',
    amountPaise: 50000,
    notes: null,
    reference: null,
    collectionDate: '2026-01-03',
  });
  const key = row?.requestKey;
  expect(key).toBeTruthy();
  online = true;
  expect((await queue.syncAll()).failed).toBe(1);
  expect((await queue.syncAll()).synced).toBe(1);
  for (const call of recordWeeklyPayment.mock.calls)
    expect(call[5]).toEqual({ requestKey: key, collectionDate: '2026-01-03' });
  expect(queue.pending()).toEqual([]);
});
