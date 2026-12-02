import { randomUUID } from "node:crypto";
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { basename, extname, join, posix } from "node:path";
import { inflateRawSync } from "node:zlib";
import { Attachment } from "../shared/types";
import { MediaPart } from "./providers";

/**
 * User-initiated attachment reading.
 *
 * This is the only filesystem reader in Asgard and it is deliberately not a
 * tool: the agent cannot call it. Main reads exactly the paths the user dropped
 * or pasted, once, and nothing else. Extracted text stays in main -- the
 * renderer only ever receives the `Attachment` descriptors and echoes ids back.
 */
export const LIMITS = {
  files: 40,
  fileBytes: 8 * 1024 * 1024,
  textPerFile: 128 * 1024,
  totalText: 1536 * 1024,
  /** Per-image cap; the providers reject larger single images. */
  imageBytes: 5 * 1024 * 1024,
  /** Combined raw bytes of images and PDFs in one drop. */
  totalMedia: 20 * 1024 * 1024,
  depth: 6,
  zipEntries: 300,
  /**
   * Combined uncompressed bytes of the oversized members one archive may
   * inflate: Office documents inside a .zip, and the XML parts inside an Office
   * document. Each is still capped at `fileBytes`.
   */
  zipLarge: 32 * 1024 * 1024,
  pending: 200,
};
/** Image types every configured provider can read, by file extension. */
export const IMAGE_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
};
const SKIP_DIRS = new Set([
  "node_modules",
  ".git",
  ".svn",
  ".hg",
  "dist",
  "build",
  "out",
  ".next",
  ".nuxt",
  ".venv",
  "venv",
  "__pycache__",
  ".cache",
  ".DS_Store",
  ".turbo",
  "target",
  "Pods",
]);
const BINARY_EXT = new Set([
  ".bmp",
  ".tiff",
  ".ico",
  ".icns",
  ".heic",
  ".mp3",
  ".mp4",
  ".mov",
  ".avi",
  ".mkv",
  ".wav",
  ".flac",
  ".ogg",
  ".webm",
  ".woff",
  ".woff2",
  ".ttf",
  ".otf",
  ".eot",
  ".so",
  ".dylib",
  ".dll",
  ".exe",
  ".bin",
  ".o",
  ".a",
  ".class",
  ".jar",
  ".wasm",
  ".pyc",
  ".node",
  ".sqlite",
  ".db",
  ".dmg",
  ".7z",
  ".rar",
  ".gz",
  ".bz2",
  ".xz",
  ".tar",
  ".pack",
  ".idx",
]);
/**
 * Office Open XML documents: a zip of XML parts, read as text (paragraphs and
 * tables, slide text and notes, cell values). Macro-enabled variants share the
 * layout; their macros are never read, let alone run.
 */
const OFFICE_EXT = new Set([
  ".docx",
  ".docm",
  ".pptx",
  ".pptm",
  ".xlsx",
  ".xlsm",
]);
const isOffice = (name: string) => OFFICE_EXT.has(extname(name).toLowerCase());
const isMedia = (name: string) => {
  const ext = extname(name).toLowerCase();
  return !!IMAGE_TYPES[ext] || ext === ".pdf";
};
/**
 * Reject archive members by path before they are decompressed. Archives stay
 * text-only: an image inside a zip is skipped rather than inlined as media.
 */
const zipEntryWanted = (name: string) => {
  const ext = extname(name).toLowerCase();
  return (
    !name
      .split("/")
      .some((p) => SKIP_DIRS.has(p) || p.startsWith(".") || p === "..") &&
    !BINARY_EXT.has(ext) &&
    !IMAGE_TYPES[ext] &&
    ext !== ".pdf"
  );
};
export interface StoredAttachment extends Attachment {
  text: string;
  /** Present for images and PDFs; sent as a content block on one request. */
  media?: MediaPart;
}
/** Tree paths allow only letters, numbers, - and _, so names are slugified. */
export const slug = (s: string) =>
  (
    s
      .normalize("NFKD")
      .replace(/[^\p{L}\p{N}]+/gu, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "file"
  ).toLowerCase();
const looksBinary = (buf: Buffer) => {
  const head = buf.subarray(0, Math.min(buf.length, 8192));
  if (head.includes(0)) return true;
  let odd = 0;
  for (const b of head) if (b < 9 || (b > 13 && b < 32)) odd++;
  return head.length > 0 && odd / head.length > 0.15;
};
/**
 * What a binary file is, by its leading bytes, when its name does not say: a
 * download saved with no extension, or with dots in its title. Answers with the
 * extension the file should have had. Only the zip directory is walked to tell
 * the Office formats apart; nothing is inflated here.
 */
export function sniffType(buf: Buffer): string | undefined {
  const head = buf.subarray(0, 12);
  const at = (hex: string, from = 0) =>
    head.subarray(from, from + hex.length / 2).toString("hex") === hex;
  if (at("255044462d")) return ".pdf";
  if (at("89504e470d0a1a0a")) return ".png";
  if (at("ffd8ff")) return ".jpg";
  if (at("474946383761") || at("474946383961")) return ".gif";
  if (at("52494646") && at("57454250", 8)) return ".webp";
  if (at("d0cf11e0a1b11ae1")) return "ole";
  if (!at("504b0304")) return undefined;
  let found: string | undefined;
  try {
    unzipSync(
      buf,
      (n) => {
        found ??=
          n === "word/document.xml"
            ? ".docx"
            : n === "ppt/presentation.xml"
              ? ".pptx"
              : n === "xl/workbook.xml"
                ? ".xlsx"
                : undefined;
        return false;
      },
      { scan: 20000 },
    );
  } catch {
    return undefined;
  }
  return found;
}
const OLE_REASON =
  "Skipped: an old-format Office file (.doc, .ppt or .xls); save it as .docx, .pptx or .xlsx and attach that.";
const skip = (
  name: string,
  label: string,
  bytes: number,
  reason: string,
  kind: Attachment["kind"] = "text",
): StoredAttachment => ({
  id: randomUUID(),
  name,
  label,
  bytes,
  kind,
  included: false,
  reason,
  truncated: false,
  text: "",
});

export class Attachments {
  private pending = new Map<string, StoredAttachment>();
  /** Read dropped absolute paths. Folders are walked; .zip members expanded. */
  read(paths: string[]): Attachment[] {
    const out: StoredAttachment[] = [];
    let budget = LIMITS.totalText;
    let mediaBudget = LIMITS.totalMedia;
    const push = (a: StoredAttachment) => {
      if (out.length >= LIMITS.files) return false;
      if (a.included && a.media) {
        if (a.bytes > mediaBudget) {
          out.push(
            skip(
              a.name,
              a.label,
              a.bytes,
              "Skipped: the drop exceeded the total attachment budget.",
              a.kind,
            ),
          );
          return true;
        }
        mediaBudget -= a.bytes;
      }
      if (a.included && !a.media) {
        if (a.text.length > budget) {
          a.text = a.text.slice(0, Math.max(0, budget));
          a.truncated = true;
          if (!a.text) {
            a.included = false;
            a.reason = "Skipped: the drop exceeded the total text budget.";
          }
        }
        budget -= a.text.length;
      }
      out.push(a);
      return true;
    };
    const file = (path: string, label: string): StoredAttachment => {
      const name = basename(path);
      let stat;
      try {
        stat = lstatSync(path);
      } catch {
        return skip(name, label, 0, "Skipped: could not be read.");
      }
      if (stat.isSymbolicLink())
        return skip(name, label, 0, "Skipped: symbolic link.");
      if (stat.size > LIMITS.fileBytes)
        return skip(
          name,
          label,
          stat.size,
          `Skipped: larger than ${Math.round(LIMITS.fileBytes / 1024 / 1024)} MB.`,
        );
      const ext = extname(name).toLowerCase();
      if (BINARY_EXT.has(ext))
        return skip(name, label, stat.size, "Skipped: binary file type.");
      const image = IMAGE_TYPES[ext];
      if (image && stat.size > LIMITS.imageBytes)
        return skip(
          name,
          label,
          stat.size,
          `Skipped: images must be under ${Math.round(LIMITS.imageBytes / 1024 / 1024)} MB.`,
          "image",
        );
      let buf: Buffer;
      try {
        buf = readFileSync(path);
      } catch {
        return skip(
          name,
          label,
          stat.size,
          "Skipped: could not be read.",
          image ? "image" : ext === ".pdf" ? "pdf" : "text",
        );
      }
      if (image || ext === ".pdf")
        return this.fromMedia(name, label, buf, image ?? "application/pdf");
      if (OFFICE_EXT.has(ext)) return this.fromOffice(name, label, buf);
      // The name did not say what this is; the content may.
      const real = looksBinary(buf) ? sniffType(buf) : undefined;
      if (real === ".pdf" || (real && IMAGE_TYPES[real])) {
        if (real !== ".pdf" && buf.length > LIMITS.imageBytes)
          return skip(
            name,
            label,
            buf.length,
            `Skipped: images must be under ${Math.round(LIMITS.imageBytes / 1024 / 1024)} MB.`,
            "image",
          );
        return this.fromMedia(
          name,
          label,
          buf,
          IMAGE_TYPES[real] ?? "application/pdf",
        );
      }
      return this.fromBuffer(name, label, buf, real);
    };
    const walk = (dir: string, prefix: string, depth: number) => {
      if (depth > LIMITS.depth || out.length >= LIMITS.files) return;
      let entries;
      try {
        entries = readdirSync(dir, { withFileTypes: true });
      } catch {
        push(skip(basename(dir), prefix, 0, "Skipped: folder is unreadable."));
        return;
      }
      for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
        if (out.length >= LIMITS.files) return;
        if (e.name.startsWith(".") || SKIP_DIRS.has(e.name)) continue;
        const child = join(dir, e.name);
        const label = prefix + "/" + e.name;
        if (e.isDirectory()) walk(child, label, depth + 1);
        else if (e.isFile()) {
          if (extname(e.name).toLowerCase() === ".zip")
            this.zip(child, label, push);
          else push(file(child, label));
        }
      }
    };
    for (const path of paths.slice(0, LIMITS.files)) {
      if (out.length >= LIMITS.files) break;
      let stat;
      try {
        stat = lstatSync(path);
      } catch {
        push(skip(basename(path), basename(path), 0, "Skipped: not found."));
        continue;
      }
      if (stat.isSymbolicLink()) {
        push(
          skip(basename(path), basename(path), 0, "Skipped: symbolic link."),
        );
        continue;
      }
      if (stat.isDirectory()) walk(path, basename(path), 1);
      else if (extname(path).toLowerCase() === ".zip")
        this.zip(path, basename(path), push);
      else push(file(path, basename(path)));
    }
    for (const a of out) this.pending.set(a.id, a);
    // Dropped-but-never-sent attachments would otherwise accumulate for the
    // lifetime of the process; evict the oldest beyond the cap (Map preserves
    // insertion order).
    while (this.pending.size > LIMITS.pending)
      this.pending.delete(this.pending.keys().next().value as string);
    return out.map(({ text: _text, media: _media, ...d }) => d);
  }
  /**
   * An image or PDF becomes a provider content block rather than text. The
   * bytes stay in main like every other attachment: the renderer receives the
   * descriptor only.
   */
  private fromMedia(
    name: string,
    label: string,
    buf: Buffer,
    mediaType: string,
  ): StoredAttachment {
    const kind: Attachment["kind"] =
      mediaType === "application/pdf" ? "pdf" : "image";
    if (!buf.length) return skip(name, label, 0, "Skipped: empty file.", kind);
    if (kind === "pdf" && buf.subarray(0, 5).toString("latin1") !== "%PDF-")
      return skip(name, label, buf.length, "Skipped: not a PDF.", kind);
    return {
      id: randomUUID(),
      name,
      label,
      bytes: buf.length,
      kind,
      included: true,
      truncated: false,
      text: "",
      media: {
        kind,
        mediaType,
        data: buf.toString("base64"),
        label,
      },
    };
  }
  private fromBuffer(
    name: string,
    label: string,
    buf: Buffer,
    /** The sniffed type, when the caller already looked. */
    real = looksBinary(buf) ? sniffType(buf) : undefined,
  ): StoredAttachment {
    if (real && OFFICE_EXT.has(real))
      return this.fromOffice(name, label, buf, real);
    if (real === "ole") return skip(name, label, buf.length, OLE_REASON);
    if (looksBinary(buf))
      return skip(name, label, buf.length, "Skipped: not text.");
    let text = buf.toString("utf8");
    let truncated = false;
    if (text.length > LIMITS.textPerFile) {
      text = text.slice(0, LIMITS.textPerFile);
      truncated = true;
    }
    if (!text.trim())
      return skip(name, label, buf.length, "Skipped: empty file.");
    return {
      id: randomUUID(),
      name,
      label,
      bytes: buf.length,
      kind: "text",
      included: true,
      truncated,
      text,
    };
  }
  /**
   * A Word, PowerPoint or Excel document becomes plain text. Nothing in it is
   * executed or fetched: the XML parts are inflated under the same caps as any
   * archive and reduced to their text with the per-file limit applied.
   */
  private fromOffice(
    name: string,
    label: string,
    buf: Buffer,
    ext = extname(name).toLowerCase(),
  ): StoredAttachment {
    let doc: { text: string; truncated: boolean };
    try {
      doc = officeText(ext, buf);
    } catch {
      return skip(
        name,
        label,
        buf.length,
        "Skipped: could not be read as an Office document (damaged or password-protected).",
      );
    }
    if (!doc.text.trim())
      return skip(
        name,
        label,
        buf.length,
        "Skipped: no text found in the document.",
      );
    return {
      id: randomUUID(),
      name,
      label,
      bytes: buf.length,
      kind: "text",
      included: true,
      truncated: doc.truncated,
      text: doc.text,
    };
  }
  /** Expand a .zip. Entry count and uncompressed size are both capped. */
  private zip(
    path: string,
    label: string,
    push: (a: StoredAttachment) => boolean,
  ) {
    let entries: { name: string; buf: Buffer }[] = [];
    let media = 0;
    let tooLarge = 0;
    try {
      const raw = readFileSync(path);
      if (raw.length > LIMITS.fileBytes) {
        push(
          skip(
            basename(path),
            label,
            raw.length,
            `Skipped: archive larger than ${Math.round(LIMITS.fileBytes / 1024 / 1024)} MB.`,
          ),
        );
        return;
      }
      entries = unzipSync(raw, zipEntryWanted, {
        large: isOffice,
        refused: (name, why) => {
          if (why === "large") tooLarge++;
          else if (isMedia(name)) media++;
        },
      });
    } catch {
      push(
        skip(basename(path), label, 0, "Skipped: archive could not be read."),
      );
      return;
    }
    // Say why, without counts: the reason is part of a gap's fingerprint.
    if (!entries.length)
      push(
        skip(
          basename(path),
          label,
          0,
          media
            ? "Skipped: archive holds only images or PDFs, which are read when attached directly, not from inside an archive."
            : tooLarge
              ? "Skipped: every file in the archive is too large to read."
              : "Skipped: archive has no text files.",
        ),
      );
    for (const e of entries) {
      const name = basename(e.name);
      const inner = label + "/" + e.name;
      const a = isOffice(name)
        ? this.fromOffice(name, inner, e.buf)
        : this.fromBuffer(name, inner, e.buf);
      if (!push(a)) return;
    }
  }
  take(ids: string[]): StoredAttachment[] {
    const found: StoredAttachment[] = [];
    for (const id of ids) {
      const a = this.pending.get(id);
      if (a) {
        found.push(a);
        this.pending.delete(id);
      }
    }
    return found;
  }
  release(ids: string[]) {
    for (const id of ids) this.pending.delete(id);
  }
  get size() {
    return this.pending.size;
  }
}

/**
 * Minimal synchronous zip reader: walks the central directory and inflates
 * stored/deflated entries. Keeps the IPC path synchronous and caps every
 * entry's uncompressed size, so a crafted archive cannot exhaust memory.
 */
export function unzipSync(
  raw: Buffer,
  want: (name: string) => boolean = () => true,
  opts: {
    /**
     * Members allowed past the ordinary per-entry cap, up to `fileBytes` each
     * and `zipLarge` between them.
     */
    large?: (name: string) => boolean;
    /** Directory entries to look at; at most `zipEntries` are ever inflated. */
    scan?: number;
    /** Told about each member that was not inflated, and why. */
    refused?: (name: string, why: "filtered" | "large") => void;
  } = {},
): { name: string; buf: Buffer }[] {
  const out: { name: string; buf: Buffer }[] = [];
  let largeLeft = LIMITS.zipLarge;
  let eocd = -1;
  for (let i = raw.length - 22; i >= 0 && i >= raw.length - 66000; i--)
    if (raw.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  if (eocd < 0) throw new Error("Not a zip archive.");
  const total = raw.readUInt16LE(eocd + 10);
  let p = raw.readUInt32LE(eocd + 16);
  const scan = Math.min(total, opts.scan ?? LIMITS.zipEntries);
  for (let n = 0; n < scan && out.length < LIMITS.zipEntries; n++) {
    if (p + 46 > raw.length || raw.readUInt32LE(p) !== 0x02014b50) break;
    const method = raw.readUInt16LE(p + 10);
    const compressed = raw.readUInt32LE(p + 20);
    const uncompressed = raw.readUInt32LE(p + 24);
    const nameLen = raw.readUInt16LE(p + 28);
    const extraLen = raw.readUInt16LE(p + 30);
    const commentLen = raw.readUInt16LE(p + 32);
    const offset = raw.readUInt32LE(p + 42);
    const name = raw.subarray(p + 46, p + 46 + nameLen).toString("utf8");
    p += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith("/") || uncompressed === 0) continue;
    if (!want(name)) {
      opts.refused?.(name, "filtered");
      continue;
    }
    if (uncompressed > LIMITS.textPerFile * 8) {
      if (
        !opts.large?.(name) ||
        uncompressed > LIMITS.fileBytes ||
        uncompressed > largeLeft
      ) {
        opts.refused?.(name, "large");
        continue;
      }
    }
    if (offset + 30 > raw.length || raw.readUInt32LE(offset) !== 0x04034b50)
      continue;
    const lnLen = raw.readUInt16LE(offset + 26);
    const lxLen = raw.readUInt16LE(offset + 28);
    const start = offset + 30 + lnLen + lxLen;
    const body = raw.subarray(start, start + compressed);
    try {
      // A stored entry's real size is its compressed size, whatever the
      // directory claims, so the caps are applied to what is actually copied.
      if (method === 0) {
        if (body.length > LIMITS.textPerFile * 8) {
          if (
            !opts.large?.(name) ||
            body.length > LIMITS.fileBytes ||
            body.length > largeLeft
          ) {
            opts.refused?.(name, "large");
            continue;
          }
        }
        out.push({ name, buf: Buffer.from(body) });
      } else if (method === 8)
        out.push({
          name,
          buf: inflateRawSync(body, { maxOutputLength: uncompressed }),
        });
      else continue;
      const got = out[out.length - 1].buf.length;
      if (got > LIMITS.textPerFile * 8) largeLeft -= got;
    } catch {
      /* unsupported compression or corrupt entry: skip it */
    }
  }
  return out;
}

const XML_ENTITY: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};
const xmlDecode = (s: string) =>
  s.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_m, e: string) => {
    if (e[0] !== "#") return XML_ENTITY[e];
    const n =
      e[1] === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    try {
      return String.fromCodePoint(n);
    } catch {
      return "";
    }
  });
const xmlAttr = (tag: string, name: string) => {
  const m = new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(tag);
  return m ? xmlDecode(m[1]) : undefined;
};
/** Relationship id -> part path, resolved against the part that owns them. */
const xmlRels = (xml: string | undefined, dir: string) => {
  const map = new Map<string, string>();
  for (const m of (xml ?? "").matchAll(/<Relationship\b([^>]*)>/g)) {
    const id = xmlAttr(m[1], "Id");
    const target = xmlAttr(m[1], "Target");
    if (!id || !target || xmlAttr(m[1], "TargetMode") === "External") continue;
    map.set(
      id,
      target.startsWith("/")
        ? target.slice(1)
        : posix.normalize(posix.join(dir, target)),
    );
  }
  return map;
};
/**
 * Running text of a WordprocessingML (`w`) or DrawingML (`a`) part: one line
 * per paragraph, and one line per table row with ` | ` between cells.
 */
function flowText(xml: string, ns: "w" | "a", limit: number) {
  const re = new RegExp(
    `<${ns}:t(?:\\s[^>]*)?>([^<]*)</${ns}:t>|<${ns}:(tab)/>|<${ns}:(br|cr)\\b[^>]*/>|</${ns}:(p|tc|tr)>|<${ns}:(tc)[\\s>]`,
    "g",
  );
  let out = "";
  let cell = 0;
  for (const m of xml.matchAll(re)) {
    if (m[1] !== undefined) out += xmlDecode(m[1]);
    else if (m[2]) out += "\t";
    else if (m[3]) out += cell ? " " : "\n";
    else if (m[5]) cell++;
    else if (m[4] === "p") out += cell ? " " : "\n";
    else if (m[4] === "tc") {
      cell = Math.max(0, cell - 1);
      out += " | ";
    } else out += "\n";
    if (out.length > limit * 2) break;
  }
  return out
    .split("\n")
    .map((line) =>
      line
        .replace(/ +\| +/g, " | ")
        .replace(/[ \t]*\|?[ \t]*$/, "")
        .replace(/^ +/, ""),
    )
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
const numbered = (names: Iterable<string>, re: RegExp) =>
  [...names]
    .filter((n) => re.test(n))
    .sort((a, b) => Number(re.exec(a)![1]) - Number(re.exec(b)![1]));
const WORD_PART = /^word\/document\.xml$/;
const SLIDE_PARTS =
  /^ppt\/(presentation\.xml|_rels\/presentation\.xml\.rels|slides\/slide\d+\.xml|slides\/_rels\/slide\d+\.xml\.rels|notesSlides\/notesSlide\d+\.xml)$/;
const SHEET_PARTS =
  /^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/[^/]+\.xml)$/;
/**
 * Text of a .docx, .pptx or .xlsx. Only the parts that hold content are
 * inflated; media, styles, macros and external links are never opened. Throws
 * when the file is not an Office Open XML package.
 */
export function officeText(
  ext: string,
  raw: Buffer,
): { text: string; truncated: boolean } {
  const kind = ext.startsWith(".doc")
    ? "word"
    : ext.startsWith(".ppt")
      ? "slides"
      : "sheets";
  const wanted =
    kind === "word" ? WORD_PART : kind === "slides" ? SLIDE_PARTS : SHEET_PARTS;
  let truncated = false;
  const parts = new Map<string, string>();
  for (const e of unzipSync(raw, (n) => wanted.test(n), {
    large: () => true,
    // A deck lists every image and layout before or between its slides.
    scan: 20000,
    refused: (_n, why) => {
      if (why === "large") truncated = true;
    },
  }))
    parts.set(e.name, e.buf.toString("utf8"));
  const limit = LIMITS.textPerFile;
  let text = "";
  if (kind === "word") {
    const body = parts.get("word/document.xml");
    if (body === undefined && !truncated)
      throw new Error("Not a Word document.");
    text = flowText(body ?? "", "w", limit);
  } else if (kind === "slides") {
    const rels = xmlRels(parts.get("ppt/_rels/presentation.xml.rels"), "ppt");
    const listed = [
      ...(parts.get("ppt/presentation.xml") ?? "").matchAll(
        /<p:sldId\b([^>]*)>/g,
      ),
    ]
      .map((m) => rels.get(xmlAttr(m[1], "r:id") ?? ""))
      .filter((p): p is string => !!p && parts.has(p));
    // The presentation's own order; file numbering is the fallback.
    const slides = listed.length
      ? listed
      : numbered(parts.keys(), /^ppt\/slides\/slide(\d+)\.xml$/);
    if (!slides.length && !truncated)
      throw new Error("Not a PowerPoint document.");
    slides.forEach((path, i) => {
      if (text.length > limit) return;
      const own = xmlRels(
        parts.get(path.replace(/([^/]+)$/, "_rels/$1.rels")),
        posix.dirname(path),
      );
      const notesPath = [...own.values()].find((p) =>
        p.startsWith("ppt/notesSlides/"),
      );
      const notes = flowText(
        (parts.get(notesPath ?? "") ?? "").replace(
          /<a:fld\b[^>]*type="slidenum"[\s\S]*?<\/a:fld>/g,
          "",
        ),
        "a",
        limit,
      );
      text +=
        `## Slide ${i + 1}\n` +
        flowText(parts.get(path)!, "a", limit) +
        (notes ? `\nNotes: ${notes}` : "") +
        "\n\n";
    });
  } else {
    const shared: string[] = [];
    const runs = (xml: string) =>
      [
        ...xml
          .replace(/<rPh\b[\s\S]*?<\/rPh>/g, "")
          .matchAll(/<t(?:\s[^>]*)?>([^<]*)<\/t>/g),
      ]
        .map((m) => xmlDecode(m[1]))
        .join("");
    for (const m of (parts.get("xl/sharedStrings.xml") ?? "").matchAll(
      /<si\s*\/>|<si\b[^>]*>([\s\S]*?)<\/si>/g,
    ))
      shared.push(runs(m[1] ?? ""));
    const rels = xmlRels(parts.get("xl/_rels/workbook.xml.rels"), "xl");
    const listed = [
      ...(parts.get("xl/workbook.xml") ?? "").matchAll(/<sheet\b([^>]*)>/g),
    ]
      .map((m) => ({
        name: xmlAttr(m[1], "name") ?? "",
        path: rels.get(xmlAttr(m[1], "r:id") ?? "") ?? "",
      }))
      .filter((s) => parts.has(s.path));
    const sheets = listed.length
      ? listed
      : numbered(parts.keys(), /^xl\/worksheets\/sheet(\d+)\.xml$/).map(
          (path, i) => ({ name: `Sheet${i + 1}`, path }),
        );
    if (!sheets.length && !truncated) throw new Error("Not an Excel document.");
    for (const sheet of sheets) {
      if (text.length > limit) break;
      let rows = "";
      for (const row of parts
        .get(sheet.path)!
        .matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
        const cells: string[] = [];
        let next = 0;
        for (const c of row[1].matchAll(
          /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g,
        )) {
          // "BC12" -> column 54. A cell with no reference follows the last.
          const ref = /^([A-Z]{1,3})\d/.exec(xmlAttr(c[1], "r") ?? "");
          const col = ref
            ? [...ref[1]].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) -
              1
            : next;
          next = col + 1;
          const body = c[2] ?? "";
          const type = xmlAttr(c[1], "t");
          const v = /<v(?:\s[^>]*)?>([^<]*)<\/v>/.exec(body)?.[1];
          const value =
            type === "inlineStr"
              ? runs(body)
              : v === undefined
                ? ""
                : type === "s"
                  ? (shared[Number(v)] ?? "")
                  : type === "b"
                    ? v === "1"
                      ? "TRUE"
                      : "FALSE"
                    : xmlDecode(v);
          // Columns past the 512th are dropped rather than padded out to.
          if (value && col < 512) cells[col] = value.replace(/[\t\r\n]+/g, " ");
        }
        const line = Array.from(cells, (x) => x ?? "").join("\t");
        if (line.trim()) rows += line + "\n";
        if (rows.length > limit) break;
      }
      if (rows) text += `## Sheet: ${sheet.name}\n${rows}\n`;
    }
  }
  text = text.trim();
  if (text.length > limit) {
    text = text.slice(0, limit);
    truncated = true;
  }
  return { text, truncated };
}
