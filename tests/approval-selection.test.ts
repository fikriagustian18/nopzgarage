import assert from "node:assert/strict";
import test from "node:test";
import { canApproveSelection } from "../lib/approvalSelection.ts";
import { approvalDraftError, initialEstimateDraft, REVISION_REQUIRED } from "../lib/approvalDraft.ts";

const lines = [
  { lineId: "oil", type: "part" },
  { lineId: "belt", type: "part" },
  { lineId: "basic", type: "service", standaloneService: true },
] as const;

const oil = { type: "part", sparePartId: "oil", name: "Oli", price: 100, qty: 1 };
const service = {
  type: "service", serviceId: "wash", name: "Cuci", price: 50, qty: 2, standaloneService: true,
};
const snapshot = [
  { ...oil, lineId: "0", selected: true },
  { ...service, lineId: "1", selected: false },
];

test("opening a stale order uses the complete active quote without selection metadata", () => {
  const stale = [{ ...oil, qty: 3 }];
  const approval = { invalidated: false, items: snapshot };
  const draft = initialEstimateDraft(stale, approval);
  assert.deepEqual(draft, [oil, service]);
  assert.equal(approvalDraftError(draft, snapshot), null);
  assert.equal(snapshot[1].selected, false);
  assert.deepEqual(initialEstimateDraft(draft, approval), draft);
});

test("only invalidated revisions and absent approvals fall back to order lines", () => {
  const revision = { status: "REVISION_REQUESTED", invalidated: false, items: snapshot };
  assert.deepEqual(initialEstimateDraft([oil], revision), [oil, service]);
  assert.deepEqual(initialEstimateDraft([oil], { ...revision, invalidated: true }), [oil]);
  assert.deepEqual(initialEstimateDraft([oil], null), [oil]);
  assert.deepEqual(initialEstimateDraft([], null), [{ name: "", qty: 1, price: 0, type: "service" }]);
  assert.throws(() => initialEstimateDraft([oil], { invalidated: false, items: [] }));
});

test("partial ACC compares the entire draft, independently of customer choices", () => {
  assert.equal(approvalDraftError([oil, service], snapshot), null);
  assert.equal(approvalDraftError([{ ...oil, standaloneService: false }, service], snapshot), null);
  for (const draft of [
    [oil], [service, oil], [oil, service, oil], [oil, oil],
    [{ ...oil, sparePartId: "belt" }, service],
    [{ ...oil, price: 50, qty: 2 }, service],
    [{ ...oil, name: "Belt" }, service],
    [{ ...oil, type: "service" }, service],
    [oil, { ...service, serviceId: "repair" }],
    [oil, { ...service, standaloneService: false }],
    [oil, { ...service, qty: 3 }],
  ]) {
    assert.equal(approvalDraftError(draft, snapshot), REVISION_REQUIRED);
  }
});

test("full ACC rejects edits and malformed inputs, but allows restoring the draft", () => {
  for (const draft of [null, [], ...["1", 0, 1.5, NaN].map((qty) => [{ ...oil, qty }])]) {
    assert.equal(approvalDraftError(draft, [oil]), "Periksa nama, jumlah, dan harga item estimasi.");
  }
  assert.equal(approvalDraftError([{ ...oil, qty: 2 }], [oil]), REVISION_REQUIRED);
  assert.equal(approvalDraftError([oil], [oil]), null);
});

test("a customer can decline a part or explicitly approve only standalone service", () => {
  assert.equal(canApproveSelection([...lines], ["oil", "basic"]), true);
  assert.equal(canApproveSelection([...lines], ["basic"]), true);
  for (const invalid of [[], ["oil", "oil"], ["another-order"]]) {
    assert.equal(canApproveSelection([...lines], invalid), false);
  }
});

test("installation and parts remain grouped when no individual dependency is known", () => {
  const packageLines = [...lines, { lineId: "install", type: "service" as const }];
  assert.equal(canApproveSelection(packageLines, ["oil", "install"]), false);
  assert.equal(canApproveSelection(packageLines, ["oil", "belt"]), false);
  assert.equal(canApproveSelection(packageLines, ["oil", "belt", "install"]), true);
  assert.equal(canApproveSelection(packageLines, ["basic"]), true);
});
