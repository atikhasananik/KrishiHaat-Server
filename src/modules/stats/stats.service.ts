import { batchesCollection } from "../batches/batches.model.ts";
import { usersCollection } from "../users/users.model.ts";

export interface AdminStats {
  totalUsers: number;
  totalFarmers: number;
  totalBuyers: number;
  totalHarvests: number;
  pendingApprovals: number;
}

/** Platform pulse for the admin overview (all real counts). */
export async function getAdminStats(): Promise<AdminStats> {
  const [
    totalUsers,
    totalFarmers,
    totalBuyers,
    totalHarvests,
    pendingApprovals,
  ] = await Promise.all([
    usersCollection().countDocuments({}),
    usersCollection().countDocuments({ role: "operator" }),
    usersCollection().countDocuments({ role: "user" }),
    batchesCollection().countDocuments({}),
    usersCollection().countDocuments({
      role: "operator",
      isVerified: { $ne: true },
    }),
  ]);

  return {
    totalUsers,
    totalFarmers,
    totalBuyers,
    totalHarvests,
    pendingApprovals,
  };
}

export interface OperatorStats {
  totalHarvests: number;
  openHarvests: number;
  totalKgListed: number;
  totalKgSold: number;
}

/** Own-data only: the scope is the token email, never a query param. */
export async function getOperatorStats(
  operatorEmail: string,
): Promise<OperatorStats> {
  const [totalHarvests, openHarvests, stock] = await Promise.all([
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
  ]);

  const totals = stock[0] ?? { total: 0, available: 0 };

  return {
    totalHarvests,
    openHarvests,
    totalKgListed: totals.total,
    totalKgSold: totals.total - totals.available,
  };
}
