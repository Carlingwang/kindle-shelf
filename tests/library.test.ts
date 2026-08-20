import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { CatalogBook } from "../lib/library";

const temporaryLibrary = await fs.mkdtemp(path.join(os.tmpdir(), "kindle-library-test-"));
process.env.KINDLE_LIBRARY_DIR = temporaryLibrary;
process.env.KINDLE_DATA_DIR = path.join(temporaryLibrary, "auth");
process.env.BETTER_AUTH_URL = "http://localhost:8080";
process.env.BETTER_AUTH_SECRET = "library-test-secret-with-thirty-two-characters";

const library = await import("../lib/library");
const { auth, authDatabase } = await import("../lib/auth");
await (await auth.$context).runMigrations();

function book(ownerId: string, id: string, expiresAt: string, filename: string): CatalogBook {
  const now = new Date().toISOString();
  return {
    id,
    ownerId,
    title: "测试书籍",
    authors: ["测试作者"],
    formats: { epub: filename },
    createdAt: now,
    updatedAt: now,
    expiresAt,
  };
}

test("book ids and physical storage are isolated by user", async () => {
  const first = library.makeBookId("user-a", "同一本书", ["作者"]);
  const second = library.makeBookId("user-b", "同一本书", ["作者"]);
  assert.notEqual(first, second);
  assert.notEqual(library.userStorage("user-a").rootDir, library.userStorage("user-b").rootDir);
});

test("generated filenames stay within the UTF-8 byte limit", () => {
  const longTitle = "挽救计划(《火星救援》作者安迪·威尔全新力作,出版后连续16周雄踞亚马逊科幻畅销榜第一名!科技宅男+跨星系好友联袂上演太空大救援,硬核工程风+幽默碎碎念打造年度科幻.) (译林幻系列)";
  const filename = library.makeFilename(longTitle, ["安迪·威尔"], "epub");

  assert.ok(Buffer.byteLength(filename, "utf8") <= library.MAX_FILENAME_BYTES);
  assert.match(filename, / - 安迪·威尔\.epub$/u);
  assert.equal(filename.includes("\uFFFD"), false);
  assert.doesNotThrow(() => library.safeBookFilePath("long-title-owner", filename));
});

test("uploaded long filenames retain their extension", () => {
  const filename = `${"很长的中文书名".repeat(40)}.azw3`;
  const cleaned = library.cleanFilename(filename);

  assert.ok(Buffer.byteLength(cleaned, "utf8") <= library.MAX_FILENAME_BYTES);
  assert.match(cleaned, /\.azw3$/u);
});

test("users cannot list or delete another user's book", async () => {
  const ownerA = "owner-a";
  const ownerB = "owner-b";
  const idA = library.makeBookId(ownerA, "A", ["作者"]);
  const idB = library.makeBookId(ownerB, "B", ["作者"]);
  const fileA = "A - 作者.epub";
  const fileB = "B - 作者.epub";
  await library.ensureLibrary(ownerA);
  await library.ensureLibrary(ownerB);
  await fs.writeFile(library.safeBookFilePath(ownerA, fileA), "owner-a");
  await fs.writeFile(library.safeBookFilePath(ownerB, fileB), "owner-b");
  await library.upsertBook(ownerA, book(ownerA, idA, new Date(Date.now() + 60_000).toISOString(), fileA));
  await library.upsertBook(ownerB, book(ownerB, idB, new Date(Date.now() + 60_000).toISOString(), fileB));

  assert.deepEqual((await library.getBooks(ownerA)).map((item) => item.id), [idA]);
  assert.equal(await library.getBook(ownerA, idB), null);
  assert.equal(await library.permanentlyDeleteBook(ownerA, idB), false);
  assert.equal(await fs.readFile(library.safeBookFilePath(ownerB, fileB), "utf8"), "owner-b");
});

test("expired books and their artifacts are permanently deleted", async () => {
  const ownerId = "expired-owner";
  const id = library.makeBookId(ownerId, "过期书", ["作者"]);
  const filename = "过期书 - 作者.epub";
  const storage = library.userStorage(ownerId);
  await library.ensureLibrary(ownerId);
  await fs.writeFile(library.safeBookFilePath(ownerId, filename), "expired");
  await fs.writeFile(path.join(storage.coverDir, `${id}.jpg`), "cover");
  await fs.mkdir(path.join(storage.originalsDir, id), { recursive: true });
  await fs.writeFile(path.join(storage.originalsDir, id, "backup.epub"), "backup");
  const expired = { ...book(ownerId, id, new Date(Date.now() - 1_000).toISOString(), filename), coverFile: `${id}.jpg` };
  await library.upsertBook(ownerId, expired);

  assert.equal(await library.purgeExpiredBooks(ownerId), 1);
  assert.equal((await library.getBooks(ownerId)).length, 0);
  await assert.rejects(fs.access(library.safeBookFilePath(ownerId, filename)));
  await assert.rejects(fs.access(path.join(storage.coverDir, `${id}.jpg`)));
  await assert.rejects(fs.access(path.join(storage.originalsDir, id)));
});

test.after(async () => {
  authDatabase.close();
  await fs.rm(temporaryLibrary, { recursive: true, force: true });
});
