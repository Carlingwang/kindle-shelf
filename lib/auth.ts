import Database from "better-sqlite3";
import { betterAuth } from "better-auth";
import { nextCookies } from "better-auth/next-js";
import { admin } from "better-auth/plugins";
import { configuredAdminEmails } from "@/lib/admin-auth";
import fs from "node:fs";
import path from "node:path";

const dataDir = path.resolve(
  /* turbopackIgnore: true */ process.env.KINDLE_DATA_DIR ?? path.join(process.cwd(), ".data"),
);
fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });

export const authDatabase = new Database(path.join(dataDir, "auth.sqlite"));
authDatabase.pragma("journal_mode = WAL");
authDatabase.pragma("foreign_keys = ON");

const baseURL = process.env.BETTER_AUTH_URL ?? "http://localhost:8080";

export const auth = betterAuth({
  appName: "Kindle 书架",
  database: authDatabase,
  baseURL,
  secret: process.env.BETTER_AUTH_SECRET,
  trustedOrigins: [baseURL],
  emailAndPassword: {
    enabled: true,
    minPasswordLength: 10,
    maxPasswordLength: 128,
    autoSignIn: true,
  },
  session: {
    expiresIn: 60 * 60 * 24 * 7,
    updateAge: 60 * 60 * 24,
  },
  rateLimit: {
    enabled: true,
    window: 60,
    max: 60,
    customRules: {
      "/sign-in/email": { window: 60, max: 5 },
      "/sign-up/email": { window: 60 * 10, max: 3 },
    },
  },
  advanced: {
    cookiePrefix: "kindle_shelf",
    useSecureCookies: baseURL.startsWith("https://"),
    ipAddress: {
      ipAddressHeaders: ["x-real-ip"],
    },
  },
  plugins: [admin(), nextCookies()],
});

export type AuthSession = typeof auth.$Infer.Session;

export function syncConfiguredAdminRoles() {
  const emails = [...configuredAdminEmails()];
  authDatabase.prepare('UPDATE "user" SET role = ? WHERE role = ?').run("user", "admin");
  const promote = authDatabase.prepare('UPDATE "user" SET role = ? WHERE lower(email) = ?');
  const transaction = authDatabase.transaction(() => {
    for (const email of emails) promote.run("admin", email);
  });
  transaction();
}
