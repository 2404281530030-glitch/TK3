import { test, expect } from "bun:test";
import { isConfirmedPayment } from "./payment-validation";

const order = { id: "order_1", amount: 9900, amount_paid: 9900, currency: "INR", status: "paid" };
const payment = {
  id: "pay_1",
  order_id: "order_1",
  amount: 9900,
  currency: "INR",
  status: "captured",
};
test("₹99 registration is recorded only against its original ₹99 order", () => {
  expect(isConfirmedPayment(payment, order)).toBe(true);
  expect(isConfirmedPayment(payment, { ...order, amount: 20000 })).toBe(false);
});
test("authorization without capture does not unlock registration", () => {
  expect(isConfirmedPayment({ ...payment, status: "authorized" }, order)).toBe(false);
  expect(isConfirmedPayment(payment, { ...order, amount_paid: 0, status: "created" })).toBe(false);
});
test("another order or currency cannot unlock registration", () => {
  expect(isConfirmedPayment({ ...payment, order_id: "order_other" }, order)).toBe(false);
  expect(isConfirmedPayment({ ...payment, currency: "USD" }, order)).toBe(false);
});
