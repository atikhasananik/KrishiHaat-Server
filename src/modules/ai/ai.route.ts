import { Router } from "express";
import { requireRole } from "../../middlewares/require-role.ts";
import { verifyToken } from "../../middlewares/verify-token.ts";
import * as controller from "./ai.controller.ts";
import { chatRateLimiter } from "./ai.rate-limit.ts";

export const aiRouter = Router();

// Login-only by owner decision (ADR-007): Buyers and Operators may chat;
// admins and guests are rejected before validation/rate limiting apply.
const chatAccess = [verifyToken, requireRole("user", "operator")] as const;

aiRouter.post("/ai/chat", ...chatAccess, chatRateLimiter, controller.chatWithAi);
aiRouter.get("/ai/conversations", ...chatAccess, controller.listConversations);
aiRouter.get("/ai/conversations/:id", ...chatAccess, controller.getConversation);
aiRouter.delete("/ai/conversations/:id", ...chatAccess, controller.deleteConversation);
