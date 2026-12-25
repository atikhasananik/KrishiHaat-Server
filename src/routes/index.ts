import express, { type Request, type Response } from "express";
import { aiRouter } from "../modules/ai/ai.route.ts";
import { batchesRouter } from "../modules/batches/batches.route.ts";
import { cropsRouter } from "../modules/crops/crops.route.ts";
import { ordersRouter } from "../modules/orders/orders.route.ts";
import { paymentsRouter } from "../modules/payments/payments.route.ts";
import { notificationsRouter } from "../modules/notifications/notifications.route.ts";
import { reviewsRouter } from "../modules/reviews/reviews.route.ts";
import { wishlistRouter } from "../modules/wishlist/wishlist.route.ts";
import { statsRouter } from "../modules/stats/stats.route.ts";
import { usersRouter } from "../modules/users/users.route.ts";

const router = express.Router();

router.get("/", (req: Request, res: Response) => {
  res.send({ msg: "server is running..." });
});

router.use(cropsRouter);
router.use(batchesRouter);
router.use(usersRouter);
router.use(statsRouter);
router.use(ordersRouter);
router.use(paymentsRouter);
router.use(reviewsRouter);
router.use(notificationsRouter);
router.use(wishlistRouter);
router.use(aiRouter);

export default router;
