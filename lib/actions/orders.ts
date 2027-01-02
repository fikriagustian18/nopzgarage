"use server";

import { canWrite } from "@/lib/roles";
import { approvalDraftError } from "@/lib/approvalDraft";

import { MECHANIC_FILTER } from '@/lib/queue';
import { lockQueue, readCapacity } from '@/lib/queueServer';
import { z } from "zod";
import type { Prisma } from '@prisma/client';
import { priceOrder, readServices, VEHICLES } from '@/lib/catalog';
import { bookingDate, estimateItems, mobileNumber } from "@/lib/customerNotice";
import { notifyCustomer } from "@/lib/notifyCustomer";
import { approvalHash, approvalLines, lockApprovalOrder, newApprovalToken } from "@/lib/orderApproval";
import { revalidatePath } from "next/cache";
import { format, startOfDay, endOfDay } from "date-fns";

import { auth } from "@/lib/auth";
import { isRoleAllowed } from "@/lib/authCheck";
import { prisma } from "@/lib/prisma";
import { serializeData, formatOrderNo } from "@/lib/utils";
import { calculateCommission, normalizeCommissionRate } from "@/lib/payroll/calculations";
import { getHolidaySettings } from "@/lib/actions/settings";
import { createLog } from "@/lib/activityLog";
import type { OrderStatus, ServiceType } from "@prisma/client";

// ==================== Interfaces ====================
export interface OrderItem {
  id?: string;
  name: string;
  qty: number;
  price: number;
  type: 'service' | 'part' | 'internal_fee';
  serviceId?: string;
  standaloneService?: boolean;
  sparePartId?: string;
  employeeId?: string; // Optional for internal_fee
}

export interface CreateOrderInput {
  custName: string;
  custPhone: string;
  vehicle: string;
  plateNumber?: string;
  complaint: string;
  serviceType: ServiceType;
  scheduledAt?: string | Date;
}

export interface UpdateEstimateInput {
  orderId: string;
  items: OrderItem[];
  scheduledAt?: Date;
}

export interface ProcessOrderInput {
  orderId: string;
  approvalVersion?: number;
  /** Older clients submitted only the approved subset, not the editor contents. */
  itemSource?: "editor";
  items: OrderItem[];
  mechanicId: string;
  fees?: {
    employeeId: string;
    name: string;
    amount?: number;
    note?: string; // Additional note (e.g. "High Difficulty")
  }[];
}

// ==================== Helper: Serialize Decimal ====================
function serializeOrder(order: unknown): any {
  if (!order) {
    return null;
  }
  return serializeData(order);
}

async function resolveItems(tx: Prisma.TransactionClient, input: unknown) {
  const result = estimateItems.safeParse(input);
  if (!result.success) {
    throw new Error('Periksa item dan jumlah pesanan.');
  }
  const ids = result.data.flatMap((item) => item.sparePartId ? [item.sparePartId] : []);
  const parts = await tx.sparePart.findMany({
    where: { id: { in: ids }, isActive: true },
    select: { id: true, name: true, sellPrice: true },
  });
  const config = await tx.systemConfig.findUnique({
    where: { key: 'services' },
    select: { content: true },
  });
  const priced = priceOrder(
    result.data,
    parts.map((part) => ({ ...part, sellPrice: Number(part.sellPrice) })),
    readServices(config?.content),
  );
  return priced.map((item, index) => ({
    ...item,
    ...(item.type === "service" && result.data[index].standaloneService ? { standaloneService: true } : {}),
  }));
}

/** Save a quote without consuming inventory or recording commission. */
export async function sendEstimate(input: unknown) {
  const session = await auth();
  if (!session?.user?.id || !canWrite(session.user.role, ["OWNER", "ADMIN"])) {
    return { success: false, error: "Akses ditolak." };
  }
  const parsed = z.object({ orderId: z.string().min(1), items: estimateItems }).safeParse(input);
  if (!parsed.success) {
    return { success: false, error: "Periksa nama, jumlah, dan harga item estimasi." };
  }
  const { orderId } = parsed.data;
  const issuedBy = session.user.id;
  try {
    const token = newApprovalToken();
    const { order, version } = await prisma.$transaction(async (tx) => {
      await lockApprovalOrder(tx, orderId);
      const current = await tx.order.findUniqueOrThrow({ where: { id: orderId } });
      const items = await resolveItems(tx, parsed.data.items);
      const totalPrice = items.reduce((sum, item) => sum + item.qty * item.price, 0);
      const previous = estimateItems.safeParse(current.items);
      const requiresApproval = current.activeApprovalVersion !== null || items.some(item => item.type === "part") ||
        (previous.success && previous.data.some(item => item.type === "part"));
      const version = requiresApproval ? (current.activeApprovalVersion ?? 0) + 1 : null;
      if (version !== null && Number(current.totalPaid) > 0) {
        throw new Error("Order dengan pembayaran perlu ditinjau sebelum menerbitkan ACC.");
      }
      const order = await tx.order.update({
        where: { id: orderId, status: { in: ['PENDING', 'CONFIRMED', 'QUEUE', 'ESTIMATED'] } },
        data: { status: 'ESTIMATED', items, totalPrice: version === null ? totalPrice : 0, activeApprovalVersion: version },
      });
      if (version !== null) {
        await tx.orderApproval.create({ data: {
          orderId, version, items: approvalLines(items), quotedTotal: totalPrice,
          issuedBy, tokenHash: approvalHash(token),
          expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
        } });
      }
      return { order, version };
    });
    const notice = await notifyCustomer(order, version === null ? undefined : { token, version });
    revalidatePath("/admin", "layout");
    return { success: true, notice };
  } catch {
    return { success: false, error: "Estimasi gagal disimpan. Periksa status order dan pilih ulang item sesuai harga katalog." };
  }
}

export async function getOrderApprovalSummary(orderId: string) {
  const session = await auth();
  if (!session || !canWrite(session.user?.role, ["OWNER", "ADMIN"])) {
    throw new Error("Akses ditolak.");
  }
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: { activeApprovalVersion: true } });
  if (!order) throw new Error("Order tidak ditemukan.");
  const version = order.activeApprovalVersion;
  if (version === null) return null;
  const approval = await prisma.orderApproval.findUnique({
    where: { orderId_version: { orderId, version } },
    select: {
      status: true,
      selectedIds: true,
      items: true,
      expiresAt: true,
      deliveryAttempt: true,
      order: { select: { status: true, activeApprovalVersion: true } },
      customerNote: true,
      decidedAt: true,
    },
  });
  if (!approval || approval.order.activeApprovalVersion !== version) {
    throw new Error("Estimasi aktif tidak ditemukan.");
  }
  const history = await prisma.orderApproval.findMany({
    where: { orderId, version: { lt: version } },
    orderBy: { version: "desc" },
    select: { version: true, status: true, decidedAt: true, customerNote: true },
    take: 20,
  });
  const invalidated = approval.order.status === "PENDING";
  return {
    version,
    invalidated,
    canResend: approval.order.status === "ESTIMATED" && approval.status === "PENDING",
    deliveryAttempt: approval.deliveryAttempt,
    customerNote: approval.customerNote,
    decidedAt: approval.decidedAt,
    status: invalidated
      ? "REVISION_REQUESTED"
      : approval.status === "PENDING" && approval.expiresAt <= new Date()
        ? "EXPIRED"
        : approval.status,
    items: approvalLines(approval.items).map((item) => ({
      ...item,
      selected: !invalidated && approval.selectedIds.includes(item.lineId),
    })),
    history,
  };
}

/** Issue a new link for the saved estimate without extending earlier links. */
export async function resendOrderApproval(orderId: string, version: number): Promise<{
  info: string;
  link?: string;
  attempt?: number;
}> {
  const session = await auth();
  if (!session || !canWrite(session.user?.role, ["OWNER", "ADMIN"])) {
    return { info: "Akses ditolak." };
  }
  if (typeof orderId !== "string" || !orderId.trim() || !Number.isSafeInteger(version) || version < 1) {
    return { info: "Periksa order dan versi estimasi." };
  }
  const origin = process.env.ORDER_APPROVAL_ORIGIN?.trim();
  if (!origin) {
    return { info: "Alamat tautan ACC belum dikonfigurasi." };
  }
  const url = URL.canParse(origin) ? new URL(origin) : null;
  if (!url || !["http:", "https:"].includes(url.protocol) || url.username || url.password ||
      url.pathname !== "/" || url.search || url.hash) {
    return { info: "Periksa konfigurasi alamat tautan ACC." };
  }
  const result = await prisma.$transaction(async (tx) => {
    await lockApprovalOrder(tx, orderId);
    const order = await tx.order.findUnique({ where: { id: orderId } });
    if (!order || order.status !== "ESTIMATED" || order.activeApprovalVersion !== version) return null;
    const approval = await tx.orderApproval.findUnique({ where: { orderId_version: { orderId, version } } });
    if (!approval || approval.status !== "PENDING") return null;
    if (!mobileNumber(order.custPhone)) {
      return { info: "Perbaiki nomor WhatsApp pelanggan, lalu pilih Kirim Estimasi." };
    }
    const now = new Date();
    const token = newApprovalToken();
    const updated = await tx.orderApproval.update({
      where: { id: approval.id },
      data: {
        previousTokens: {
          deleteMany: { expiresAt: { lte: now } },
          create: approval.expiresAt > now
            ? { tokenHash: approval.tokenHash, expiresAt: approval.expiresAt }
            : undefined,
        },
        tokenHash: approvalHash(token),
        deliveryAttempt: { increment: 1 },
        expiresAt: new Date(now.getTime() + 24 * 60 * 60 * 1000),
      },
      select: { deliveryAttempt: true },
    });
    return { order, token, attempt: updated.deliveryAttempt };
  });
  if (!result) return { info: "Estimasi sudah berubah atau sudah dijawab." };
  if (result.info !== undefined) {
    return { info: result.info };
  }
  const { order, token, attempt } = result;
  const notice = await notifyCustomer(order, { token, version, attempt });
  return { ...notice, attempt };
}

// ==================== Process Order (Estimation & Assignment) ====================
/**
 * Processes an order (Estimation & Assignment Step).
 * 
 * This function performs:
 * 1. Updates agreed service/part items.
 * 2. Decrements spare part stock in real-time (if parts are included).
 * 3. Records Cost of Goods Sold (COGS) expense payments.
 * 4. Records mechanic commission/fee (Accrual Basis - Fee Payable).
 * 5. Updates order status to 'IN_PROGRESS'.
 * 
 * @param {ProcessOrderInput} data - Process order data.
 * @returns {Object} Result of the processed order.
 */
export async function processOrder(data: ProcessOrderInput): Promise<
  | { success: true; order: unknown; notice: Awaited<ReturnType<typeof notifyCustomer>> }
  | { success: false; error: string }
> {
  try {
    const session = await auth();
    if (!session || !canWrite(session.user?.role, ['OWNER', 'ADMIN'])) {
      return { success: false, error: 'Access denied: Only Owner and Admin can process orders.' };
    }
    const { orderId, items, mechanicId, fees } = data;

    if (!orderId || !mechanicId || !Array.isArray(items) || items.length === 0) {
      return { success: false, error: 'Order, mekanik, dan minimal satu item wajib diisi.' };
    }

    const processedOrder = await prisma.$transaction(async (tx) => {
      await lockApprovalOrder(tx, orderId);
      const existingOrder = await tx.order.findUnique({
        where: { id: orderId },
        select: { status: true, activeApprovalVersion: true, items: true },
      });
      if (!existingOrder) {
        throw new Error('Order tidak ditemukan.');
      }
      if (!['PENDING', 'CONFIRMED', 'QUEUE', 'ESTIMATED'].includes(existingOrder.status)) {
        throw new Error('Order yang sudah diproses tidak dapat diproses ulang.');
      }
      const version = existingOrder.activeApprovalVersion;
      let customerItems;
      if (version !== null) {
        const approval = await tx.orderApproval.findUnique({ where: { orderId_version: { orderId, version } } });
        if (existingOrder.status !== "ESTIMATED" || data.approvalVersion !== version || !approval || approval.processedAt ||
            !["APPROVED", "PARTIALLY_APPROVED"].includes(approval.status)) {
          throw new Error("Muat ulang order dan pastikan estimasi terbaru sudah disetujui.");
        }
        if (data.itemSource !== "editor") {
          throw new Error("Muat ulang halaman sebelum memproses estimasi terbaru.");
        }
        const lines = approvalLines(approval.items);
        const draftError = approvalDraftError(items, lines);
        if (draftError) {
          throw new Error(draftError);
        }
        const selected = lines.filter((item) => approval.selectedIds.includes(item.lineId));
        customerItems = await resolveItems(tx, selected);
        if (customerItems.some((item, index) => item.price !== selected[index].price)) {
          throw new Error("Harga berubah. Kirim estimasi baru.");
        }
        await tx.orderApproval.update({ where: { id: approval.id }, data: { processedAt: new Date() } });
      } else {
        customerItems = await resolveItems(tx, items);
        const previous = estimateItems.safeParse(existingOrder.items);
        if (customerItems.some(item => item.type === "part") ||
            (previous.success && previous.data.some(item => item.type === "part"))) {
          throw new Error("Kirim estimasi sparepart dan tunggu ACC pelanggan.");
        }
      }
      const totalPrice = customerItems.reduce((sum, item) => sum + item.qty * item.price, 0);

      const claimedOrder = await tx.order.updateMany({
        where: {
          id: orderId,
          status: { in: ['PENDING', 'CONFIRMED', 'QUEUE', 'ESTIMATED'] },
        },
        data: { status: 'IN_PROGRESS' },
      });
      if (claimedOrder.count !== 1) {
        throw new Error('Order sedang atau sudah diproses oleh permintaan lain.');
      }

      const leadMechanic = await tx.employee.findFirst({
        where: { id: mechanicId, ...MECHANIC_FILTER },
        select: { id: true },
      });
      if (!leadMechanic) {
        throw new Error('Mekanik penanggung jawab tidak valid atau tidak aktif.');
      }

      // 2. Process Items & Update Stock
      const processedCustomerItems: Record<string, unknown>[] = [];
      for (const item of customerItems) {
        let sparePartId: string | null = null;
        
        // Check if this is a part
        if (item.type === 'part') {
          const part = await tx.sparePart.findUnique({ where: { id: item.sparePartId } });
          if (!part) {
            throw new Error(`Sparepart ${item.name} tidak ditemukan.`);
          }

          sparePartId = part.id;

          // Decrement atomically so two concurrent orders cannot oversell.
          const stockUpdate = await tx.sparePart.updateMany({
            where: { id: part.id, isActive: true, sellPrice: item.price, stock: { gte: item.qty } },
            data: { stock: { decrement: item.qty } }
          });
          if (stockUpdate.count !== 1) {
            const latestPart = await tx.sparePart.findUnique({
              where: { id: part.id },
              select: { stock: true },
            });
            throw new Error(`Stok ${item.name} tidak cukup. Sisa: ${latestPart?.stock ?? 0}`);
          }

          // === COGS (Cost of Goods Sold) RECORD ===
          const hpp = Number(part.buyPrice) * item.qty;
          await tx.payment.create({
            data: {
              type: 'EXPENSE',
              amount: hpp,
              note: `HPP - ${part.name} (${item.qty} ${part.unit}) - Order #${orderId.slice(-6)}`,
              orderId,
            }
          });
        }

        processedCustomerItems.push({
          id: crypto.randomUUID(),
          name: item.name.trim(),
          qty: Number(item.qty),
          price: Number(item.price),
          totalPrice: Number(item.qty) * Number(item.price),
          type: item.type,
          sparePartId,
          ...(item.serviceId && { serviceId: item.serviceId }),
        });
      }

      // 3. Process Order Fees
      let totalFeeAmount = 0;
      const feeItems: any[] = [];
      if (fees && fees.length > 0) {
        const feeEmployeeIds = fees.map((fee) => fee.employeeId).filter(Boolean);
        if (new Set(feeEmployeeIds).size !== feeEmployeeIds.length) {
          throw new Error('Karyawan pada alokasi komisi tidak boleh duplikat.');
        }
        const feeEmployees = await tx.employee.findMany({
          where: { id: { in: feeEmployeeIds }, ...MECHANIC_FILTER },
          select: { id: true, name: true, salaryType: true, commissionRate: true },
        });
        const employeeById = new Map(feeEmployees.map((employee) => [employee.id, employee]));
        const serviceSubtotal = customerItems
          .filter((item) => item.type === 'service')
          .reduce((sum, item) => sum + Number(item.qty) * Number(item.price), 0);

        for (const fee of fees) {
          const employee = employeeById.get(fee.employeeId);
          if (!employee || employee.salaryType !== 'COMMISSION') {
            throw new Error('Alokasi komisi hanya dapat diberikan kepada karyawan aktif dengan skema COMMISSION.');
          }
          let rate: number;
          try {
            rate = normalizeCommissionRate(employee.commissionRate);
          } catch {
            throw new Error(`Rate komisi ${employee.name} harus berada pada rentang 0-100%.`);
          }
          const feeAmount = calculateCommission(serviceSubtotal, rate);
          if (feeAmount > 0) {
            feeItems.push({
              id: crypto.randomUUID(),
              name: fee.note?.trim() || `Komisi ${rate}%: ${employee.name}`,
              qty: 1,
              price: feeAmount,
              totalPrice: feeAmount,
              type: 'fee',
              employeeId: fee.employeeId,
              employeeName: employee.name,
              isPaid: false,
            });
            totalFeeAmount += feeAmount;
          }
        }
      }

      const allItems = [...processedCustomerItems, ...feeItems];

      // 4. Update Order Header with JSON items
      const order = await tx.order.update({
        where: { id: orderId },
        data: {
          items: allItems as unknown as Parameters<typeof tx.order.update>[0]['data']['items'],
          totalPrice,
          mechanicId,
          status: 'IN_PROGRESS',
        },
        include: { mechanic: true }
      });

      return { order, totalFeeAmount };
    }, {
      maxWait: 5000, // Maximum time to wait for a transaction slot (5s)
      timeout: 15000, // Maximum time for the transaction to complete (15s - Accelerate limit)
    });

    await createLog({
      action: "PROCESS_ORDER",
      title: "Order Processed",
      details: `Order processed. Total: Rp ${Number(processedOrder.order.totalPrice).toLocaleString('id-ID')}. Stock updated. Fees: Rp ${processedOrder.totalFeeAmount.toLocaleString('id-ID')} (Recorded to Accounting).`,
      metadata: { orderId: processedOrder.order.id, fees: processedOrder.totalFeeAmount },
      userName: session.user?.employeeName || session.user?.email || "Admin",
      role: session.user?.role || "ADMIN",
    });

    return { success: true, order: serializeOrder(processedOrder.order), notice: await notifyCustomer(processedOrder.order) };

  } catch (error: unknown) {
    console.error('Process order error:', error);
    const message = error instanceof Error ? error.message : 'Gagal memproses order';
    return { success: false, error: message };
  }
}

// ==================== Finish Order (Work Completed) ====================
/**
 * Marks an order as completed (READY).
 * Vehicle is ready for customer pickup/payment.
 * 
 * @param {string} orderId - Order ID.
 * @returns {Object} Updated order.
 */
export async function finishOrder(orderId: string) {
  try {
    const session = await auth();
    if (!session || !canWrite(session.user?.role, ['OWNER', 'ADMIN'])) {
      return { success: false, error: 'Access denied: Only Owner and Admin can mark order finished.' };
    }
    const order = await prisma.order.update({
      where: { id: orderId, status: 'IN_PROGRESS' },
      data: {
        status: 'READY', // Ready for pickup/payment
      },
      include: {
        mechanic: true,
        payments: true,
      },
    });

    revalidatePath('/admin/orders');
    revalidatePath('/admin/orders/kanban');
    
    await createLog({
        action: "FINISH_ORDER",
        title: "Order Finished",
        details: `Order #${order.id.slice(-6)} marked as READY.`,
        metadata: { orderId: order.id },
        userName: session.user?.employeeName || session.user?.email || "-",
        role: session.user?.role || "-"
      });
    
    return { success: true, order: serializeOrder(order), notice: await notifyCustomer(order) };
  } catch (error) {
    console.error('Finish order error:', error);
    return { success: false, error: 'Gagal menyelesaikan order' };
  }
}

// ==================== Close Order (Handover / Complete) ====================
/**
 * Closes an order finally (COMPLETED).
 * Usually done after full payment and vehicle handover.
 * 
 * @param {string} orderId - Order ID.
 * @returns {Object} Updated order.
 */
export async function closeOrder(orderId: string) {
  try {
    const session = await auth();
    if (!session || !canWrite(session.user?.role, ['OWNER', 'ADMIN'])) {
      return { success: false, error: 'Access denied: Only Owner and Admin can close order.' };
    }
    const currentOrder = await prisma.order.findUnique({
      where: { id: orderId },
      select: { status: true, paymentStatus: true },
    });
    if (!currentOrder) {
      return { success: false, error: 'Order tidak ditemukan.' };
    }
    if (currentOrder.status !== 'READY') {
      return { success: false, error: 'Order hanya dapat ditutup setelah berstatus READY.' };
    }
    if (currentOrder.paymentStatus !== 'PAID') {
      return { success: false, error: 'Order hanya dapat ditutup setelah pembayaran lunas.' };
    }
    const order = await prisma.order.update({
      where: { id: orderId, status: 'READY', paymentStatus: 'PAID' },
      data: {
        status: 'COMPLETED', // Transaction complete, unit handed over
      },
      include: {
        mechanic: true,
        payments: true,
      },
    });

    revalidatePath('/admin/orders');
    revalidatePath('/admin/orders/kanban');
    
    await createLog({
        action: "CLOSE_ORDER",
        title: "Order Completed",
        details: `Order #${order.id.slice(-6)} closed (Handover complete).`,
        metadata: { orderId: order.id },
        userName: session.user?.employeeName || session.user?.email || "-",
        role: session.user?.role || "-"
      });
    
    return { success: true, order: serializeOrder(order) };
  } catch (error) {
    console.error('Close order error:', error);
    return { success: false, error: 'Gagal menutup order' };
  }
}

// ==================== Public Booking (Landing Page) ====================
/**
 * Creates a new booking from the public landing page.
 * Initial status: PENDING.
 * 
 * @param {CreateOrderInput} data - Booking data.
 * @returns {Object} New order.
 */
export async function createBooking(data: CreateOrderInput) {
  try {
    if (!VEHICLES.includes(data.vehicle)) {
      return { success: false, error: 'Pilih motor dari daftar kendaraan.' };
    }
    const holiday = await getHolidaySettings();
    if (holiday.isHoliday) {
      const reasonText = holiday.reason ? `: ${holiday.reason}` : "";
      const openAtText = holiday.openAt ? ` Bengkel buka kembali: ${holiday.openAt}.` : "";
      return {
        success: false,
        code: "GARAGE_CLOSED",
        error: `Bengkel sedang libur/tutup${reasonText}.${openAtText} Silakan coba lagi nanti.`
      };
    }

    if (typeof data.scheduledAt !== 'string' && !(data.scheduledAt instanceof Date)) {
      return { success: false, error: 'Tanggal kedatangan wajib diisi.' };
    }
    const arrival = bookingDate(data.scheduledAt);
    if (!arrival || !Number.isFinite(arrival.getTime())) {
      return { success: false, error: 'Tanggal kedatangan tidak valid.' };
    }
    const order = await admitOrder(data, arrival);
    if (!order) {
      return { success: false, code: 'QUEUE_FULL', error: 'Kuota antrean penuh. Pilih tanggal lain.' };
    }

    // Calculate queue number based on today's count
    const today = new Date();
    const start = new Date(today.setHours(0, 0, 0, 0));
    const end = new Date(today.setHours(23, 59, 59, 999));
    const todayBookingsCount = await prisma.order.count({
      where: {
        createdAt: {
          gte: start,
          lte: end
        }
      }
    });
    const queueNumber = `Q-${String(todayBookingsCount).padStart(2, '0')}`;

    revalidatePath('/');
    revalidatePath('/kanban');
    
    await createLog({
        action: "CREATE_BOOKING",
        title: "New Booking",
        details: `Booking received from ${data.custName} (${data.vehicle}) with Queue: ${queueNumber}`,
        metadata: { orderId: order.id, queueNumber },
        userName: "Customer",
        role: "GUEST"
      });
    
    const serialized = serializeOrder(order);
    const orderNumber = formatOrderNo(order.id);
    return { success: true, order: { ...serialized, queueNumber, orderNumber } };
  } catch (error) {
    console.error('Create booking error:', error);
    return { success: false, error: 'Gagal membuat booking' };
  }
}

// ==================== Confirm Order ====================
/**
 * Confirms an incoming booking into the active queue (CONFIRMED).
 * 
 * @param {string} orderId - Order ID.
 * @returns {Object} Updated order.
 */
export async function confirmOrder(orderId: string) {
  try {
    const session = await auth();
    if (!session || !canWrite(session.user?.role, ['OWNER', 'ADMIN'])) {
      return { success: false, error: 'Access denied: Only Owner and Admin can confirm order.' };
    }
    const order = await prisma.order.update({
      where: { id: orderId, activeApprovalVersion: null, status: { in: ['PENDING', 'QUEUE', 'CONFIRMED'] } },
      data: { status: 'CONFIRMED' },
      include: { mechanic: true, payments: true }
    });

    revalidatePath('/admin/orders');
    
    await createLog({
        action: "CONFIRM_ORDER",
        title: "Order Confirmed",
        details: `Order confirmed.`,
        metadata: { orderId: order.id },
        userName: session.user?.employeeName || session.user?.email || "-",
        role: session.user?.role || "-"
      });
    
    return { success: true, order: serializeOrder(order), notice: await notifyCustomer(order) };
  } catch (error) {
    console.error('Confirm order error:', error);
    return { success: false, error: 'Gagal konfirmasi order' };
  }
}

// ==================== Update Status (Kanban) ====================
/**
 * Updates order status (Kanban Drag & Drop).
 * Can also assign/reassign mechanic.
 * 
 * @param {string} orderId - Order ID.
 * @param {OrderStatus} newStatus - New status.
 * @param {string} mechanicId - Optional new mechanic ID.
 * @returns {Object} Updated order.
 */
export async function updateOrderStatus(
  orderId: string, 
  newStatus: OrderStatus,
  mechanicId?: string
) {
  try {
    const session = await auth();
    if (!session || !canWrite(session.user?.role, ['OWNER', 'ADMIN'])) {
      return { success: false, error: 'Access denied: You do not have authorization to update order status.' };
    }
    const validStatuses: OrderStatus[] = [
      'PENDING', 'ESTIMATED', 'CONFIRMED', 'QUEUE', 'IN_PROGRESS', 'READY', 'COMPLETED', 'CANCELLED'
    ];
    if (!validStatuses.includes(newStatus)) {
      return { success: false, error: 'Status order tidak valid.' };
    }
    if (mechanicId && !(await prisma.employee.findFirst({
      where: { id: mechanicId, ...MECHANIC_FILTER },
      select: { id: true },
    }))) {
      return { success: false, error: 'Mekanik atau akun tidak aktif atau tidak valid.' };
    }
    if (newStatus === 'IN_PROGRESS') {
      return { success: false, error: "Gunakan aksi Proses Order untuk memulai pekerjaan." };
    }
    if (newStatus === 'COMPLETED') {
      const currentOrder = await prisma.order.findUnique({
        where: { id: orderId },
        select: { status: true, paymentStatus: true },
      });
      if (!currentOrder || currentOrder.status !== 'READY' || currentOrder.paymentStatus !== 'PAID') {
        return { success: false, error: 'Order hanya dapat diselesaikan dari status READY setelah pembayaran lunas.' };
      }
    }
    const order = await prisma.order.update({
      where: newStatus === 'COMPLETED'
        ? { id: orderId, status: 'READY', paymentStatus: 'PAID' }
        : newStatus === 'READY'
          ? { id: orderId, status: 'IN_PROGRESS' }
          : { id: orderId, activeApprovalVersion: null, status: { in: ['PENDING', 'QUEUE', 'CONFIRMED'] } },
      data: {
        status: newStatus,
        ...(mechanicId && { mechanicId }),
      },
      include: {
        mechanic: true,
        payments: true,
      },
    });

    revalidatePath('/admin/orders'); 
    revalidatePath('/admin/orders/kanban');
    revalidatePath('/kanban');
    
    await createLog({
        action: "UPDATE_STATUS",
        title: "Status Updated",
        details: `Order status changed to ${newStatus}`,
        metadata: { orderId: order.id, status: newStatus },
        userName: session.user?.employeeName || session.user?.email || "-",
        role: session.user?.role || "-"
      });
    
    return { success: true, order: serializeOrder(order), notice: await notifyCustomer(order) };
  } catch (error) {
    console.error('Update status error:', error);
    return { success: false, error: 'Gagal update status' };
  }
}

// ==================== Get All Orders (Admin) ====================
/**
 * Retrieves order list for admin page.
 * Supports filtering by status, service type, date range, and search.
 * 
 * @param {Object} filters - Search filters.
 * @returns {Object} Order list.
 */
export async function getAdminOrders(filters?: {
  status?: OrderStatus;
  serviceType?: ServiceType;
  dateFrom?: Date;
  dateTo?: Date;
  search?: string;
  limit?: number;
  mechanicId?: string;
}) {
  try {
    const session = await auth();
    if (!session || !isRoleAllowed(session.user?.role, ['OWNER', 'ADMIN'])) {
      return { success: false, error: 'Access denied: Only Owner and Admin can access order list.' };
    }
    const whereClause: Record<string, unknown> = {
      ...(filters?.status && { status: filters.status }),
      ...(filters?.serviceType && { serviceType: filters.serviceType }),
      ...(filters?.dateFrom && { createdAt: { gte: filters.dateFrom } }),
      ...(filters?.dateTo && { createdAt: { lte: filters.dateTo } }),
      ...(filters?.mechanicId && { mechanicId: filters.mechanicId }),
    };

    if (filters?.search) {
      whereClause.OR = [
        { custName: { contains: filters.search, mode: 'insensitive' } },
        { plateNumber: { contains: filters.search, mode: 'insensitive' } },
        { vehicle: { contains: filters.search, mode: 'insensitive' } },
        { id: { contains: filters.search, mode: 'insensitive' } },
      ];
    }

    // Default limit 50 to prevent memory limits
    const limit = filters?.limit || 50;

    const orders = await prisma.order.findMany({
      where: whereClause,
      take: limit,
      include: {
        mechanic: true,
        payments: { orderBy: { date: 'desc' } },
      },
      orderBy: { createdAt: 'desc' },
    });

    const ordersWithNumbers = orders.map(serializeOrder);
    const ordersWithQueueNumbers = await addQueueNumbersToOrders(ordersWithNumbers);
    return { success: true, orders: ordersWithQueueNumbers };
  } catch (error) {
    console.error('Get admin orders error:', error);
    return { success: false, error: 'Gagal load orders' };
  }
}

// ==================== Get Single Order ====================
/**
 * Retrieves complete details of a single order.
 * Includes mechanic data, payment history, spare part items, and commission fees.
 * 
 * @param {string} orderId - Order ID.
 * @returns {Object} Order details.
 */
export async function getOrderDetail(orderId: string) {
  try {
    const session = await auth();
    if (!session || !isRoleAllowed(session.user?.role, ['OWNER', 'ADMIN'])) {
      return { success: false, error: 'Access denied: Only Owner and Admin can view order details.' };
    }
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      include: {
        mechanic: true,
        payments: { orderBy: { date: 'desc' } },
      },
    });

    if (!order) {
      return { success: false, error: 'Order not found' };
    }

    const rawItems = Array.isArray(order.items) ? order.items : [];
    const customerItems = rawItems.filter((item: any) => {
      const type = String(item?.type || item?.itemType || "").toLowerCase();
      return type !== "fee" && type !== "internal_fee";
    });
    const feeItems = rawItems.filter((item: any) => {
      const type = String(item?.type || item?.itemType || "").toLowerCase();
      return type === "fee" || type === "internal_fee";
    });

    const mapItem = (item: any, idx: number) => ({
      id: item.id || `item-${idx}`,
      itemName: item.name || item.itemName || "Item",
      quantity: Number(item.qty || item.quantity || 1),
      unitPrice: Number(item.price || item.unitPrice || 0),
      totalPrice: Number(item.qty || item.quantity || 1) * Number(item.price || item.unitPrice || 0),
      itemType: item.type || item.itemType || "service",
      employeeId: item.employeeId,
      employeeName: item.employeeName,
      sparePartId: item.sparePartId,
      isPaid: Boolean(item.isPaid),
    });

    const normalizedOrder = {
      ...order,
      orderItems: customerItems.map(mapItem),
      orderFees: feeItems.map(mapItem),
      allItems: rawItems.map(mapItem),
    };

    return { success: true, order: serializeData(normalizedOrder) };
  } catch (error) {
    console.error('Get order detail error:', error);
    return { success: false, error: 'Gagal load detail order' };
  }
}

// ==================== Get Public Kanban ====================
/**
 * Retrieves order data for public workshop Kanban Board.
 * Displays queue, in-progress, and ready items.
 * License plate numbers are partially masked for privacy.
 * 
 * @returns {Object} Public kanban order list.
 */
export async function getPublicKanbanOrders() {
  try {
    const orders = await prisma.order.findMany({
      where: {
        status: {
          in: ['QUEUE', 'IN_PROGRESS', 'READY'],
        },
      },
      select: {
        id: true,
        vehicle: true,
        serviceType: true,
        status: true,
        plateNumber: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'asc' },
    });

    const maskedOrders = orders.map((order) => ({
      ...order,
      plateNumber: order.plateNumber 
        ? order.plateNumber.slice(-3) 
        : order.id.slice(-3),
    }));

    const ordersWithQueueNumbers = await addQueueNumbersToOrders(maskedOrders);
    return { success: true, orders: ordersWithQueueNumbers };
  } catch (error) {
    console.error('Get public kanban error:', error);
    return { success: false, error: 'Gagal load kanban' };
  }
}

// ==================== Create Order (Admin) ====================
/**
 * Creates an order manually from admin dashboard.
 * 
 * @param {CreateOrderInput} data - Order data.
 * @returns {Object} New order.
 */
export async function createOrder(data: CreateOrderInput) {
  try {
    const session = await auth();
    if (!session || !canWrite(session.user?.role, ['ADMIN'])) {
      return { success: false, error: 'Access denied: Only Admin can create orders.' };
    }
    if (!VEHICLES.includes(data.vehicle)) {
      return { success: false, error: 'Pilih motor dari daftar kendaraan.' };
    }
    const order = await admitOrder(data, new Date());
    if (!order) {
      return { success: false, code: 'QUEUE_FULL', error: 'Kuota antrean penuh. Pilih tanggal lain.' };
    }

    revalidatePath('/admin/orders');
    
    await createLog({
        action: "CREATE_ORDER",
        title: "Order Created",
        details: `New order created for ${data.custName} (${data.vehicle})`,
        metadata: { orderId: order.id },
        userName: session.user?.employeeName || session.user?.email || "-",
        role: session.user?.role || "-"
      });

    return { success: true, order: serializeOrder(order) };
  } catch (error) {
    return { success: false, error: 'Gagal membuat order' };
  }
}

// ==================== Update Order ====================
/**
 * Updates basic order information.
 * 
 * @param {string} orderId - Order ID.
 * @param {Partial<CreateOrderInput>} data - Updated data.
 * @returns {Object} Updated order.
 */
export async function updateOrder(orderId: string, data: Partial<CreateOrderInput>) {
  try {
    const session = await auth();
    if (!session || !canWrite(session.user?.role, ['ADMIN'])) {
      return { success: false, error: 'Access denied: Only Admin can update orders.' };
    }
    if (data.vehicle !== undefined && !VEHICLES.includes(data.vehicle)) {
      return { success: false, error: 'Pilih motor dari daftar kendaraan.' };
    }
    const order = await prisma.$transaction(async tx => {
      await lockApprovalOrder(tx, orderId);
      const current = await tx.order.findUniqueOrThrow({ where: { id: orderId } });
      const version = current.activeApprovalVersion;
      if (version !== null) {
        if (!["PENDING", "ESTIMATED"].includes(current.status)) {
          throw new Error("Order dengan ACC yang sudah dikerjakan tidak dapat direvisi.");
        }
        await tx.orderApproval.update({
          where: { orderId_version: { orderId, version } },
          data: {
            tokenHash: approvalHash(newApprovalToken()),
            expiresAt: new Date(),
            previousTokens: { deleteMany: {} },
          },
        });
      }
      return tx.order.update({
        where: { id: orderId },
        data: {
          ...(version !== null && { status: "PENDING" as const }),
          ...(data.custName && { custName: data.custName }),
          ...(data.custPhone && { custPhone: data.custPhone }),
          ...(data.vehicle && { vehicle: data.vehicle }),
          ...(data.plateNumber !== undefined && { plateNumber: data.plateNumber }),
          ...(data.complaint && { complaint: data.complaint }),
          ...(data.serviceType && { serviceType: data.serviceType }),
        },
        include: {
          mechanic: true,
          payments: true,
        },
      });
    });

    revalidatePath('/admin/orders');
    
    await createLog({
        action: "UPDATE_ORDER",
        title: "Order Updated",
        details: `Order updated by admin.`,
        metadata: { orderId: order.id },
        userName: session.user?.employeeName || session.user?.email || "-",
        role: session.user?.role || "-"
      });

    return { success: true, order: serializeOrder(order) };
  } catch (error) {
    return { success: false, error: 'Gagal update order' };
  }
}

// ==================== Cancel / Batalkan Booking ====================
/**
 * Cancels a booking/order (changes status to CANCELLED).
 * 
 * @param {string} orderId - Order ID.
 * @returns {Object} Success status.
 */
export async function cancelOrder(orderId: string) {
  try {
    const session = await auth();
    if (!session || !canWrite(session.user?.role, ['OWNER', 'ADMIN'])) {
      return { success: false, error: 'Access denied: Only Owner and Admin can cancel bookings.' };
    }
    const order = await prisma.order.update({
      where: { id: orderId, status: { in: ['PENDING', 'CONFIRMED', 'QUEUE', 'ESTIMATED'] } },
      data: { status: 'CANCELLED' },
      include: {
        mechanic: true,
        payments: true,
      },
    });
    revalidatePath('/admin/orders');
    revalidatePath('/admin/pelayanan');
    revalidatePath('/admin/orders/kanban');
    
    await createLog({
        action: "CANCEL_ORDER",
        title: "Booking Cancelled",
        details: `Booking #${order.id.slice(-6)} has been cancelled.`,
        metadata: { orderId: order.id },
        userName: session.user?.employeeName || session.user?.email || "-",
        role: session.user?.role || "-"
      });

    return { success: true, order: serializeOrder(order) };
  } catch (error) {
    console.error('Cancel order error:', error);
    return { success: false, error: 'Gagal membatalkan booking' };
  }
}

// ==================== Get Order History (Activity Logs) ====================
/**
 * Retrieves the activity logs/history for a specific order.
 * 
 * @param {string} orderId - Order ID.
 * @returns {Object} List of activity logs.
 */
export async function getOrderHistory(orderId: string) {
  try {
    const session = await auth();
    if (!session || !isRoleAllowed(session.user?.role, ['OWNER', 'ADMIN'])) {
      return { success: false, error: 'Access denied' };
    }

    const logs = await prisma.systemConfig.findMany({
      where: {
        category: 'LOG',
        OR: [
          {
            content: {
              path: ['orderId'],
              equals: orderId
            }
          },
          {
            subtitle: {
              contains: orderId
            }
          }
        ]
      },
      orderBy: {
        createdAt: 'asc'
      }
    });

    return {
      success: true,
      logs: serializeData(
        logs.map((l) => ({
          id: l.id,
          action: l.title?.split(":")[0] || "LOG",
          title: l.title || "",
          details: l.subtitle || "",
          metadata: l.content,
          userName: l.userName || (l.content as any)?.userName || null,
          role: (l.content as any)?.role || (l.content as any)?.userRole || l.platform || null,
          createdAt: l.createdAt,
        }))
      ),
    };
  } catch (error) {
    console.error('Get order history error:', error);
    // Fallback in case JSON querying throws an error on some DB environments
    try {
      const logs = await prisma.systemConfig.findMany({
        where: {
          category: 'LOG',
          subtitle: {
            contains: orderId
          }
        },
        orderBy: { createdAt: 'asc' }
      });
      return {
        success: true,
        logs: serializeData(
          logs.map((l) => ({
            id: l.id,
            action: l.title?.split(":")[0] || "LOG",
            title: l.title || "",
            details: l.subtitle || "",
            metadata: l.content,
            userName: l.userName || (l.content as any)?.userName || null,
            role: (l.content as any)?.role || (l.content as any)?.userRole || l.platform || null,
            createdAt: l.createdAt,
          }))
        ),
      };
    } catch (fallbackError) {
      console.error('Fallback get order history error:', fallbackError);
      return { success: false, error: 'Gagal memuat riwayat order' };
    }
  }
}

// Helper function to dynamically add queue numbers to a list of orders based on their creation index on each date
async function addQueueNumbersToOrders<T extends { id: string; createdAt: string | Date }>(orders: T[]) {
  if (orders.length === 0) {
    return [];
  }

  // 1. Get unique dates formatted as yyyy-MM-dd
  const dateStrings = Array.from(
    new Set(
      orders.map(o => {
        const d = o.createdAt instanceof Date ? o.createdAt : new Date(o.createdAt);
        return format(d, 'yyyy-MM-dd');
      })
    )
  );

  // 2. Query all orders on those dates
  const allOrdersForDates = await prisma.order.findMany({
    where: {
      OR: dateStrings.map(dateStr => {
        const date = new Date(dateStr);
        return {
          createdAt: {
            gte: startOfDay(date),
            lte: endOfDay(date)
          }
        };
      })
    },
    select: {
      id: true,
      createdAt: true
    },
    orderBy: {
      createdAt: 'asc'
    }
  });

  // 3. Group by date and calculate index
  const queueMap = new Map<string, string>(); // orderId -> queueNumber
  
  // Group allOrdersForDates by formatted date
  const groups: { [dateStr: string]: typeof allOrdersForDates } = {};
  allOrdersForDates.forEach(o => {
    const d = o.createdAt instanceof Date ? o.createdAt : new Date(o.createdAt);
    const dateStr = format(d, 'yyyy-MM-dd');
    if (!groups[dateStr]) {
      groups[dateStr] = [];
    }
    groups[dateStr].push(o);
  });

  // Assign queue numbers within each group
  Object.keys(groups).forEach(dateStr => {
    groups[dateStr].forEach((o, index) => {
      const qNum = `Q-${String(index + 1).padStart(2, '0')}`;
      queueMap.set(o.id, qNum);
    });
  });

  // 4. Map queue numbers back to the input orders
  return orders.map(o => ({
    ...o,
    queueNumber: queueMap.get(o.id) || 'Q-00'
  }));
}

async function admitOrder(data: CreateOrderInput, scheduledAt: Date) {
  return prisma.$transaction(async (tx) => {
    await lockQueue(tx);
    const { remaining } = await readCapacity(scheduledAt, tx);
    if (!remaining) {
      return null;
    }
    return tx.order.create({
      data: {
        custName: data.custName,
        custPhone: data.custPhone,
        vehicle: data.vehicle,
        plateNumber: data.plateNumber,
        complaint: data.complaint,
        serviceType: data.serviceType,
        status: 'PENDING',
        scheduledAt,
      },
      include: {
        mechanic: true,
        payments: true,
      },
    });
  }, { isolationLevel: 'ReadCommitted' });
}
