export type GatewayOrder = {
  id: string;
  amount: number;
  amount_paid: number;
  currency: string;
  status: string;
};
export type GatewayPayment = {
  id: string;
  status: string;
  amount: number;
  order_id: string;
  currency: string;
};

export function isConfirmedPayment(payment: GatewayPayment, order: GatewayOrder) {
  return (
    order.status === "paid" &&
    order.amount_paid === order.amount &&
    payment.status === "captured" &&
    payment.order_id === order.id &&
    payment.currency === "INR" &&
    order.currency === "INR" &&
    Number.isSafeInteger(payment.amount) &&
    payment.amount > 0 &&
    payment.amount === order.amount
  );
}
