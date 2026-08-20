import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import {
  findBookGrant,
  getBookGrantsForViewer,
  isRetentionEnabled,
} from "@/lib/access-control";
import {
  BookFormat,
  CatalogBook,
  FORMATS,
  RETENTION_MS,
  cleanFilename,
  cleanMetadataText,
  coverPathFor,
  ensureLibrary,
  extensionOf,
  findBookByIdentity,
  getBook,
  getBooks,
  looksGarbled,
  makeBookId,
  makeFilename,
  normalizeAuthors,
  normalizeTitle,
  purgeExpiredBooks,
  safeBookFilePath,
  upsertBook,
  userStorage,
} from "@/lib/library";

const execFileAsync = promisify(execFile);

const TOOL_CANDIDATES: Record<string, string[]> = {
  "ebook-convert": [
    "/Applications/calibre.app/Contents/MacOS/ebook-convert",
    "/opt/homebrew/bin/ebook-convert",
    "/usr/local/bin/ebook-convert",
    "/usr/bin/ebook-convert",
  ],
  "ebook-meta": [
    "/Applications/calibre.app/Contents/MacOS/ebook-meta",
    "/opt/homebrew/bin/ebook-meta",
    "/usr/local/bin/ebook-meta",
    "/usr/bin/ebook-meta",
  ],
  "ebook-polish": [
    "/Applications/calibre.app/Contents/MacOS/ebook-polish",
    "/opt/homebrew/bin/ebook-polish",
    "/usr/local/bin/ebook-polish",
    "/usr/bin/ebook-polish",
  ],
  "fetch-ebook-metadata": [
    "/Applications/calibre.app/Contents/MacOS/fetch-ebook-metadata",
    "/opt/homebrew/bin/fetch-ebook-metadata",
    "/usr/local/bin/fetch-ebook-metadata",
    "/usr/bin/fetch-ebook-metadata",
  ],
};

export type BookMetadata = {
  title: string;
  authors: string[];
  publisher?: string;
  language?: string;
  isbn?: string;
  description?: string;
  identifiers: Record<string, string>;
  source: "embedded" | "douban" | "calibre" | "manual";
};

export type ProcessOptions = {
  ownerId: string;
  sourcePath: string;
  sourceName: string;
  manualTitle?: string;
  manualAuthors?: string;
  manualPublisher?: string;
  manualLanguage?: string;
  manualIsbn?: string;
  manualDescription?: string;
  coverPath?: string;
  existingBookId?: string;
  fetchMissing?: boolean;
};

export type ManagedBook = CatalogBook & {
  accessMode: "owner" | "shared";
  retained: boolean;
};

type RunContext = {
  logPath: string;
};

type OnlineMetadata = Partial<Omit<BookMetadata, "source" | "identifiers">> & {
  identifiers?: Record<string, string>;
  coverUrl?: string;
  source: "douban" | "calibre";
};

function decodeXml(value: string) {
  return value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) => String.fromCodePoint(Number.parseInt(code, 16)))
    .replace(/&amp;/g, "&")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function encodeXml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function firstTag(xml: string, tag: string) {
  const match = xml.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, "i"));
  return match ? decodeXml(match[1]) : "";
}

function allTags(xml: string, tag: string) {
  return [...xml.matchAll(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, "gi"))]
    .map((match) => decodeXml(match[1]))
    .filter(Boolean);
}

export function parseOpf(xml: string): BookMetadata {
  const identifiers: Record<string, string> = {};
  for (const match of xml.matchAll(/<dc:identifier([^>]*)>([\s\S]*?)<\/dc:identifier>/gi)) {
    const attributes = match[1];
    const value = decodeXml(match[2]);
    const scheme = attributes.match(/opf:scheme=["']([^"']+)["']/i)?.[1]
      ?? attributes.match(/id=["']([^"']+)["']/i)?.[1]
      ?? "identifier";
    if (value) identifiers[scheme.toLowerCase()] = value;
  }
  const isbn = identifiers.isbn ?? Object.values(identifiers).find((value) => /^(97[89])?\d{9}[\dX]$/i.test(value.replace(/[-\s]/g, "")));
  const rawTitle = firstTag(xml, "dc:title");
  const authors = normalizeAuthors(allTags(xml, "dc:creator"));
  return {
    title: normalizeTitle(rawTitle),
    authors,
    publisher: cleanMetadataText(firstTag(xml, "dc:publisher"), 160) || undefined,
    language: cleanMetadataText(firstTag(xml, "dc:language"), 20) || undefined,
    isbn: isbn?.replace(/[-\s]/g, ""),
    description: cleanMetadataText(firstTag(xml, "dc:description"), 4000) || undefined,
    identifiers,
    source: "embedded",
  };
}

function metadataNeedsLookup(metadata: BookMetadata, hasCover: boolean) {
  return (
    !metadata.title
    || metadata.title === "未命名书籍"
    || looksGarbled(metadata.title)
    || metadata.authors.length === 0
    || metadata.authors.some(looksGarbled)
    || !metadata.publisher
    || !metadata.language
    || !metadata.isbn
    || !metadata.description
    || !hasCover
  );
}

function mergeMissing(base: BookMetadata, incoming: OnlineMetadata) {
  if ((!base.title || base.title === "未命名书籍" || looksGarbled(base.title)) && incoming.title) {
    base.title = normalizeTitle(incoming.title);
  }
  if ((base.authors.length === 0 || base.authors.some(looksGarbled)) && incoming.authors?.length) {
    base.authors = normalizeAuthors(incoming.authors);
  }
  if (!base.publisher && incoming.publisher) base.publisher = cleanMetadataText(incoming.publisher, 160);
  if (!base.language && incoming.language) base.language = cleanMetadataText(incoming.language, 20);
  if (!base.isbn && incoming.isbn) base.isbn = incoming.isbn.replace(/[-\s]/g, "");
  if (!base.description && incoming.description) base.description = cleanMetadataText(incoming.description, 4000);
  base.identifiers = { ...incoming.identifiers, ...base.identifiers };
  if (incoming.source !== "calibre" || base.source === "embedded") base.source = incoming.source;
}

async function findTool(name: keyof typeof TOOL_CANDIDATES) {
  for (const candidate of TOOL_CANDIDATES[name]) {
    try {
      await fs.access(candidate);
      return candidate;
    } catch {}
  }
  throw new Error(`没有找到 Calibre 的 ${name}，请先安装 Calibre`);
}

let ebookMetaCoverOption: Promise<boolean> | null = null;

async function extractCover(
  ebookMeta: string,
  sourcePath: string,
  destination: string,
  context: RunContext,
) {
  ebookMetaCoverOption ??= execFileAsync(ebookMeta, ["--help"], {
    encoding: "utf8",
    maxBuffer: 2 * 1024 * 1024,
  }).then((result) => `${result.stdout}\n${result.stderr}`.includes("--disallow-rendered-cover")).catch(() => false);
  const supportsStrictCover = await ebookMetaCoverOption;
  await runOptional(context, ebookMeta, [
    sourcePath,
    "--get-cover",
    destination,
    ...(supportsStrictCover ? ["--disallow-rendered-cover"] : []),
  ], 60_000);
  try {
    return (await fs.stat(destination)).size > 2_000;
  } catch {
    return false;
  }
}

async function appendLog(logPath: string, text: string) {
  await fs.appendFile(logPath, `${text.trimEnd()}\n`, "utf8");
}

async function runTool(context: RunContext, executable: string, args: string[], timeout = 5 * 60 * 1000) {
  await appendLog(context.logPath, `\n$ ${path.basename(executable)} ${args.map((value) => JSON.stringify(value)).join(" ")}`);
  try {
    const result = await execFileAsync(executable, args, {
      timeout,
      maxBuffer: 20 * 1024 * 1024,
      encoding: "utf8",
      env: { ...process.env, LC_ALL: "zh_CN.UTF-8" },
    });
    if (result.stdout) await appendLog(context.logPath, result.stdout);
    if (result.stderr) await appendLog(context.logPath, result.stderr);
    return result;
  } catch (error) {
    const detail = error as Error & { stdout?: string; stderr?: string };
    if (detail.stdout) await appendLog(context.logPath, detail.stdout);
    if (detail.stderr) await appendLog(context.logPath, detail.stderr);
    await appendLog(context.logPath, `ERROR: ${detail.message}`);
    throw error;
  }
}

async function runOptional(context: RunContext, executable: string, args: string[], timeout?: number) {
  try {
    return await runTool(context, executable, args, timeout);
  } catch {
    return null;
  }
}

function metadataFromFilename(filename: string) {
  const stem = path.basename(filename, path.extname(filename));
  const parts = stem.split(/\s+-\s+/u);
  const title = normalizeTitle(parts[0]);
  const authors = parts.length > 1 ? normalizeAuthors([parts.at(-1) ?? ""]) : [];
  return { title, authors };
}

async function inspectBook(sourcePath: string, sourceName: string, workDir: string, context: RunContext) {
  const ebookMeta = await findTool("ebook-meta");
  const opfPath = path.join(workDir, `embedded-${randomUUID()}.opf`);
  const coverPath = path.join(workDir, `embedded-${randomUUID()}.jpg`);
  await runTool(context, ebookMeta, [sourcePath, "--to-opf", opfPath], 60_000);
  const hasCover = await extractCover(ebookMeta, sourcePath, coverPath, context);
  const metadata = parseOpf(await fs.readFile(opfPath, "utf8"));
  const filenameMetadata = metadataFromFilename(sourceName);
  if (!metadata.title || metadata.title === "未命名书籍" || looksGarbled(metadata.title)) metadata.title = filenameMetadata.title;
  if (metadata.authors.length === 0 || metadata.authors.some(looksGarbled)) metadata.authors = filenameMetadata.authors;
  return { metadata, coverPath: hasCover ? coverPath : null };
}

function htmlText(value: string) {
  return decodeXml(value.replace(/<br\s*\/?\s*>/gi, "\n").replace(/<\/p>/gi, "\n"));
}

async function curlText(url: string, query: string[], timeoutSeconds = 18) {
  const args = [
    "-A",
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/124 Safari/537.36",
    "-fsSL",
    "--max-time",
    String(timeoutSeconds),
    ...query,
    url,
  ];
  const result = await execFileAsync("/usr/bin/curl", args, { encoding: "utf8", maxBuffer: 8 * 1024 * 1024 });
  return result.stdout;
}

async function fetchDoubanMetadata(title: string, authors: string[]): Promise<OnlineMetadata | null> {
  try {
    const query = `${title} ${authors[0] ?? ""}`.trim();
    const searchHtml = await curlText("https://www.douban.com/search", [
      "--get",
      "--data-urlencode",
      "cat=1001",
      "--data-urlencode",
      `q=${query}`,
    ]);
    const ids = [...new Set([...searchHtml.matchAll(/sid:\s*(\d+)/g)].map((match) => match[1]))].slice(0, 3);
    let fallback: OnlineMetadata | null = null;
    for (const id of ids) {
      const html = await curlText(`https://book.douban.com/subject/${id}/`, []);
      const jsonText = html.match(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/i)?.[1];
      if (!jsonText) continue;
      const data = JSON.parse(jsonText) as {
        name?: string;
        author?: Array<{ name?: string }>;
        isbn?: string;
        url?: string;
      };
      const candidateTitle = normalizeTitle(data.name ?? "");
      const candidateAuthors = normalizeAuthors((data.author ?? []).map((author) => author.name ?? ""));
      const coverUrl = html.match(/<a[^>]+class=["']nbg["'][^>]+href=["']([^"']+)["']/i)?.[1];
      const publisher = html.match(/<span class=["']pl["']>\s*出版社[^<]*<\/span>:\s*([^<\r\n]+)/i)?.[1]?.trim();
      const descriptionBlock = html.match(/<div class=["']intro["']>([\s\S]*?)<\/div>/i)?.[1];
      const result: OnlineMetadata = {
        title: candidateTitle,
        authors: candidateAuthors,
        publisher: publisher ? htmlText(publisher) : undefined,
        isbn: data.isbn,
        description: descriptionBlock ? htmlText(descriptionBlock) : undefined,
        identifiers: { douban: id, ...(data.isbn ? { isbn: data.isbn } : {}) },
        coverUrl,
        source: "douban",
      };
      fallback ??= result;
      const titleMatches = candidateTitle === normalizeTitle(title)
        || candidateTitle.includes(normalizeTitle(title))
        || normalizeTitle(title).includes(candidateTitle);
      const authorMatches = authors.length === 0 || candidateAuthors.some((author) => authors.includes(author));
      if (titleMatches && authorMatches) return result;
    }
    return fallback;
  } catch {
    return null;
  }
}

async function fetchCalibreMetadata(metadata: BookMetadata, workDir: string, context: RunContext): Promise<OnlineMetadata | null> {
  const fetchMetadata = await findTool("fetch-ebook-metadata");
  const opfPath = path.join(workDir, "online-metadata.opf");
  const coverPath = path.join(workDir, "online-cover.jpg");
  const args = ["--opf", "--timeout", "22", "--cover", coverPath];
  if (metadata.title && metadata.title !== "未命名书籍") args.push("--title", metadata.title);
  if (metadata.authors.length) args.push("--authors", metadata.authors.join(" & "));
  if (metadata.isbn) args.push("--isbn", metadata.isbn);
  args.push("--allowed-plugin", "Open Library", "--allowed-plugin", "Google", "--allowed-plugin", "Google Images");
  const result = await runOptional(context, fetchMetadata, args, 35_000);
  if (!result?.stdout?.includes("<package")) return null;
  await fs.writeFile(opfPath, result.stdout, "utf8");
  const parsed = parseOpf(result.stdout);
  return { ...parsed, coverUrl: undefined, source: "calibre" };
}

async function downloadCover(url: string, destination: string, context: RunContext) {
  if (!/^https:\/\/(?:img\d*\.doubanio\.com|covers\.openlibrary\.org|books\.google\.com)\//i.test(url)) return false;
  const result = await runOptional(context, "/usr/bin/curl", [
    "-A",
    "Mozilla/5.0",
    "-fsSL",
    "--max-time",
    "20",
    "--output",
    destination,
    url,
  ], 25_000);
  if (!result) return false;
  try {
    return (await fs.stat(destination)).size > 2_000;
  } catch {
    return false;
  }
}

async function normalizeCover(source: string, destination: string, context: RunContext) {
  const hasSips = await fs.access("/usr/bin/sips").then(() => true).catch(() => false);
  const result = hasSips
    ? await runOptional(context, "/usr/bin/sips", ["-s", "format", "jpeg", "-s", "formatOptions", "88", source, "--out", destination], 60_000)
    : await runOptional(context, "/usr/bin/convert", [source, "-auto-orient", "-quality", "88", destination], 60_000);
  if (!result) {
    await fs.copyFile(source, destination);
  }
  return (await fs.stat(destination)).size > 2_000;
}

function readExthNumber(book: Buffer, exthStart: number, wantedType: number) {
  if (book.toString("ascii", exthStart, exthStart + 4) !== "EXTH") return null;
  const exthLength = book.readUInt32BE(exthStart + 4);
  const recordCount = book.readUInt32BE(exthStart + 8);
  const exthEnd = exthStart + exthLength;
  let offset = exthStart + 12;
  for (let index = 0; index < recordCount && offset + 8 <= exthEnd; index += 1) {
    const type = book.readUInt32BE(offset);
    const length = book.readUInt32BE(offset + 4);
    if (length < 8 || offset + length > exthEnd) return null;
    if (type === wantedType && length >= 12) return book.readUInt32BE(offset + 8);
    offset += length;
  }
  return null;
}

async function enlargeKindleEmbeddedThumbnail(filePath: string, coverPath: string, context: RunContext) {
  const thumbnailPath = `${filePath}.thumbnail.jpg`;
  const hasSips = await fs.access("/usr/bin/sips").then(() => true).catch(() => false);
  const generated = hasSips
    ? await runOptional(context, "/usr/bin/sips", [
      "-s", "format", "jpeg", "-s", "formatOptions", "75", "-Z", "500", coverPath, "--out", thumbnailPath,
    ], 60_000)
    : await runOptional(context, "/usr/bin/convert", [
      coverPath, "-auto-orient", "-resize", "500x500>", "-quality", "75", thumbnailPath,
    ], 60_000);
  if (!generated) throw new Error("无法生成 Kindle 首页缩略图");

  try {
    const [book, thumbnail] = await Promise.all([fs.readFile(filePath), fs.readFile(thumbnailPath)]);
    if (book.length < 86 || thumbnail.length < 2_000) throw new Error("Kindle 缩略图数据无效");

    const recordCount = book.readUInt16BE(76);
    const directoryEnd = 78 + recordCount * 8;
    if (recordCount < 1 || directoryEnd + 2 > book.length) throw new Error("MOBI 记录目录无效");

    const recordOffsets = Array.from({ length: recordCount }, (_, index) => book.readUInt32BE(78 + index * 8));
    if (recordOffsets.some((offset, index) => offset >= book.length || (index > 0 && offset <= recordOffsets[index - 1]))) {
      throw new Error("MOBI 记录偏移无效");
    }

    const recordZero = recordOffsets[0];
    const mobiStart = recordZero + 16;
    if (book.toString("ascii", mobiStart, mobiStart + 4) !== "MOBI") throw new Error("文件不是 MOBI/AZW3");
    const mobiHeaderLength = book.readUInt32BE(mobiStart + 4);
    const firstImageIndex = book.readUInt32BE(mobiStart + 92);
    const exthStart = mobiStart + mobiHeaderLength;
    const thumbnailOffset = readExthNumber(book, exthStart, 202);
    if (thumbnailOffset === null) throw new Error("文件没有内嵌缩略图索引");

    const thumbnailRecord = firstImageIndex + thumbnailOffset;
    if (thumbnailRecord < 1 || thumbnailRecord >= recordCount) throw new Error("内嵌缩略图索引越界");
    const oldStart = recordOffsets[thumbnailRecord];
    const oldEnd = thumbnailRecord + 1 < recordCount ? recordOffsets[thumbnailRecord + 1] : book.length;
    const oldSize = oldEnd - oldStart;
    const sizeDelta = thumbnail.length - oldSize;
    const rebuilt = Buffer.concat([book.subarray(0, oldStart), thumbnail, book.subarray(oldEnd)]);

    for (let index = thumbnailRecord + 1; index < recordCount; index += 1) {
      rebuilt.writeUInt32BE(recordOffsets[index] + sizeDelta, 78 + index * 8);
    }
    await fs.writeFile(filePath, rebuilt);
    await appendLog(context.logPath, `Kindle thumbnail: record ${thumbnailRecord}, ${oldSize} -> ${thumbnail.length} bytes, max height 500px`);
  } finally {
    await fs.rm(thumbnailPath, { force: true });
  }
}

function applyManualMetadata(metadata: BookMetadata, options: ProcessOptions) {
  if (options.manualTitle?.trim()) metadata.title = normalizeTitle(options.manualTitle);
  if (options.manualAuthors?.trim()) metadata.authors = normalizeAuthors([options.manualAuthors]);
  if (options.manualPublisher?.trim()) metadata.publisher = cleanMetadataText(options.manualPublisher, 160);
  if (options.manualLanguage?.trim()) metadata.language = cleanMetadataText(options.manualLanguage, 20);
  if (options.manualIsbn?.trim()) metadata.isbn = options.manualIsbn.replace(/[-\s]/g, "");
  if (options.manualDescription?.trim()) metadata.description = cleanMetadataText(options.manualDescription, 4000);
  if ([options.manualTitle, options.manualAuthors, options.manualPublisher, options.manualLanguage, options.manualIsbn, options.manualDescription].some((value) => value?.trim())) {
    metadata.source = "manual";
  }
}

function createOpf(metadata: BookMetadata) {
  const asin = metadata.identifiers["mobi-asin"] ?? metadata.identifiers.asin ?? randomUUID();
  metadata.identifiers["mobi-asin"] = asin;
  const identifiers = [
    `<dc:identifier opf:scheme="mobi-asin">${encodeXml(asin)}</dc:identifier>`,
    metadata.isbn ? `<dc:identifier opf:scheme="ISBN">${encodeXml(metadata.isbn)}</dc:identifier>` : "",
    ...Object.entries(metadata.identifiers)
      .filter(([scheme]) => !["mobi-asin", "asin", "isbn", "uuid", "calibre", "calibre_id"].includes(scheme.toLowerCase()))
      .map(([scheme, value]) => `<dc:identifier opf:scheme="${encodeXml(scheme)}">${encodeXml(value)}</dc:identifier>`),
  ].filter(Boolean).join("\n        ");
  return `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" unique-identifier="book-id" version="2.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:opf="http://www.idpf.org/2007/opf">
    <dc:title>${encodeXml(metadata.title)}</dc:title>
    ${metadata.authors.map((author, index) => `<dc:creator opf:role="aut"${index === 0 ? ' opf:file-as="' + encodeXml(author) + '"' : ""}>${encodeXml(author)}</dc:creator>`).join("\n    ")}
    ${metadata.publisher ? `<dc:publisher>${encodeXml(metadata.publisher)}</dc:publisher>` : ""}
    <dc:language>${encodeXml(metadata.language || "zh")}</dc:language>
    ${metadata.description ? `<dc:description>${encodeXml(metadata.description)}</dc:description>` : ""}
    ${identifiers}
  </metadata>
  <guide/>
</package>
`;
}

async function textLength(filePath: string, outputPath: string, context: RunContext) {
  const converter = await findTool("ebook-convert");
  await runTool(context, converter, [filePath, outputPath], 5 * 60_000);
  const text = await fs.readFile(outputPath, "utf8");
  return text.replace(/\s+/g, "").length;
}

async function verifyFormat(filePath: string, format: BookFormat, baselineLength: number, workDir: string, context: RunContext) {
  const ebookMeta = await findTool("ebook-meta");
  const textPath = path.join(workDir, `verify-${format}.txt`);
  const coverPath = path.join(workDir, `verify-${format}.jpg`);
  const length = await textLength(filePath, textPath, context);
  const ratio = baselineLength > 0 ? length / baselineLength : 1;
  const hasCover = await extractCover(ebookMeta, filePath, coverPath, context);
  const size = (await fs.stat(filePath)).size;
  const readable = size > 20_000 && length > 1_000 && ratio >= 0.72;
  if (!readable) throw new Error(`${format.toUpperCase()} 完整性校验失败（正文比例 ${Math.round(ratio * 100)}%）`);
  return { readable, textRatio: Number(ratio.toFixed(3)), hasCover, size };
}

async function backupExisting(ownerId: string, book: CatalogBook | null, destinationFiles: string[], backupRoot: string) {
  const candidates = new Set([...(book ? Object.values(book.formats) : []), ...destinationFiles].filter(Boolean));
  let copied = 0;
  for (const filename of candidates) {
    const source = safeBookFilePath(ownerId, filename);
    try {
      await fs.access(source);
      await fs.mkdir(backupRoot, { recursive: true });
      await fs.copyFile(source, path.join(backupRoot, cleanFilename(filename)));
      copied += 1;
    } catch {}
  }
  return copied;
}

export async function processBook(options: ProcessOptions): Promise<CatalogBook> {
  const startedAt = Date.now();
  let lookupMs = 0;
  let onlineLookup = false;
  await ensureLibrary(options.ownerId);
  await purgeExpiredBooks(options.ownerId);
  const storage = userStorage(options.ownerId);
  const jobId = `${new Date().toISOString().replace(/[:.]/g, "-")}-${randomUUID().slice(0, 8)}`;
  const workDir = path.join(storage.workDir, jobId);
  const logPath = path.join(storage.logDir, `${jobId}.log`);
  const context: RunContext = { logPath };
  await fs.mkdir(workDir, { recursive: true });
  await appendLog(logPath, `Kindle Shelf conversion job ${jobId}\nSource: ${options.sourceName}`);

  try {
    const inspected = await inspectBook(options.sourcePath, options.sourceName, workDir, context);
    const metadata = inspected.metadata;
    applyManualMetadata(metadata, options);
    metadata.title = normalizeTitle(metadata.title);
    metadata.authors = normalizeAuthors(metadata.authors);

    let chosenCover = options.coverPath ?? inspected.coverPath;
    if (options.fetchMissing !== false && metadataNeedsLookup(metadata, Boolean(chosenCover))) {
      onlineLookup = true;
      const lookupStartedAt = Date.now();
      const containsCjk = /[\u3400-\u9fff]/u.test(`${metadata.title}${metadata.authors.join("")}`);
      const [douban, calibre] = await Promise.all([
        containsCjk ? fetchDoubanMetadata(metadata.title, metadata.authors) : Promise.resolve(null),
        fetchCalibreMetadata(metadata, workDir, context),
      ]);
      if (douban) {
        mergeMissing(metadata, douban);
        if (!chosenCover && douban.coverUrl) {
          const downloaded = path.join(workDir, "douban-cover.jpg");
          if (await downloadCover(douban.coverUrl, downloaded, context)) chosenCover = downloaded;
        }
      }
      if (calibre) {
        mergeMissing(metadata, calibre);
        const calibreCover = path.join(workDir, "online-cover.jpg");
        if (!chosenCover) {
          try {
            if ((await fs.stat(calibreCover)).size > 2_000) chosenCover = calibreCover;
          } catch {}
        }
      }
      lookupMs = Date.now() - lookupStartedAt;
      await appendLog(logPath, `\nTIMING metadata-lookup: ${lookupMs}ms`);
    }

    applyManualMetadata(metadata, options);
    metadata.title = normalizeTitle(metadata.title);
    metadata.authors = normalizeAuthors(metadata.authors);
    if (metadata.authors.length === 0) metadata.authors = ["未知作者"];
    if (!metadata.language) metadata.language = /[\u3400-\u9fff]/u.test(metadata.title) ? "zh" : "en";

    const previousByIdentity = await findBookByIdentity(options.ownerId, metadata.title, metadata.authors);
    const existingBooks = await getBooks(options.ownerId);
    const existing = options.existingBookId
      ? existingBooks.find((book) => book.id === options.existingBookId) ?? null
      : previousByIdentity;
    const bookId = existing?.id ?? makeBookId(options.ownerId, metadata.title, metadata.authors);
    if (existing?.identifiers?.["mobi-asin"]) metadata.identifiers["mobi-asin"] = existing.identifiers["mobi-asin"];

    const normalizedCover = path.join(workDir, "cover.jpg");
    if (chosenCover) await normalizeCover(chosenCover, normalizedCover, context);
    const opfPath = path.join(workDir, "metadata.opf");
    await fs.writeFile(opfPath, createOpf(metadata), "utf8");

    const converter = await findTool("ebook-convert");
    const polish = await findTool("ebook-polish");
    const ebookMeta = await findTool("ebook-meta");
    const canonicalRaw = path.join(workDir, "canonical-raw.epub");
    const canonical = path.join(workDir, "canonical.epub");
    const hasNormalizedCover = await fs.access(normalizedCover).then(() => true).catch(() => false);
    const commonMetadataArgs = ["--read-metadata-from-opf", opfPath, "--output-profile", "kindle_pw"];
    if (hasNormalizedCover) commonMetadataArgs.push("--cover", normalizedCover, "--prefer-metadata-cover");

    if (extensionOf(options.sourceName) === "epub" && hasNormalizedCover) {
      await runTool(context, polish, ["--opf", opfPath, "--cover", normalizedCover, options.sourcePath, canonical], 5 * 60_000);
    } else if (extensionOf(options.sourceName) === "epub") {
      await runTool(context, converter, [options.sourcePath, canonicalRaw, ...commonMetadataArgs], 5 * 60_000);
      const extractedCover = path.join(workDir, "generated-cover.jpg");
      await runOptional(context, ebookMeta, [canonicalRaw, "--get-cover", extractedCover], 60_000);
      try {
        if ((await fs.stat(extractedCover)).size > 2_000) {
          await normalizeCover(extractedCover, normalizedCover, context);
          await runTool(context, polish, ["--opf", opfPath, "--cover", normalizedCover, canonicalRaw, canonical], 5 * 60_000);
        } else {
          await fs.rename(canonicalRaw, canonical);
        }
      } catch {
        await fs.rename(canonicalRaw, canonical);
      }
    } else {
      await runTool(context, converter, [options.sourcePath, canonicalRaw, ...commonMetadataArgs], 5 * 60_000);
      if (!hasNormalizedCover) {
        const extractedCover = path.join(workDir, "generated-cover.jpg");
        await runOptional(context, ebookMeta, [canonicalRaw, "--get-cover", extractedCover], 60_000);
        try {
          if ((await fs.stat(extractedCover)).size > 2_000) await normalizeCover(extractedCover, normalizedCover, context);
        } catch {}
      }
      const coverNowExists = await fs.access(normalizedCover).then(() => true).catch(() => false);
      await runTool(context, polish, ["--opf", opfPath, ...(coverNowExists ? ["--cover", normalizedCover] : []), canonicalRaw, canonical], 5 * 60_000);
    }

    const outputs: Record<BookFormat, string> = {
      epub: canonical,
      mobi: path.join(workDir, "output.mobi"),
      azw3: path.join(workDir, "output.azw3"),
    };
    const finalCoverExists = await fs.access(normalizedCover).then(() => true).catch(() => false);
    const finalMetadataArgs = ["--read-metadata-from-opf", opfPath, "--output-profile", "kindle_pw"];
    if (finalCoverExists) finalMetadataArgs.push("--cover", normalizedCover, "--prefer-metadata-cover");
    // Mark both Kindle formats as personal documents. Kindle otherwise assumes
    // a sideloaded file was purchased from Amazon, tries to fetch a store cover
    // by ASIN and replaces the embedded cover with a generic thumbnail when
    // that lookup fails. Personal documents use the embedded cover instead.
    await runTool(context, converter, [canonical, outputs.mobi, ...finalMetadataArgs, "--mobi-file-type", "old", "--share-not-sync"], 5 * 60_000);
    await runTool(context, converter, [canonical, outputs.azw3, ...finalMetadataArgs, "--share-not-sync"], 5 * 60_000);

    for (const format of FORMATS) {
      await runTool(context, ebookMeta, [
        outputs[format],
        "--from-opf", opfPath,
        "--title-sort", metadata.title,
        "--author-sort", metadata.authors[0],
        ...(finalCoverExists ? ["--cover", normalizedCover] : []),
      ], 90_000);
    }
    const baselineLength = await textLength(canonical, path.join(workDir, "baseline.txt"), context);
    const verification: CatalogBook["verification"] = {};
    const canonicalStat = await fs.stat(canonical);
    if (canonicalStat.size <= 20_000 || baselineLength <= 1_000) {
      throw new Error("EPUB 完整性校验失败（正文内容不足）");
    }
    verification.epub = {
      readable: true,
      textRatio: 1,
      hasCover: finalCoverExists,
      size: canonicalStat.size,
    };
    for (const format of ["mobi", "azw3"] as const) {
      verification[format] = await verifyFormat(outputs[format], format, baselineLength, workDir, context);
    }
    // ebook-meta --get-cover refreshes Calibre's embedded 160x240 thumbnail as
    // a side effect, so enlarge it only after all Calibre verification calls.
    if (finalCoverExists) {
      await enlargeKindleEmbeddedThumbnail(outputs.mobi, normalizedCover, context);
      await enlargeKindleEmbeddedThumbnail(outputs.azw3, normalizedCover, context);
      if (verification.mobi) verification.mobi.size = (await fs.stat(/* turbopackIgnore: true */ outputs.mobi)).size;
      if (verification.azw3) verification.azw3.size = (await fs.stat(/* turbopackIgnore: true */ outputs.azw3)).size;
    }

    const destinationNames = Object.fromEntries(FORMATS.map((format) => [format, makeFilename(metadata.title, metadata.authors, format)])) as Record<BookFormat, string>;
    const destinationPaths = Object.fromEntries(
      FORMATS.map((format) => [format, safeBookFilePath(options.ownerId, destinationNames[format])]),
    ) as Record<BookFormat, string>;
    const backupRoot = path.join(storage.originalsDir, bookId, jobId);
    await backupExisting(options.ownerId, existing, Object.values(destinationNames), backupRoot);

    const movedFormats: BookFormat[] = [];
    try {
      for (const format of FORMATS) {
        await fs.rename(outputs[format], destinationPaths[format]);
        movedFormats.push(format);
      }
    } catch (error) {
      await Promise.all(
        movedFormats.map((format) => fs.rename(destinationPaths[format], outputs[format]).catch(() => undefined)),
      );
      throw error;
    }
    const coverFile = `${bookId}.jpg`;
    if (finalCoverExists) await fs.copyFile(normalizedCover, path.join(storage.coverDir, coverFile));

    if (existing) {
      for (const oldFilename of Object.values(existing.formats)) {
        if (!Object.values(destinationNames).includes(oldFilename)) {
          await fs.rm(safeBookFilePath(options.ownerId, oldFilename), { force: true });
        }
      }
    }

    const book: CatalogBook = {
      id: bookId,
      ownerId: options.ownerId,
      title: metadata.title,
      authors: metadata.authors,
      publisher: metadata.publisher,
      language: metadata.language,
      isbn: metadata.isbn,
      description: metadata.description,
      identifiers: metadata.identifiers,
      formats: destinationNames,
      coverFile: finalCoverExists ? coverFile : existing?.coverFile,
      sourceName: options.sourceName,
      metadataSource: metadata.source,
      createdAt: existing?.createdAt ?? new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      expiresAt: existing?.expiresAt ?? new Date(Date.now() + RETENTION_MS).toISOString(),
      verification,
      processing: {
        totalMs: Date.now() - startedAt,
        lookupMs,
        onlineLookup,
      },
    };
    await upsertBook(options.ownerId, book);
    await appendLog(logPath, `TIMING total: ${book.processing?.totalMs ?? Date.now() - startedAt}ms`);
    await appendLog(logPath, `\nSUCCESS: ${book.title} - ${book.authors.join("、")}`);
    await fs.rm(workDir, { recursive: true, force: true });
    return book;
  } catch (error) {
    await appendLog(logPath, `\nFAILED: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
    throw error;
  }
}

export async function getManagedBooks(ownerId: string) {
  const ownBooks = await getOwnedManagedBooks(ownerId);
  const grants = getBookGrantsForViewer(ownerId);
  const sharedBooks: Array<ManagedBook | null> = await Promise.all(grants.map(async (grant) => {
    if (!isRetentionEnabled(grant.ownerId)) return null;
    await purgeExpiredBooks(grant.ownerId);
    const book = await getBook(grant.ownerId, grant.bookId);
    return book ? { ...book, accessMode: "shared" as const, retained: true } : null;
  }));
  return [...ownBooks, ...sharedBooks.filter((book): book is ManagedBook => book !== null)]
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function getManagedBook(ownerId: string, id: string) {
  const owned = await getOwnedManagedBook(ownerId, id);
  if (owned) return owned;
  const grant = findBookGrant(ownerId, id);
  if (!grant || !isRetentionEnabled(grant.ownerId)) return null;
  await purgeExpiredBooks(grant.ownerId);
  const book = await getBook(grant.ownerId, grant.bookId);
  return book ? { ...book, accessMode: "shared" as const, retained: true } : null;
}

export async function getOwnedManagedBooks(ownerId: string): Promise<ManagedBook[]> {
  await purgeExpiredBooks(ownerId);
  const retained = isRetentionEnabled(ownerId);
  return (await getBooks(ownerId)).map((book) => ({ ...book, accessMode: "owner", retained }));
}

export async function getOwnedManagedBook(ownerId: string, id: string): Promise<ManagedBook | null> {
  await purgeExpiredBooks(ownerId);
  const book = await getBook(ownerId, id);
  return book ? { ...book, accessMode: "owner", retained: isRetentionEnabled(ownerId) } : null;
}

export async function bestSourceFor(book: CatalogBook) {
  for (const format of FORMATS) {
    const filename = book.formats[format];
    if (filename) return { filename, path: safeBookFilePath(book.ownerId, filename) };
  }
  return null;
}

export async function hasBookCover(book: CatalogBook) {
  return Boolean(await coverPathFor(book));
}
