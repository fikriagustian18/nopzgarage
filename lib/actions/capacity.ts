'use server';

import { revalidatePath } from 'next/cache';

import { auth } from '@/lib/auth';
import { isRoleAllowed } from '@/lib/authCheck';
import { prisma } from '@/lib/prisma';
import { isQueueLimit, QUOTA_KEY } from '@/lib/queue';
import { lockQueue, readCapacity } from '@/lib/queueServer';

/** Public availability contains no customer details. */
export async function getCapacity(day?: string) {
  const date = day === undefined ? new Date() : new Date(`${day}T00:00:00+07:00`);
  if (day !== undefined && (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(date.getTime()))) {
    return null;
  }
  return readCapacity(date);
}

/** Apply the new limit to future admissions, preserving existing orders. */
export async function saveCapacity(value: unknown) {
  const session = await auth();
  if (!isRoleAllowed(session?.user?.role, ['OWNER', 'ADMIN']) || !isQueueLimit(value)) {
    return false;
  }
  await prisma.$transaction(async (tx) => {
    await lockQueue(tx);
    await tx.systemConfig.upsert({
      where: { key: QUOTA_KEY },
      update: { content: value },
      create: { key: QUOTA_KEY, content: value },
    });
  });
  revalidatePath('/admin/pelayanan');
  return true;
}
