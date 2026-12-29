import "server-only";

import { createHash } from "node:crypto";
import type { Order } from "@prisma/client";
import { buildNotice, mobileNumber, submitWhatsApp } from "./customerNotice";
import { prisma } from "./prisma";
import { formatOrderNo } from "./utils";

/** Called after commit. The unique log key claims a delivery across concurrent requests. */
export async function notifyCustomer(order: Order, approval?: { token: string; version: number; attempt?: number }) {
  try {
    const origin = process.env.ORDER_APPROVAL_ORIGIN?.trim();
    if (approval && !origin) return { info: "Estimasi tersimpan; alamat tautan ACC belum dikonfigurasi." };
    const notice = approval && origin ? {
      event: `approval:${approval.version}:${approval.attempt ?? 1}`,
      message: `NOPZ Garage • ${formatOrderNo(order.id)}\nTinjau dan jawab estimasi servis: ${new URL(`/approval/${approval.token}`, origin)}`,
    } : buildNotice(
      { ...order, totalPrice: Number(order.totalPrice), totalPaid: Number(order.totalPaid) },
      formatOrderNo(order.id),
      process.env.WHATSAPP_GARAGE_PHONE
    );
    if (!notice) {
      return { info: "Tidak ada pesan pelanggan." };
    }
    const target = mobileNumber(order.custPhone);
    const key =
      "wa:" +
      createHash("sha256")
        .update(JSON.stringify([order.id, target, notice.event]))
        .digest("hex");
    const data = {
      category: "LOG",
      key,
      isVisible: false,
      title: `WHATSAPP: ${formatOrderNo(order.id)} (${order.status})`,
      subtitle: "pending",
      content: { orderId: order.id, status: order.status },
    };
    const claim = await prisma.systemConfig.createMany({ data: [data], skipDuplicates: true });
    if (!claim.count) {
      const retry = await prisma.systemConfig.updateMany({
        where: { key, subtitle: { in: ["failed", "disabled"] } },
        data: { subtitle: "pending" },
      });
      if (!retry.count) {
        const existing = await prisma.systemConfig.findUnique({
          where: { key },
          select: { subtitle: true },
        });
        return {
          info:
            existing?.subtitle === "accepted"
              ? "WhatsApp sudah diterima gateway."
              : "Periksa status WhatsApp sebelum mengirim ulang.",
        };
      }
    }
    const token = process.env.WHATSAPP_API_KEY?.trim();
    const url = process.env.WHATSAPP_API_URL?.trim();
    const configured = token && (!url || url === "https://api.fonnte.com/send");
    const status = !target
      ? "invalid"
      : configured && token
        ? await submitWhatsApp(target, notice.message, token)
        : "disabled";
    await prisma.systemConfig.update({ where: { key }, data: { subtitle: status } });
    if (!target) {
      return { info: "Nomor WhatsApp pelanggan tidak valid." };
    }
    if (status === "accepted") {
      return { info: "WhatsApp diterima gateway." };
    }
    if (status === "unknown") {
      return { info: "Status WhatsApp belum pasti. Periksa gateway sebelum mengirim ulang." };
    }
    return {
      info:
        status === "disabled"
          ? "WhatsApp otomatis belum dikonfigurasi."
          : "Gateway menolak WhatsApp.",
      link: `https://wa.me/${target}?text=${encodeURIComponent(notice.message)}`,
    };
  } catch {
    console.error("Customer notification unavailable", order.id);
    return { info: "Status WhatsApp tidak dapat dipastikan. Periksa gateway." };
  }
}
