import bcrypt from "bcryptjs";
import { Router, type Response } from "express";
import { rateLimit } from "express-rate-limit";
import jwt from "jsonwebtoken";
import { z } from "zod";
import { cookieName, getJwtSecret } from "./middleware.js";
import { pool } from "../db/pool.js";

const cookieMaxAge = 7 * 24 * 60 * 60 * 1000;
const dummyPasswordHash = bcrypt.hash("not-a-real-user-password", 12);

const credentialsSchema = z.object({
  email: z.string().trim().email().toLowerCase(),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters.")
    .max(72, "Password must be at most 72 characters.")
    .refine(
      (password) => Buffer.byteLength(password, "utf8") <= 72,
      "Password must be at most 72 bytes.",
    ),
});

const signupLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  handler: (_request, response) => {
    response.status(429).json({ error: "Too many attempts. Try again later." });
  },
});

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  handler: (_request, response) => {
    response.status(429).json({ error: "Too many attempts. Try again later." });
  },
});

function setAuthCookie(response: Response, userId: string): void {
  const token = jwt.sign({}, getJwtSecret(), {
    subject: userId,
    expiresIn: cookieMaxAge / 1000,
  });
  response.cookie(cookieName, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: cookieMaxAge,
    path: "/",
  });
}

export const authRouter = Router();

authRouter.post("/signup", signupLimiter, async (request, response) => {
  const parsed = credentialsSchema.safeParse(request.body);
  if (!parsed.success) {
    response.status(400).json({ error: "A valid email and password are required." });
    return;
  }

  const passwordHash = await bcrypt.hash(parsed.data.password, 12);
  try {
    const result = await pool.query<{ id: string; email: string }>(
      `INSERT INTO users (email, password_hash)
       VALUES ($1, $2)
       RETURNING id, email`,
      [parsed.data.email, passwordHash],
    );
    const user = result.rows[0];
    setAuthCookie(response, user.id);
    response.status(201).json({ user });
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "23505"
    ) {
      response.status(409).json({ error: "An account with this email already exists." });
      return;
    }
    throw error;
  }
});

authRouter.post("/login", loginLimiter, async (request, response) => {
  const parsed = credentialsSchema.safeParse(request.body);
  if (!parsed.success) {
    response.status(400).json({ error: "A valid email and password are required." });
    return;
  }

  const result = await pool.query<{
    id: string;
    email: string;
    password_hash: string;
  }>("SELECT id, email, password_hash FROM users WHERE email = $1", [
    parsed.data.email,
  ]);
  const user = result.rows[0];
  const passwordMatches = await bcrypt.compare(
    parsed.data.password,
    user?.password_hash ?? (await dummyPasswordHash),
  );

  if (!user || !passwordMatches) {
    response.status(401).json({ error: "Invalid email or password." });
    return;
  }

  setAuthCookie(response, user.id);
  response.status(200).json({ user: { id: user.id, email: user.email } });
});

authRouter.post("/logout", (_request, response) => {
  response.clearCookie(cookieName, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
  });
  response.status(200).json({ status: "ok" });
});
