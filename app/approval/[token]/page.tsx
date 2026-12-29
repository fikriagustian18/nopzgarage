import { notFound, redirect } from "next/navigation";
import { approvalHash, approvalLines, lockApprovalOrder } from "@/lib/orderApproval";
import { prisma } from "@/lib/prisma";
import { canApproveSelection } from "@/lib/approvalSelection";
import { ApprovalChoices } from "./ApprovalChoices";

export const dynamic = "force-dynamic";
export const metadata = { title: "Persetujuan estimasi", robots: { index: false, follow: false }, referrer: "no-referrer" as const };

async function submitDecision(token: string, form: FormData) {
  "use server";
  if (!/^[\w-]{43}$/.test(token)) notFound();
  const tokenHash = approvalHash(token);
  const action = form.get("decision");
  const ids = form.getAll("line");
  const note = form.get("note");
  const success = await prisma.$transaction(async tx => {
    const candidate = await tx.orderApproval.findUnique({ where: { tokenHash } });
    if (!candidate) return false;
    await lockApprovalOrder(tx, candidate.orderId);
    const approval = await tx.orderApproval.findUnique({ where: { tokenHash }, include: {
      order: { select: { status: true, activeApprovalVersion: true } },
    } });
    if (!approval || approval.status !== "PENDING" || approval.expiresAt <= new Date() ||
        approval.order.status !== "ESTIMATED" || approval.order.activeApprovalVersion !== approval.version) return false;
    const lines = approvalLines(approval.items);
    if (ids.some(id => !lines.some(line => line.lineId === id)) || new Set(ids).size !== ids.length) return false;
    const selected = action === "approve" ? lines.filter(line => ids.includes(line.lineId)) : [];
    const status = action === "reject" ? "REJECTED" : action === "revise" ? "REVISION_REQUESTED"
      : action !== "approve" || !selected.length ? null
      : selected.length === lines.length ? "APPROVED" : "PARTIALLY_APPROVED";
    if (!status || (action === "approve" && !canApproveSelection(lines, selected.map(line => line.lineId)))) return false;
    await tx.orderApproval.update({ where: { id: approval.id }, data: {
      status, decidedAt: new Date(), selectedIds: selected.map(line => line.lineId),
      approvedTotal: selected.reduce((sum, line) => sum + line.price * line.qty, 0),
      customerNote: typeof note === "string" ? note.trim().slice(0, 500) : null,
    } });
    return true;
  });
  redirect(`/approval/${token}${success ? "" : "?error=1"}`);
}

export default async function ApprovalPage({ params, searchParams }: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const { token } = await params;
  if (!/^[\w-]{43}$/.test(token)) notFound();
  const approval = await prisma.orderApproval.findUnique({
    where: { tokenHash: approvalHash(token) },
    include: { order: { select: { status: true, activeApprovalVersion: true } } },
  });
  if (!approval || approval.order.status === "CANCELLED" ||
      approval.order.activeApprovalVersion !== approval.version) notFound();
  const currency = new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR" });
  const pending = approval.status === "PENDING" && approval.expiresAt > new Date() && approval.order.status === "ESTIMATED";
  return <main className="mx-auto max-w-xl space-y-5 p-6">
    <h1 className="text-2xl font-bold">Persetujuan estimasi servis</h1>
    {pending ? <form action={submitDecision.bind(null, token)} className="space-y-4">
      <p>Total estimasi: {currency.format(Number(approval.quotedTotal))}</p>
      <p>Pilih item yang disetujui. Jika jasa pemasangan terkait sparepart, pilih seluruh paket atau minta revisi.</p>
      {(await searchParams).error && <p role="alert">Pilihan tidak dapat disimpan. Periksa pilihan atau minta revisi.</p>}
      <ApprovalChoices lines={approvalLines(approval.items).map(({ lineId, name, qty, price }) => ({ lineId, name, qty, price }))} />
      <label className="block">Catatan (opsional)<textarea name="note" maxLength={500} className="block w-full rounded border p-2" /></label>
      <div className="flex flex-wrap gap-2">
        <button className="rounded bg-primary px-4 py-2 text-primary-foreground" name="decision" value="approve">Setujui pilihan</button>
        <button className="rounded border px-4 py-2" name="decision" value="revise">Minta revisi</button>
        <button className="rounded border px-4 py-2" name="decision" value="reject">Tolak estimasi</button>
      </div>
    </form> : <p>{approval.status === "PENDING" ? "Tautan sudah tidak berlaku. Hubungi bengkel." : "Keputusan Anda sudah tercatat."}</p>}
  </main>;
}
