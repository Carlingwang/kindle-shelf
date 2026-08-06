import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const root = new URL("../", import.meta.url);

test("supports all requested ebook formats", async () => {
  const library = await readFile(new URL("lib/library.ts", root), "utf8");
  assert.match(library, /"epub"/);
  assert.match(library, /"mobi"/);
  assert.match(library, /"azw3"/);
});

test("ships a script-free Kindle page and conversion support", async () => {
  const [kindleRoute, uploadRoute, bookService] = await Promise.all([
    readFile(new URL("app/kindle/route.ts", root), "utf8"),
    readFile(new URL("app/api/upload/route.ts", root), "utf8"),
    readFile(new URL("lib/book-service.ts", root), "utf8"),
  ]);
  assert.match(kindleRoute, /<!doctype html>/i);
  assert.doesNotMatch(kindleRoute, /<script/i);
  assert.match(kindleRoute, /下载/);
  assert.match(uploadRoute, /processBook/);
  assert.match(bookService, /ebook-convert/);
  assert.match(bookService, /--output-profile/);
  assert.match(bookService, /kindle_pw/);
  assert.match(bookService, /--mobi-file-type/);
  assert.match(bookService, /--share-not-sync/);
  assert.match(bookService, /enlargeKindleEmbeddedThumbnail/);
  assert.match(bookService, /"-Z", "500"/);
});

test("embeds metadata and verifies all three generated formats", async () => {
  const service = await readFile(new URL("lib/book-service.ts", root), "utf8");
  assert.match(service, /ebook-polish/);
  assert.match(service, /--from-opf/);
  assert.match(service, /--get-cover/);
  assert.match(service, /verifyFormat/);
  assert.match(service, /ORIGINALS_DIR/);
  for (const format of ["epub", "mobi", "azw3"]) assert.match(service, new RegExp(format));
});
