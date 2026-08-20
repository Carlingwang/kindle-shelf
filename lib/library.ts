import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { deleteBookGrants, isRetentionEnabled } from "@/lib/access-control";

export const LIBRARY_DIR = process.env.KINDLE_LIBRARY_DIR
  ? path.resolve(process.env.KINDLE_LIBRARY_DIR)
  : path.join(process.cwd(), "library");

export const DATA_DIR = path.join(LIBRARY_DIR, ".kindle-shelf");
export const USERS_DIR = path.join(DATA_DIR, "users");
export const RETENTION_MS = 60 * 60 * 1000;
// Linux filesystems commonly allow 255 bytes per path component. Keep enough
// headroom for portability and count UTF-8 bytes instead of JavaScript chars.
export const MAX_FILENAME_BYTES = 200;

export const FORMATS = ["epub", "mobi", "azw3"] as const;
export type BookFormat = (typeof FORMATS)[number];
export const ALLOWED_EXTENSIONS = new Set<string>(FORMATS);

export type Verification = {
  readable: boolean;
  textRatio: number;
  hasCover: boolean;
  size: number;
};

export type CatalogBook = {
  id: string;
  ownerId: string;
  title: string;
  authors: string[];
  publisher?: string;
  language?: string;
  isbn?: string;
  description?: string;
  identifiers?: Record<string, string>;
  formats: Partial<Record<BookFormat, string>>;
  coverFile?: string;
  sourceName?: string;
  metadataSource?: "embedded" | "douban" | "calibre" | "manual";
  createdAt: string;
  updatedAt: string;
  expiresAt: string;
  verification?: Partial<Record<BookFormat, Verification>>;
  processing?: {
    totalMs: number;
    lookupMs: number;
    onlineLookup: boolean;
  };
};

type Catalog = {
  version: 2;
  ownerId: string;
  books: Record<string, CatalogBook>;
};

export type UserStorage = {
  segment: string;
  rootDir: string;
  booksDir: string;
  coverDir: string;
  workDir: string;
  logDir: string;
  originalsDir: string;
  catalogPath: string;
};

function ownerSegment(ownerId: string) {
  if (!ownerId || ownerId.length > 256) throw new Error("无效的用户编号");
  return createHash("sha256").update(ownerId).digest("hex").slice(0, 32);
}

export function userStorage(ownerId: string): UserStorage {
  const segment = ownerSegment(ownerId);
  const rootDir = path.join(USERS_DIR, segment);
  return {
    segment,
    rootDir,
    booksDir: path.join(rootDir, "books"),
    coverDir: path.join(rootDir, "covers"),
    workDir: path.join(rootDir, "work"),
    logDir: path.join(rootDir, "logs"),
    originalsDir: path.join(rootDir, "originals"),
    catalogPath: path.join(rootDir, "catalog.json"),
  };
}

export async function ensureLibrary(ownerId?: string) {
  await fs.mkdir(USERS_DIR, { recursive: true });
  if (!ownerId) return;
  const storage = userStorage(ownerId);
  await Promise.all([
    fs.mkdir(storage.booksDir, { recursive: true }),
    fs.mkdir(storage.coverDir, { recursive: true }),
    fs.mkdir(storage.workDir, { recursive: true }),
    fs.mkdir(storage.logDir, { recursive: true }),
    fs.mkdir(storage.originalsDir, { recursive: true }),
  ]);
}

function sanitizeFilenameText(input: string) {
  const base = path.basename(input).normalize("NFC");
  return base
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/[\\/:*?"<>|]/g, "-")
    .replace(/\s+/g, " ")
    .replace(/^\.+/, "")
    .replace(/[. ]+$/, "")
    .trim();
}

export function truncateUtf8(input: string, maxBytes: number) {
  if (maxBytes <= 0) return "";
  let output = "";
  let bytes = 0;
  for (const character of input) {
    const characterBytes = Buffer.byteLength(character, "utf8");
    if (bytes + characterBytes > maxBytes) break;
    output += character;
    bytes += characterBytes;
  }
  return output;
}

export function cleanFilename(input: string) {
  const cleaned = sanitizeFilenameText(input);
  if (Buffer.byteLength(cleaned, "utf8") <= MAX_FILENAME_BYTES) return cleaned;

  // Preserve ordinary file extensions when truncating an uploaded filename.
  const extensionCandidate = path.extname(cleaned);
  const extension = /^\.[a-z0-9]{1,10}$/i.test(extensionCandidate) ? extensionCandidate : "";
  const stem = extension ? cleaned.slice(0, -extension.length) : cleaned;
  const truncatedStem = truncateUtf8(
    stem,
    MAX_FILENAME_BYTES - Buffer.byteLength(extension, "utf8"),
  ).replace(/[. ]+$/, "");
  return `${truncatedStem}${extension}`;
}

export function cleanMetadataText(input: string, maxLength = 240) {
  return input
    .normalize("NFC")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

export function normalizeTitle(input: string) {
  let title = cleanMetadataText(input, 180)
    .replace(/\.(epub|mobi|azw3)$/i, "")
    .replace(/\s*[（(]?z-?library[^）)]*[）)]?/gi, "")
    .replace(/\s*[（(]?1lib[^）)]*[）)]?/gi, "")
    .replace(/\s*【.*$/u, "")
    .trim();
  if (title.length > 80) title = title.split(/[\[［【|]/u)[0].trim();
  return title || "未命名书籍";
}

export function normalizeAuthors(authors: string[]) {
  const cleaned = authors
    .flatMap((value) => value.split(/\s*&\s*|\s*;\s*|\s*；\s*/u))
    .map((value) => cleanMetadataText(value, 80))
    .filter((value) => value && !/^(unknown|未知|佚名作者)$/i.test(value));
  return [...new Set(cleaned)].slice(0, 8);
}

export function looksGarbled(input: string) {
  if (!input.trim()) return true;
  if (/\uFFFD|Ã.|Â.|â€|ðŸ|æ[\x80-\xBF]|ä[\x80-\xBF]|å[\x80-\xBF]/u.test(input)) return true;
  return [...input].some((character) => character.charCodeAt(0) < 32);
}

export function extensionOf(filename: string): string {
  return path.extname(filename).slice(1).toLowerCase();
}

export function safeBookFilePath(ownerId: string, filename: string) {
  const cleaned = cleanFilename(filename);
  if (!cleaned || cleaned !== filename || !ALLOWED_EXTENSIONS.has(extensionOf(cleaned))) {
    throw new Error("无效的电子书文件名");
  }
  return path.join(userStorage(ownerId).booksDir, cleaned);
}

export function safeBookId(id: string) {
  if (!/^book-[a-f0-9]{12}$/i.test(id)) throw new Error("无效的书籍编号");
  return id;
}

export function bookIdentity(title: string, authors: string[]) {
  return `${normalizeTitle(title).toLocaleLowerCase()}\u0000${normalizeAuthors(authors).join(";").toLocaleLowerCase()}`;
}

export function makeBookId(ownerId: string, title: string, authors: string[]) {
  const digest = createHash("sha256")
    .update(`${ownerId}\u0000${bookIdentity(title, authors)}`)
    .digest("hex")
    .slice(0, 12);
  return `book-${digest}`;
}

export function makeFilename(title: string, authors: string[], format: BookFormat) {
  const authorText = truncateUtf8(
    sanitizeFilenameText(normalizeAuthors(authors).join("、") || "未知作者"),
    60,
  ) || "未知作者";
  const suffix = ` - ${authorText}.${format}`;
  const titleBudget = MAX_FILENAME_BYTES - Buffer.byteLength(suffix, "utf8");
  const cleanTitle = truncateUtf8(
    sanitizeFilenameText(normalizeTitle(title)),
    titleBudget,
  ).replace(/[. ]+$/, "") || "未命名书籍";
  return `${cleanTitle} - ${authorText}.${format}`;
}

function emptyCatalog(ownerId: string): Catalog {
  return { version: 2, ownerId, books: {} };
}

export async function readCatalog(ownerId: string): Promise<Catalog> {
  await ensureLibrary(ownerId);
  const storage = userStorage(ownerId);
  try {
    const parsed = JSON.parse(await fs.readFile(storage.catalogPath, "utf8")) as Catalog;
    if (parsed.version !== 2 || parsed.ownerId !== ownerId || !parsed.books || typeof parsed.books !== "object") {
      return emptyCatalog(ownerId);
    }
    return parsed;
  } catch {
    return emptyCatalog(ownerId);
  }
}

export async function writeCatalog(ownerId: string, catalog: Catalog) {
  if (catalog.ownerId !== ownerId) throw new Error("书库所有者不匹配");
  const storage = userStorage(ownerId);
  await ensureLibrary(ownerId);
  const temporary = `${storage.catalogPath}.${process.pid}.${randomUUID()}.tmp`;
  await fs.writeFile(temporary, `${JSON.stringify(catalog, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  await fs.rename(temporary, storage.catalogPath);
}

export async function getBook(ownerId: string, id: string) {
  const catalog = await readCatalog(ownerId);
  const book = catalog.books[safeBookId(id)] ?? null;
  return book?.ownerId === ownerId ? book : null;
}

export async function getBooks(ownerId: string): Promise<CatalogBook[]> {
  const catalog = await readCatalog(ownerId);
  return Object.values(catalog.books)
    .filter((book) => book.ownerId === ownerId)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function upsertBook(ownerId: string, book: CatalogBook) {
  if (book.ownerId !== ownerId) throw new Error("不能写入其他用户的书库");
  const catalog = await readCatalog(ownerId);
  catalog.books[book.id] = book;
  await writeCatalog(ownerId, catalog);
}

export async function removeBookFromCatalog(ownerId: string, id: string) {
  const catalog = await readCatalog(ownerId);
  const book = catalog.books[safeBookId(id)] ?? null;
  if (book?.ownerId === ownerId) {
    delete catalog.books[id];
    await writeCatalog(ownerId, catalog);
    return book;
  }
  return null;
}

export async function findBookByIdentity(ownerId: string, title: string, authors: string[]) {
  const identity = bookIdentity(title, authors);
  const books = await getBooks(ownerId);
  return books.find((book) => bookIdentity(book.title, book.authors) === identity) ?? null;
}

export async function coverPathFor(book: CatalogBook) {
  if (!book.coverFile) return null;
  const coverPath = path.join(userStorage(book.ownerId).coverDir, path.basename(book.coverFile));
  try {
    await fs.access(coverPath);
    return coverPath;
  } catch {
    return null;
  }
}

async function removeBookArtifacts(book: CatalogBook) {
  const storage = userStorage(book.ownerId);
  await Promise.all([
    ...Object.values(book.formats).map((filename) => fs.rm(safeBookFilePath(book.ownerId, filename), { force: true })),
    book.coverFile ? fs.rm(path.join(storage.coverDir, path.basename(book.coverFile)), { force: true }) : Promise.resolve(),
    fs.rm(path.join(storage.originalsDir, book.id), { recursive: true, force: true }),
  ]);
}

export async function permanentlyDeleteBook(ownerId: string, id: string) {
  const book = await getBook(ownerId, id);
  if (!book) return false;
  await removeBookArtifacts(book);
  await removeBookFromCatalog(ownerId, id);
  deleteBookGrants(ownerId, id);
  return true;
}

async function removeOldEntries(directory: string, cutoff: number) {
  let entries: import("node:fs").Dirent[] = [];
  try {
    entries = await fs.readdir(directory, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const fullPath = path.join(directory, entry.name);
    try {
      if ((await fs.stat(fullPath)).mtimeMs <= cutoff) {
        await fs.rm(fullPath, { recursive: entry.isDirectory(), force: true });
      }
    } catch {}
  }
}

export async function purgeExpiredBooks(ownerId: string, now = Date.now()) {
  const catalog = await readCatalog(ownerId);
  const retained = isRetentionEnabled(ownerId);
  const expired = retained ? [] : Object.values(catalog.books).filter(
    (book) => book.ownerId === ownerId && Date.parse(book.expiresAt) <= now,
  );
  for (const book of expired) {
    await removeBookArtifacts(book);
    deleteBookGrants(ownerId, book.id);
    delete catalog.books[book.id];
  }
  if (expired.length) await writeCatalog(ownerId, catalog);
  const storage = userStorage(ownerId);
  const cutoff = now - RETENTION_MS;
  await Promise.all([
    removeOldEntries(storage.workDir, cutoff),
    removeOldEntries(storage.logDir, cutoff),
    removeOldEntries(storage.originalsDir, cutoff),
  ]);
  return expired.length;
}

export async function purgeAllExpiredBooks(now = Date.now()) {
  await ensureLibrary();
  let segments: import("node:fs").Dirent[] = [];
  try {
    segments = await fs.readdir(USERS_DIR, { withFileTypes: true });
  } catch {
    return 0;
  }
  let total = 0;
  for (const entry of segments) {
    if (!entry.isDirectory() || !/^[a-f0-9]{32}$/.test(entry.name)) continue;
    try {
      const raw = await fs.readFile(path.join(USERS_DIR, entry.name, "catalog.json"), "utf8");
      const parsed = JSON.parse(raw) as Partial<Catalog>;
      if (parsed.version === 2 && typeof parsed.ownerId === "string") {
        total += await purgeExpiredBooks(parsed.ownerId, now);
      }
    } catch {}
  }
  return total;
}
