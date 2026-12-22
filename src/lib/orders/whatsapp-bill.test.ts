import { test } from "node:test";
import assert from "node:assert/strict";
import { buildWhatsappBillMessage, buildWhatsappBillUrl } from "./whatsapp-bill";

const bill = {
  orderNumber: "ORD-000123",
  orderDate: "22 Dec 2026, 10:10 am",
  customerName: "Asha Sharma",
  items: [
    { productName: "Crochet Bouquet", quantity: 2, unitPrice: "500", discount: "50", total: "950" },
  ],
  subtotal: "950",
  discount: "100",
  total: "850",
  paymentMethod: "UPI",
};

test("WhatsApp bill message includes the order details and totals", () => {
  const message = buildWhatsappBillMessage(bill);

  assert.match(message, /Order: ORD-000123/);
  assert.match(message, /Customer: Asha Sharma/);
  assert.match(message, /Crochet Bouquet x 2 @ ₹500\.00 = ₹950\.00 \(discount ₹50\.00\)/);
  assert.match(message, /Total: ₹850\.00/);
  assert.match(message, /Payment: UPI/);
  assert.match(message, /Website: https:\/\/www\.softoi\.shop/);
  assert.match(message, /Instagram: https:\/\/www\.instagram\.com\/softoi\.shop\?jplx=MW92YnBidWdtZWF1eQ==/);
});

test("WhatsApp bill URL normalizes a local Indian number and encodes the bill", () => {
  const message = buildWhatsappBillMessage(bill);
  const href = buildWhatsappBillUrl("9876543210", message);

  assert.ok(href);
  const url = new URL(href);
  assert.equal(url.origin + url.pathname, "https://wa.me/919876543210");
  assert.equal(url.searchParams.get("text"), message);
});

test("WhatsApp bill URL is unavailable for invalid or missing numbers", () => {
  assert.equal(buildWhatsappBillUrl("", "Bill"), null);
  assert.equal(buildWhatsappBillUrl("not a phone", "Bill"), null);
});
