import { ObjectId } from "mongodb";
import { AppError } from "../../utils/app-error.ts";
import {
  PAYMENT_STATUSES,
  paymentsCollection,
  type PaymentRecordStatus,
} from "./payments.model.ts";

function validPaymentStatus(value: string | undefined) {
  return PAYMENT_STATUSES.find((status) => status === value);
}

export function listMyPayments(buyerEmail: string) {
  return paymentsCollection()
    .find({ buyerEmail })
    .sort({ createdAt: -1 })
    .toArray();
}

export async function getMyPayment(buyerEmail: string, paymentId: string) {
  if (!/^[0-9a-fA-F]{24}$/.test(paymentId)) {
    throw AppError.notFound("Payment not found.");
  }
  const payment = await paymentsCollection().findOne({
    _id: new ObjectId(paymentId),
    buyerEmail,
  });
  if (!payment) throw AppError.notFound("Payment not found.");
  return payment;
}

export async function listAdminPayments(status?: string) {
  const paymentStatus = validPaymentStatus(status);
  const filter: { status?: PaymentRecordStatus } = paymentStatus
    ? { status: paymentStatus }
    : {};

  const [payments, revenue] = await Promise.all([
    paymentsCollection().find(filter).sort({ createdAt: -1 }).toArray(),
    paymentsCollection()
      .aggregate<{ total: number }>([
        { $match: { status: "VALID" } },
        { $group: { _id: null, total: { $sum: "$amount" } } },
      ])
      .toArray(),
  ]);

  return {
    payments,
    totalValidRevenue: Math.round((revenue[0]?.total ?? 0) * 100) / 100,
  };
}

/** Operator-scoped payments received + own VALID revenue (token email scope). */
export async function listOperatorPayments(
  operatorEmail: string,
  status?: string,
) {
  const paymentStatus = validPaymentStatus(status);
  const filter: { operatorEmail: string; status?: PaymentRecordStatus } =
    paymentStatus
      ? { operatorEmail, status: paymentStatus }
      : { operatorEmail };

  const [payments, revenue] = await Promise.all([
    paymentsCollection().find(filter).sort({ createdAt: -1 }).toArray(),
    paymentsCollection()
      .aggregate<{ total: number }>([
        { $match: { operatorEmail, status: "VALID" } },
        { $group: { _id: null, total: { $sum: "$amount" } } },
      ])
      .toArray(),
  ]);

  return {
    payments,
    totalValidRevenue: Math.round((revenue[0]?.total ?? 0) * 100) / 100,
  };
}
