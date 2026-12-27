"use server";

import { auth } from "@/lib/auth";
import {
  calculatePeriodFinancialActivity,
  isCogsPayment,
} from "@/lib/finance/reportCalculations";
import { reportPeriod } from "@/lib/finance/reportDay";
import { prisma } from "@/lib/prisma";
import { serializeData } from "@/lib/utils";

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
    typeof (val as { toNumber: () => number }).toNumber === "function"
  ) {
    return (val as { toNumber: () => number }).toNumber();
  }
  return Number(val);
}

/**
 * Generates comprehensive financial reports including income statement and cash flow activity.
 * 
 * @param date - WIB calendar period: YYYY-MM-DD, YYYY-MM, or YYYY.
 * @returns Financial reports payload.
 */
export async function getFinancialReports(date: string) {
  try {
    const session = await auth();
    if (!session || session.user?.role !== "OWNER") {
      return { success: false, error: "Access denied: Only Owner can view financial reports." };
    }


    const range = reportPeriod(date);
    if (!range) return { success: false, error: "Tanggal laporan tidak valid." };

    const [allAccounts, payments] = await Promise.all([
      prisma.account.findMany({
        where: { type: { in: ["REVENUE", "EXPENSE", "COST_OF_GOODS_SOLD"] } },
        select: { code: true, name: true, type: true },
        orderBy: { code: "asc" },
      }),
      prisma.payment.findMany({
        where: { date: range, amount: { gt: 0 }, type: { in: ["ORDER_PAYMENT", "INCOME", "EXPENSE", "PAYROLL"] } },
        select: {
          id: true, date: true, amount: true, type: true, note: true, orderId: true, employeeId: true,
          order: { select: { items: true } },
        },
        orderBy: [{ date: "asc" }, { createdAt: "asc" }],
      }),
    ]);

    const activity = calculatePeriodFinancialActivity(payments);
    const {
      periodRevenue,
      periodExpense,
      serviceRevenue,
      partRevenue,
      unallocatedRevenue,
      salaryExpense,
      cogsExpense,
      operationalExpense,
    } = activity;

    const revenueAccounts = allAccounts.filter((account) => account.type === "REVENUE");
    const otherRevenueAccount = revenueAccounts.find(
      (account) => account.code !== "401" && account.code !== "402"
    );
    const fallbackRevenueCode =
      otherRevenueAccount?.code ??
      (revenueAccounts.some((account) => account.code === "401") ? "401" : revenueAccounts[0]?.code);

    const accountBalances = allAccounts.map((account) => {
      let balance = 0;

      // Dynamically calculate nominal balances for the selected period
      if (account.code === '401') {
        balance = serviceRevenue;
      } else if (account.code === '402') {
        balance = partRevenue;
      } else if (account.code === '501') {
        balance = salaryExpense;
      } else if (account.code === '502') {
        balance = operationalExpense;
      } else if (account.code === '511') {
        balance = cogsExpense;

      }

      if (account.code === fallbackRevenueCode) {
        balance += unallocatedRevenue;
      }

      return { ...account, balance };
    });

    const revenues = accountBalances.filter((account) => account.type === 'REVENUE');
    const expenses = accountBalances.filter((account) => ['EXPENSE', 'COST_OF_GOODS_SOLD'].includes(account.type));
    
    const totalRevenue = periodRevenue;
    const totalExpense = periodExpense;
    const netIncome = totalRevenue - totalExpense;

    const otherIncome = payments.reduce((total, payment) =>
      payment.type === "INCOME" ? total + Number(payment.amount) : total, 0);

    const beginningCash = null;
    const endingCash = null;

    const cashTransactions = payments.map((p) => {
      let classification: "REVENUE" | "PARTS" | "OPERATING" | "OTHER" = "OPERATING";
      if (p.type === 'ORDER_PAYMENT' || p.type === 'INCOME') {
        classification = p.type === "INCOME" ? "OTHER" : "REVENUE";
      } else if (isCogsPayment(p)) {
        classification = "PARTS";
      } else if (p.type === 'PAYROLL') {
        classification = "OPERATING";
      }

      const allocation = calculatePeriodFinancialActivity([p]);
      return {
        id: p.id,
        date: p.date.toISOString(),
        description: p.note || `Transaksi ${p.type}`,
        reference: p.orderId || p.employeeId || p.id,
        inflow: p.type === 'ORDER_PAYMENT' || p.type === 'INCOME' ? Number(p.amount) : 0,
        outflow: p.type === 'EXPENSE' || p.type === 'PAYROLL' ? Number(p.amount) : 0,
        classification,
        paymentType: p.type,
        allocation: {
          service: allocation.serviceRevenue,
          part: allocation.partRevenue,
          other: allocation.unallocatedRevenue,
        },
        balance: Number(p.amount)
      };
    });

    return {
      success: true,
      data: serializeData({
        incomeStatement: {
          revenues,
          expenses,
          totalRevenue,
          totalExpense,
          netIncome,
        },
        cashFlowStatement: {
          beginningCash,
          endingCash,
          inflowRevenue: periodRevenue - otherIncome,
          inflowOther: otherIncome,
          totalInflow: periodRevenue,
          outflowParts: cogsExpense,
          outflowOperating: Math.max(0, periodExpense - cogsExpense),
          outflowOther: 0,
          totalOutflow: periodExpense,
          netChange: periodRevenue - periodExpense,
          transactions: cashTransactions,
        }
      })
    };
  } catch (error) {
    console.error('Get financial reports error:', error);
    return { success: false, error: 'Gagal memuat laporan keuangan' };
  }
}

export async function getGeneralLedger() {
  try {
    const session = await auth();
    if (!session || session.user?.role !== 'OWNER') {
      return { success: false, error: 'Akses ditolak: Hanya Owner yang dapat mengakses jurnal akuntansi.' };
    }
    const payments = await prisma.payment.findMany({
      include: {
        bankAccount: true,
        employee: true,
        order: true,
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });

    const sanitizedJournals = payments.map((p: any) => ({
      id: p.id,
      date: p.createdAt instanceof Date ? p.createdAt.toISOString() : p.createdAt,
      createdAt: p.createdAt instanceof Date ? p.createdAt.toISOString() : p.createdAt,
      description: p.note || `Transaksi ${p.type}`,
      reference: p.orderId || p.employeeId || p.id,
      items: [
        {
          id: `${p.id}-1`,
          debit: p.type === 'ORDER_PAYMENT' || p.type === 'INCOME' ? toNumber(p.amount) : 0,
          credit: p.type === 'EXPENSE' || p.type === 'PAYROLL' ? toNumber(p.amount) : 0,
          account: {
            code: p.bankAccount?.code || '101',
            name: p.bankAccount?.name || 'Kas Utama',
          }
        }
      ]
    }));

    return { success: true, journals: serializeData(sanitizedJournals) };
  } catch (error) {
    console.error('Get ledger error:', error);
    return { success: false, error: 'Gagal memuat jurnal akuntansi' };
  }
}

export async function getOperationalReports(date: string) {
  try {
    const session = await auth();
    if (!session || session.user?.role !== 'OWNER') {
      return { success: false, error: 'Akses ditolak: Hanya Owner yang dapat mengakses laporan operasional.' };
    }

    const range = reportPeriod(date);
    if (!range) return { success: false, error: "Tanggal laporan tidak valid." };

    const orders = await prisma.order.findMany({
      where: { createdAt: range },
      select: {
        id: true, custName: true, vehicle: true, plateNumber: true, status: true, paymentStatus: true,
        createdAt: true, items: true, totalPrice: true,
        mechanic: { select: { name: true } },
        payments: {
          where: { date: range, type: "ORDER_PAYMENT", amount: { gt: 0 } },
          select: { paymentMethod: true },
          distinct: ["paymentMethod"],
          orderBy: { paymentMethod: "asc" },
        },
      },
      orderBy: { createdAt: "desc" },
    });

    const serializedOrders = orders.map(({ items, payments, ...order }) => ({
      ...order,
      totalPrice: toNumber(order.totalPrice),
      createdAt: order.createdAt.toISOString(),
      paymentMethods: payments.map(({ paymentMethod }) => paymentMethod),
      orderItems: (Array.isArray(items) ? items : []).flatMap((item) => {
        if (!item || typeof item !== "object" || Array.isArray(item)) return [];
        const type = String(item.type ?? item.itemType ?? "service").toLowerCase();
        if (type === "fee" || type === "internal_fee") return [];
        return [{
          itemName: String(item.name ?? item.itemName ?? "Item"),
          itemType: type === "sparepart" ? "part" : type,
        }];
      }),
    }));

    return { success: true, data: { orders: serializedOrders } };
  } catch (error) {
    console.error("Get operational reports error:", error);
    return { success: false, error: "Gagal memuat laporan operasional." };
  }
}
