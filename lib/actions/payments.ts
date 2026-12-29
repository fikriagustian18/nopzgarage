"use server";

import { canWrite } from "@/lib/roles";
import { lockApprovalOrder } from "@/lib/orderApproval";
import { estimateItems } from "@/lib/customerNotice";

import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { createLog } from "@/lib/activityLog";

type TransactionClient = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

export type PaymentStatus = "UNPAID" | "PARTIAL" | "PAID";
const NON_CASH_PAYMENT_METHODS = ["TRANSFER", "QRIS", "CARD"] as const;

function requiresBankAccount(method: string): boolean {
  return NON_CASH_PAYMENT_METHODS.some((candidate) => candidate === method);
}

export interface CreatePaymentInput {
  amount: number;
  note?: string;
  orderId?: string;
  employeeId?: string;
  paymentMethod?: "CASH" | "TRANSFER" | "QRIS" | "CARD";
  bankAccountId?: string;
}

interface DecimalLike {
  toNumber(): number;
}

function toNumber(val: unknown): number {
  if (!val) {
    return 0;
  }
  if (typeof val === "number") {
    return val;
  }
  if (
    typeof val === "object" &&
    val !== null &&
    "toNumber" in val &&
    typeof (val as DecimalLike).toNumber === "function"
  ) {
    return (val as DecimalLike).toNumber();
  }
  return Number(val);
}

interface PaymentWithRelations {
  id: string;
  amount?: unknown;
  date?: unknown;
  createdAt?: unknown;
  paymentMethod?: string | null;
  bankAccountId?: string | null;
  order?: {
    [key: string]: unknown;
    totalPrice?: unknown;
    totalPaid?: unknown;
  } | null;
  employee?: Record<string, unknown> | null;
  bankAccount?: {
    [key: string]: unknown;
    currentBalance?: unknown;
  } | null;
  [key: string]: unknown;
}

function serializePayment(payment: PaymentWithRelations | null | undefined) {
  if (!payment) {
    return null;
  }
  return {
    ...payment,
    id: payment.id,
    amount: toNumber(payment.amount),
    date: payment.date instanceof Date ? payment.date.toISOString() : payment.date,
    createdAt: payment.createdAt instanceof Date ? payment.createdAt.toISOString() : payment.createdAt,
    order: payment.order ? {
      ...payment.order,
      totalPrice: toNumber(payment.order.totalPrice),
      totalPaid: toNumber(payment.order.totalPaid),
    } : null,
    employee: payment.employee ? {
      ...payment.employee,
    } : null,
    bankAccount: payment.bankAccount ? {
      ...payment.bankAccount,
      currentBalance: toNumber(payment.bankAccount.currentBalance),
    } : null,
  };
}

/**
 * Creates an order payment record and updates order payment status.
 * 
 * @param data - Payment input details.
 * @returns Success response with payment data.
 */
export async function createPayment(data: CreatePaymentInput) {
  try {
    const session = await auth();
    if (!session) {
      return { success: false, error: "Unauthenticated" };
    }
    if (session.user?.role !== "ADMIN") {
      return { success: false, error: "Access denied: You do not have permission to record payments." };
    }
    if (!data.orderId) {
      return {
        success: false,
        error: "Order ID is required",
      };
    }
    const paymentAmount = Number(data.amount);
    if (!Number.isFinite(paymentAmount) || paymentAmount <= 0) {
      return { success: false, error: "Payment amount must be greater than 0." };
    }
    const paymentMethod = data.paymentMethod || "CASH";
    const bankAccountId = requiresBankAccount(paymentMethod) ? data.bankAccountId : undefined;
    if (requiresBankAccount(paymentMethod) && !bankAccountId) {
      return { success: false, error: "Rekening tujuan wajib dipilih untuk pembayaran non-tunai." };
    }

    const result = await prisma.$transaction(async (tx: TransactionClient) => {
      await lockApprovalOrder(tx, data.orderId!);
      const payment = await tx.payment.create({
        data: {
          amount: paymentAmount,
          note: data.note,
          orderId: data.orderId!,
          type: "ORDER_PAYMENT",
          paymentMethod,
          bankAccountId: bankAccountId || null,
        },
      });

      return await handleOrderPayment(tx, data.orderId!, payment);
    }, {
      maxWait: 5000,
      timeout: 15000,
      isolationLevel: "Serializable",
    });

    revalidatePath("/admin/orders");
    revalidatePath("/admin/payroll");
    revalidatePath("/admin/reports");
    revalidatePath("/admin/settings");

    await createLog({
      action: "CREATE_PAYMENT",
      title: "Payment Received",
      details: `Payment of Rp ${Number(data.amount).toLocaleString('id-ID')} received via ${data.paymentMethod || 'CASH'}.`,
      metadata: { 
        paymentId: result?.id, 
        orderId: data.orderId, 
        method: data.paymentMethod 
      },
      userName: session.user?.employeeName || session.user?.email || "-",
      role: session.user?.role || "-"
    });

    return { success: true, payment: serializePayment(result) };
  } catch (error: unknown) {
    console.error("Create payment error:", error);
    const message = error instanceof Error ? error.message : "Failed to process payment";
    return { success: false, error: message };
  }
}

async function handleOrderPayment(
  tx: TransactionClient,
  orderId: string,
  payment: PaymentWithRelations
) {
  const order = await tx.order.findUnique({
    where: { id: orderId }
  });

  if (!order) {
    throw new Error("Order not found");
  }
  const estimate = estimateItems.safeParse(order.items);
  const needsApproval = order.activeApprovalVersion !== null ||
    (estimate.success && estimate.data.some(item => item.type === "part"));
  if (needsApproval && !["IN_PROGRESS", "READY", "COMPLETED"].includes(order.status)) {
    throw new Error("Pembayaran tersedia setelah pengerjaan dimulai.");
  }

  const amount = Number(payment.amount);
  const newTotalPaid = Number(order.totalPaid) + amount;
  const totalPrice = Number(order.totalPrice);

  if (amount > totalPrice - Number(order.totalPaid)) {
    throw new Error("Nominal pembayaran melebihi sisa tagihan order.");
  }

  if (payment.paymentMethod && requiresBankAccount(payment.paymentMethod) && payment.bankAccountId) {
    const balanceUpdate = await tx.account.updateMany({
      where: {
        id: payment.bankAccountId,
        type: "BANK",
        isActive: true,
      },
      data: { currentBalance: { increment: amount } },
    });
    if (balanceUpdate.count !== 1) {
      throw new Error("Rekening pembayaran tidak ditemukan, bukan rekening bank, atau sudah tidak aktif.");
    }
  }

  let paymentStatus: PaymentStatus = "UNPAID";
  if (newTotalPaid >= totalPrice) {
    paymentStatus = "PAID";
  } else if (newTotalPaid > 0) {
    paymentStatus = "PARTIAL";
  }

  await tx.order.update({
    where: { id: orderId },
    data: {
      totalPaid: newTotalPaid,
      paymentStatus,
    },
  });

  return serializePayment(payment);
}

export interface CreatePayrollPaymentInput {
  payrollId: string;
  amount: number;
  note?: string;
  paymentMethod?: "CASH" | "TRANSFER" | "QRIS" | "CARD";
  bankAccountId?: string;
}

/**
 * Creates a payroll payment and logs the disbursement.
 * 
 * @param data - Payroll payment input details.
 * @returns Success response with payment data.
 */
export async function createPayrollPayment(data: CreatePayrollPaymentInput) {
  try {
    const session = await auth();
    if (!session) {
      return { success: false, error: "Unauthenticated" };
    }
    if (!canWrite(session.user?.role, ["OWNER"])) {
      return { success: false, error: "Access denied: Only Owner can approve payroll payments." };
    }

    const amount = Number(data.amount);
    if (!data.payrollId || !Number.isFinite(amount) || amount <= 0) {
      return { success: false, error: "Payroll dan nominal pembayaran yang valid wajib diisi." };
    }
    const paymentMethod = data.paymentMethod || "CASH";
    const bankAccountId = requiresBankAccount(paymentMethod) ? data.bankAccountId : undefined;
    if (requiresBankAccount(paymentMethod) && !bankAccountId) {
      return { success: false, error: "Rekening sumber wajib dipilih untuk pembayaran non-tunai." };
    }

    const payment = await prisma.$transaction(async (tx) => {
      const payroll = await tx.payroll.findUnique({ where: { id: data.payrollId } });
      if (!payroll) {
        throw new Error("Slip payroll tidak ditemukan.");
      }

      const totalEarned = Number(payroll.totalEarned);
      const currentPaid = Number(payroll.totalPaid);
      const outstanding = totalEarned - currentPaid;
      if (amount > outstanding) {
        throw new Error(`Nominal pembayaran melebihi sisa payroll Rp ${outstanding.toLocaleString("id-ID")}.`);
      }

      if (bankAccountId) {
        const balanceUpdate = await tx.account.updateMany({
          where: {
            id: bankAccountId,
            type: "BANK",
            isActive: true,
            currentBalance: { gte: amount },
          },
          data: { currentBalance: { decrement: amount } },
        });
        if (balanceUpdate.count !== 1) {
          throw new Error("Rekening sumber tidak aktif, bukan rekening bank, atau saldonya tidak mencukupi.");
        }
      }

      const created = await tx.payment.create({
        data: {
          amount,
          type: "PAYROLL",
          note: data.note?.trim() || null,
          employeeId: payroll.employeeId,
          payrollId: payroll.id,
          paymentMethod,
          bankAccountId: bankAccountId || null,
        },
      });

      const totalPaid = currentPaid + amount;
      const status: "PARTIAL" | "PAID" = totalPaid >= totalEarned ? "PAID" : "PARTIAL";
      await tx.payroll.update({
        where: { id: payroll.id },
        data: { totalPaid, status },
      });

      if (status === "PAID" && payroll.details) {
        try {
          const details = JSON.parse(payroll.details) as { orderIds?: unknown } | null;
          const targetOrderIds: string[] = Array.isArray(details?.orderIds) ? (details.orderIds as string[]) : [];
          for (const orderId of targetOrderIds) {
            const order = await tx.order.findUnique({
              where: { id: orderId },
              select: { id: true, items: true },
            });
            if (order && Array.isArray(order.items)) {
              let modified = false;
              const rawItems = order.items as Array<Record<string, unknown>>;
              const updatedItems = rawItems.map((it) => {
                if (
                  it && typeof it === 'object' &&
                  ['fee', 'internal_fee'].includes(String(it.type || it.itemType || '').toLowerCase()) &&
                  it.employeeId === payroll.employeeId &&
                  !it.isPaid
                ) {
                  modified = true;
                  return { ...it, isPaid: true };
                }
                return it;
              });
              if (modified) {
                await tx.order.update({
                  where: { id: order.id },
                  data: { items: updatedItems as unknown as Prisma.InputJsonValue },
                });
              }
            }
          }
        } catch {
          // Ignore json parse error
        }
      }

      return created;
    }, {
      maxWait: 5000,
      timeout: 15000,
      isolationLevel: "Serializable",
    });

    revalidatePath("/admin/payroll");
    revalidatePath("/admin/employees/approval");
    revalidatePath("/admin/reports");
    revalidatePath("/admin/employees");

    await createLog({
      action: "PAYROLL_PAYMENT",
      title: "Payroll Payment",
      details: `Payroll payment of Rp ${Number(data.amount).toLocaleString('id-ID')} processed via ${data.paymentMethod || 'CASH'}.`,
      metadata: { paymentId: payment.id, payrollId: data.payrollId, employeeId: payment.employeeId },
      userName: session.user?.employeeName || session.user?.email || "-",
      role: session.user?.role || "-",
    });

    return { success: true, payment: serializePayment(payment) };
  } catch (error: unknown) {
    console.error("Create payroll payment error:", error);
    const message = error instanceof Error ? error.message : "Failed to process payroll payment";
    return { success: false, error: message };
  }
}

/**
 * Fetches payment history records with optional filters.
 * 
 * @param filters - Optional filters by orderId and date range.
 * @returns List of payments.
 */
export async function getPaymentHistory(filters?: {
  orderId?: string;
  dateFrom?: Date;
  dateTo?: Date;
}) {
  try {
    const session = await auth();
    if (!session || !["OWNER", "ADMIN"].includes(session.user?.role || "")) {
      return { success: false, error: "Access denied: You do not have permission to view payment history." };
    }
    const payments = await prisma.payment.findMany({
      where: {
        ...(filters?.orderId && { orderId: filters.orderId }),
        ...(filters?.dateFrom && {
          date: { gte: filters.dateFrom },
        }),
        ...(filters?.dateTo && {
          date: { lte: filters.dateTo },
        }),
      },
      include: {
        order: {
          select: {
            id: true,
            custName: true,
            vehicle: true,
            totalPrice: true,
          },
        },
        employee: {
          select: {
            id: true,
            name: true,
            role: true,
          },
        },
        bankAccount: true,
      },
      orderBy: {
        date: "desc",
      },
    });

    return { success: true, payments: payments.map(serializePayment) };
  } catch (error) {
    console.error("Get payment history error:", error);
    return { success: false, error: "Failed to load payment history" };
  }
}
