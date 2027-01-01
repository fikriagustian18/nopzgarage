import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { test } from "node:test";
import vm from "node:vm";
import { createElement, Fragment } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

// Exercise the real action entry points without a database or external services.
function loadModule(file, mocks = {}, cache = new Map()) {
  const filename = path.resolve(import.meta.dirname, "..", file);
  if (cache.has(filename)) {
    return cache.get(filename).exports;
  }
  const loaded = { exports: {} };
  cache.set(filename, loaded);
  const localRequire = createRequire(filename);
  const source = ts.transpileModule(readFileSync(filename, "utf8"), {
    fileName: filename,
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const run = vm.runInThisContext(`(function (require, module, exports) { ${source}\n})`, { filename });
  run((id) => {
    if (id === "server-only") {
      return {};
    }
    if (Object.hasOwn(mocks, id)) {
      return mocks[id];
    }
    if (id.startsWith("@/")) {
      return loadModule(id.slice(2) + ".ts", mocks, cache);
    }
    if (id.startsWith(".")) {
      const relative = id.endsWith(".ts") ? id : id + ".ts";
      return loadModule(path.resolve(path.dirname(filename), relative), mocks, cache);
    }
    return localRequire(id);
  }, loaded, loaded.exports);
  return loaded.exports;
}

test("ACC details show only saved values, escaped text and Jakarta time", () => {
  const { ApprovalDecision } = loadModule("components/dialogs/ApprovalDecision.tsx");
  const render = (approval) => renderToStaticMarkup(createElement(ApprovalDecision, { approval }));
  const decidedAt = new Date("2026-12-31T17:05:00Z");
  assert.equal(render({ customerNote: "  ", decidedAt: null, invalidated: true }), "");
  const timeOnly = render({ customerNote: null, decidedAt });
  assert.match(timeOnly, /1 Januari 2027.*00[.:]05 WIB/);
  assert.doesNotMatch(timeOnly, /Catatan pelanggan|sebelum perubahan/);
  const noteOnly = render({ customerNote: "<b>Ban</b>\nBaru", decidedAt: null });
  assert.match(noteOnly, /&lt;b&gt;Ban&lt;\/b&gt;\nBaru/);
  assert.doesNotMatch(noteOnly, /Waktu keputusan/);
  const changed = render({ customerNote: "x".repeat(500), decidedAt, invalidated: true });
  assert.match(changed, /Keputusan pelanggan sebelum perubahan order/);
  assert.match(changed, /x{500}/);
  assert.match(changed, /Waktu keputusan/);
});

test("admin reads the active ACC decision separately from history", async () => {
  let session = { user: { role: "ADMIN" } };
  const order = { status: "ESTIMATED", activeApprovalVersion: 1 };
  const first = {
    version: 1,
    status: "REVISION_REQUESTED",
    customerNote: "Ganti merek ban",
    decidedAt: new Date("2026-12-31T17:05:00Z"),
    items: [{ name: "Ban", type: "part", price: 100, qty: 1, sparePartId: "ban" }],
    selectedIds: [],
    expiresAt: new Date(0),
  };
  const second = { ...first, version: 2, status: "PENDING", customerNote: null, decidedAt: null };
  const rows = [first, second];
  const project = (row, select) =>
    Object.fromEntries(Object.entries(row).filter(([key]) => select[key]));
  const prisma = {
    order: { findUnique: () => order },
    orderApproval: {
      findUnique({ where, select }) {
        assert.equal(where.orderId_version.orderId, "test");
        const row = rows.find((entry) => entry.version === where.orderId_version.version);
        return row ? project(row, select) : null;
      },
      findMany({ where, select }) {
        return rows.filter((row) => row.version < where.version.lt).map((row) => project(row, select));
      },
    },
  };
  const { getOrderApprovalSummary } = loadModule("lib/actions/orders.ts", {
    "@/lib/queueServer": {},
    "@/lib/authCheck": {},
    "@/lib/actions/settings": {},
    "@/lib/auth": { auth: () => session },
    "@/lib/prisma": { prisma },
    "@/lib/activityLog": {},
    "@/lib/notifyCustomer": {},
    "@/lib/utils": {},
  });
  const read = () => getOrderApprovalSummary("test");
  const revision = await read();
  assert.equal(revision.customerNote, first.customerNote);
  assert.equal(revision.decidedAt, first.decidedAt);
  assert.equal(revision.invalidated, false);
  assert.deepEqual(revision.history, []);

  order.activeApprovalVersion = 2;
  const expired = await read();
  assert.equal(expired.status, "EXPIRED");
  assert.equal(expired.customerNote, null);
  assert.equal(expired.decidedAt, null);
  assert.equal(expired.history[0].customerNote, first.customerNote);
  second.expiresAt = new Date(Date.now() + 60000);
  assert.equal((await read()).status, "PENDING");
  order.status = "PENDING";
  assert.equal((await read()).decidedAt, null);
  order.status = "ESTIMATED";
  second.decidedAt = new Date("2027-01-02T01:00:00Z");
  for (const status of ["REJECTED", "PARTIALLY_APPROVED", "APPROVED"]) {
    second.status = status;
    second.customerNote = status === "REJECTED" ? "" : "Ban baru";
    const active = await read();
    assert.equal(active.status, status);
    assert.equal(active.customerNote, second.customerNote);
    assert.equal(active.decidedAt, second.decidedAt);
  }
  order.status = "PENDING";
  const changed = await read();
  assert.equal(changed.invalidated, true);
  assert.equal(changed.status, "REVISION_REQUESTED");
  assert.equal(changed.customerNote, second.customerNote);
  order.activeApprovalVersion = 3;
  await assert.rejects(read, /Estimasi aktif tidak ditemukan/);
  order.activeApprovalVersion = null;
  assert.equal(await read(), null);
  session = { user: { role: "OWNER" } };
  await assert.rejects(read, /Akses ditolak/);
  session = null;
  await assert.rejects(read, /Akses ditolak/);
});

test("processOrder rejects changed or legacy drafts before writes and only processes selected lines", async (t) => {
  t.mock.method(console, "error", () => {});
  const oil = { name: "Oli", type: "part", price: 100, qty: 1, sparePartId: "oil" };
  const belt = { ...oil, name: "Belt", sparePartId: "belt" };
  const items = [oil, belt];
  const order = { status: "ESTIMATED", activeApprovalVersion: 1 };
  const approval = { id: "acc", status: "APPROVED", selectedIds: ["0", "1"], items };
  const effects = [];
  const record = (name) => () => {
    effects.push(name);
    return { count: 1 };
  };
  const tx = {
    $queryRaw: () => [],
    order: {
      findUnique: () => order,
      updateMany: record("claim"),
      update: ({ data }) => {
        effects.push("order");
        return data;
      },
    },
    orderApproval: { findUnique: () => approval, update: record("processed") },
    sparePart: {
      findMany: () => [{ id: "oil", name: "Oli", sellPrice: 100 }],
      findUnique: () => ({ id: "oil", buyPrice: 50 }),
      updateMany: record("stock"),
    },
    payment: { create: record("hpp") },
    employee: { findFirst: () => ({ id: "m" }) },
    systemConfig: { findUnique: () => null },
  };
  const { processOrder } = loadModule("lib/actions/orders.ts", {
    "@/lib/queueServer": {},
    "@/lib/authCheck": {},
    "@/lib/actions/settings": {},
    "@/lib/auth": { auth: () => ({ user: { role: "ADMIN" } }) },
    "@/lib/prisma": { prisma: { $transaction: (run) => run(tx) } },
    "@/lib/activityLog": { createLog: record("log") },
    "@/lib/notifyCustomer": { notifyCustomer: record("notice") },
    "@/lib/utils": { serializeData: (value) => value },
  });
  const request = { orderId: "test", mechanicId: "m", approvalVersion: 1, itemSource: "editor", items };
  const reject = async (changes, reason) => {
    const result = await processOrder({ ...request, ...changes });
    assert.equal(result.success, false);
    assert.match(result.error, reason);
    assert.deepEqual(effects, []);
  };
  await reject({ itemSource: undefined }, /Muat ulang halaman/);
  await reject({ approvalVersion: 0 }, /Muat ulang order/);
  await reject({ items: [{ ...oil, qty: 2 }, belt] }, /Kirim estimasi baru/);
  await reject({ items: [{ ...oil, qty: "1" }, belt] }, /Periksa nama/);
  approval.status = "PARTIALLY_APPROVED";
  approval.selectedIds = ["0"];
  await reject({ items: [oil] }, /Kirim estimasi baru/);
  await reject({ items: [oil, { ...belt, qty: 2 }] }, /Kirim estimasi baru/);
  const result = await processOrder(request);
  assert.equal(result.success, true, result.error);
  assert.equal(result.order.totalPrice, 100);
  assert.deepEqual(result.order.items.map((line) => line.sparePartId), ["oil"]);
  assert.deepEqual(effects, ["processed", "claim", "stock", "hpp", "order", "log", "notice"]);
});

test("report actions enforce OWNER and use the same half-open WIB period", async () => {
  let session = null;
  const queries = [];
  const rows = [
    { id: "dec", date: new Date("2025-12-31T16:59:59.999Z"), type: "ORDER_PAYMENT", amount: 100000 },
    { id: "jan", date: new Date("2025-12-31T17:00:00.000Z"), type: "ORDER_PAYMENT", amount: 200000 },
    { id: "expense", date: new Date("2026-01-20T00:00:00.000Z"), type: "EXPENSE", amount: 50000 },
    { id: "income", date: new Date("2026-06-12T00:00:00.000Z"), type: "INCOME", amount: 75000 },
    { id: "payroll", date: new Date("2026-11-30T17:00:00.000Z"), type: "PAYROLL", amount: 30000 },
  ];
  const { getFinancialReports, getOperationalReports } = loadModule("lib/actions/finance.ts", {
    "@/lib/auth": { auth: async () => session },
    "@/lib/utils": { serializeData: (data) => data },
    "@/lib/prisma": { prisma: {
      account: { findMany: async () => [] },
      payment: { findMany: async ({ where }) => {
        queries.push(where.date);
        return rows.filter(({ date }) => date >= where.date.gte && date < where.date.lt);
      } },
      order: { findMany: async ({ where, select }) => {
        queries.push(where.createdAt, select.payments.where.date);
        return [];
      } },
    } },
  });
  for (const action of [getFinancialReports, getOperationalReports]) {
    for (const denied of [null, { user: { role: "ADMIN" } }]) {
      session = denied;
      assert.equal((await action("2026")).success, false);
    }
    session = { user: { role: "OWNER" } };
    assert.equal((await action("2026-13")).success, false);
  }
  assert.equal(queries.length, 0);
  const totals = { totalRevenue: 0, totalExpense: 0, netIncome: 0 };
  for (let month = 1; month <= 12; month += 1) {
    const period = `2026-${String(month).padStart(2, "0")}`;
    const financial = await getFinancialReports(period);
    const operational = await getOperationalReports(period);
    assert.equal(financial.success, true);
    assert.equal(operational.success, true);
    const { incomeStatement, cashFlowStatement } = financial.data;
    if (month === 1) {
      assert.deepEqual(cashFlowStatement.transactions.map(({ id }) => id), ["jan", "expense"]);
      assert.equal(incomeStatement.netIncome, 150000);
    }
    if (month === 2) {
      assert.deepEqual(cashFlowStatement.transactions, []);
      assert.equal(incomeStatement.netIncome, 0);
    }
    if (month === 12) {
      assert.equal(incomeStatement.totalRevenue, 0);
      assert.equal(incomeStatement.netIncome, -30000);
    }
    for (const key of Object.keys(totals)) {
      totals[key] += incomeStatement[key];
    }
    assert.equal(queries.length, 3);
    const [payment, order, orderPayment] = queries.splice(0);
    assert.deepEqual(payment, order);
    assert.deepEqual(payment, orderPayment);
    assert.equal(payment.gte.getTime(), Date.UTC(2026, month - 1, 1) - 7 * 3_600_000);
    assert.equal(payment.lt.getTime(), Date.UTC(2026, month, 1) - 7 * 3_600_000);
  }
  const annual = await getFinancialReports("2026");
  assert.equal(annual.success, true);
  assert.equal((await getOperationalReports("2026")).success, true);
  assert.deepEqual(annual.data.cashFlowStatement.transactions.map(({ id }) => id), ["jan", "expense", "income", "payroll"]);
  assert.deepEqual(totals, { totalRevenue: 275000, totalExpense: 80000, netIncome: 195000 });
  for (const key of Object.keys(totals)) {
    assert.equal(annual.data.incomeStatement[key], totals[key]);
  }
  assert.equal(annual.data.cashFlowStatement.netChange, totals.netIncome);
  assert.equal(queries.length, 3);
  for (const range of queries) {
    assert.equal(range.gte.toISOString(), "2025-12-31T17:00:00.000Z");
    assert.equal(range.lt.toISOString(), "2026-12-31T17:00:00.000Z");
  }
});

for (const [permission, props] of [["denied", { canAdjustStock: false }], ["omitted", {}], ["granted", { canAdjustStock: true }]]) {
  test(`stock detail renders adjustment controls only with permission: ${permission}`, () => {
    const content = ({ children }) => createElement(Fragment, null, children);
    const { SparepartDetailDialog } = loadModule("components/dialogs/SparepartDetailDialog.tsx", {
      "@/components/ui/Dialog": { Dialog: content, DialogContent: content, DialogHeader: content, DialogTitle: "h2", DialogDescription: "p" },
      "@/components/ui/Button": { Button: "button" },
      "@/components/ui/Badge": { Badge: "span" },
      "@/components/ui/Input": { Input: "input" },
      "@/components/ui/Label": { Label: "label" },
      "@/hooks/useToast": {},
      "@/lib/actions/inventory": {},
    });
    const html = renderToStaticMarkup(createElement(SparepartDetailDialog, {
      open: true, ...props,
      sparepart: { id: "part", code: "P01", name: "Filter oli", unit: "pcs", stock: 5, minStock: 1, buyPrice: 100, sellPrice: 120, isActive: true },
    }));
    assert.match(html, /Filter oli/);
    assert.match(html, /Tersedia/);
    assert.match(html, /Stok Saat Ini/);
    for (const [direction, prefix] of [["Masuk", "+"], ["Keluar", "-"]]) {
      assert.equal(html.includes(`>${prefix} Stok ${direction}</button>`), permission === "granted", direction);
      assert.equal(html.includes(`Input Stok ${direction}`), permission === "granted", `Input ${direction}`);
    }
    assert.doesNotMatch(html, /<form\b/);
  });
}

test("write policy honors the operation allowlist and denies Owner and unknown roles", () => {
  const { canWrite, isRoleAllowed } = loadModule("lib/roles.ts");
  const staff = ["OWNER", "ADMIN", "EMPLOYEE"];
  for (const role of ["OWNER", " Owner ", "owner", "", "unknown", undefined, null]) {
    assert.equal(canWrite(role, staff), false);
  }
  for (const role of ["ADMIN", " administrator ", "EMPLOYEE", "Mekanik"]) {
    assert.equal(canWrite(role, staff), true);
    assert.equal(canWrite(role, ["OWNER"]), false);
  }
  assert.equal(isRoleAllowed(" Owner ", ["OWNER"]), true);
  assert.equal(canWrite("EMPLOYEE", ["OWNER", "ADMIN"]), false);
});

test("direct calls with the legacy Owner role stop before database queries or writes", async () => {
  let effects = 0;
  const unexpectedEffect = () => {
    effects++;
    throw new Error("Unexpected side effect");
  };
  const mocks = {
    "@/lib/auth": { auth: async () => ({ user: { id: "owner", role: "OWNER", email: "owner@example.test" } }) },
    "@/lib/prisma": { prisma: new Proxy({}, { get: unexpectedEffect }) },
    "next/cache": { revalidatePath: unexpectedEffect, revalidateTag: unexpectedEffect },
  };
  const cache = new Map();
  const cases = {
    auth: { deleteUser: ["user"], updateCurrentProfile: [{ name: "Test", email: "owner@example.test", phone: "081234567899" }] },
    bank: { updateBankBalance: ["bank", 50, "add"], toggleBankAccount: ["bank", true] },
    orders: {
      processOrder: [{}],
      confirmOrder: ["order"],
      finishOrder: ["order"],
      cancelOrder: ["order"],
      createOrder: [{ vehicle: "invalid", role: "ADMIN" }],
      updateOrder: ["order", { vehicle: "invalid", role: "ADMIN" }],
    },
    inventory: { updateSparePart: ["part", { sellPrice: 10000 }], reactivateSparePart: ["part"] },
    payroll: { bulkGeneratePayroll: [new Date(2026, 0, 1), new Date(2026, 0, 31)], deletePayroll: ["payroll"] },
    settings: { updateSetting: ["notifications", {}] },
  };
  for (const [moduleName, calls] of Object.entries(cases)) {
    const actions = loadModule(`lib/actions/${moduleName}.ts`, mocks, cache);
    for (const [name, args] of Object.entries(calls)) {
      const result = await actions[name](...args);
      assert.equal(result.success, false, name);
      assert.match(result.error, /akses|izin|access|unauthorized|otorisasi/i, name);
    }
  }
  assert.equal(effects, 0);
});

test("legacy database actions deny access without session or database dependencies", async () => {
  const dependencies = new Proxy({}, {
    get() {
      assert.fail("The disabled console must not access session or database dependencies");
    },
  });
  const actions = loadModule("lib/actions/database.ts", {
    "@/lib/auth": dependencies,
    "@/lib/prisma": dependencies,
  });
  const denied = { success: false, error: "Unauthorized: Akses ditolak. Konsol database tidak tersedia." };
  assert.deepEqual(await actions.executePrismaQuery("order", "findMany", "{}"), denied);
  assert.deepEqual(await actions.executeRawSql("SELECT 1"), denied);
  assert.deepEqual(await actions.executePrismaCode("return 1;"), denied);
});

test("upload rejects Owner and anonymous sessions before parsing or storage", async () => {
  let role = "OWNER";
  let parsed = 0;
  let stored = 0;
  const { POST } = loadModule("app/api/upload/route.ts", {
    "@/lib/auth": { auth: async () => role ? { user: { role } } : null },
    cloudinary: {
      v2: {
        config() {},
        uploader: {
          upload_stream(_options, callback) {
            return { end() {
              stored++;
              callback(null, { secure_url: "https://example.test/upload" });
            } };
          },
        },
      },
    },
  });
  const request = {
    async formData() {
      parsed++;
      const form = new FormData();
      form.set("file", new File(["test"], "test.txt"));
      return form;
    },
  };
  for (role of ["OWNER", " Owner ", null]) {
    const response = await POST(request);
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { error: "Unauthorized" });
  }
  assert.equal(parsed, 0);
  assert.equal(stored, 0);
  role = "ADMIN";
  const response = await POST(request);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { url: "https://example.test/upload" });
  assert.equal(parsed, 1);
  assert.equal(stored, 1);
});

test("Owner can read default job positions without seeding an empty database", async () => {
  const { getJabatans } = loadModule("lib/actions/jabatan.ts", {
    "@/lib/auth": { auth: async () => ({ user: { role: "OWNER" } }) },
    "@/lib/prisma": {
      prisma: {
        systemConfig: { findMany: async () => [] },
        employee: { groupBy: async () => [{ role: "Mekanik", _count: { id: 2 } }] },
      },
    },
  });
  const result = await getJabatans();
  assert.equal(result.success, true);
  assert.deepEqual(result.jabatans.map(({ name, activeEmployeeCount }) => [name, activeEmployeeCount]), [
    ["Admin", 0], ["Mekanik", 2], ["Owner", 0],
  ]);
});
