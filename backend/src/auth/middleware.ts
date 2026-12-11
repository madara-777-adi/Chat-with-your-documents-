import type { RequestHandler } from "express";
import jwt from "jsonwebtoken";

const cookieName = "auth_token";

function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error("JWT_SECRET must be set to at least 32 characters.");
  }
  return secret;
}

export const requireAuth: RequestHandler = (request, response, next) => {
  const token: unknown = request.cookies[cookieName];
  if (typeof token !== "string") {
    response.status(401).json({ error: "Authentication required." });
    return;
  }

  let decoded: string | jwt.JwtPayload;
  try {
    decoded = jwt.verify(token, getJwtSecret());
  } catch {
    response.status(401).json({ error: "Authentication required." });
    return;
  }

  if (typeof decoded === "string" || typeof decoded.sub !== "string") {
    response.status(401).json({ error: "Authentication required." });
    return;
  }

  request.user = { id: decoded.sub };
  next();
};

export { cookieName, getJwtSecret };
