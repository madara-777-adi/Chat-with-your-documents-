import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import type { Pool } from "pg";
import { z } from "zod";
import type { AiProvider } from "../ai/provider.js";
import { requireAuth } from "../auth/middleware.js";
import { answerQuestion, getSimilarityThreshold } from "./service.js";

const historyTurnSchema = z.object({
  question: z.string().max(2000),
  answer: z.string().max(2000),
});

const chatRequestSchema = z.object({
  question: z.string().trim().min(1).max(2000),
  history: z.array(historyTurnSchema).max(40).optional().default([]),
});

export function createChatRouter(
  pool: Pool,
  provider: AiProvider,
  threshold = getSimilarityThreshold(),
): Router {
  const router = Router();
  const limiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 20,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    keyGenerator: (request) => request.user.id,
    handler: (_request, response) => {
      response.status(429).json({ error: "Too many chat requests. Try again later." });
    },
  });

  router.post("/", requireAuth, limiter, async (request, response) => {
    const parsed = chatRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      response.status(400).json({ error: "A valid question and history are required." });
      return;
    }

    const result = await answerQuestion(
      pool,
      provider,
      request.user.id,
      parsed.data.question,
      parsed.data.history.slice(-6),
      threshold,
    );
    response.status(200).json(result);
  });

  return router;
}
