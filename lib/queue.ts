import type { Prisma } from '@prisma/client';

export const QUOTA_KEY = 'dailyQueueLimit';
export const DEFAULT_LIMIT = 10;

export const MECHANIC_FILTER = {
  isActive: true,
  user: { is: { isActive: true } },
  OR: ['mekanik', 'mechanic', 'teknisi'].map((title) => ({
    role: { contains: title, mode: 'insensitive' as const },
  })),
} satisfies Prisma.EmployeeWhereInput;

/** Reject fractional, zero and unsafe capacities. */
export function isQueueLimit(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

/** Use arrival day in WIB; legacy walk-ins have only a creation date. */
export function queueFilter(date: Date): Prisma.OrderWhereInput {
  const offset = 7 * 3600000;
  const day = 86400000;
  const start = Math.floor((date.getTime() + offset) / day) * day - offset;
  const range = { gte: new Date(start), lt: new Date(start + day) };
  return {
    status: { not: 'CANCELLED' },
    OR: [{ scheduledAt: range }, { scheduledAt: null, createdAt: range }],
  };
}

/** Lowering the limit never cancels an existing booking. */
export function availableSlots(used: number, limit: unknown = DEFAULT_LIMIT) {
  if (!isQueueLimit(limit)) {
    throw new Error('Invalid daily capacity');
  }
  return { limit, remaining: Math.max(0, limit - used) };
}
