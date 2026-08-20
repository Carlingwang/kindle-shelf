import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const temporaryData = await fs.mkdtemp(path.join(os.tmpdir(), "kindle-admin-test-"));
process.env.KINDLE_DATA_DIR = temporaryData;
process.env.KINDLE_LIBRARY_DIR = path.join(temporaryData, "library");
process.env.BETTER_AUTH_URL = "http://localhost:8080";
process.env.BETTER_AUTH_SECRET = "test-secret-with-more-than-thirty-two-characters";
process.env.KINDLE_ADMIN_EMAIL = "admin@example.com";

const { auth, authDatabase, syncConfiguredAdminRoles } = await import("../lib/auth");
const { getAdminOverview } = await import("../lib/admin");
const { isAdminEmail } = await import("../lib/admin-auth");
const { ensureLibrary, purgeExpiredBooks, safeBookFilePath, upsertBook } = await import("../lib/library");
const { getManagedBooks } = await import("../lib/book-service");
const { replaceBookGrants, setBookGrant, setRetentionEnabled } = await import("../lib/access-control");
await (await auth.$context).runMigrations();

let readerId = "";
let adminId = "";
let adminCookie = "";

async function register(email: string) {
  const response = await auth.handler(new Request("http://localhost:8080/api/auth/sign-up/email", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "http://localhost:8080", "x-real-ip": email },
    body: JSON.stringify({ name: email.split("@")[0], email, password: "long-test-password" }),
  }));
  assert.equal(response.status, 200);
  const data = await response.json() as { user: { id: string } };
  return { ...data, cookie: response.headers.get("set-cookie")?.split(";")[0] ?? "" };
}

async function createManagedUser(email: string) {
  const created = await auth.api.createUser({
    body: { name: email.split("@")[0], email, password: "managed-test-password", role: "user" },
    headers: new Headers({ cookie: adminCookie, origin: "http://localhost:8080", "x-real-ip": email }),
  });
  return created.user;
}

test("admin overview excludes the admin account and summarizes private uploads", async () => {
  const admin = await register("admin@example.com");
  adminId = admin.user.id;
  adminCookie = admin.cookie;
  syncConfiguredAdminRoles();
  const reader = await register("reader@example.com");
  readerId = reader.user.id;
  assert.ok(admin.user.id);
  assert.equal(isAdminEmail("ADMIN@example.com"), true);

  const now = new Date();
  await upsertBook(reader.user.id, {
    id: "book-123456789abc",
    ownerId: reader.user.id,
    title: "Private test book",
    authors: ["Test author"],
    formats: { epub: "Private test book - Test author.epub" },
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + 60 * 60 * 1000).toISOString(),
    verification: { epub: { readable: true, textRatio: 1, hasCover: false, size: 12_345 } },
  });

  const overview = await getAdminOverview();
  assert.equal(overview.totals.users, 1);
  assert.equal(overview.totals.activeSessions, 1);
  assert.equal(overview.totals.books, 1);
  assert.equal(overview.totals.bytes, 12_345);
  assert.equal(overview.users[0]?.email, "reader@example.com");
  assert.equal(overview.uploads[0]?.title, "Private test book");
});

test("official admin plugin creates accounts and resets passwords", async () => {
  const requestHeaders = new Headers({ cookie: adminCookie, origin: "http://localhost:8080", "x-real-ip": "admin-test" });
  const created = await auth.api.createUser({
    body: { name: "Managed user", email: "managed@example.com", password: "initial-password-123", role: "user" },
    headers: requestHeaders,
  });
  assert.equal(created.user.email, "managed@example.com");
  await auth.api.setUserPassword({
    body: { userId: created.user.id, newPassword: "replacement-password-456" },
    headers: requestHeaders,
  });
  const login = await auth.handler(new Request("http://localhost:8080/api/auth/sign-in/email", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "http://localhost:8080", "x-real-ip": "managed-test" },
    body: JSON.stringify({ email: "managed@example.com", password: "replacement-password-456" }),
  }));
  assert.equal(login.status, 200);
});

test("retained owners can share selected books without exposing ungranted books", async () => {
  const target = await register("target@example.com");
  const expiredId = "book-abcdef123456";
  const filename = "Retained test - Author.epub";
  await ensureLibrary(readerId);
  await fs.writeFile(safeBookFilePath(readerId, filename), "retained-content");
  await upsertBook(readerId, {
    id: expiredId,
    ownerId: readerId,
    title: "Retained test",
    authors: ["Author"],
    formats: { epub: filename },
    createdAt: new Date(Date.now() - 7_200_000).toISOString(),
    updatedAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() - 3_600_000).toISOString(),
  });

  setRetentionEnabled(readerId, true);
  assert.equal(await purgeExpiredBooks(readerId), 0);
  setBookGrant(target.user.id, readerId, expiredId, true);

  const targetBooks = await getManagedBooks(target.user.id);
  assert.equal(targetBooks.length, 1);
  assert.equal(targetBooks[0]?.id, expiredId);
  assert.equal(targetBooks[0]?.accessMode, "shared");
  assert.equal(targetBooks[0]?.retained, true);

  setBookGrant(target.user.id, readerId, expiredId, false);
  assert.equal((await getManagedBooks(target.user.id)).length, 0);
  setRetentionEnabled(readerId, false);
  assert.equal(await purgeExpiredBooks(readerId), 1);
  await assert.rejects(fs.access(safeBookFilePath(readerId, filename)));
});

test("admin library books are invisible by default and only appear for selected users", async () => {
  const selected = await createManagedUser("admin-selected@example.com");
  const unselected = await createManagedUser("admin-unselected@example.com");
  const bookId = "book-111122223333";
  const now = new Date().toISOString();
  setRetentionEnabled(adminId, true);
  await upsertBook(adminId, {
    id: bookId,
    ownerId: adminId,
    title: "Admin batch book",
    authors: ["Admin"],
    formats: { epub: "Admin batch book - Admin.epub" },
    createdAt: now,
    updatedAt: now,
    expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
  });

  assert.equal((await getManagedBooks(selected.id)).length, 0);
  assert.equal((await getManagedBooks(unselected.id)).length, 0);
  replaceBookGrants(adminId, bookId, [selected.id]);

  const selectedBooks = await getManagedBooks(selected.id);
  assert.equal(selectedBooks.length, 1);
  assert.equal(selectedBooks[0]?.id, bookId);
  assert.equal(selectedBooks[0]?.accessMode, "shared");
  assert.equal((await getManagedBooks(unselected.id)).length, 0);

  const overview = await getAdminOverview();
  assert.equal(overview.adminUploads.length, 1);
  assert.equal(overview.adminUploads[0]?.isAdminUpload, true);
  assert.deepEqual(overview.adminUploads[0]?.visibleTo, [selected.id]);

  replaceBookGrants(adminId, bookId, [unselected.id]);
  assert.equal((await getManagedBooks(selected.id)).length, 0);
  assert.equal((await getManagedBooks(unselected.id)).length, 1);
});

test.after(async () => {
  authDatabase.close();
  await fs.rm(temporaryData, { recursive: true, force: true });
});
