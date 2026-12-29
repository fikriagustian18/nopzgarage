interface SelectableLine {
  lineId: string;
  type: "part" | "service";
  standaloneService?: boolean;
}

/** Unmapped installation services stay grouped with the full set of parts. */
export function canApproveSelection(lines: SelectableLine[], selectedIds: string[]) {
  const selected = new Set(selectedIds);
  if (!selected.size || selected.size !== selectedIds.length ||
      selectedIds.some(id => !lines.some(line => line.lineId === id))) return false;

  const grouped = lines.filter(line => line.type === "part" || !line.standaloneService);
  const hasDependency = grouped.some(line => line.type === "service") && grouped.some(line => line.type === "part");
  return !hasDependency || grouped.every(line => selected.has(line.lineId)) ||
    grouped.every(line => !selected.has(line.lineId));
}
