import assert from "node:assert/strict";
import { after, test } from "node:test";
import { PrismaClient } from "@prisma/client";
import { loadModule } from "./loadModule.mjs";

const url = new URL(process.env.ACC_TEST_DATABASE_URL);
assert.ok(["localhost", "127.0.0.1"].includes(url.hostname) && url.pathname.endsWith("_test"));
const prisma = new PrismaClient({ datasourceUrl: url.href });
after(() => prisma.$disconnect());

process.env.ORDER_APPROVAL_ORIGIN = "https://garage.test";
process.env.WHATSAPP_API_KEY = "test";
delete process.env.WHATSAPP_API_URL;
const { approvalHash, newApprovalToken } = loadModule("lib/orderApproval.ts");
const mocks = {
  "@/lib/auth": { auth: () => ({ user: { role: "ADMIN", id: "test" } }) },
  "@/lib/prisma": { prisma },
  "./prisma": { prisma },
  "@/lib/queueServer": {},
  "@/lib/authCheck": {},
  "@/lib/actions/settings": {},
  "@/lib/activityLog": { createLog() {} },
  "next/cache": { revalidatePath() {} },
  "next/navigation": {
    notFound() {
      throw new Error("not found");
    },
    redirect(path) {
      throw new Error(path.includes("?error") ? "refused" : "saved");
    },
  },
  "./ApprovalChoices": { ApprovalChoices: () => null },
};
const actions = loadModule("lib/actions/orders.ts", mocks);
const page = loadModule("app/approval/[token]/page.tsx", mocks).default;

async function openForm(token) {
  const view = await page({ params: { token }, searchParams: {} });
  return view.props.children.find((child) => child.type === "form")?.props.action;
}

function submit(action, decision = "approve") {
  const form = new FormData();
  form.set("decision", decision);
  form.set("line", "0");
  form.set("note", decision);
  return action(form);
}

async function fixture(t, gateway, expiresAt = new Date(Date.now() + 3600000)) {
  const token = newApprovalToken();
  const items = [{ name: "Ban", type: "part", price: 100, qty: 1 }];
  const { id } = await prisma.order.create({
    data: {
      custName: "Test",
      custPhone: "081234567890",
      vehicle: "Test",
      complaint: "Test",
      status: "ESTIMATED",
      activeApprovalVersion: 1,
      items,
      approvals: {
        create: {
          tokenHash: approvalHash(token),
          version: 1,
          items,
          quotedTotal: 100,
          issuedBy: "test",
          expiresAt,
        },
      },
    },
  });
  t.after(async () => {
    await prisma.systemConfig.deleteMany({
      where: { category: "LOG", content: { path: ["orderId"], equals: id } },
    });
    await prisma.orderApproval.deleteMany({ where: { orderId: id } });
    await prisma.order.delete({ where: { id } });
  });
  const sent = [];
  t.mock.method(globalThis, "fetch", async (_, { body }) => {
    sent.push(body.get("message").split("/approval/")[1]);
    return gateway();
  });
  const read = () =>
    prisma.orderApproval.findUniqueOrThrow({
      where: { orderId_version: { orderId: id, version: 1 } },
    });
  return { id, token, expiresAt, sent, read, resend: () => actions.resendOrderApproval(id, 1) };
}

for (const stage of ["waiting", "failed", "timeout", "accepted", "5xx"]) {
  for (const check of ["open", "submit"]) {
    test(`${stage}: previous URL can ${check}`, async (t) => {
      const started = Promise.withResolvers();
      const release = Promise.withResolvers();
      const f = await fixture(t, async () => {
        started.resolve();
        if (stage === "waiting") await release.promise;
        if (stage === "timeout") throw new Error("timeout");
        if (stage === "5xx") return new Response(null, { status: 503 });
        return Response.json({ status: stage !== "failed" });
      });
      const original = await openForm(f.token);
      const pending = f.resend();
      try {
        await Promise.race([started.promise, pending]);
        assert.equal(f.sent.length, 1);
        if (stage !== "waiting") {
          const notice = await pending;
          assert.equal(Boolean(notice.link), stage === "failed");
        }
        assert.equal(typeof (await openForm(f.sent[0])), "function");
        if (check === "open") {
          assert.equal(typeof (await openForm(f.token)), "function");
        } else {
          await assert.rejects(submit(original), /^Error: saved$/);
          assert.equal((await f.read()).status, "APPROVED");
        }
      } finally {
        release.resolve();
        await pending;
      }
    });
  }
}

const accept = () => Response.json({ status: true });

test("manual link opens a valid new token when automation is disabled", async (t) => {
  const f = await fixture(t, accept);
  const key = process.env.WHATSAPP_API_KEY;
  delete process.env.WHATSAPP_API_KEY;
  t.after(() => {
    process.env.WHATSAPP_API_KEY = key;
  });
  const notice = await f.resend();
  assert.equal(f.sent.length, 0);
  const manual = new URL(notice.link);
  assert.equal(manual.origin, "https://wa.me");
  const token = manual.searchParams.get("text").split("/approval/")[1];
  assert.equal(typeof (await openForm(token)), "function");
  await assert.rejects(submit(await openForm(f.token)), /saved/);
  assert.equal(await openForm(token), undefined);
});

test("a rate limit retries the same delivery without duplicating the archive", async (t) => {
  const f = await fixture(t, () =>
    f.sent.length === 1 ? new Response(null, { status: 429 }) : accept()
  );
  const order = await prisma.order.findUnique({ where: { id: f.id } });
  const notice = await f.resend();
  assert.equal(notice.attempt, 2);
  assert.equal(f.sent.length, 2);
  assert.ok(f.sent[0] === f.sent[1]);
  const row = await f.read();
  assert.equal(row.status, "PENDING");
  assert.equal(row.deliveryAttempt, 2);
  assert.deepEqual(await prisma.order.findUnique({ where: { id: f.id } }), order);
  assert.equal(await prisma.orderApprovalToken.count({ where: { approvalId: row.id } }), 1);
});

test("the original deadline applies even when a decision waits for the order lock", async (t) => {
  const f = await fixture(t, accept);
  await f.resend();
  const deadline = f.expiresAt.getTime();
  let now = deadline - 1;
  t.mock.method(Date, "now", () => now);
  const action = await openForm(f.token);
  const lockRequested = Promise.withResolvers();
  const helpers = loadModule("lib/orderApproval.ts");
  const lockedPage = loadModule("app/approval/[token]/page.tsx", {
    ...mocks,
    "@/lib/orderApproval": {
      ...helpers,
      lockApprovalOrder(tx, id) {
        lockRequested.resolve();
        return helpers.lockApprovalOrder(tx, id);
      },
    },
  }).default;
  const view = await lockedPage({ params: { token: f.token }, searchParams: {} });
  const waiting = view.props.children.find((child) => child.type === "form").props.action;
  let result;
  await prisma.$transaction(async (tx) => {
    await helpers.lockApprovalOrder(tx, f.id);
    result = assert.rejects(submit(waiting), /refused/);
    await lockRequested.promise;
    now = deadline;
  });
  await result;
  assert.equal(await openForm(f.token), undefined);
  now++;
  await assert.rejects(submit(action), /refused/);
  await assert.rejects(submit(await openForm(f.sent[0])), /saved/);
});

test("expired links are not revived or archived", async (t) => {
  const f = await fixture(t, accept, new Date(0));
  const old = await f.read();
  await prisma.orderApprovalToken.create({
    data: {
      tokenHash: approvalHash(newApprovalToken()),
      approvalId: old.id,
      expiresAt: new Date(0),
    },
  });
  await f.resend();
  assert.equal(await prisma.orderApprovalToken.count({ where: { approvalId: old.id } }), 0);
  await assert.rejects(openForm(f.token), /not found/);
  assert.equal(typeof (await openForm(f.sent[0])), "function");
});

test("out-of-order deliveries share one decision across all links", async (t) => {
  const release = Promise.withResolvers();
  const started = Promise.withResolvers();
  const f = await fixture(t, async () => {
    if (f.sent.length === 1) {
      started.resolve();
      await release.promise;
    }
    return accept();
  });
  const first = f.resend();
  await Promise.race([started.promise, first]);
  try {
    assert.equal((await f.resend()).attempt, 3);
    const forms = await Promise.all([f.token, ...f.sent].map(openForm));
    assert.equal(forms.length, 3);
    const outcomes = await Promise.allSettled([submit(forms[0]), submit(forms[2], "reject")]);
    assert.deepEqual(outcomes.map((x) => x.reason.message).sort(), ["refused", "saved"]);
    const row = await f.read();
    const approved = outcomes[0].reason.message === "saved";
    assert.equal(row.status, approved ? "APPROVED" : "REJECTED");
    assert.equal(row.customerNote, approved ? "approve" : "reject");
    assert.equal(Number(row.approvedTotal), approved ? 100 : 0);
    assert.deepEqual(row.selectedIds, approved ? ["0"] : []);
    assert.ok(row.decidedAt);
    await assert.rejects(submit(forms[1]), /refused/);
    await f.resend();
    assert.equal(f.sent.length, 2);
  } finally {
    release.resolve();
    await first;
  }
  assert.equal((await first).attempt, 2);
  assert.equal((await actions.getOrderApprovalSummary(f.id)).canResend, false);
});

for (const change of ["phone", "cancel", "new estimate"]) {
  test(`${change} invalidates primary and archived forms`, async (t) => {
    const f = await fixture(t, accept);
    await f.resend();
    const tokens = [f.token, f.sent[0]];
    const forms = await Promise.all(tokens.map(openForm));
    if (change === "phone") {
      assert.ok((await actions.updateOrder(f.id, { custPhone: "081234567891" })).success);
      assert.equal(
        await prisma.orderApprovalToken.count({ where: { approvalId: (await f.read()).id } }),
        0
      );
    } else if (change === "cancel") {
      assert.ok((await actions.cancelOrder(f.id)).success);
    } else {
      const part = await prisma.sparePart.create({
        data: { code: f.id, name: "Ban", unit: "pcs", buyPrice: 50, sellPrice: 100, stock: 3 },
      });
      t.after(() => prisma.sparePart.delete({ where: { id: part.id } }));
      const sent = await actions.sendEstimate({
        orderId: f.id,
        items: [{ name: "Ban", type: "part", sparePartId: part.id, qty: 1, price: 100 }],
      });
      assert.ok(sent.success);
      assert.equal((await prisma.sparePart.findUnique({ where: { id: part.id } })).stock, 3);
    }
    for (const token of tokens) await assert.rejects(openForm(token), /not found/);
    for (const action of forms) await assert.rejects(submit(action), /refused/);
  });
}

test("invalid or unauthorized requests and a transaction rollback cannot rotate links", async (t) => {
  const f = await fixture(t, accept);
  const original = await f.read();
  for (const role of [null, "OWNER", "EMPLOYEE"]) {
    const denied = loadModule("lib/actions/orders.ts", {
      ...mocks,
      "@/lib/auth": { auth: () => (role ? { user: { role } } : null) },
    });
    assert.match((await denied.resendOrderApproval(f.id, 1)).info, /Akses ditolak/);
  }
  for (const version of [0, 1.5, "1", 2]) await actions.resendOrderApproval(f.id, version);
  const origin = process.env.ORDER_APPROVAL_ORIGIN;
  try {
    for (const value of ["", "not a URL", "javascript:void(0)", "https://garage.test/path"]) {
      process.env.ORDER_APPROVAL_ORIGIN = value;
      assert.match((await f.resend()).info, /alamat|Alamat/);
    }
  } finally {
    process.env.ORDER_APPROVAL_ORIGIN = origin;
  }
  const fail = loadModule("lib/actions/orders.ts", {
    ...mocks,
    "@/lib/prisma": {
      prisma: {
        $transaction: (work) =>
          prisma.$transaction(async (tx) => {
            await work(tx);
            assert.equal(
              await tx.orderApprovalToken.count({ where: { approvalId: original.id } }),
              1
            );
            throw new Error("force rollback");
          }),
      },
    },
  });
  await assert.rejects(fail.resendOrderApproval(f.id, 1), /force rollback/);
  await prisma.order.update({ where: { id: f.id }, data: { custPhone: "invalid" } });
  assert.match((await f.resend()).info, /nomor/);
  assert.equal(f.sent.length, 0);
  assert.deepEqual(await f.read(), original);
  assert.equal(await prisma.orderApprovalToken.count({ where: { approvalId: original.id } }), 0);
});

test("a lost gateway log update leaves both links usable and no manual fallback", async (t) => {
  const f = await fixture(t, accept);
  const loggingFailure = loadModule("lib/actions/orders.ts", {
    ...mocks,
    "./prisma": {
      prisma: {
        systemConfig: {
          createMany: (args) => prisma.systemConfig.createMany(args),
          update: () => {
            throw new Error("log unavailable");
          },
        },
      },
    },
  });
  const log = t.mock.method(console, "error", () => {});
  const result = await loggingFailure.resendOrderApproval(f.id, 1);
  assert.equal(log.mock.callCount(), 1);
  assert.equal(result.link, undefined);
  assert.match(result.info, /Periksa gateway/);
  assert.equal(f.sent.length, 1);
  assert.equal(typeof (await openForm(f.sent[0])), "function");
  await assert.rejects(submit(await openForm(f.token)), /saved/);
});

test("the old form works one millisecond before its original deadline", async (t) => {
  const f = await fixture(t, accept);
  await f.resend();
  const saved = await prisma.orderApprovalToken.findUniqueOrThrow({
    where: { tokenHash: approvalHash(f.token) },
  });
  assert.equal(saved.expiresAt.getTime(), f.expiresAt.getTime());
  t.mock.method(Date, "now", () => f.expiresAt.getTime() - 1);
  await assert.rejects(submit(await openForm(f.token)), /saved/);
});
