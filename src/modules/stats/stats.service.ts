import { batchesCollection } from "../batches/batches.model.ts";
import { ordersCollection } from "../orders/orders.model.ts";
import { paymentsCollection } from "../payments/payments.model.ts";
import { usersCollection } from "../users/users.model.ts";

export interface AdminStats {
  totalUsers: number;
  totalFarmers: number;
  totalBuyers: number;
  totalOrders: number;
  totalHarvests: number;
  pendingApprovals: number;
  totalRevenue: number;
}

function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Platform pulse for the admin overview (all real counts + VALID revenue). */
export async function getAdminStats(): Promise<AdminStats> {
  const [
    totalUsers,
    totalFarmers,
    totalBuyers,
    totalOrders,
    totalHarvests,
    pendingApprovals,
    revenue,
  ] = await Promise.all([
    usersCollection().countDocuments({}),
    usersCollection().countDocuments({ role: "operator" }),
    usersCollection().countDocuments({ role: "user" }),
    ordersCollection().countDocuments({}),
    batchesCollection().countDocuments({}),
    usersCollection().countDocuments({
      role: "operator",
      isVerified: { $ne: true },
    }),
    paymentsCollection()
      .aggregate<{ total: number }>([
        { $match: { status: "VALID" } },
        { $group: { _id: null, total: { $sum: "$amount" } } },
      ])
      .toArray(),
  ]);

  return {
    totalUsers,
    totalFarmers,
    totalBuyers,
    totalOrders,
    totalHarvests,
    pendingApprovals,
    totalRevenue: roundMoney(revenue[0]?.total ?? 0),
  };
}

export interface OperatorStats {
  totalHarvests: number;
  openHarvests: number;
  totalKgListed: number;
  totalKgSold: number;
  totalRevenue: number;
}

/** Own-data only: the scope is the token email, never a query param. */
export async function getOperatorStats(
  operatorEmail: string,
): Promise<OperatorStats> {
  const [totalHarvests, openHarvests, stock, revenue] = await Promise.all([
    batchesCollection().countDocuments({ operatorEmail }),
    batchesCollection().countDocuments({ operatorEmail, status: "open" }),
    batchesCollection()
      .aggregate<{ _id: null; total: number; available: number }>([
        { $match: { operatorEmail } },
        {
          $group: {
            _id: null,
            total: { $sum: "$totalKg" },
            available: { $sum: "$availableKg" },
          },
        },
      ])
      .toArray(),
    paymentsCollection()
      .aggregate<{ total: number }>([
        { $match: { operatorEmail, status: "VALID" } },
        { $group: { _id: null, total: { $sum: "$amount" } } },
      ])
      .toArray(),
  ]);

  const totals = stock[0] ?? { total: 0, available: 0 };

  return {
    totalHarvests,
    openHarvests,
    totalKgListed: totals.total,
    totalKgSold: totals.total - totals.available,
    totalRevenue: roundMoney(revenue[0]?.total ?? 0),
  };
}

export interface UserStats {
  totalOrders: number;
  activeOrders: number;
  completedOrders: number;
  pendingOrders: number;
  totalKgPurchased: number;
  totalSpent: number;
}

/** Buyer overview: order aggregates + VALID-payment spend (token email scope). */
export async function getUserStats(buyerEmail: string): Promise<UserStats> {
  const [totals, activeOrders, completedOrders, pendingOrders, spent] =
    await Promise.all([
    ordersCollection()
      .aggregate<{ _id: null; totalOrders: number; totalKg: number }>([
        { $match: { buyerEmail } },
        {
          $group: {
            _id: null,
            totalOrders: { $sum: 1 },
            totalKg: { $sum: "$quantityKg" },
          },
        },
      ])
      .toArray(),
    ordersCollection().countDocuments({
      buyerEmail,
      status: { $in: ["confirmed", "dispatched"] },
    }),
    ordersCollection().countDocuments({ buyerEmail, status: "delivered" }),
    ordersCollection().countDocuments({ buyerEmail, status: "pending" }),
    paymentsCollection()
      .aggregate<{ total: number }>([
        { $match: { buyerEmail, status: "VALID" } },
        { $group: { _id: null, total: { $sum: "$amount" } } },
      ])
      .toArray(),
  ]);

  return {
    totalOrders: totals[0]?.totalOrders ?? 0,
    activeOrders,
    completedOrders,
    pendingOrders,
    totalKgPurchased: totals[0]?.totalKg ?? 0,
    totalSpent: roundMoney(spent[0]?.total ?? 0),
  };
}

export interface RevenueByCategory {
  category: string;
  revenue: number;
  orders: number;
}

/** Chart series: VALID revenue grouped by crop category snapshot. */
export async function getRevenueChart(): Promise<RevenueByCategory[]> {
  const rows = await paymentsCollection()
    .aggregate<{ _id: string; revenue: number; orders: number }>([
      { $match: { status: "VALID" } },
      {
        $group: {
          _id: "$category",
          revenue: { $sum: "$amount" },
          orders: { $sum: 1 },
        },
      },
      { $sort: { revenue: -1 } },
    ])
    .toArray();

  return rows.map((row) => ({
    category: row._id,
    revenue: roundMoney(row.revenue),
    orders: row.orders,
  }));
}
