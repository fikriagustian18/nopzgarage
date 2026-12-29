import { z } from "zod";

/** Only customer-facing lines may appear on a quote. */
export const estimateItems = z
  .array(
    z.object({
      name: z.string().trim().min(1).max(160),
      qty: z.number().int().positive(),
      price: z.number().finite().nonnegative(),
      type: z.enum(["part", "service"]),
      serviceId: z.string().trim().min(1).optional(),
      standaloneService: z.boolean().optional(),
      sparePartId: z
        .string()
        .nullish()
        .transform((value) => value ?? undefined),
    })
  )
  .min(1);

interface NoticeOrder {
  status: string;
  vehicle: string;
  scheduledAt: Date | null;
  totalPrice: number;
  totalPaid: number;
  items: unknown;
}

/** Public datetime-local fields express workshop time regardless of server timezone. */
export function bookingDate(value?: string | Date) {
  if (!value) {
    return null;
  }
  if (typeof value === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d)?$/.test(value)) {
    return new Date(`${value}+07:00`);
  }
  return new Date(value);
}

/** Reject multiple recipients and non-mobile addresses. */
export function mobileNumber(phone: string) {
  const digits = phone.replace(/[\s()-]/g, "").replace(/^(?:\+62|62|0)?8/, "628");
  return /^628\d{7,11}$/.test(digits) ? digits : null;
}

/** Build a message and a stable event identity independent of internal fees. */
export function buildNotice(order: NoticeOrder, reference: string, garagePhone?: string) {
  const header = `NOPZ Garage • ${reference} • ${order.vehicle.replace(/\s+/g, " ")}\n`;
  if (order.status === "CONFIRMED") {
    const date = order.scheduledAt?.toLocaleString("id-ID", {
      timeZone: "Asia/Jakarta",
      dateStyle: "long",
      timeStyle: "short",
    });
    return {
      event: "booking",
      message: header + "Booking Anda sudah diterima." + (date ? ` Jadwal: ${date} WIB.` : ""),
    };
  }
  if (order.status === "READY") {
    return {
      event: "ready",
      message:
        header +
        `Servis selesai. Kendaraan siap diambil.\nTotal: ${rupiah(order.totalPrice)}\nSisa tagihan: ${rupiah(Math.max(0, order.totalPrice - order.totalPaid))}`,
    };
  }
  if (!["ESTIMATED", "IN_PROGRESS"].includes(order.status) || !Array.isArray(order.items)) {
    return null;
  }
  const parsed = estimateItems.safeParse(
    order.items.filter((item) => item?.type === "service" || item?.type === "part")
  );
  if (!parsed.success) {
    return null;
  }
  const lines = parsed.data.map(
    (item) =>
      `${item.type === "part" ? "Part" : "Jasa"}: ${item.name.replace(/\s+/g, " ")} × ${item.qty} — ${rupiah(item.qty * item.price)}`
  );
  const quote = `Estimasi biaya:\n${lines.join("\n")}\nTotal: ${rupiah(order.totalPrice)}`;
  let message = header + quote;
  if (order.status === "ESTIMATED") {
    const phone = mobileNumber(garagePhone ?? "");
    message += "\nBalas SETUJU untuk menyetujui estimasi ini atau hubungi bengkel untuk revisi.";
    if (phone) {
      message += `\nhttps://wa.me/${phone}?text=${encodeURIComponent("SETUJU " + reference + " " + rupiah(order.totalPrice))}`;
    }
  }
  return { event: quote, message };
}

function rupiah(value: number) {
  return `Rp${value.toLocaleString("id-ID")}`;
}

/** Retry explicit rate limits only; an ambiguous timeout could already have sent the message. */
export async function submitWhatsApp(
  target: string,
  message: string,
  token: string,
  send: typeof fetch = fetch
) {
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const body = new FormData();
      body.set("target", target);
      body.set("message", message);
      body.set("countryCode", "0");
      const response = await send("https://api.fonnte.com/send", {
        method: "POST",
        headers: { Authorization: token },
        body,
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.timeout(4000),
      });
      if (response.status === 429 && attempt === 1) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
        continue;
      }
      if (response.status >= 500) {
        return "unknown";
      }
      if (!response.ok) {
        return "failed";
      }
      const result: unknown = await response.json();
      const parsed = z.object({ status: z.boolean() }).safeParse(result);
      if (!parsed.success) {
        return "unknown";
      }
      return parsed.data.status ? "accepted" : "failed";
    } catch {
      return "unknown";
    }
  }
  return "failed";
}
