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

export function approvalLines(items: unknown) {
  return estimateItems.parse(items).map(({ sparePartId, serviceId, ...item }, index) => ({
    ...item,
    ...(sparePartId ? { sparePartId } : {}),
    ...(serviceId ? { serviceId } : {}),
    lineId: String(index),
  }));
}
