import 'server-only';

import type { Prisma } from '@prisma/client';

import { prisma } from './prisma';
import { availableSlots, QUOTA_KEY, queueFilter } from './queue';

/** Serialize capacity edits and admissions until transaction commit. */
export async function lockQueue(tx: Prisma.TransactionClient) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(72831042)`;
}

/** Never fall back to a default on database errors. */
export async function readCapacity(date: Date, db: Prisma.TransactionClient = prisma) {
  const config = await db.systemConfig.findUnique({ where: { key: QUOTA_KEY } });
  const used = await db.order.count({ where: queueFilter(date) });
  return availableSlots(used, config?.content);
}
