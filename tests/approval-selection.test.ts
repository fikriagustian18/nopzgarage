import assert from "node:assert/strict";
import test from "node:test";
import { canApproveSelection } from "../lib/approvalSelection.ts";

const lines = [
  { lineId: "oil", type: "part" },
  { lineId: "belt", type: "part" },
  { lineId: "basic", type: "service", standaloneService: true },
] as const;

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
