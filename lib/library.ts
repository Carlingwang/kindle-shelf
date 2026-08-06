import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

export const LIBRARY_DIR = process.env.KINDLE_LIBRARY_DIR
  ? path.resolve(process.env.KINDLE_LIBRARY_DIR)
  : path.join(process.cwd(), "library");

export const DATA_DIR = path.join(LIBRARY_DIR, ".kindle-shelf");
export const COVER_DIR = path.join(DATA_DIR, "covers");
export const WORK_DIR = path.join(DATA_DIR, "work");
export const LOG_DIR = path.join(DATA_DIR, "logs");
export const ORIGINALS_DIR = path.join(DATA_DIR, "originals");
export const CATALOG_PATH = path.join(DATA_DIR, "catalog.json");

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
  updatedAt: string;
  verification?: Partial<Record<BookFormat, Verification>>;
};

type Catalog = {
  version: 1;
  books: Record<string, CatalogBook>;
};

const EMPTY_CATALOG: Catalog = { version: 1, books: {} };

export async function ensureLibrary() {
  await Promise.all([
    fs.mkdir(LIBRARY_DIR, { recursive: true }),
    fs.mkdir(COVER_DIR, { recursive: true }),
    fs.mkdir(WORK_DIR, { recursive: true }),
    fs.mkdir(LOG_DIR, { recursive: true }),
    fs.mkdir(ORIGINALS_DIR, { recursive: true }),
  ]);
}

export function cleanFilename(input: string) {
  const base = path.basename(input).normalize("NFC");
  const cleaned = base
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/[\\/:*?"<>|]/g, "-")
    .replace(/\s+/g, " ")
    .replace(/^\.+/, "")
    .replace(/[. ]+$/, "")
    .trim();
  return cleaned.slice(0, 180);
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
  if (title.length > 80) {
    title = title.split(/[\[［【|]/u)[0].trim();
  }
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
  const controls = [...input].filter((character) => character.charCodeAt(0) < 32).length;
  return controls > 0;
}

export function extensionOf(filename: string): string {
  return path.extname(filename).slice(1).toLowerCase();
}

export function safeLibraryPath(filename: string) {
  const cleaned = cleanFilename(filename);
  if (!cleaned || cleaned !== filename || !ALLOWED_EXTENSIONS.has(extensionOf(cleaned))) {
    throw new Error("无效的电子书文件名");
  }
  const fullPath = path.join(LIBRARY_DIR, cleaned);
  if (!fullPath.startsWith(`${LIBRARY_DIR}${path.sep}`)) throw new Error("无效路径");
  return fullPath;
}

export function safeBookId(id: string) {
  if (!/^[a-z0-9-]{8,80}$/i.test(id)) throw new Error("无效的书籍编号");
  return id;
}

export function bookIdentity(title: string, authors: string[]) {
  return `${normalizeTitle(title).toLocaleLowerCase()}\u0000${normalizeAuthors(authors).join(";").toLocaleLowerCase()}`;
}

export function makeBookId(title: string, authors: string[]) {
  const digest = createHash("sha256").update(bookIdentity(title, authors)).digest("hex").slice(0, 12);
  return `book-${digest}`;
}

export function makeFilename(title: string, authors: string[], format: BookFormat) {
  const cleanTitle = cleanFilename(normalizeTitle(title)).slice(0, 100) || "未命名书籍";
  const authorText = cleanFilename(normalizeAuthors(authors).join("、") || "未知作者").slice(0, 60);
  return `${cleanTitle} - ${authorText}.${format}`;
}

export async function readCatalog(): Promise<Catalog> {
  await ensureLibrary();
  try {
    const parsed = JSON.parse(await fs.readFile(CATALOG_PATH, "utf8")) as Catalog;
    if (parsed.version !== 1 || !parsed.books || typeof parsed.books !== "object") return structuredClone(EMPTY_CATALOG);
    return parsed;
  } catch {
    return structuredClone(EMPTY_CATALOG);
  }
}

export async function writeCatalog(catalog: Catalog) {
  await ensureLibrary();
  const temporary = `${CATALOG_PATH}.${process.pid}.${randomUUID()}.tmp`;
  await fs.writeFile(temporary, `${JSON.stringify(catalog, null, 2)}\n`, "utf8");
  await fs.rename(temporary, CATALOG_PATH);
}

export async function getBook(id: string) {
  const catalog = await readCatalog();
  return catalog.books[safeBookId(id)] ?? null;
}

export async function getBooks(): Promise<CatalogBook[]> {
  const catalog = await readCatalog();
  return Object.values(catalog.books).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function upsertBook(book: CatalogBook) {
  const catalog = await readCatalog();
  catalog.books[book.id] = book;
  await writeCatalog(catalog);
}

export async function removeBookFromCatalog(id: string) {
  const catalog = await readCatalog();
  const book = catalog.books[safeBookId(id)] ?? null;
  if (book) {
    delete catalog.books[id];
    await writeCatalog(catalog);
  }
  return book;
}

export async function findBookByIdentity(title: string, authors: string[]) {
  const identity = bookIdentity(title, authors);
  const books = await getBooks();
  return books.find((book) => bookIdentity(book.title, book.authors) === identity) ?? null;
}

export async function findBookByFilename(filename: string) {
  const books = await getBooks();
  return books.find((book) => Object.values(book.formats).includes(filename)) ?? null;
}

export async function coverPathFor(book: CatalogBook) {
  if (!book.coverFile) return null;
  const coverPath = path.join(COVER_DIR, path.basename(book.coverFile));
  try {
    await fs.access(coverPath);
    return coverPath;
  } catch {
    return null;
  }
}

export function isLocalRequest(request: Request) {
  const host = (request.headers.get("host") ?? "").toLowerCase();
  return /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host) || /^\[::1\](:\d+)?$/.test(host);
}
