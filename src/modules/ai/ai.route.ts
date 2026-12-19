import { Router } from "express";
import * as controller from "./ai.controller.ts";
import { chatRateLimiter } from "./ai.rate-limit.ts";

export const aiRouter = Router();

// Public by owner decision (guests included); abuse is bounded by the
// per-IP rate limiter above plus the payload validation in the controller.
aiRouter.post("/ai/chat", chatRateLimiter, controller.chatWithAi);
