import express, { type Express, type Request, type Response } from "express";
import batchRoutes from "../modules/batches/route.ts";
import cropRoutes from "../modules/crops/route.ts";
import statsRoutes from "../modules/stats/route.ts";
import userRoutes from "../modules/users/route.ts";

const router = express.Router();

router.get("/", (req: Request, res: Response) => {
  res.send({ msg: "server is running..." });
});

router.use(cropRoutes);
router.use(batchRoutes);
router.use(userRoutes);
router.use(statsRoutes);

export default router;
