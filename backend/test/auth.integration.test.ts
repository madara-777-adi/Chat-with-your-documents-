import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { app } from "../src/app.js";
import { runMigrations } from "../src/db/migrations.js";
import { pool } from "../src/db/pool.js";

process.env.JWT_SECRET ??=
  "integration-test-secret-that-is-at-least-32-characters";

const createdUserIds: string[] = [];

type UserResponse = {
  user: {
    id: string;
    email: string;
  };
};

async function signup(email: string) {
  const agent = request.agent(app);
  const response = await agent
    .post("/auth/signup")
    .send({ email, password: "correct-horse-battery-staple" });
  expect(response.status).toBe(201);
  const user = (response.body as UserResponse).user;
  createdUserIds.push(user.id);
  return { agent, user };
}

describe("authentication and user data isolation", () => {
  beforeAll(async () => {
    await runMigrations(pool);
  });

  afterAll(async () => {
    if (createdUserIds.length > 0) {
      await pool.query("DELETE FROM users WHERE id = ANY($1::uuid[])", [
        createdUserIds,
      ]);
    }
    await pool.end();
  });

  it("supports signup, login, current-user lookup, and logout", async () => {
    const email = `auth-${randomUUID()}@example.test`;
    const agent = request.agent(app);
    const signupResponse = await agent
      .post("/auth/signup")
      .send({ email, password: "correct-horse-battery-staple" });

    expect(signupResponse.status).toBe(201);
    const user = (signupResponse.body as UserResponse).user;
    createdUserIds.push(user.id);
    expect(signupResponse.headers["set-cookie"]?.[0]).toMatch(/HttpOnly/i);
    expect(signupResponse.headers["set-cookie"]?.[0]).toMatch(/SameSite=Lax/i);
    await agent.post("/auth/logout").expect(200);
    await agent
      .post("/auth/login")
      .send({
        email,
        password: "correct-horse-battery-staple",
      })
      .expect(200);
    await agent.get("/me").expect(200, { user });
    await agent.post("/auth/logout").expect(200);
    await agent.get("/me").expect(401);
  });

  it("rejects anonymous access to protected routes", async () => {
    await request(app).get("/me").expect(401);
    await request(app).get("/documents").expect(401);
  });

  it("does not return user A's documents to user B", async () => {
    const userA = await signup(`owner-${randomUUID()}@example.test`);
    const userB = await signup(`other-${randomUUID()}@example.test`);

    await pool.query(
      `INSERT INTO documents (user_id, name, status)
       VALUES ($1, $2, 'ready')`,
      [userA.user.id, "private-notes.pdf"],
    );

    await userA.agent
      .get("/documents")
      .expect(200)
      .expect(({ body }) => {
        expect(body.documents).toHaveLength(1);
        expect(body.documents[0].name).toBe("private-notes.pdf");
      });

    await userB.agent
      .get("/documents")
      .expect(200)
      .expect(({ body }) => {
        expect(body.documents).toEqual([]);
      });
  });

  it("uses the same login error for unknown emails and wrong passwords", async () => {
    const { user } = await signup(`real-${randomUUID()}@example.test`);

    const unknown = await request(app)
      .post("/auth/login")
      .send({
        email: `missing-${randomUUID()}@example.test`,
        password: "correct-horse-battery-staple",
      });
    const wrongPassword = await request(app).post("/auth/login").send({
      email: user.email,
      password: "incorrect-password",
    });

    expect(unknown.status).toBe(401);
    expect(wrongPassword.status).toBe(401);
    expect(wrongPassword.body).toEqual(unknown.body);
  });
});
