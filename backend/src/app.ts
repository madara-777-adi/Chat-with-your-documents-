import cookieParser from "cookie-parser";
import express, { type ErrorRequestHandler } from "express";
import { authRouter } from "./auth/routes.js";
import { requireAuth } from "./auth/middleware.js";
import { pool } from "./db/pool.js";

export const app = express();

app.use(express.json({ limit: "16kb" }));
app.use(cookieParser());

app.get("/health", (_request, response) => {
  response.status(200).json({ status: "ok" });
});

app.use("/auth", authRouter);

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

app.get("/documents", requireAuth, async (request, response) => {
  const result = await pool.query<{
    id: string;
    name: string;
    version: number;
    status: "processing" | "ready" | "failed";
    created_at: Date;
  }>(
    `SELECT id, name, version, status, created_at
     FROM documents
     WHERE user_id = $1
     ORDER BY created_at DESC`,
    [request.user.id],
  );
  response.status(200).json({ documents: result.rows });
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
