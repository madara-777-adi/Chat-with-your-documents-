import cookieParser from "cookie-parser";
import express, { type ErrorRequestHandler } from "express";
import type { AiProvider } from "./ai/provider.js";
import { getAiProvider } from "./ai/gemini.js";
import { authRouter } from "./auth/routes.js";
import { requireAuth } from "./auth/middleware.js";
import { createChatRouter } from "./chat/routes.js";
import { pool } from "./db/pool.js";
import { createDocumentsRouter } from "./documents/routes.js";
import { getUploadDirectory } from "./documents/storage.js";

type AppOptions = {
  uploadDirectory?: string;
};

export function createApp(
  aiProvider: AiProvider = getAiProvider(),
  similarityThreshold?: number,
  options: AppOptions = {},
) {
  const app = express();

  app.use(express.json({ limit: "64kb" }));
  app.use(cookieParser());

  app.get("/health", (_request, response) => {
    response.status(200).json({ status: "ok" });
  });

  app.use("/auth", authRouter);
  app.use("/chat", createChatRouter(pool, aiProvider, similarityThreshold));
  app.use(
    "/documents",
    createDocumentsRouter(
      pool,
      aiProvider,
      options.uploadDirectory ?? getUploadDirectory(),
    ),
  );

  app.get("/me", requireAuth, async (request, response) => {
    const result = await pool.query<{ id: string; email: string }>(
      "SELECT id, email FROM users WHERE id = $1",
      [request.user.id],
    );
    const user = result.rows[0];
    if (!user) {
      response.status(401).json({ error: "Authentication required." });
      return;
    }

    response.status(200).json({ user });
  });

  const errorHandler: ErrorRequestHandler = (error, _request, response, next) => {
    if (response.headersSent) {
      next(error);
      return;
    }
    console.error("Request failed:", error);
    response.status(500).json({ error: "Internal server error." });
  };

  app.use(errorHandler);
  return app;
}

export const app = createApp();
