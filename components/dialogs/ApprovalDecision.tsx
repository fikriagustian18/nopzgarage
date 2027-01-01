import type { getOrderApprovalSummary } from "@/lib/actions/orders";

type Decision = Pick<
  NonNullable<Awaited<ReturnType<typeof getOrderApprovalSummary>>>,
  "customerNote" | "decidedAt" | "invalidated"
>;

const decisionTime = new Intl.DateTimeFormat("id-ID", {
  timeZone: "Asia/Jakarta",
  dateStyle: "long",
  timeStyle: "short",
  hourCycle: "h23",
});

/** Shows the customer's saved decision, even if an order edit later invalidated it. */
export function ApprovalDecision({ approval }: { approval: Decision }) {
  const { customerNote, decidedAt, invalidated } = approval;
  const note = customerNote?.trim();
  if (!note && !decidedAt) return null;

  return (
    <div className="space-y-1 rounded bg-muted p-2">
      {invalidated && (
        <p className="font-medium">Keputusan pelanggan sebelum perubahan order</p>
      )}
      {note && (
        <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">
          <span className="font-medium">Catatan pelanggan: </span>
          {note}
        </p>
      )}
      {decidedAt && (
        <p>
          Waktu keputusan:{" "}
          <time dateTime={decidedAt.toISOString()}>{decisionTime.format(decidedAt)} WIB</time>
        </p>
      )}
    </div>
  );
}
