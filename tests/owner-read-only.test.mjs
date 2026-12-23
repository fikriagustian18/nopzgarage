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
      return loadModule(path.resolve(path.dirname(filename), id + ".ts"), mocks, cache);
    }
    return localRequire(id);
  }, loaded, loaded.exports);
  return loaded.exports;
}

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
