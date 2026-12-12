import { mkdir, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { basename, join, resolve } from "node:path";

export function getUploadDirectory(): string {
  const configured = process.env.UPLOAD_DIR;
  return configured
    ? resolve(configured)
    : fileURLToPath(new URL("../../uploads/", import.meta.url));
}

export async function writeStoredFile(
  directory: string,
  storageKey: string,
  contents: Buffer,
): Promise<void> {
  await mkdir(directory, { recursive: true });
  await writeFile(resolveStoredPath(directory, storageKey), contents, {
    flag: "wx",
  });
}

export async function removeStoredFile(
  directory: string,
  storageKey: string | null,
): Promise<void> {
  if (storageKey) {
    await rm(resolveStoredPath(directory, storageKey), { force: true });
  }
}

export function resolveStoredPath(
  directory: string,
  storageKey: string,
): string {
  if (
    basename(storageKey) !== storageKey ||
    !/^[0-9a-f-]{36}\.(pdf|txt|md)$/.test(storageKey)
  ) {
    throw new Error("Invalid stored document key.");
  }
  return join(directory, storageKey);
}
