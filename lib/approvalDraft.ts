import { estimateItems } from "./customerNotice.ts";

export const REVISION_REQUIRED =
  "Item berubah dari estimasi yang disetujui. Kirim estimasi baru dan tunggu ACC pelanggan.";

/** Checks the full quote before selecting work. Approval line IDs are positional. */
export function approvalDraftError(draft: unknown, snapshot: unknown): string | null {
  const input = estimateItems.safeParse(draft);
  if (!input.success) {
    return "Periksa nama, jumlah, dan harga item estimasi.";
  }
  const lines = estimateItems.parse(snapshot);
  const matches = input.data.length === lines.length && input.data.every((item, index) => {
    const line = lines[index];
    return (
      item.type === line.type &&
      item.serviceId === line.serviceId &&
      item.sparePartId === line.sparePartId &&
      item.name === line.name &&
      item.qty === line.qty &&
      item.price === line.price &&
      (item.standaloneService ?? false) === (line.standaloneService ?? false)
    );
  });
  return matches ? null : REVISION_REQUIRED;
}
