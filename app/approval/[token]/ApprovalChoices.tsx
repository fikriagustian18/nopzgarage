"use client";

import { useState } from "react";

interface QuoteLine {
  lineId: string;
  name: string;
  qty: number;
  price: number;
}

const rupiah = new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR" });

export function ApprovalChoices({ lines }: { lines: QuoteLine[] }) {
  const [selected, setSelected] = useState<string[]>([]);
  const total = lines.filter(line => selected.includes(line.lineId))
    .reduce((sum, line) => sum + line.qty * line.price, 0);

  return <fieldset className="space-y-3">
    <legend className="font-medium">Item estimasi</legend>
    {lines.map(line => <label key={line.lineId} className="flex items-center gap-3 rounded border p-3">
      <input type="checkbox" name="line" value={line.lineId} checked={selected.includes(line.lineId)}
        onChange={event => {
          const checked = event.target.checked;
          setSelected(current => checked ? [...current, line.lineId] : current.filter(id => id !== line.lineId));
        }} />
      <span>{line.name} × {line.qty} — {rupiah.format(line.qty * line.price)}</span>
    </label>)}
    <p aria-live="polite" className="font-medium">Total pilihan: {rupiah.format(total)}</p>
  </fieldset>;
}
