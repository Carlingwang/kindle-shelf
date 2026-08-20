import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const temporaryData = await fs.mkdtemp(path.join(os.tmpdir(), "kindle-auth-test-"));
process.env.KINDLE_DATA_DIR = temporaryData;
process.env.BETTER_AUTH_URL = "http://localhost:8080";
process.env.BETTER_AUTH_SECRET = "test-secret-with-more-than-thirty-two-characters";

const { auth } = await import("../lib/auth");
await (await auth.$context).runMigrations();

async function authRequest(pathname: string, body?: Record<string, unknown>, cookie?: string) {
  return auth.handler(new Request(`http://localhost:8080/api/auth${pathname}`, {
    method: body ? "POST" : "GET",
    headers: {
      origin: "http://localhost:8080",
      ...(body ? { "content-type": "application/json" } : {}),
      ...(cookie ? { cookie } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  }));
}

test("email registration creates a secure session and supports login", async () => {
  const registration = await authRequest("/sign-up/email", {
    name: "测试用户",
    email: "reader@example.com",
    password: "long-test-password",
  });
  assert.equal(registration.status, 200);
  const cookie = registration.headers.get("set-cookie")?.split(";")[0];
  assert.ok(cookie?.includes("kindle_shelf"));

  const sessionResponse = await authRequest("/get-session", undefined, cookie);
  assert.equal(sessionResponse.status, 200);
  const session = await sessionResponse.json() as { user?: { email?: string } };
  assert.equal(session.user?.email, "reader@example.com");

  const login = await authRequest("/sign-in/email", {
    email: "reader@example.com",
    password: "long-test-password",
  });
  assert.equal(login.status, 200);
});

test("weak passwords are rejected", async () => {
  const response = await authRequest("/sign-up/email", {
    name: "弱密码",
    email: "weak@example.com",
    password: "short",
  });
  assert.equal(response.status, 400);
});

test.after(async () => {
  await fs.rm(temporaryData, { recursive: true, force: true });
});
