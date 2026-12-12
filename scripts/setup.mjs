import { randomBytes } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const envPath = join(root, ".env");
const examplePath = join(root, ".env.example");

try {
  await readFile(envPath);
  console.log(".env already exists; leaving it unchanged.");
} catch (error) {
  if (error.code !== "ENOENT") {
    throw error;
  }

  const example = await readFile(examplePath, "utf8");
  if (!/^JWT_SECRET=.*$/m.test(example)) {
    throw new Error(".env.example must contain a JWT_SECRET entry.");
  }
  const env = example.replace(
    /^JWT_SECRET=.*$/m,
    `JWT_SECRET=${randomBytes(32).toString("base64url")}`,
  );
  try {
    await writeFile(envPath, env, { flag: "wx", mode: 0o600 });
    console.log("Created .env with a new random JWT_SECRET.");
  } catch (writeError) {
    if (writeError.code !== "EEXIST") {
      throw writeError;
    }
    console.log(".env already exists; leaving it unchanged.");
  }
}
