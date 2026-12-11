import { readdir, readFile } from "node:fs/promises";
import type { Pool } from "pg";

const migrationsDirectory = new URL("../../migrations/", import.meta.url);
const lockId = 748392017;

export async function runMigrations(pool: Pool): Promise<void> {
  const client = await pool.connect();
  let locked = false;

  try {
    await client.query("SELECT pg_advisory_lock($1)", [lockId]);
    locked = true;
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        name TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);

    const files = (await readdir(migrationsDirectory))
      .filter((name) => name.endsWith(".sql"))
      .sort();
    const appliedResult = await client.query<{ name: string }>(
      "SELECT name FROM schema_migrations",
    );
    const applied = new Set(appliedResult.rows.map(({ name }) => name));

    for (const name of files) {
      if (applied.has(name)) {
        continue;
      }

      const sql = await readFile(new URL(name, migrationsDirectory), "utf8");
      await client.query("BEGIN");
      try {
        await client.query(sql);
        await client.query("INSERT INTO schema_migrations (name) VALUES ($1)", [
          name,
        ]);
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw new Error(`Failed to apply migration ${name}.`, { cause: error });
      }
    }
  } finally {
    try {
      if (locked) {
        await client.query("SELECT pg_advisory_unlock($1)", [lockId]);
      }
    } finally {
      client.release();
    }
  }
}
