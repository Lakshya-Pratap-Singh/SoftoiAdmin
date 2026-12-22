import { normalizePhone } from "../artisan-feedback/phone";
import { formatCurrency } from "../utils";

type BillItem = {
  productName: string;
  quantity: number;
  unitPrice: number | string;
  discount: number | string;
  total: number | string;
};

export type WhatsappBill = {
  orderNumber: string;
  orderDate: string;
  customerName: string;
  items: BillItem[];
  subtotal: number | string;
  discount: number | string;
  total: number | string;
  paymentMethod: string | null;
};

export function buildWhatsappBillMessage(bill: WhatsappBill): string {
  const itemLines = bill.items.map((item) => {
    const discount = Number(item.discount);
    const discountText = discount > 0 ? ` (discount ${formatCurrency(discount)})` : "";
    return `- ${item.productName} x ${item.quantity} @ ${formatCurrency(item.unitPrice)} = ${formatCurrency(item.total)}${discountText}`;
  });

  return [
    "Softoi — Bill",
    `Order: ${bill.orderNumber}`,
    `Date: ${bill.orderDate}`,
    `Customer: ${bill.customerName}`,
    "",
    "Items:",
    ...itemLines,
    "",
    `Subtotal: ${formatCurrency(bill.subtotal)}`,
    `Discount: -${formatCurrency(bill.discount)}`,
    `Total: ${formatCurrency(bill.total)}`,
    `Payment: ${bill.paymentMethod ?? "—"}`,
    "",
    "Thank you for your purchase!",
    "",
    "Feedback & more products:",
    "Website: https://www.softoi.shop",
    "Instagram: https://www.instagram.com/softoi.shop?jplx=MW92YnBidWdtZWF1eQ==",
  ].join("\n");
}

export function buildWhatsappBillUrl(phone: string | null | undefined, message: string): string | null {
  const number = normalizePhone(phone);
  if (!number) return null;

  const url = new URL(`https://wa.me/${number.digits}`);
  url.searchParams.set("text", message);
  return url.toString();
}
