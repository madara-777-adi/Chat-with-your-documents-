import { app } from "./app.js";
import { pool } from "./db/pool.js";
import { runMigrations } from "./db/migrations.js";

const port = Number(process.env.PORT ?? 4000);

async function startServer(): Promise<void> {
  const jwtSecret = process.env.JWT_SECRET;
  if (!jwtSecret || jwtSecret.length < 32) {
    throw new Error("JWT_SECRET must be set to at least 32 characters.");
  }
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL must be set.");
  }

  await runMigrations(pool);

  app.listen(port, "0.0.0.0", () => {
    console.log(`Backend listening on port ${port}`);
  });
}

startServer().catch(async (error: unknown) => {
  console.error("Backend startup failed:", error);
  await pool.end();
  process.exitCode = 1;
});
