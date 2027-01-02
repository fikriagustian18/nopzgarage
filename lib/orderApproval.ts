import "server-only";
import { createHash, randomBytes } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { estimateItems } from "./customerNotice";

export function approvalHash(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

export function newApprovalToken() {
  return randomBytes(32).toString("base64url");
}

export async function lockApprovalOrder(tx: Prisma.TransactionClient, orderId: string) {
  await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${orderId} FOR UPDATE`;
}

const PUBLIC_APPROVAL = {
  id: true,
  orderId: true,
  order: { select: { status: true, activeApprovalVersion: true } },
  version: true,
  status: true,
  items: true,
  quotedTotal: true,
} satisfies Prisma.OrderApprovalSelect;

/** Resolve the deadline of the presented token, not the latest delivery. */
export async function findApprovalByHash(db: Prisma.TransactionClient, tokenHash: string) {
  // Resends move a hash from current to previous, never in reverse.
  const current = await db.orderApproval.findUnique({
    where: { tokenHash },
    select: { ...PUBLIC_APPROVAL, expiresAt: true },
  });
  if (current) {
    return current;
  }
  const previous = await db.orderApprovalToken.findUnique({
    where: { tokenHash },
    select: { expiresAt: true, approval: { select: PUBLIC_APPROVAL } },
  });
  return previous && { ...previous.approval, expiresAt: previous.expiresAt };
}

/** Check again after locking the order: a decision or the deadline may have intervened. */
export function canAnswerApproval(approval: NonNullable<Awaited<ReturnType<typeof findApprovalByHash>>>) {
  return (
    approval.order.status === "ESTIMATED" &&
    approval.order.activeApprovalVersion === approval.version &&
    approval.status === "PENDING" &&
    approval.expiresAt.getTime() > Date.now()
  );
}

export function approvalLines(items: unknown) {
  return estimateItems.parse(items).map(({ sparePartId, serviceId, ...item }, index) => ({
    ...item,
    ...(sparePartId ? { sparePartId } : {}),
    ...(serviceId ? { serviceId } : {}),
    lineId: String(index),
  }));
}
