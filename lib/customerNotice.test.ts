import { priceOrder, readServices, VEHICLES } from './catalog.ts';
import assert from "node:assert/strict";
import test from "node:test";
import {
  bookingDate,
  buildNotice,
  estimateItems,
  mobileNumber,
  submitWhatsApp,
} from "./customerNotice.ts";

const ORDER = {
  vehicle: "Honda",
  scheduledAt: new Date("2026-12-17T03:00:00Z"),
  status: "ESTIMATED",
  items: [
    { name: "Oli", qty: 2, price: 50000, type: "part" },
    { name: "Servis", qty: 1, price: 25000, type: "service" },
  ],
  totalPrice: 125000,
  totalPaid: 50000,
};

test("booking time is WIB even on a UTC server", () => {
  assert.deepEqual(bookingDate("2026-12-17T10:00"), ORDER.scheduledAt);
  assert.deepEqual(bookingDate(ORDER.scheduledAt.toISOString()), ORDER.scheduledAt);
  assert.equal(bookingDate(), null);
});

test("normalize one Indonesian mobile, never broadcast", () => {
  for (const phone of ["0812-3456-7890", "+62 81234567890", "6281234567890", "81234567890"]) {
    assert.equal(mobileNumber(phone), "6281234567890");
  }
  for (const phone of ["", "0812", "08123456789,08123456789", "08123456789|name"]) {
    assert.equal(mobileNumber(phone), null);
  }
});

test("confirmation, quote, processing and pickup", () => {
  const booking = buildNotice({ ...ORDER, status: "CONFIRMED" }, "ORD-123");
  assert.match(booking?.message ?? "", /Booking.*10.00 WIB/);
  const quote = buildNotice(ORDER, "ORD-123", "08123456789");
  assert.match(quote?.message ?? "", /Oli.*100.000\nJasa: Servis.*25.000\nTotal: Rp125.000/);
  assert.ok(quote?.message.includes("https://wa.me/628123456789?text=SETUJU"));
  const work = buildNotice(
    {
      ...ORDER,
      status: "IN_PROGRESS",
      items: [
        ...ORDER.items,
        { type: "fee", name: "Komisi" },
        { type: "internal_fee", name: "Komisi" },
      ],
    },
    "ORD-123"
  );
  assert.equal(work?.event, quote?.event);
  assert.doesNotMatch(work?.message ?? "", /Komisi|SETUJU/);
  assert.notEqual(buildNotice({ ...ORDER, totalPrice: 130000 }, "ORD-123")?.event, quote?.event);
  assert.match(
    buildNotice({ ...ORDER, status: "READY" }, "ORD-123")?.message ?? "",
    /siap diambil.*\nTotal: Rp125.000\nSisa tagihan: Rp75.000/
  );
  assert.equal(buildNotice({ ...ORDER, status: "PENDING" }, "ORD-123"), null);
  assert.equal(buildNotice({ ...ORDER, items: [] }, "ORD-123"), null);
});

test("reject invalid estimates", () => {
  for (const change of [{ price: -1 }, { qty: 0 }, { qty: 1.5 }, { type: "fee" }, { name: " " }]) {
    assert.equal(estimateItems.safeParse([{ ...ORDER.items[0], ...change }]).success, false);
  }
});

test("only retry explicit rate limit, not ambiguous outcomes", async () => {
  let calls = 0;
  const result = await submitWhatsApp("628123456789", "test", "mock", async (url, init) => {
    assert.equal(url, "https://api.fonnte.com/send");
    assert.ok(init?.body instanceof FormData);
    assert.equal(init.body.get("target"), "628123456789");
    calls++;
    return calls === 1 ? new Response(null, { status: 429 }) : Response.json({ status: true });
  });
  assert.equal(result, "accepted");
  assert.equal(calls, 2);
  assert.equal(
    await submitWhatsApp("", "", "", async () => Response.json({ status: false })),
    "failed"
  );
  assert.equal(
    await submitWhatsApp("", "", "", async () => {
      throw new Error();
    }),
    "unknown"
  );
  assert.equal(await submitWhatsApp("", "", "", async () => Response.json({})), "unknown");
});

test('catalog requires active references and exact prices for customer lines', () => {
  const parts = [{ id: 'p', name: 'Oli', sellPrice: 50000 }];
  const service = { id: 's', title: 'Servis', price: 25000 };
  const services = readServices({ items: [service, { title: 'Tanpa tarif' }] });
  assert.deepEqual(services, [service]);
  assert.deepEqual(readServices(null), []);
  assert.deepEqual(readServices({ items: [service, service] }), []);
  const lines = estimateItems.parse([
    { ...ORDER.items[0], sparePartId: 'p' },
    { ...ORDER.items[1], serviceId: 's' },
  ]);
  assert.equal(priceOrder(lines, parts, services).reduce((sum, line) =>
    sum + line.qty * line.price, 0), ORDER.totalPrice);
  for (const line of lines) {
    for (const change of [{ price: 0 }, { price: 1 }, { name: 'Typo' },
      { serviceId: undefined, sparePartId: undefined }, { serviceId: 's', sparePartId: 'p' }]) {
      assert.throws(() => priceOrder([{ ...line, ...change }], parts, services));
    }
  }
  assert.throws(() => priceOrder(lines, [], services));
  assert.throws(() => priceOrder(lines, parts, []));
  assert.ok(VEHICLES.includes('Honda Vario 150'));
  assert.ok(!VEHICLES.includes('Honda Vairo 150'));
});
