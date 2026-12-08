import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createRoot } from "react-dom/client";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  AppWindow,
  Archive,
  ArrowRight,
  ArrowUp,
  BarChart3,
  Bookmark,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsDown,
  Code,
  Copy,
  Download,
  ExternalLink,
  FileText,
  FileType2,
  Flag,
  Folder,
  GitBranch,
  Image as ImageIcon,
  Layers3,
  LockKeyhole,
  LockKeyholeOpen,
  Monitor,
  Moon,
  MoreHorizontal,
  Network,
  PanelRight,
  PanelRightClose,
  Paperclip,
  Pencil,
  Pin,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  ShieldCheck,
  Sparkles,
  Square,
  Sun,
  Telescope,
  Trash2,
  TriangleAlert,
  Wrench,
  X,
} from "lucide-react";
import {
  CREDENTIAL,
  PROVIDERS,
  PROVIDER_LABEL,
  type Attachment,
  type ContextEntry,
  type Dashboard,
  type Message,
  type NodeSummary,
  type NodeWrite,
  type Provider,
  type Role,
  type Session,
  type Settings,
  type State,
  type StreamEvent,
  strained,
} from "../shared/types";
import "./style.css";
const api = window.asgard;
type Theme = "light" | "dark" | "system";
/** The chosen theme, or light on a fresh install. Per device, so it lives here. */
function readTheme(): Theme {
  try {
    const stored = localStorage.getItem("asgard:theme");
    if (stored === "light" || stored === "dark" || stored === "system")
      return stored;
  } catch {
    /* storage can be unavailable; light is a safe default */
  }
  return "light";
}
const money = (n: number) => "$" + n.toFixed(n > 0 && n < 0.01 ? 4 : 2);
const count = (n: number) =>
  n >= 1000 ? (n / 1000).toFixed(1) + "k" : n.toString();
const initials = (p: string) => p.split("/").pop() ?? p;
const bytes = (n: number) =>
  n >= 1048576
    ? (n / 1048576).toFixed(1) + " MB"
    : n >= 1024
      ? Math.round(n / 1024) + " KB"
      : n + " B";
/** Call records written before providers were renamed still say "opus". */
const providerLabel = (p: string) =>
  (PROVIDER_LABEL as Record<string, string>)[p] ??
  (p === "opus" ? "Claude" : p);
type Route = "auto" | Provider;
const ROUTES: { value: Route; label: string }[] = [
  { value: "auto", label: "Auto" },
  ...PROVIDERS.map((p) => ({ value: p as Route, label: PROVIDER_LABEL[p] })),
];
/** "claude-opus-5" reads as "Opus" in the interface. */
const shortModel = (id: string) =>
  /fable/i.test(id)
    ? "Fable"
    : /opus/i.test(id)
      ? "Opus"
      : /sonnet/i.test(id)
        ? "Sonnet"
        : /haiku/i.test(id)
          ? "Haiku"
          : id;
const clock = (at: string) =>
  new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
/** When a chat last moved: its last message, or the day it was opened. */
const lastActive = (s: Session) =>
  new Date(s.messages.at(-1)?.at ?? s.date + "T00:00:00").getTime();
/**
 * Today / Yesterday / Previous 7 days / Previous 30 days / the month, the
 * way a chat list is grouped by recency rather than by calendar day.
 */
function recencyLabel(at: number) {
  const midnight = (t: number) => {
    const d = new Date(t);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  };
  const days = Math.round((midnight(Date.now()) - midnight(at)) / 86400000);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days <= 7) return "Previous 7 days";
  if (days <= 30) return "Previous 30 days";
  const when = new Date(at);
  return when.toLocaleDateString([], {
    month: "long",
    ...(when.getFullYear() === new Date().getFullYear()
      ? {}
      : { year: "numeric" }),
  });
}
/** Flatten a markdown child tree back to the text it was built from. */
function textOf(node: unknown): string {
  if (node === null || node === undefined || node === false) return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  const props = (node as { props?: { children?: unknown } }).props;
  return props ? textOf(props.children) : "";
}
function useCopy() {
  const [copied, setCopied] = useState(false);
  const copy = useCallback((text: string) => {
    // Through main: the page itself is denied clipboard access.
    void api
      .copyText(text)
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1400);
      })
      .catch(() => setCopied(false));
  }, []);
  return [copied, copy] as const;
}
/**
 * Something a reply produced that is worth looking at on its own: a file's
 * worth of code, a page, a drawing, a note saved to memory. It opens in a
 * panel beside the conversation it came from and stays there as a tab.
 */
interface Artifact {
  id: string;
  title: string;
  language: string;
  code: string;
  /** The block named its own file, so other versions of it can be found. */
  named?: boolean;
}
type ArtifactKind = "code" | "html" | "svg" | "doc" | "note";
const PREVIEWABLE = new Set(["html", "svg", "markdown", "md"]);
/** A code block this long, or one that can be previewed, is offered a panel. */
const ARTIFACT_LINES = 12;
const EXTENSION: Record<string, string> = {
  python: "py",
  py: "py",
  javascript: "js",
  js: "js",
  typescript: "ts",
  ts: "ts",
  tsx: "tsx",
  jsx: "jsx",
  json: "json",
  bash: "sh",
  sh: "sh",
  css: "css",
  html: "html",
  svg: "svg",
  markdown: "md",
  md: "md",
  sql: "sql",
  yaml: "yaml",
  rust: "rs",
  go: "go",
  c: "c",
  cpp: "cpp",
  java: "java",
};
function hashOf(text: string) {
  let h = 5381;
  for (let i = 0; i < text.length; i++)
    h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}
function kindOf(a: Pick<Artifact, "id" | "language">): ArtifactKind {
  if (a.id.startsWith("node:")) return "note";
  if (a.language === "html") return "html";
  if (a.language === "svg") return "svg";
  if (a.language === "markdown" || a.language === "md") return "doc";
  return "code";
}
const ARTIFACT_ICON = {
  code: Code,
  html: AppWindow,
  svg: ImageIcon,
  doc: FileText,
  note: Bookmark,
};
function artifactOf(language: string, code: string): Artifact {
  const lang = language.toLowerCase();
  // A file name on the first line, the way models label a block.
  const named =
    /^\s*(?:\/\/|#|<!--|\/\*|--)\s*([\w./-]+\.[A-Za-z0-9]{1,6})\b/.exec(
      code.split("\n")[0] ?? "",
    )?.[1];
  const kind =
    lang === "html"
      ? "HTML page"
      : lang === "svg"
        ? "SVG drawing"
        : lang === "markdown" || lang === "md"
          ? "Document"
          : language
            ? language + " code"
            : "Text";
  return {
    id: hashOf(lang + "\n" + code),
    title: named ?? kind,
    language: lang,
    code,
    named: !!named,
  };
}
/** What a download of this is called. */
function fileNameOf(a: Artifact) {
  if (a.named) return a.title.split("/").at(-1)!;
  const kind = kindOf(a);
  const stem =
    kind === "note"
      ? a.title.replace(/[^\w.-]+/g, "-").slice(0, 60) || "note"
      : kind === "html"
        ? "page"
        : kind === "svg"
          ? "drawing"
          : kind === "doc"
            ? "document"
            : "code";
  return (
    stem + "." + (kind === "note" ? "md" : (EXTENSION[a.language] ?? "txt"))
  );
}
/** The page a preview frame shows. A drawing is centred on white. */
function frameDoc(a: Pick<Artifact, "language" | "code">) {
  return a.language === "svg"
    ? `<body style="margin:0;display:grid;place-items:center;min-height:100vh;background:#fff">${a.code}</body>`
    : a.code;
}
/**
 * The fenced blocks in a reply's text, in order. While a reply is still being
 * written the last one may not be closed yet.
 */
function fences(text: string) {
  const out: { language: string; code: string; closed: boolean }[] = [];
  let open: { language: string; lines: string[]; mark: string } | null = null;
  for (const line of text.split("\n")) {
    const m = /^\s{0,3}(`{3,}|~{3,})\s*([\w+-]*)/.exec(line);
    if (!open) {
      if (m) open = { language: m[2], lines: [], mark: m[1] };
      continue;
    }
    if (
      m &&
      m[1][0] === open.mark[0] &&
      m[1].length >= open.mark.length &&
      line.trim() === m[1]
    ) {
      out.push({
        language: open.language,
        code: open.lines.join("\n"),
        closed: true,
      });
      open = null;
      continue;
    }
    open.lines.push(line);
  }
  if (open)
    out.push({
      language: open.language,
      code: open.lines.join("\n"),
      closed: false,
    });
  return out;
}
/**
 * Set by the app to open something in the current conversation's side panel.
 * A module-level handle rather than React context because code blocks are
 * rendered by the markdown layer, far from the app's state.
 */
const sidePanel: { open: ((a: Artifact) => void) | null } = { open: null };
/** True inside the reply that is still being written. */
const Writing = React.createContext(false);
function CodeBlock({ language, code }: { language: string; code: string }) {
  const [copied, copy] = useCopy();
  const writing = React.useContext(Writing);
  const lines = code.split("\n");
  const worth =
    lines.length >= ARTIFACT_LINES || PREVIEWABLE.has(language.toLowerCase());
  if (!worth)
    return (
      <div className="code-block">
        <div className="code-head">
          <span>{language || "text"}</span>
          <span className="code-tools">
            <button aria-label="Copy code" onClick={() => copy(code)}>
              {copied ? <Check size={12} /> : <Copy size={12} />}
              {copied ? "Copied" : "Copy"}
            </button>
          </span>
        </div>
        <pre>
          <code>{code}</code>
        </pre>
      </div>
    );
  // Anything worth a panel is shown as a card: a small picture of it, its
  // name, and the whole card opens it.
  const a = artifactOf(language, code);
  const kind = kindOf(a);
  const open = () => sidePanel.open?.(a);
  return (
    <div
      className={"art-card" + (writing ? " writing" : "")}
      role="button"
      tabIndex={0}
      aria-label={`Open ${a.title} in the side panel`}
      onClick={open}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          open();
        }
      }}
    >
      <span className="art-thumb" aria-hidden>
        {!writing && (kind === "html" || kind === "svg") ? (
          <iframe
            tabIndex={-1}
            title=""
            sandbox=""
            referrerPolicy="no-referrer"
            srcDoc={frameDoc(a)}
          />
        ) : (
          <pre>
            {(writing ? lines.slice(-24) : lines.slice(0, 24)).join("\n")}
          </pre>
        )}
      </span>
      <span className="art-meta">
        <b>{a.title}</b>
        <i>
          {writing ? "Writing" : language || "text"}, {lines.length}{" "}
          {lines.length === 1 ? "line" : "lines"}
        </i>
      </span>
      <span className="art-go">
        <ArrowRight size={16} />
      </span>
    </div>
  );
}
/** Notes a reply saved to memory: one of them is a chip, several are a count. */
function SavedNotes({
  paths,
  onOpen,
}: {
  paths: string[];
  onOpen: (path: string) => void;
}) {
  const [out, setOut] = useState(false);
  const chip = (path: string, fan: boolean) => (
    <button
      key={path}
      title={path}
      className={fan ? "fan" : ""}
      tabIndex={fan && !out ? -1 : 0}
      onClick={() => onOpen(path)}
    >
      <Bookmark size={12} />
      {path.split("/").at(-1)}
    </button>
  );
  if (paths.length === 1)
    return <div className="artifact-chips">{chip(paths[0], false)}</div>;
  return (
    <div className={"artifact-chips" + (out ? " out" : "")}>
      <button
        className="count"
        aria-expanded={out}
        onClick={() => setOut(!out)}
      >
        <Bookmark size={12} />
        {paths.length} notes saved
      </button>
      {paths.map((p) => chip(p, true))}
    </div>
  );
}
const clamp = (n: number, lo: number, hi: number) =>
  Math.max(lo, Math.min(hi, n));
/** Earlier versions of a file, as stops on a line. */
function VersionSlider({
  count,
  at,
  changed,
  onAt,
}: {
  count: number;
  at: number;
  changed: number;
  onAt: (v: number) => void;
}) {
  const track = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<number | null>(null);
  const frac = drag ?? at / (count - 1);
  const from = (x: number) => {
    const r = track.current!.getBoundingClientRect();
    return clamp((x - r.left) / r.width, 0, 1);
  };
  const move = (x: number) => {
    const f = from(x);
    setDrag(f);
    const v = Math.round(f * (count - 1));
    if (v !== at) onAt(v);
  };
  return (
    <div className="artifact-scrub">
      <span className="lbl">
        Version {at + 1} of {count}
        {at
          ? `, ${changed} ${changed === 1 ? "line" : "lines"} changed`
          : ", first draft"}
      </span>
      <div
        ref={track}
        className={"track" + (drag === null ? "" : " drag")}
        role="slider"
        tabIndex={0}
        aria-label="Version"
        aria-valuemin={1}
        aria-valuemax={count}
        aria-valuenow={at + 1}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft") onAt(Math.max(0, at - 1));
          if (e.key === "ArrowRight") onAt(Math.min(count - 1, at + 1));
        }}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          move(e.clientX);
        }}
        onPointerMove={(e) => drag !== null && move(e.clientX)}
        onPointerUp={() => setDrag(null)}
        onPointerCancel={() => setDrag(null)}
      >
        <i className="fill" style={{ transform: `scaleX(${frac})` }} />
        {Array.from({ length: count }, (_, i) => (
          <i
            key={i}
            className={"stop" + (i <= at ? " past" : "")}
            style={{ left: `${(i / (count - 1)) * 100}%` }}
          />
        ))}
        <i className="knob" style={{ left: `${frac * 100}%` }} />
      </div>
    </div>
  );
}
/** The widths the panel catches at while it is dragged. */
const PANEL_SNAPS = [1 / 3, 1 / 2, 2 / 3];
const PANEL_MIN = 320;
/** Room always left for the conversation. */
const CHAT_MIN = 420;
/**
 * The side panel: one icon per thing opened in this conversation, down its
 * left edge.
 *
 * A page or drawing is shown rendered, in a frame with every capability
 * switched off -- no scripts, no forms, no navigation -- because it is model
 * output and is treated as such. Its source is beside it, behind a divider
 * that drags.
 */
function ArtifactPanel({
  tabs,
  activeId,
  versions,
  writing,
  width,
  onWidth,
  onSelect,
  onCloseTab,
  onCloseOthers,
  onClose,
}: {
  tabs: Artifact[];
  activeId: string;
  /** Every version of the current file in this conversation, oldest first. */
  versions: string[];
  /** The current item is still being written. */
  writing: boolean;
  width: number | null;
  onWidth: (w: number | null) => void;
  onSelect: (id: string) => void;
  onCloseTab: (id: string) => void;
  onCloseOthers: (id: string) => void;
  onClose: () => void;
}) {
  const at = Math.max(
    0,
    tabs.findIndex((t) => t.id === activeId),
  );
  const current = tabs[at];
  const kind = kindOf(current);
  const [verAt, setVerAt] = useState<Record<string, number>>({});
  const [docSource, setDocSource] = useState<Record<string, boolean>>({});
  const [split, setSplit] = useState(50);
  const [splitting, setSplitting] = useState(false);
  const [menu, setMenu] = useState(false);
  const [said, setSaid] = useState("");
  const [guides, setGuides] = useState<
    { x: number; hit: boolean; label: string }[] | null
  >(null);
  const [copied, copy] = useCopy();
  const root = useRef<HTMLElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const splitBox = useRef<HTMLDivElement>(null);
  const many = !writing && versions.length > 1;
  const found = versions.lastIndexOf(current.code);
  const ver = many
    ? clamp(
        verAt[current.id] ?? (found < 0 ? versions.length - 1 : found),
        0,
        versions.length - 1,
      )
    : 0;
  const code = many ? versions[ver] : current.code;
  const lines = code.split("\n");
  const before =
    many && ver > 0 ? new Set(versions[ver - 1].split("\n")) : null;
  const changed = before ? lines.filter((l) => !before.has(l)).length : 0;
  const tell = (text: string) => {
    setSaid(text);
    setTimeout(() => setSaid((now) => (now === text ? "" : now)), 1800);
  };
  // While it is being written the newest line stays in view.
  useEffect(() => {
    if (writing && body.current)
      body.current.scrollTop = body.current.scrollHeight;
  }, [writing, code]);
  // Moving along the versions brings the first changed line into view.
  useEffect(() => {
    if (many)
      body.current
        ?.querySelector(".ln.chg")
        ?.scrollIntoView({ block: "center" });
  }, [many, ver, current.id]);
  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(false);
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, [menu]);
  const resize = (e: React.PointerEvent) => {
    const frame = root.current?.parentElement?.getBoundingClientRect();
    const chat = root.current?.previousElementSibling?.getBoundingClientRect();
    const mine = root.current?.getBoundingClientRect();
    if (!frame || !chat || !mine) return;
    // The conversation keeps its minimum whatever the window's width.
    const most = Math.max(PANEL_MIN, mine.width + chat.width - CHAT_MIN);
    const points = PANEL_SNAPS.map((f) => Math.round(frame.width * f)).filter(
      (p) => p >= PANEL_MIN && p <= most,
    );
    let w = clamp(frame.right - e.clientX, PANEL_MIN, most);
    let hit = -1;
    points.forEach((p, i) => {
      if (Math.abs(p - w) < 14) {
        w = p;
        hit = i;
      }
    });
    setGuides(
      points.map((p, i) => ({
        x: frame.right - p,
        hit: i === hit,
        label:
          p === Math.round(frame.width / 2)
            ? "1/2"
            : p < frame.width / 2
              ? "1/3"
              : "2/3",
      })),
    );
    onWidth(w);
  };
  const source = (
    <pre className="artifact-code">
      <code>
        {lines.map((l, i) => (
          <span
            key={i}
            className={"ln" + (before && !before.has(l) ? " chg" : "")}
          >
            {l || " "}
          </span>
        ))}
        {writing && <i className="artifact-caret" />}
      </code>
    </pre>
  );
  const note = writing
    ? `Writing, ${lines.length} lines`
    : kind === "html"
      ? "Shown without scripts."
      : kind === "svg"
        ? "SVG drawing"
        : kind === "note"
          ? "Saved to memory by a reply"
          : kind === "doc"
            ? "Document"
            : `${current.language || "Text"}, ${lines.length} lines`;
  return (
    <aside
      ref={root}
      className={"artifact-panel" + (guides ? " sizing" : "")}
      style={width ? { width } : undefined}
      aria-label="Side panel"
    >
      <div
        className="artifact-grip"
        title="Drag to resize. Double-click to reset."
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          resize(e);
        }}
        onPointerMove={(e) => guides && resize(e)}
        onPointerUp={() => setGuides(null)}
        onPointerCancel={() => setGuides(null)}
        onDoubleClick={() => onWidth(null)}
      />
      {guides?.map((g, i) => (
        <i
          key={i}
          className={"artifact-snap" + (g.hit ? " hit" : "")}
          style={{ left: g.x }}
        >
          <b>{g.label}</b>
        </i>
      ))}
      <nav className="artifact-rail" role="tablist" aria-label="Open items">
        <i
          className="artifact-rail-ink"
          style={{ transform: `translateY(${14 + at * 36}px)` }}
        />
        {tabs.map((t) => {
          const Icon = ARTIFACT_ICON[kindOf(t)];
          return (
            <button
              key={t.id}
              role="tab"
              aria-selected={t.id === current.id}
              aria-label={t.title}
              title={t.title}
              className={t.id === current.id ? "on" : ""}
              onClick={() => onSelect(t.id)}
            >
              <Icon size={16} />
            </button>
          );
        })}
      </nav>
      <div className="artifact-col">
        <div className="artifact-bar">
          <span className="artifact-title">{current.title}</span>
          {kind === "doc" && (
            <span className="artifact-switch">
              <button
                className={!docSource[current.id] ? "on" : ""}
                onClick={() =>
                  setDocSource({ ...docSource, [current.id]: false })
                }
              >
                Preview
              </button>
              <button
                className={docSource[current.id] ? "on" : ""}
                onClick={() =>
                  setDocSource({ ...docSource, [current.id]: true })
                }
              >
                Source
              </button>
            </span>
          )}
          <button
            className={"icon" + (copied ? " done" : "")}
            aria-label="Copy"
            title="Copy"
            onClick={() => {
              copy(code);
              tell("Copied " + current.title);
            }}
          >
            {copied ? <Check size={14} /> : <Copy size={14} />}
          </button>
          <span className="artifact-more">
            <button
              className="icon"
              aria-label="More"
              title="More"
              aria-expanded={menu}
              onClick={(e) => {
                e.stopPropagation();
                setMenu(!menu);
              }}
            >
              <MoreHorizontal size={14} />
            </button>
            {menu && (
              <span className="artifact-menu" role="menu">
                <button
                  role="menuitem"
                  onClick={() =>
                    void api
                      .saveText({ name: fileNameOf(current), text: code })
                      .then(
                        (path) =>
                          path && tell("Saved " + path.split("/").at(-1)),
                      )
                      .catch(() => tell("Could not save it."))
                  }
                >
                  <Download size={13} /> Download
                </button>
                <button
                  role="menuitem"
                  onClick={() =>
                    void api
                      .popOut({
                        title: current.title,
                        language: kind === "note" ? "text" : current.language,
                        code,
                      })
                      .catch(() => tell("Could not open a window."))
                  }
                >
                  <ExternalLink size={13} /> Pop out to a window
                </button>
                <button role="menuitem" onClick={() => onCloseTab(current.id)}>
                  <X size={13} /> Close this
                </button>
                {tabs.length > 1 && (
                  <button
                    role="menuitem"
                    onClick={() => onCloseOthers(current.id)}
                  >
                    <X size={13} /> Close the others
                  </button>
                )}
              </span>
            )}
          </span>
          <button
            className="icon"
            aria-label="Hide side panel"
            title="Hide side panel"
            onClick={onClose}
          >
            <PanelRightClose size={15} />
          </button>
        </div>
        <div className="artifact-body" ref={body}>
          {kind === "note" || (kind === "doc" && !docSource[current.id]) ? (
            <div className="artifact-doc">
              <Markdown text={code} />
            </div>
          ) : (kind === "html" || kind === "svg") && !writing ? (
            <div
              ref={splitBox}
              className={"artifact-split" + (splitting ? " drag" : "")}
            >
              <div className="split-code" style={{ right: `${100 - split}%` }}>
                {source}
              </div>
              <div className="split-view" style={{ left: `${split}%` }}>
                <iframe
                  key={current.id + ":" + ver}
                  className="artifact-frame"
                  title={current.title}
                  sandbox=""
                  referrerPolicy="no-referrer"
                  srcDoc={frameDoc({ language: current.language, code })}
                />
              </div>
              <div
                className="split-handle"
                role="separator"
                aria-label="Drag to show more code or more preview"
                style={{ left: `${split}%` }}
                onPointerDown={(e) => {
                  e.currentTarget.setPointerCapture(e.pointerId);
                  setSplitting(true);
                }}
                onPointerMove={(e) => {
                  if (!splitting || !splitBox.current) return;
                  const r = splitBox.current.getBoundingClientRect();
                  setSplit(
                    clamp(((e.clientX - r.left) / r.width) * 100, 8, 92),
                  );
                }}
                onPointerUp={() => setSplitting(false)}
                onPointerCancel={() => setSplitting(false)}
                onDoubleClick={() => setSplit(50)}
              >
                <i>↔</i>
              </div>
            </div>
          ) : (
            source
          )}
        </div>
        {many && (
          <VersionSlider
            count={versions.length}
            at={ver}
            changed={changed}
            onAt={(v) => setVerAt({ ...verAt, [current.id]: v })}
          />
        )}
        <p className="artifact-note" aria-live="polite">
          {said || note}
        </p>
      </div>
    </aside>
  );
}
/**
 * Model output is untrusted, so the markdown layer is deliberately narrow:
 * raw HTML is skipped, links render inert (the renderer must never navigate,
 * and `setWindowOpenHandler` denies new windows anyway), and images are
 * replaced by a label -- the page CSP already limits img-src to self/data.
 */
const MD_COMPONENTS: Components = {
  a: ({ href, children }) => (
    <span className="md-link" title={href ?? ""}>
      {children}
    </span>
  ),
  img: ({ alt, src }) => (
    <span className="md-image" title={typeof src === "string" ? src : ""}>
      [image: {alt || "untitled"}]
    </span>
  ),
  table: ({ children }) => (
    <div className="md-table-wrap">
      <table>{children}</table>
    </div>
  ),
  pre: ({ children }) => {
    const child = Array.isArray(children) ? children[0] : children;
    const className =
      (child as { props?: { className?: string } })?.props?.className ?? "";
    return (
      <CodeBlock
        language={/language-([\w+-]+)/.exec(className)?.[1] ?? ""}
        code={textOf(child).replace(/\n$/, "")}
      />
    );
  },
};
function Markdown({ text }: { text: string }) {
  return (
    <div className="markdown">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={MD_COMPONENTS}
        disallowedElements={["script", "style", "iframe", "object", "embed"]}
        skipHtml
      >
        {text}
      </ReactMarkdown>
    </div>
  );
}
/**
 * The model's own thinking for a reply, collapsed by default and held in
 * renderer memory only: main strips reasoning before the transcript is saved,
 * so reopening Asgard shows the answer without it.
 */
function Thinking({ text, live }: { text: string; live?: boolean }) {
  return (
    <details className="thinking" open={live}>
      <summary>
        <Brain size={13} />
        <span>{live ? "Thinking…" : "Thought process"}</span>
        <ChevronRight size={13} className="caret" />
      </summary>
      <div className="thinking-body">
        <Markdown text={text} />
        <p className="footnote">
          Shown for this session only — reasoning is never written to memory.
        </p>
      </div>
    </details>
  );
}
const KIND_ICON = {
  image: ImageIcon,
  pdf: FileType2,
  text: Paperclip,
} as const;
function AttachmentChips({
  items,
  onRemove,
}: {
  items: Attachment[];
  onRemove?: (id: string) => void;
}) {
  if (!items.length) return null;
  return (
    <div className="chips">
      {items.map((a) => {
        const Icon = KIND_ICON[a.kind] ?? Paperclip;
        return (
          <span
            key={a.id}
            className={"chip" + (a.included ? "" : " skipped")}
            title={a.reason ?? a.label}
          >
            <Icon size={12} />
            <span className="chip-name">{a.label}</span>
            <span className="chip-size">
              {a.included
                ? bytes(a.bytes) + (a.truncated ? " · truncated" : "")
                : "skipped"}
            </span>
            {onRemove && (
              <button
                aria-label={"Remove " + a.label}
                onClick={() => onRemove(a.id)}
              >
                <X size={11} />
              </button>
            )}
          </span>
        );
      })}
    </div>
  );
}
function TurnActions({
  text,
  onRetry,
  onBranch,
  onFlag,
}: {
  text: string;
  onRetry?: () => void;
  onBranch?: () => void;
  /** The user says this reply did not work; it is logged as a gap. */
  onFlag?: () => void;
}) {
  const [copied, copy] = useCopy();
  return (
    <div className="turn-actions">
      <button aria-label="Copy" title="Copy" onClick={() => copy(text)}>
        {copied ? <Check size={14} /> : <Copy size={14} />}
      </button>
      {onRetry && (
        <button aria-label="Ask again" title="Ask again" onClick={onRetry}>
          <RefreshCw size={14} />
        </button>
      )}
      {onFlag && (
        <button
          aria-label="Didn't work"
          title="Didn't work — log it so Asgard can improve itself"
          onClick={onFlag}
        >
          <Flag size={14} />
        </button>
      )}
      {onBranch && (
        <button
          aria-label="Branch from here"
          title="Branch from here into a new chat"
          onClick={onBranch}
        >
          <GitBranch size={14} />
        </button>
      )}
    </div>
  );
}
/**
 * One quiet line when a conversation has outgrown its window. Raised from the
 * last few turns' strain together, so a single heavy turn does not trigger it.
 */
function StrainNote({ session }: { session: Session }) {
  const recent = session.messages
    .filter((m) => m.role === "assistant" && m.meta)
    .slice(-3)
    .map((m) => m.meta!.strain ?? { score: 0, reasons: [] });
  if (session.ended || !strained(recent)) return null;
  const why = [...new Set(recent.flatMap((r) => r.reasons))].slice(0, 3);
  return (
    <p className="strain-note">
      <TriangleAlert size={14} /> This conversation is pressing on its context:{" "}
      {why.join("; ")}. Ending it files it to memory; a new chat starts with
      that memory and a clear window.
    </p>
  );
}
/** The verification line under an answer: quiet until you open it. */
function TurnMeta({ meta }: { meta: NonNullable<Message["meta"]> }) {
  return (
    <details className="turn-meta">
      <summary>
        <span className="pill">
          {meta.provider === "claude"
            ? shortModel(meta.model)
            : providerLabel(meta.provider)}
        </span>
        {meta.tier === "deep" && <span className="deep">deep research</span>}
        {!!meta.delegated && (
          <span>
            {meta.delegated} delegated sub-task{meta.delegated === 1 ? "" : "s"}
          </span>
        )}
        {!!meta.council?.length && (
          <span className="deep">council: {meta.council.join(" + ")}</span>
        )}
        <span>{count(meta.tokens)} tokens</span>
        <span>{money(meta.cost)}</span>
        <span className={meta.verified ? "ok" : "warn"}>
          {meta.verified ? "checks passed" : "check notes"}
        </span>
        {meta.escalated && <span>escalated</span>}
      </summary>
      <div>
        <p>
          <strong>{meta.model}</strong> — {meta.reason}
        </p>
        {meta.issues.map((issue, i) => (
          <p key={i}>{issue}</p>
        ))}
        {meta.checks?.map((c, i) => (
          <p key={"c" + i}>
            {c.exitCode === 0
              ? "Checked"
              : c.exitCode === null
                ? "Not verified"
                : "Check failed"}
            : {c.claim} — <code>{c.command}</code>
            {c.exitCode !== null && ` (exit ${c.exitCode})`}
          </p>
        ))}
      </div>
    </details>
  );
}
interface Live {
  sessionId: string;
  text: string;
  thinking: string;
  stage: string;
  provider?: Provider;
  tools: string[];
  delegates: { task: string; done: boolean }[];
  loop?: { iteration: number; limit?: number; reason: string };
}
const EMPTY_LIVE = {
  text: "",
  thinking: "",
  stage: "Working",
  tools: [],
  delegates: [],
};
function LiveTurn({ live }: { live: Live }) {
  return (
    <article className="turn assistant">
      <div className="stage">
        <span className="pulse" />
        {live.stage}
        {live.provider ? " · " + PROVIDER_LABEL[live.provider] : ""}
        {live.loop
          ? ` · pass ${live.loop.iteration}${live.loop.limit ? ` of ${live.loop.limit}` : ""}`
          : ""}
      </div>
      {live.thinking && <Thinking text={live.thinking} live />}
      {live.delegates.length > 0 && (
        <div className="delegates">
          {live.delegates.map((d, i) => (
            <span key={i} className={d.done ? "done" : ""}>
              {d.done ? <Check size={11} /> : <span className="spinner" />}
              {d.task}
            </span>
          ))}
        </div>
      )}
      {live.tools.length > 0 && (
        <div className="tool-trail">
          {live.tools.map((name, i) => (
            <span key={i}>
              <Wrench size={11} /> {name}
            </span>
          ))}
        </div>
      )}
      {live.text ? (
        <Writing.Provider value={true}>
          <Markdown text={live.text} />
        </Writing.Provider>
      ) : (
        <div className="skeleton">
          <span />
          <span />
          <span />
        </div>
      )}
    </article>
  );
}
/**
 * The app mark: the same three interlocking triangles as the Dock icon, drawn
 * from the same geometry so the two cannot drift. The stroke is heavier than
 * the icon's because this renders at 22px.
 */
function Valknut() {
  return (
    <svg className="brandmark" viewBox="0 0 1024 1024" aria-hidden="true">
      <g
        fill="none"
        stroke="currentColor"
        strokeWidth="62"
        strokeLinejoin="round"
      >
        <path d="M 408 430 L 209 775 L 607 775 Z" />
        <path d="M 616 430 L 417 775 L 815 775 Z" />
        <path d="M 512 250 L 313 595 L 711 595 Z" />
      </g>
    </svg>
  );
}
function App() {
  const [state, setState] = useState<State>({
      nodes: [],
      sessions: [],
      proposals: [],
      gaps: [],
      pins: [],
    }),
    [screen, setScreen] = useState<"chat" | "dashboard" | "settings">("chat"),
    [active, setActive] = useState(""),
    [chatQuery, setChatQuery] = useState(""),
    [memoryOpen, setMemoryOpen] = useState(false),
    [contextOpen, setContextOpen] = useState(false),
    [working, setWorking] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    // The project new chats open in: the last one used, remembered on this
    // machine the way a last-used folder is. The topbar picker changes it.
    [project, setProjectState] = useState(() => {
      try {
        return localStorage.getItem("asgard.project") ?? "";
      } catch {
        return "";
      }
    }),
    [projectFilter, setProjectFilter] = useState(""),
    [namingProject, setNamingProject] = useState(false),
    // The side bar's own "new project" field, and which sections are folded.
    [addingProject, setAddingProject] = useState(false),
    [newProjectName, setNewProjectName] = useState(""),
    [folded, setFolded] = useState<Record<string, boolean>>(() => {
      try {
        return JSON.parse(localStorage.getItem("asgard.sideFolded") ?? "{}");
      } catch {
        return {};
      }
    }),
    [projectName, setProjectName] = useState(""),
    [text, setText] = useState(""),
    [route, setRoute] = useState<Route>("auto"),
    [attached, setAttached] = useState<Attachment[]>([]),
    [dragging, setDragging] = useState(false),
    [runningSessions, setRunningSessions] = useState<Record<string, boolean>>(
      {},
    ),
    [liveBySession, setLiveBySession] = useState<Record<string, Live>>({}),
    // Chats whose turn finished while another chat was on screen. A tick in
    // the list until the chat is opened, so a reply is not missed.
    [finishedSessions, setFinishedSessions] = useState<Record<string, boolean>>(
      {},
    ),
    [atBottom, setAtBottom] = useState(true),
    [renaming, setRenaming] = useState(""),
    [renameText, setRenameText] = useState(""),
    // Reasoning is not persisted, so it is kept here keyed by
    // "<sessionId>:<message.at>" and survives the post-send state refresh.
    [thoughts, setThoughts] = useState<Record<string, string>>({}),
    [deepResearch, setDeepResearch] = useState(false),
    [branching, setBranching] = useState(true),
    [meshing, setMeshing] = useState(true),
    [autoLoop, setAutoLoop] = useState(false),
    [highStakes, setHighStakes] = useState(false),
    [advanced, setAdvanced] = useState(false),
    [format, setFormat] = useState<"text" | "json">("text"),
    [jsonSchema, setJsonSchema] = useState(""),
    [required, setRequired] = useState(""),
    [config, setConfig] = useState<Awaited<
      ReturnType<typeof api.settings>
    > | null>(null),
    [dash, setDash] = useState<Dashboard | null>(null),
    [theme, setTheme] = useState<Theme>(readTheme);
  const chatEnd = useRef<HTMLDivElement>(null),
    composer = useRef<HTMLTextAreaElement>(null);
  const session = state.sessions.find((s) => s.id === active);
  const busy = working || !!runningSessions[active];
  const live = active ? (liveBySession[active] ?? null) : null;
  const activeRef = useRef(active);
  activeRef.current = active;
  const sendingRef = useRef(new Set<string>());
  const screenRef = useRef(screen);
  screenRef.current = screen;
  const runningProjects = new Set(
    state.sessions.filter((s) => runningSessions[s.id]).map((s) => s.project),
  );
  // Side panels: each conversation keeps its own tabs, so switching chats
  // switches what is open beside them and coming back finds it as it was.
  const [panels, setPanels] = useState<
    Record<string, { tabs: Artifact[]; active: string; open: boolean }>
  >({});
  const panel = active ? panels[active] : undefined;
  // The panel's width is the user's, kept across restarts. Null is the
  // stylesheet's own width.
  const [panelWidth, setPanelWidth] = useState<number | null>(() => {
    const saved = Number(localStorage.getItem("asgard.panelWidth"));
    return saved >= 320 ? saved : null;
  });
  const savePanelWidth = (w: number | null) => {
    setPanelWidth(w);
    if (w) localStorage.setItem("asgard.panelWidth", String(Math.round(w)));
    else localStorage.removeItem("asgard.panelWidth");
  };
  const openArtifact = useCallback(
    (a: Artifact) => {
      if (!active) return;
      setPanels((all) => {
        const cur = all[active] ?? { tabs: [], active: "", open: true };
        // A block still being written already has a tab, under another id.
        const writing = cur.tabs.find(
          (t) =>
            t.id.startsWith("live:") &&
            t.language === a.language &&
            t.code === a.code,
        );
        if (writing)
          return {
            ...all,
            [active]: { ...cur, active: writing.id, open: true },
          };
        const tabs = cur.tabs.some((t) => t.id === a.id)
          ? cur.tabs.map((t) => (t.id === a.id ? a : t))
          : [...cur.tabs, a].slice(-12);
        return { ...all, [active]: { tabs, active: a.id, open: true } };
      });
    },
    [active],
  );
  useEffect(() => {
    sidePanel.open = openArtifact;
    return () => {
      sidePanel.open = null;
    };
  }, [openArtifact]);
  /** A note this reply saved to memory, opened beside the conversation. */
  const openNode = async (path: string) => {
    try {
      const n = await api.read(path);
      openArtifact({
        id: "node:" + path,
        title: n.title || path.split("/").at(-1) || path,
        language: "markdown",
        code: n.content,
      });
    } catch {
      setNotice("That note is no longer in memory.");
    }
  };
  const liveRef = useRef<Live | null>(null);
  liveRef.current = live;
  // The panel opens itself while a reply is being written: once a block
  // passes the length that earns a panel, it appears there and fills in as
  // the lines arrive. Each block is opened this way once, so closing it
  // while it is still being written keeps it closed.
  const selfOpened = useRef(new Set<string>());
  const liveText = live?.text ?? "";
  const liveSession = live?.sessionId;
  useEffect(() => {
    if (!liveSession) {
      // The reply is finished: its tabs take the ids its blocks now have in
      // the conversation, so opening one of them again finds the same tab.
      selfOpened.current.clear();
      setPanels((all) => {
        if (
          !Object.values(all).some((p) =>
            p.tabs.some((t) => t.id.startsWith("live:")),
          )
        )
          return all;
        const next: typeof all = {};
        for (const [id, p] of Object.entries(all)) {
          const renamed = new Map<string, string>();
          const tabs: Artifact[] = [];
          for (const t of p.tabs) {
            const done = t.id.startsWith("live:")
              ? artifactOf(t.language, t.code)
              : t;
            renamed.set(t.id, done.id);
            if (!tabs.some((x) => x.id === done.id)) tabs.push(done);
          }
          next[id] = { ...p, tabs, active: renamed.get(p.active) ?? p.active };
        }
        return next;
      });
      return;
    }
    fences(liveText).forEach((block, i) => {
      if (block.code.split("\n").length < ARTIFACT_LINES) return;
      const id = `live:${liveSession}:${i}`;
      const a = { ...artifactOf(block.language, block.code), id };
      const first = !selfOpened.current.has(id);
      selfOpened.current.add(id);
      setPanels((all) => {
        const cur = all[liveSession] ?? { tabs: [], active: "", open: false };
        const had = cur.tabs.find((t) => t.id === id);
        if (had)
          return had.code === a.code
            ? all
            : {
                ...all,
                [liveSession]: {
                  ...cur,
                  tabs: cur.tabs.map((t) => (t.id === id ? a : t)),
                },
              };
        if (!first) return all;
        return {
          ...all,
          [liveSession]: {
            tabs: [...cur.tabs, a].slice(-12),
            active: id,
            open: true,
          },
        };
      });
    });
  }, [liveText, liveSession]);
  // Every version of the file in the current tab, from the replies so far.
  const currentTab = panel?.tabs.find((t) => t.id === panel.active);
  const versions = useMemo(() => {
    if (!session || !currentTab?.named) return [];
    const found: string[] = [];
    for (const m of session.messages) {
      if (m.role !== "assistant") continue;
      for (const block of fences(m.content)) {
        const a = artifactOf(block.language, block.code);
        if (a.named && a.title === currentTab.title && found.at(-1) !== a.code)
          found.push(a.code);
      }
    }
    return found.includes(currentTab.code) ? found : [];
  }, [session, currentTab?.id, currentTab?.title, currentTab?.code]);
  async function refresh() {
    const data = await api.state();
    setState(data);
    setActive((a) =>
      data.sessions.some((s) => s.id === a) ? a : (data.sessions[0]?.id ?? ""),
    );
    return data;
  }
  function openChat(id: string) {
    setActive(id);
    setFinishedSessions((prev) => {
      if (!prev[id]) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
  }
  /** "Didn't work": log the exchange as a gap for the improver. */
  async function flag(index: number) {
    if (!session) return;
    const reply = session.messages[index]?.content ?? "";
    const asked =
      session.messages
        .slice(0, index)
        .reverse()
        .find((m) => m.role === "user")?.content ?? "";
    await run(async () => {
      await api.reportGap(
        session.id,
        `Reply did not work for: ${asked.slice(0, 160).replace(/\s+/g, " ")}\n\nUSER ASKED:\n${asked.slice(0, 2000)}\n\nASGARD REPLIED:\n${reply.slice(0, 2000)}`,
      );
      setNotice(
        "Logged. Asgard will look for a way to do better and ask you before changing anything.",
      );
      await refresh();
    });
  }
  async function run(fn: () => Promise<unknown>) {
    setError("");
    setWorking(true);
    try {
      await fn();
    } catch (e) {
      const message = (e as Error).message.replace(
        /^Error invoking remote method '[^']+': Error: /,
        "",
      );
      if (message === "Stopped.") setNotice("Stopped.");
      else setError(message);
    } finally {
      setWorking(false);
    }
  }
  // System is resolved here rather than in a media query, so the stylesheet
  // defines each colour exactly once and the two token sets cannot drift.
  useEffect(() => {
    const prefersDark = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      document.documentElement.dataset.theme =
        theme === "system" ? (prefersDark.matches ? "dark" : "light") : theme;
    };
    apply();
    try {
      localStorage.setItem("asgard:theme", theme);
    } catch {
      /* a theme that cannot be remembered still applies for this run */
    }
    if (theme !== "system") return;
    prefersDark.addEventListener("change", apply);
    return () => prefersDark.removeEventListener("change", apply);
  }, [theme]);
  useEffect(() => {
    void run(async () => {
      await refresh();
      setConfig(await api.settings());
    });
  }, []);
  // Streaming progress for the request in flight. `done` only changes the
  // caption: `send` clears the live turn once the stored message has arrived.
  useEffect(
    () =>
      api.onStream((e: StreamEvent) => {
        if (e.type === "improve") {
          if (e.stage === "failed") setError("Self-improvement: " + e.text);
          else if (e.stage !== "progress") setNotice(e.text);
          if (e.stage !== "progress") void refresh();
          return;
        }
        if (e.type === "done") {
          setRunningSessions((prev) => {
            if (!prev[e.sessionId]) return prev;
            const next = { ...prev };
            delete next[e.sessionId];
            return next;
          });
          // A tick only when the user is looking somewhere else: the chat on
          // screen has just shown its own reply.
          if (activeRef.current !== e.sessionId || screenRef.current !== "chat")
            setFinishedSessions((prev) => ({ ...prev, [e.sessionId]: true }));
          // A turn this window sent is still being saved, and `send` clears
          // it when that returns. Any other has nothing left to wait for, and
          // one that started by itself (a schedule) is read back from the
          // store, since nothing here holds its messages.
          if (!sendingRef.current.has(e.sessionId)) void refresh();
          setLiveBySession((all) => {
            const next = { ...all };
            if (sendingRef.current.has(e.sessionId))
              next[e.sessionId] = {
                ...(all[e.sessionId] ?? {
                  sessionId: e.sessionId,
                  ...EMPTY_LIVE,
                }),
                stage: "Saving to memory",
              };
            else delete next[e.sessionId];
            return next;
          });
          return;
        }
        // Running is what the engine says, not only what this window sent.
        setRunningSessions((prev) =>
          prev[e.sessionId] ? prev : { ...prev, [e.sessionId]: true },
        );
        setLiveBySession((all) => {
          const prev = all[e.sessionId] ?? null;
          const base: Live =
            prev && prev.sessionId === e.sessionId
              ? prev
              : { sessionId: e.sessionId, ...EMPTY_LIVE };
          if (e.type === "stage")
            return {
              ...all,
              [e.sessionId]: {
                ...base,
                ...EMPTY_LIVE,
                sessionId: base.sessionId,
                stage: e.stage,
                provider: e.provider ?? base.provider,
              },
            };
          if (e.type === "tool")
            return {
              ...all,
              [e.sessionId]: {
                ...base,
                tools: [...base.tools, e.name].slice(-8),
              },
            };
          if (e.type === "loop")
            return {
              ...all,
              [e.sessionId]: {
                ...base,
                loop: {
                  iteration: e.iteration,
                  limit: e.limit,
                  reason: e.reason,
                },
              },
            };
          if (e.type === "council") {
            const task = `${e.role} · round ${e.round}`;
            const delegates = base.delegates.some((d) => d.task === task)
              ? base.delegates.map((d) =>
                  d.task === task ? { ...d, done: d.done || e.done } : d,
                )
              : [...base.delegates, { task, done: e.done }];
            return {
              ...all,
              [e.sessionId]: { ...base, delegates: delegates.slice(-10) },
            };
          }
          if (e.type === "delegated") {
            const delegates = base.delegates.some((d) => d.task === e.task)
              ? base.delegates.map((d) =>
                  d.task === e.task ? { ...d, done: d.done || e.done } : d,
                )
              : [...base.delegates, { task: e.task, done: e.done }];
            return {
              ...all,
              [e.sessionId]: { ...base, delegates: delegates.slice(-10) },
            };
          }
          if (e.type === "thinking")
            return {
              ...all,
              [e.sessionId]: { ...base, thinking: base.thinking + e.text },
            };
          return {
            ...all,
            [e.sessionId]: { ...base, text: base.text + e.text },
          };
        });
      }),
    [],
  );
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "n") {
        e.preventDefault();
        void newChatRef.current();
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setMemoryOpen(true);
      }
      if (e.key === "Escape" && liveRef.current)
        void api.cancel(activeRef.current);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  // Follow the stream only while the reader is already at the bottom.
  useEffect(() => {
    if (!atBottom) return;
    const id = requestAnimationFrame(() =>
      chatEnd.current?.scrollIntoView({ block: "end" }),
    );
    return () => cancelAnimationFrame(id);
  }, [session?.messages.length, live?.text, live?.stage, atBottom]);
  // Opening a conversation lands on its latest message. The thread element
  // is reused between conversations, so it used to keep the previous scroll
  // position (usually the top), and that position then read as "the reader
  // scrolled up", which switched following off as well. Jumped more than
  // once because long replies are still laying out on the first frame.
  useEffect(() => {
    if (screen !== "chat") return;
    setAtBottom(true);
    const jump = () => chatEnd.current?.scrollIntoView({ block: "end" });
    const frame = requestAnimationFrame(() => {
      jump();
      requestAnimationFrame(jump);
    });
    const late = setTimeout(jump, 160);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(late);
    };
  }, [active, screen]);
  useEffect(() => {
    if (screen === "dashboard")
      void run(async () => setDash(await api.dashboard()));
    if (screen === "settings")
      void run(async () => setConfig(await api.settings()));
  }, [screen]);
  useEffect(() => {
    const el = composer.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = Math.min(el.scrollHeight, 280) + "px";
  }, [text, screen, active]);
  // The keyboard shortcut is bound once, so it reaches the current closure
  // through a ref rather than a stale one.
  const newChatRef = useRef(newSession);
  newChatRef.current = newSession;
  function setProject(p: string) {
    setProjectState(p);
    try {
      localStorage.setItem("asgard.project", p);
    } catch {
      // Remembering the project is a convenience; the chat opens either way.
    }
  }
  /**
   * One click, the way Claude does it: the chat opens in the current project,
   * an empty open chat in that project is reused rather than duplicated, and
   * the previous chat is left open (quitting compacts it). The private lock is
   * set afterwards from the topbar pill.
   */
  async function newSession() {
    await run(async () => {
      // With a project open in the side bar, a new chat belongs to it.
      const target = projectFilter || project;
      const empty = state.sessions.find(
        (s) => !s.ended && !s.messages.length && s.project === target,
      );
      const s = empty ?? (await api.newSession(target, false));
      setProject(s.project);
      await refresh();
      openChat(s.id);
      setScreen("chat");
      composer.current?.focus();
    });
  }
  function fold(section: string) {
    setFolded((prev) => {
      const next = { ...prev, [section]: !prev[section] };
      try {
        localStorage.setItem("asgard.sideFolded", JSON.stringify(next));
      } catch {
        // Folding is a convenience; the section still folds for this run.
      }
      return next;
    });
  }
  /** The side bar's "New project": make the folder and open it, empty. */
  async function createProject() {
    const name = newProjectName.trim();
    if (!name) return;
    await run(async () => {
      const path = await api.newProject(name);
      setAddingProject(false);
      setNewProjectName("");
      await refresh();
      setProjectFilter(path);
    });
  }
  async function removeProject(path: string, title: string) {
    await run(async () => {
      const held = state.sessions.filter((s) => s.project === path).length;
      if (
        !window.confirm(
          `Remove the project “${title}”? ` +
            (held
              ? `Its ${held} chat${held === 1 ? " stays" : "s stay"} in your chat list, outside any project. `
              : "") +
            "Its plan and notes move to the archive in Memory.",
        )
      )
        return;
      await api.deleteProject(path);
      if (projectFilter === path) setProjectFilter("");
      if (project === path) setProject("");
      await refresh();
    });
  }
  async function togglePin(id: string) {
    await run(async () => {
      await api.setPinned(id, !state.pins.includes(id));
      await refresh();
    });
  }
  /**
   * The picker on an empty chat. A session's project is fixed when it is
   * made, so an empty chat is moved by replacing it. "New project" asks for a
   * name inline; Electron has no window.prompt.
   */
  async function pickProject(value: string) {
    if (value === "__new") {
      setProjectName("");
      setNamingProject(true);
      return;
    }
    setNamingProject(false);
    await run(async () => {
      const wasPrivate = session?.private ?? false;
      if (session && !session.ended && !session.messages.length)
        await api.deleteSession(session.id);
      const s = await api.newSession(value, wasPrivate);
      setProject(s.project);
      await refresh();
      openChat(s.id);
      setScreen("chat");
      composer.current?.focus();
    });
  }
  async function send(override?: string) {
    const prompt = (override ?? text).trim();
    if (!prompt || busy) return;
    setAtBottom(true);
    setError("");
    let sessionId = session?.id ?? "";
    try {
      const schema = jsonSchema.trim() ? JSON.parse(jsonSchema) : undefined;
      let s = session;
      if (!s || s.ended) {
        s = await api.newSession(project, false);
        openChat(s.id);
      }
      sessionId = s.id;
      if (runningSessions[sessionId]) return;
      const ids = attached.filter((a) => a.included).map((a) => a.id);
      if (!override) setText("");
      setAttached([]);
      sendingRef.current.add(sessionId);
      setRunningSessions((prev) => ({ ...prev, [sessionId]: true }));
      setLiveBySession((prev) => ({
        ...prev,
        [sessionId]: { sessionId, ...EMPTY_LIVE },
      }));
      const updated = await api.send({
        sessionId,
        text: prompt,
        route,
        deepResearch,
        highStakes,
        branching,
        meshing,
        autoLoop,
        checks: {
          format,
          jsonSchema: schema,
          requiredText: required.split("\n").filter(Boolean),
        },
        attachmentIds: ids,
      });
      // The reply carries reasoning only on this one response object; stash
      // it before refresh() replaces the session with the stored copy.
      const reply = updated.messages.at(-1);
      if (reply?.role === "assistant" && reply.reasoning)
        setThoughts((t) => ({
          ...t,
          [updated.id + ":" + reply.at]: reply.reasoning as string,
        }));
    } catch (e) {
      const message = (e as Error).message.replace(
        /^Error invoking remote method '[^']+': Error: /,
        "",
      );
      if (message === "Stopped.") setNotice("Stopped.");
      else setError(message);
    } finally {
      try {
        await refresh();
      } finally {
        if (sessionId) {
          sendingRef.current.delete(sessionId);
          setRunningSessions((prev) => {
            if (!prev[sessionId]) return prev;
            const next = { ...prev };
            delete next[sessionId];
            return next;
          });
          setLiveBySession((prev) => {
            if (!prev[sessionId]) return prev;
            const next = { ...prev };
            delete next[sessionId];
            return next;
          });
        }
      }
    }
  }
  async function addFiles(list: FileList | null) {
    const files = Array.from(list ?? []);
    if (!files.length) return;
    const paths = files
      .map((f) => {
        try {
          return api.pathForFile(f);
        } catch {
          return "";
        }
      })
      .filter((p) => p.startsWith("/"));
    if (!paths.length) {
      setError(
        "Those items could not be read from disk. Drop files or folders from Finder.",
      );
      return;
    }
    await run(async () => accept(await api.attach(paths)));
  }
  function accept(added: Attachment[]) {
    setAttached((prev) => {
      const room = Math.max(0, 40 - prev.length);
      return [...prev, ...added.slice(0, room)];
    });
  }
  function removeAttachment(id: string) {
    setAttached((prev) => prev.filter((a) => a.id !== id));
    void api.releaseAttachments([id]).catch(() => {});
  }
  /** Branch the chat at one message into a new one, leaving this intact. */
  async function branch(index: number) {
    if (!session) return;
    await run(async () => {
      const forked = await api.forkSession(session.id, index);
      await refresh();
      openChat(forked.id);
      setNotice("Branched. The original chat is untouched.");
    });
  }
  /** The user turn that produced this assistant reply, for "Ask again". */
  function priorPrompt(index: number) {
    const messages = session?.messages ?? [];
    for (let i = index - 1; i >= 0; i--)
      if (messages[i].role === "user") return messages[i].content;
    return "";
  }
  /**
   * Every project, as [path, title]: the project folders plus any a chat
   * names. `/projects/general` is where a chat with no project keeps its
   * notes; it is the app's, not a folder the user made, so it is not listed.
   */
  const projects = useMemo(() => {
    const titles = new Map<string, string>();
    for (const n of state.nodes)
      if (/^\/projects\/[^/]+$/.test(n.path) && n.path !== "/projects/general")
        titles.set(n.path, n.title);
    for (const s of state.sessions)
      if (s.project && !titles.has(s.project))
        titles.set(s.project, initials(s.project));
    return [...titles.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [state.nodes, state.sessions]);
  const chats = useMemo(() => {
    const q = chatQuery.trim().toLowerCase();
    const matching = state.sessions
      .filter((s) => !state.pins.includes(s.id))
      .filter((s) => !q || s.title.toLowerCase().includes(q))
      .filter((s) => !projectFilter || s.project === projectFilter)
      .map((s) => ({ s, at: lastActive(s) }))
      .sort((a, b) => b.at - a.at);
    const groups: { label: string; items: Session[] }[] = [];
    for (const { s, at } of matching) {
      const label = recencyLabel(at);
      const group = groups.find((g) => g.label === label);
      if (group) group.items.push(s);
      else groups.push({ label, items: [s] });
    }
    return groups;
  }, [state.sessions, state.pins, chatQuery, projectFilter]);
  const pinnedProjects = projects.filter(([path]) => state.pins.includes(path));
  const pinnedChats = state.pins
    .map((id) => state.sessions.find((s) => s.id === id))
    .filter((s): s is Session => !!s);
  const chatRow = (s: Session) => (
    <div
      key={s.id}
      className={
        "chat-row " + (active === s.id && screen === "chat" ? "current" : "")
      }
    >
      {renaming === s.id ? (
        <input
          autoFocus
          className="rename"
          value={renameText}
          onChange={(e) => setRenameText(e.target.value)}
          onBlur={() => setRenaming("")}
          onKeyDown={(e) => {
            if (e.key === "Escape") setRenaming("");
            if (e.key === "Enter")
              void run(async () => {
                await api.renameSession(s.id, renameText);
                setRenaming("");
                await refresh();
              });
          }}
        />
      ) : (
        <>
          <button
            className="chat-link"
            onClick={() => {
              openChat(s.id);
              setScreen("chat");
            }}
            onDoubleClick={() => {
              setRenaming(s.id);
              setRenameText(s.title);
            }}
          >
            {s.private && <LockKeyhole size={11} />}
            {runningSessions[s.id] ? (
              <span
                className="spinner chat-status"
                title="Chat is running"
                aria-label="Chat is running"
              />
            ) : (
              finishedSessions[s.id] && (
                <span
                  className="chat-status chat-done"
                  title="Finished while you were elsewhere"
                  aria-label="Chat has a new reply"
                >
                  <Check size={12} />
                </span>
              )
            )}
            <span>{s.title}</span>
          </button>
          <span className="chat-tools">
            <button
              className={state.pins.includes(s.id) ? "on" : ""}
              aria-label={state.pins.includes(s.id) ? "Unpin chat" : "Pin chat"}
              title={state.pins.includes(s.id) ? "Unpin" : "Pin"}
              onClick={() => void togglePin(s.id)}
            >
              <Pin size={12} />
            </button>
            <button
              aria-label="Rename chat"
              title="Rename"
              onClick={() => {
                setRenaming(s.id);
                setRenameText(s.title);
              }}
            >
              <Pencil size={12} />
            </button>
            <button
              aria-label="Delete chat"
              title="Delete chat and its transcript"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  if (
                    !window.confirm(
                      `Delete “${s.title}” and its transcript? Memories it saved elsewhere are kept.`,
                    )
                  )
                    return;
                  await api.deleteSession(s.id);
                  await refresh();
                })
              }
            >
              <Trash2 size={12} />
            </button>
          </span>
        </>
      )}
    </div>
  );
  const projectRow = ([path, title]: [string, string]) => (
    <div
      key={path}
      className={"chat-row " + (projectFilter === path ? "current" : "")}
    >
      <button
        className="chat-link"
        aria-pressed={projectFilter === path}
        title="Show this project's chats"
        onClick={() => setProjectFilter(projectFilter === path ? "" : path)}
      >
        <Folder size={13} />
        {runningProjects.has(path) && (
          <span
            className="spinner chat-status"
            title="A chat in this project is running"
            aria-label="A chat in this project is running"
          />
        )}
        <span>{title}</span>
      </button>
      <span className="chat-tools">
        <button
          className={state.pins.includes(path) ? "on" : ""}
          aria-label={
            state.pins.includes(path) ? "Unpin project" : "Pin project"
          }
          title={state.pins.includes(path) ? "Unpin" : "Pin"}
          onClick={() => void togglePin(path)}
        >
          <Pin size={12} />
        </button>
        <button
          aria-label="Remove project"
          title="Remove project; its chats are kept"
          disabled={busy}
          onClick={() => void removeProject(path, title)}
        >
          <Trash2 size={12} />
        </button>
      </span>
    </div>
  );
  const dropHandlers = {
    onDragOver: (e: React.DragEvent) => {
      if (!e.dataTransfer.types.includes("Files")) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
      setDragging(true);
    },
    onDragLeave: (e: React.DragEvent) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node))
        setDragging(false);
    },
    onDrop: (e: React.DragEvent) => {
      if (!e.dataTransfer.types.includes("Files")) return;
      e.preventDefault();
      setDragging(false);
      void addFiles(e.dataTransfer.files);
    },
  };
  const composerBox = (
    <div className={"composer" + (dragging ? " dropping" : "")}>
      <AttachmentChips items={attached} onRemove={removeAttachment} />
      <textarea
        ref={composer}
        rows={1}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="How can I help you today?"
        onPaste={(e) => {
          if (e.clipboardData.files.length) {
            e.preventDefault();
            void addFiles(e.clipboardData.files);
          }
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            void send();
          }
        }}
      />
      <div className="composer-bar">
        <div className="composer-left">
          <button
            className="ghost icon"
            aria-label="Attach files"
            title="Attach files or a folder"
            disabled={busy}
            onClick={() => void run(async () => accept(await api.pickFiles()))}
          >
            <Paperclip size={16} />
          </button>
          <select
            aria-label="Model"
            className="model-select"
            value={route}
            onChange={(e) => setRoute(e.target.value as Route)}
          >
            {ROUTES.map((r) => (
              <option key={r.value} value={r.value}>
                {r.label}
              </option>
            ))}
          </select>
          <button
            className={"ghost chipish" + (deepResearch ? " on" : "")}
            title="Deep research: the orchestrator answers and may hand work to subagents"
            onClick={() => setDeepResearch(!deepResearch)}
          >
            <Telescope size={14} /> Deep research
          </button>
          {deepResearch && (
            <span className="sub-switches">
              <label
                className="checkbox"
                title="Compare approaches side by side, and run pre-registered experiments into a research tree"
              >
                <input
                  type="checkbox"
                  checked={branching}
                  onChange={(e) => setBranching(e.target.checked)}
                />
                <GitBranch size={13} /> Branching
              </label>
              <label
                className="checkbox"
                title="Convene a council: the models write independently, then read each other and argue it out"
              >
                <input
                  type="checkbox"
                  checked={meshing}
                  onChange={(e) => setMeshing(e.target.checked)}
                />
                <Network size={13} /> Meshing
              </label>
            </span>
          )}
          <button
            className={"ghost chipish" + (autoLoop ? " on" : "")}
            title="Keep going until an independent reviewer says the request is met. Esc stops it at any point."
            onClick={() => setAutoLoop(!autoLoop)}
          >
            <RefreshCw size={14} /> Auto-loop
          </button>
          <button
            className={"ghost chipish" + (highStakes ? " on" : "")}
            title="Run an independent review before answering"
            onClick={() => setHighStakes(!highStakes)}
          >
            <ShieldCheck size={14} /> High stakes
          </button>
          <button
            className={"ghost chipish" + (advanced ? " on" : "")}
            title="Deterministic output checks"
            onClick={() => setAdvanced(!advanced)}
          >
            Checks
          </button>
        </div>
        {live ? (
          <button
            className="send stop"
            aria-label="Stop generating"
            title="Stop (Esc)"
            onClick={() => void api.cancel(active)}
          >
            <Square size={13} />
          </button>
        ) : (
          <button
            className="send"
            aria-label="Send message"
            disabled={busy || !text.trim()}
            onClick={() => void send()}
          >
            <ArrowUp size={17} />
          </button>
        )}
      </div>
      {advanced && (
        <div className="advanced">
          <label>
            Required format
            <select
              value={format}
              onChange={(e) => setFormat(e.target.value as any)}
            >
              <option value="text">Text</option>
              <option value="json">JSON</option>
            </select>
          </label>
          <label>
            Required text (one per line)
            <textarea
              value={required}
              onChange={(e) => setRequired(e.target.value)}
            />
          </label>
          <label>
            JSON Schema (optional)
            <textarea
              placeholder={'{"type":"object","required":["result"]}'}
              value={jsonSchema}
              onChange={(e) => setJsonSchema(e.target.value)}
            />
          </label>
        </div>
      )}
    </div>
  );
  return (
    <div className="app">
      <aside className="rail">
        <div className="rail-top">
          <div className="brand">
            <Valknut />
            <strong>Asgard</strong>
          </div>
          <button
            className="new-chat"
            disabled={working}
            onClick={() => void newSession()}
          >
            <Plus size={15} /> New chat
          </button>
          <label className="rail-search">
            <Search size={13} />
            <input
              placeholder="Search chats"
              value={chatQuery}
              onChange={(e) => setChatQuery(e.target.value)}
            />
          </label>
        </div>
        <div className="chats">
          {(pinnedProjects.length > 0 || pinnedChats.length > 0) && (
            <>
              <div className="side-head">
                <button
                  className="side-toggle"
                  aria-expanded={!folded.pinned}
                  onClick={() => fold("pinned")}
                >
                  Pinned
                  {folded.pinned ? (
                    <ChevronRight size={12} />
                  ) : (
                    <ChevronDown size={12} />
                  )}
                </button>
              </div>
              {!folded.pinned && (
                <div className="side-list" aria-label="Pinned">
                  {pinnedProjects.map(projectRow)}
                  {pinnedChats.map(chatRow)}
                </div>
              )}
            </>
          )}
          <div className="side-head">
            <button
              className="side-toggle"
              aria-expanded={!folded.projects}
              onClick={() => fold("projects")}
            >
              Projects
              {folded.projects ? (
                <ChevronRight size={12} />
              ) : (
                <ChevronDown size={12} />
              )}
            </button>
            <button
              className="side-add"
              aria-label="New project"
              title="New project"
              onClick={() => {
                if (folded.projects) fold("projects");
                setNewProjectName("");
                setAddingProject(true);
              }}
            >
              <Plus size={13} />
            </button>
          </div>
          {!folded.projects && (
            <div className="side-list" aria-label="Projects">
              {addingProject && (
                <input
                  autoFocus
                  className="rename"
                  placeholder="Project name"
                  value={newProjectName}
                  maxLength={100}
                  onChange={(e) => setNewProjectName(e.target.value)}
                  onBlur={() => setAddingProject(false)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") setAddingProject(false);
                    if (e.key === "Enter") void createProject();
                  }}
                />
              )}
              {projects
                .filter(([path]) => !state.pins.includes(path))
                .map(projectRow)}
              {!projects.length && !addingProject && (
                <p className="side-note">
                  No projects yet. Press + to make one.
                </p>
              )}
            </div>
          )}
          {projectFilter && (
            <div className="side-head filtered">
              <span>
                Chats in{" "}
                {projects.find(([p]) => p === projectFilter)?.[1] ??
                  initials(projectFilter)}
              </span>
              <button
                className="side-add"
                aria-label="Show all chats"
                title="Show all chats"
                onClick={() => setProjectFilter("")}
              >
                <X size={12} />
              </button>
            </div>
          )}
          {chats.map((group) => (
            <React.Fragment key={group.label}>
              <div className="chat-group">{group.label}</div>
              {group.items.map(chatRow)}
            </React.Fragment>
          ))}
          {projectFilter && !chats.length && (
            <p className="side-note">
              No chats in this project yet. New chat starts one here.
            </p>
          )}
          {!state.sessions.length && (
            <p className="rail-empty">Your chats will appear here.</p>
          )}
        </div>
        <div className="rail-foot">
          <button onClick={() => setMemoryOpen(true)}>
            <Network size={15} /> Memory
            {!!state.proposals.length && (
              <span className="badge">{state.proposals.length}</span>
            )}
          </button>
          <button
            title="Open the local skill graph: vetted repositories and reference sites, drawn as a map"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                const r = await api.openSkillGraph();
                if (!r.opened)
                  setError("The skill graph could not be opened: " + r.reason);
              })
            }
          >
            <GitBranch size={15} /> Skill graph
          </button>
          <button
            className={screen === "dashboard" ? "on" : ""}
            onClick={() => setScreen("dashboard")}
          >
            <BarChart3 size={15} /> Usage
          </button>
          <button
            className={screen === "settings" ? "on" : ""}
            onClick={() => setScreen("settings")}
          >
            <Settings2 size={15} /> Settings
          </button>
        </div>
      </aside>
      <main>
        <header className="topbar">
          <div className="title">
            {screen === "chat"
              ? (session?.title ?? "New chat")
              : screen === "settings"
                ? "Settings"
                : "Usage"}
            {screen === "chat" &&
            (!session || (!session.ended && !session.messages.length)) ? (
              namingProject ? (
                <input
                  autoFocus
                  className="project-name"
                  placeholder="Project name"
                  value={projectName}
                  onChange={(e) => setProjectName(e.target.value)}
                  onBlur={() => setNamingProject(false)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") setNamingProject(false);
                    if (e.key === "Enter" && projectName.trim())
                      void pickProject(projectName.trim());
                  }}
                />
              ) : (
                <select
                  className="project picker"
                  title="The project this chat belongs to. Changes apply while the chat is empty."
                  value={project}
                  disabled={busy}
                  onChange={(e) => void pickProject(e.target.value)}
                >
                  <option value="">No project</option>
                  {projects.map(([path, title]) => (
                    <option key={path} value={path}>
                      {title}
                    </option>
                  ))}
                  {project && !projects.some(([p]) => p === project) && (
                    <option value={project}>{initials(project)}</option>
                  )}
                  <option value="__new">New project…</option>
                </select>
              )
            ) : screen === "chat" && session?.project ? (
              <span className="project">
                {projects.find(([p]) => p === session.project)?.[1] ??
                  initials(session.project)}
              </span>
            ) : null}
            {screen === "chat" && session && !session.ended && (
              <button
                className={"private-pill" + (session.private ? " on" : " off")}
                disabled={busy}
                title={
                  session.private
                    ? "This chat is locked to Claude. Click to unlock it so other providers can serve it. Replies already written with private memory in context stay withheld from them."
                    : "Other providers may serve this chat. Private memory is withheld from them either way. Click to lock the whole chat to Claude."
                }
                onClick={() =>
                  void run(async () => {
                    await api.setPrivate(session.id, !session.private);
                    await refresh();
                  })
                }
              >
                {session.private ? (
                  <>
                    <LockKeyhole size={11} /> Private · Claude only
                  </>
                ) : (
                  <>
                    <LockKeyholeOpen size={11} /> Lock to Claude
                  </>
                )}
              </button>
            )}
            {screen === "chat" && session?.ended && session.private && (
              <span className="private-pill on">
                <LockKeyhole size={11} /> Private · Claude only
              </span>
            )}
          </div>
          {screen === "chat" && (
            <div className="top-actions">
              {session && !session.ended && !!session.messages.length && (
                <button
                  className="ghost"
                  disabled={busy}
                  title="Summarise this chat into memory and close it"
                  onClick={() =>
                    void run(async () => {
                      await api.endSession(session.id);
                      await refresh();
                      setNotice(
                        "Chat compacted into memory. Decisions and rule proposals are ready.",
                      );
                    })
                  }
                >
                  <Layers3 size={15} /> Compact
                </button>
              )}
              <button
                className={"ghost" + (contextOpen ? " on" : "")}
                title="What went into the last request"
                onClick={() => setContextOpen(!contextOpen)}
              >
                <Layers3 size={15} /> Context
              </button>
            </div>
          )}
        </header>
        {error && (
          <div className="banner error">
            <TriangleAlert size={15} />
            <span>{error}</span>
            <button aria-label="Dismiss" onClick={() => setError("")}>
              <X size={14} />
            </button>
          </div>
        )}
        {notice && (
          <div className="banner">
            <Check size={15} />
            <span>{notice}</span>
            <button aria-label="Dismiss" onClick={() => setNotice("")}>
              <X size={14} />
            </button>
          </div>
        )}
        {screen === "chat" ? (
          <div className="chat-area" {...dropHandlers}>
            {!session?.messages.length && !live ? (
              <div className="opening">
                <div className="greeting">
                  <Sparkles size={26} strokeWidth={1.4} />
                  <h1>How can I help you today?</h1>
                </div>
                <div className="opening-composer">{composerBox}</div>
                <div className="starters">
                  {[
                    ["Make a plan", "Help me make a plan for "],
                    [
                      "Search my memory",
                      "Search my memory and help me connect ",
                    ],
                    ["Remember this", "Remember this about me: "],
                  ].map(([label, prompt]) => (
                    <button
                      key={label}
                      onClick={() => {
                        setText(prompt);
                        composer.current?.focus();
                      }}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                {config && !config.keys.anthropic && (
                  <button
                    className="setup-link"
                    onClick={() => setScreen("settings")}
                  >
                    Add your Claude API key in Settings to begin
                    <ChevronRight size={14} />
                  </button>
                )}
              </div>
            ) : (
              <>
                <div
                  className="thread"
                  onScroll={(e) => {
                    const el = e.currentTarget;
                    setAtBottom(
                      el.scrollHeight - el.scrollTop - el.clientHeight < 90,
                    );
                  }}
                >
                  <div className="thread-inner">
                    {session?.compacted ? (
                      <div className="compaction-mark">
                        <span />
                        {session.compacted} earlier message
                        {session.compacted === 1 ? "" : "s"} compacted into
                        memory
                        <span />
                      </div>
                    ) : null}
                    {(session?.messages ?? []).map((m, i) =>
                      m.role === "user" ? (
                        <article key={i} className="turn user">
                          <div className="bubble">
                            <div className="text">{m.content}</div>
                            {m.attachments?.length ? (
                              <AttachmentChips items={m.attachments} />
                            ) : null}
                          </div>
                          <div className="turn-foot">
                            {m.auto && (
                              <span className="auto-turn">
                                <RefreshCw size={11} /> auto-continued
                              </span>
                            )}
                            <time>{clock(m.at)}</time>
                            <TurnActions text={m.content} />
                          </div>
                        </article>
                      ) : (
                        <article key={i} className="turn assistant">
                          {(m.reasoning ??
                            thoughts[(session?.id ?? "") + ":" + m.at]) && (
                            <Thinking
                              text={
                                (m.reasoning ??
                                  thoughts[
                                    (session?.id ?? "") + ":" + m.at
                                  ]) as string
                              }
                            />
                          )}
                          <Markdown text={m.content} />
                          {(() => {
                            const saved = [
                              ...new Set(
                                (m.meta?.actions ?? [])
                                  .filter(
                                    (a) => a.ok && a.tool === "tree_write",
                                  )
                                  .map((a) => a.target),
                              ),
                            ].slice(0, 6);
                            return saved.length ? (
                              <SavedNotes
                                paths={saved}
                                onOpen={(path) => void openNode(path)}
                              />
                            ) : null;
                          })()}
                          <div className="turn-foot">
                            {m.meta && <TurnMeta meta={m.meta} />}
                            <TurnActions
                              text={m.content}
                              onRetry={
                                busy
                                  ? undefined
                                  : () => void send(priorPrompt(i))
                              }
                              onBranch={busy ? undefined : () => void branch(i)}
                              onFlag={() => void flag(i)}
                            />
                          </div>
                        </article>
                      ),
                    )}
                    {!live && session && <StrainNote session={session} />}
                    {live && <LiveTurn live={live} />}
                    <div ref={chatEnd} />
                  </div>
                </div>
                {panel && !panel.open && panel.tabs.length > 0 && (
                  <button
                    className="artifact-reopen"
                    aria-label="Show side panel"
                    onClick={() =>
                      setPanels((all) => ({
                        ...all,
                        [active!]: { ...all[active!], open: true },
                      }))
                    }
                  >
                    <PanelRight size={14} /> Reopen panel
                  </button>
                )}
                {!atBottom && (
                  <button
                    className="scroll-bottom"
                    aria-label="Scroll to latest"
                    onClick={() => {
                      setAtBottom(true);
                      chatEnd.current?.scrollIntoView({ behavior: "smooth" });
                    }}
                  >
                    <ChevronsDown size={16} />
                  </button>
                )}
                <div className="dock">
                  <div className="dock-inner">
                    {!!state.proposals.length && (
                      <button
                        className="proposal-nudge"
                        onClick={() => setMemoryOpen(true)}
                      >
                        <Pin size={13} />
                        {state.proposals.length} memory rule
                        {state.proposals.length === 1 ? "" : "s"} awaiting your
                        approval
                        <ChevronRight size={13} />
                      </button>
                    )}
                    {composerBox}
                    <p className="dock-note">
                      {autoLoop ? "Auto-loop on — esc stops it. " : ""}
                      {deepResearch
                        ? "Deep research — Claude leads, researchers read the web in up to two batches, and sources are attached at the end."
                        : "Quick tier. Turn on deep research for the full mesh."}{" "}
                      · ↵ send · ⇧↵ newline · esc stop
                    </p>
                  </div>
                </div>
              </>
            )}
            {dragging && <div className="drop-veil">Drop to attach</div>}
          </div>
        ) : screen === "settings" ? (
          <SettingsView
            data={config}
            busy={busy}
            run={run}
            refresh={async () => setConfig(await api.settings())}
            notify={setNotice}
            theme={theme}
            setTheme={setTheme}
          />
        ) : (
          <DashboardView data={dash} config={config} />
        )}
      </main>
      {screen === "chat" && active && panel?.open && panel.tabs.length > 0 && (
        <ArtifactPanel
          tabs={panel.tabs}
          activeId={panel.active}
          versions={versions}
          writing={!!live && (currentTab?.id.startsWith("live:") ?? false)}
          width={panelWidth}
          onWidth={savePanelWidth}
          onCloseOthers={(id) =>
            setPanels((all) => ({
              ...all,
              [active]: {
                ...all[active],
                tabs: all[active].tabs.filter((t) => t.id === id),
                active: id,
              },
            }))
          }
          onSelect={(id) =>
            setPanels((all) => ({
              ...all,
              [active]: { ...all[active], active: id },
            }))
          }
          onCloseTab={(id) =>
            setPanels((all) => {
              const tabs = all[active].tabs.filter((t) => t.id !== id);
              return {
                ...all,
                [active]: {
                  tabs,
                  active:
                    all[active].active === id
                      ? (tabs.at(-1)?.id ?? "")
                      : all[active].active,
                  open: tabs.length > 0,
                },
              };
            })
          }
          onClose={() =>
            setPanels((all) => ({
              ...all,
              [active]: { ...all[active], open: false },
            }))
          }
        />
      )}
      {contextOpen && screen === "chat" && (
        <ContextDrawer
          session={session}
          nodes={state.nodes}
          onClose={() => setContextOpen(false)}
          onOpenMemory={() => {
            setContextOpen(false);
            setMemoryOpen(true);
          }}
        />
      )}
      {memoryOpen && (
        <MemoryModal
          state={state}
          busy={busy}
          run={run}
          refresh={refresh}
          notify={setNotice}
          onClose={() => setMemoryOpen(false)}
        />
      )}
    </div>
  );
}
/** The memory tree: Asgard's own reference surface, kept out of the chat. */
function MemoryModal({
  state,
  busy,
  run,
  refresh,
  notify,
  onClose,
}: {
  state: State;
  busy: boolean;
  run: (f: () => Promise<unknown>) => Promise<void>;
  refresh: () => Promise<State>;
  notify: (s: string) => void;
  onClose: () => void;
}) {
  const [open, setOpen] = useState(new Set(["/", "/projects", "/rules"]));
  const [selected, setSelected] = useState("");
  const [editor, setEditor] = useState<NodeWrite | null>(null);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<NodeSummary[]>([]);
  useEffect(() => {
    let current = true;
    if (!query.trim()) {
      setResults([]);
      return;
    }
    const id = setTimeout(() => {
      api
        .search(query)
        .then((r) => current && setResults(r))
        .catch(() => undefined);
    }, 180);
    return () => {
      current = false;
      clearTimeout(id);
    };
  }, [query, state.nodes]);
  async function openNode(path: string) {
    await run(async () => {
      const n = await api.read(path);
      setSelected(path);
      setEditor({
        path: n.path,
        kind: n.kind,
        title: n.title,
        content: n.content,
        summary: n.summary,
        pinned: !!n.pinned,
        private: !!n.private,
        importance: n.importance,
      });
    });
  }
  function toggle(path: string) {
    setOpen((v) => {
      const next = new Set(v);
      next.has(path) ? next.delete(path) : next.add(path);
      return next;
    });
  }
  function tree(
    nodes: NodeSummary[],
    parent: string,
    depth = 0,
  ): React.ReactNode {
    return nodes
      .filter(
        (n) =>
          n.path !== "/" &&
          (n.path.substring(0, n.path.lastIndexOf("/")) || "/") === parent,
      )
      .map((n) => {
        const children = nodes.some((x) => x.parent_id === n.id),
          expanded = open.has(n.path);
        return (
          <React.Fragment key={n.id}>
            <button
              className={"tree-row " + (selected === n.path ? "selected" : "")}
              style={{ paddingLeft: 8 + depth * 15 }}
              draggable={!busy}
              onDragStart={(e) => e.dataTransfer.setData("text/plain", n.path)}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const path = e.dataTransfer.getData("text/plain");
                if (path)
                  void run(async () => {
                    await api.move(path, n.path);
                    await refresh();
                  });
              }}
              onClick={() => void openNode(n.path)}
            >
              <span
                className="tree-toggle"
                onClick={(e) => {
                  e.stopPropagation();
                  toggle(n.path);
                }}
              >
                {children ? (
                  expanded ? (
                    <ChevronDown size={12} />
                  ) : (
                    <ChevronRight size={12} />
                  )
                ) : (
                  <span className="tree-dot" />
                )}
              </span>
              {n.kind === "folder" ? (
                <Folder size={13} />
              ) : (
                <FileText size={12} />
              )}
              <span className="tree-title">{n.title}</span>
              {n.private ? (
                <LockKeyhole size={10} />
              ) : n.pinned ? (
                <Pin size={10} />
              ) : null}
              <small>{count(n.tokens)}</small>
            </button>
            {expanded && tree(nodes, n.path, depth + 1)}
          </React.Fragment>
        );
      });
  }
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <section className="modal memory" onClick={(e) => e.stopPropagation()}>
        <div className="modal-title">
          <div>
            <h2>Memory</h2>
            <p className="muted">
              What Astro keeps and refers to. Chats write here automatically;
              rule changes wait for your approval.
            </p>
          </div>
          <button onClick={onClose} aria-label="Close">
            <X size={17} />
          </button>
        </div>
        {!!state.proposals.length && (
          <div className="proposals">
            {state.proposals.map((p) => {
              const data = JSON.parse(p.payload);
              return (
                <div className="proposal" key={p.id}>
                  <div>
                    <strong>{data.title ?? p.action}</strong>
                    <small>{data.path}</small>
                    <p style={{ whiteSpace: "pre-wrap" }}>
                      {data.content ?? JSON.stringify(data)}
                    </p>
                    {p.action === "improve" &&
                      (() => {
                        const gap = state.gaps.find((g) => g.id === data.gapId);
                        return gap?.diff ? (
                          <details>
                            <summary>Show the code change</summary>
                            <pre className="diff">
                              {gap.diff.slice(0, 60000)}
                            </pre>
                          </details>
                        ) : null;
                      })()}
                  </div>
                  <div className="proposal-actions">
                    <button
                      disabled={busy}
                      onClick={() =>
                        void run(async () => {
                          await api.decide(p.id, false);
                          await refresh();
                        })
                      }
                    >
                      Dismiss
                    </button>
                    <button
                      className="primary"
                      disabled={busy}
                      onClick={() =>
                        void run(async () => {
                          await api.decide(p.id, true);
                          await refresh();
                        })
                      }
                    >
                      <Check size={12} /> Approve
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
        {state.gaps.some(
          (g) => g.status === "open" || g.status === "working",
        ) && (
          <div className="proposals gaps">
            {state.gaps
              .filter((g) => g.status === "open" || g.status === "working")
              .slice(0, 8)
              .map((g) => (
                <div className="proposal" key={g.id}>
                  <div>
                    <strong>{g.title}</strong>
                    <small>
                      {g.kind.replace("_", " ")} · seen {g.count}× ·{" "}
                      {g.status === "working" ? "being worked on…" : "open gap"}
                    </small>
                  </div>
                  <div className="proposal-actions">
                    <button
                      disabled={busy || g.status === "working"}
                      onClick={() =>
                        void run(async () => {
                          await api.dismissGap(g.id);
                          await refresh();
                        })
                      }
                    >
                      Dismiss
                    </button>
                    <button
                      className="primary"
                      disabled={busy || g.status === "working"}
                      onClick={() =>
                        void run(async () => {
                          await api.improve(g.id);
                          notify(
                            "Working on it in the background. A proposal will appear here.",
                          );
                        })
                      }
                    >
                      <Wrench size={12} /> Improve now
                    </button>
                  </div>
                </div>
              ))}
          </div>
        )}
        <div className="memory-body">
          <div className="memory-tree">
            <label className="rail-search">
              <Search size={13} />
              <input
                placeholder="Search memories"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
            <div className="tree">
              {query
                ? results.map((n) => (
                    <button
                      key={n.id}
                      className="tree-row"
                      onClick={() => void openNode(n.path)}
                    >
                      <FileText size={12} />
                      <span className="tree-title">{n.title}</span>
                      <small>{initials(n.path)}</small>
                    </button>
                  ))
                : tree(state.nodes, "/")}
            </div>
            <button
              className="ghost"
              onClick={() => {
                setSelected("");
                setEditor({
                  path: "/knowledge/new-note",
                  kind: "fact",
                  title: "New memory",
                  content: "",
                  summary: "",
                });
              }}
            >
              <Plus size={14} /> New memory
            </button>
          </div>
          <div className="memory-editor">
            {!editor ? (
              <div className="memory-empty">
                <Network size={22} />
                <p>Pick a memory to read or edit it.</p>
                <small>
                  A pinned rule loads into every request. Other rules are listed
                  by title and loaded when a chat is about them. Everything else
                  is retrieved when it is relevant.
                </small>
              </div>
            ) : (
              <>
                <div className="form-grid">
                  <label>
                    Path
                    <input
                      value={editor.path}
                      disabled={!!selected}
                      onChange={(e) =>
                        setEditor({ ...editor, path: e.target.value })
                      }
                    />
                  </label>
                  <label>
                    Kind
                    <select
                      value={editor.kind}
                      onChange={(e) =>
                        setEditor({ ...editor, kind: e.target.value as any })
                      }
                    >
                      {[
                        "folder",
                        "rule",
                        "skill",
                        "fact",
                        "decision",
                        "plan",
                        "session",
                        "summary",
                        "artifact",
                      ].map((k) => (
                        <option key={k}>{k}</option>
                      ))}
                    </select>
                  </label>
                </div>
                <label>
                  Title
                  <input
                    value={editor.title}
                    onChange={(e) =>
                      setEditor({ ...editor, title: e.target.value })
                    }
                  />
                </label>
                <label>
                  Summary <small>required · 1–5 lines</small>
                  <textarea
                    rows={2}
                    maxLength={1500}
                    value={editor.summary}
                    onChange={(e) =>
                      setEditor({ ...editor, summary: e.target.value })
                    }
                  />
                </label>
                <label className="grow">
                  Content
                  <textarea
                    value={editor.content}
                    onChange={(e) =>
                      setEditor({ ...editor, content: e.target.value })
                    }
                  />
                </label>
                <div className="editor-options">
                  <label className="checkbox">
                    <input
                      type="checkbox"
                      checked={editor.pinned ?? false}
                      onChange={(e) =>
                        setEditor({ ...editor, pinned: e.target.checked })
                      }
                    />
                    <Pin size={12} /> Always load
                  </label>
                  <label className="checkbox">
                    <input
                      type="checkbox"
                      checked={editor.private ?? false}
                      onChange={(e) =>
                        setEditor({ ...editor, private: e.target.checked })
                      }
                    />
                    <LockKeyhole size={12} /> Private
                  </label>
                  <label>
                    Importance
                    <select
                      value={editor.importance ?? 1}
                      onChange={(e) =>
                        setEditor({
                          ...editor,
                          importance: Number(e.target.value),
                        })
                      }
                    >
                      {[1, 2, 3, 4, 5].map((n) => (
                        <option key={n}>{n}</option>
                      ))}
                    </select>
                  </label>
                </div>
                <div className="modal-footer">
                  {selected && (
                    <button
                      disabled={busy}
                      onClick={() =>
                        void run(async () => {
                          await api.archive(editor.path);
                          await refresh();
                          setEditor(null);
                          setSelected("");
                        })
                      }
                    >
                      <Archive size={13} /> Archive
                    </button>
                  )}
                  <span />
                  <button
                    className="primary"
                    disabled={busy || !editor.summary.trim()}
                    onClick={() =>
                      void run(async () => {
                        await api.write(editor);
                        await refresh();
                        notify(
                          editor.path.startsWith("/rules")
                            ? "Rule change proposed — approve it above."
                            : "Memory saved.",
                        );
                      })
                    }
                  >
                    Save memory
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
function ContextDrawer({
  session,
  nodes,
  onClose,
  onOpenMemory,
}: {
  session: Session | undefined;
  nodes: NodeSummary[];
  onClose: () => void;
  onOpenMemory: () => void;
}) {
  const [entry, setEntry] = useState<ContextEntry | null>(null);
  const total = session?.context.reduce((a, n) => a + n.tokens, 0) ?? 0;
  return (
    <aside className="drawer">
      <div className="drawer-head">
        <strong>Context</strong>
        <button aria-label="Close context" onClick={onClose}>
          <X size={16} />
        </button>
      </div>
      <p className="drawer-note">
        What went into the last request. {count(total)} tokens across{" "}
        {session?.context.length ?? 0} memories.
      </p>
      {!session?.context.length && (
        <p className="drawer-empty">
          Send a message and the memories Astro loaded will be listed here.
        </p>
      )}
      {(["full", "summary"] as const).map((mode) => {
        const rows = session?.context.filter((n) => n.mode === mode) ?? [];
        if (!rows.length) return null;
        return (
          <React.Fragment key={mode}>
            <div className="drawer-label">
              {mode === "full" ? "Always loaded" : "Retrieved for this request"}
            </div>
            {rows.map((n) => (
              <button
                key={n.path}
                className="context-row"
                onClick={() => setEntry(entry?.path === n.path ? null : n)}
              >
                <FileText size={13} />
                <span>
                  {initials(n.path)}
                  <small>{n.path}</small>
                </span>
                <small>{count(n.tokens)}</small>
              </button>
            ))}
          </React.Fragment>
        );
      })}
      {entry && (
        <pre className="context-peek">{entry.content || "(empty node)"}</pre>
      )}
      {session?.project && (
        <>
          <div className="drawer-label">Project plan</div>
          <PlanView path={session.project + "/plan"} nodes={nodes} />
        </>
      )}
      <button className="ghost drawer-link" onClick={onOpenMemory}>
        <Network size={14} /> Open memory
      </button>
    </aside>
  );
}
function PlanView({ path, nodes }: { path: string; nodes: NodeSummary[] }) {
  const [milestones, setMilestones] = useState<any[]>([]);
  useEffect(() => {
    api
      .read(path)
      .then((n) => {
        try {
          setMilestones(JSON.parse(n.content).milestones ?? []);
        } catch {
          setMilestones([]);
        }
      })
      .catch(() => setMilestones([]));
  }, [path, nodes]);
  if (!milestones.length)
    return <p className="drawer-empty">No milestones yet.</p>;
  return (
    <div className="plan-view">
      {milestones.map((m, i) => (
        <div className="milestone" key={i}>
          <span className={m.status === "complete" ? "done" : ""}>
            {m.status === "complete" ? <Check size={11} /> : i + 1}
          </span>
          <div>
            {String(m.title ?? "Untitled milestone")}
            <small>
              {typeof m.verify === "string"
                ? m.verify
                : JSON.stringify(m.verify)}
            </small>
          </div>
        </div>
      ))}
    </div>
  );
}
/** One provider card in Settings. Claude is marked as the built-in default. */
const PROVIDER_CARDS = [
  {
    provider: "claude" as Provider,
    credential: "anthropic" as const,
    blurb:
      "Built in · every chat, and the only provider private memory reaches",
    modelField: "anthropicModel" as const,
    models: [
      ["anthropicModel", "Deep research · thinks and decides"],
      ["anthropicQuickModel", "Quick · ordinary turns"],
      ["anthropicWorkerModel", "Worker · bulk sub-tasks, digests, compaction"],
    ] as [keyof Settings, string][],
    urlField: "anthropicBaseUrl" as const,
    priceField: "anthropicPrice" as const,
    prices: [
      ["anthropicPrice", "Deep"],
      ["anthropicQuickPrice", "Quick"],
      ["anthropicWorkerPrice", "Worker"],
    ] as [keyof Settings, string][],
    keyHint: "Enter Anthropic API key",
    note: "Quick (Sonnet) answers ordinary turns on its own. Switching on Deep research hands the turn to the orchestrator (Fable), which does the reasoning and decisions and pushes bulk reading, digests and compaction down to the worker (Opus). All three are Anthropic, so the mesh still runs in full in a chat you have locked.",
  },
  {
    provider: "chatgpt" as Provider,
    credential: "openai" as const,
    blurb: "The other chat · used when you pick it",
    modelField: "openaiModel" as const,
    urlField: "openaiBaseUrl" as const,
    priceField: "openaiPrice" as const,
    keyHint: "Enter OpenAI API key",
    note: "Auto never selects ChatGPT; choose it in the composer. A chat you have locked stays on Claude, and private memory never reaches ChatGPT in any chat.",
  },
  {
    provider: "gemini" as Provider,
    credential: "gemini" as const,
    blurb: "Optional cheap tier · routing & compaction",
    modelField: "geminiModel" as const,
    urlField: "geminiBaseUrl" as const,
    priceField: "geminiPrice" as const,
    keyHint: "Enter Google AI Studio API key",
    note: "With a key saved, easy turns and compaction may use Gemini. Leave it empty to keep everything on Claude.",
  },
  {
    provider: "deepseek" as Provider,
    credential: "deepseek" as const,
    blurb: "Optional · only used when you pick it",
    modelField: "deepseekModel" as const,
    urlField: "deepseekBaseUrl" as const,
    priceField: "deepseekPrice" as const,
    keyHint: "Enter DeepSeek API key",
    note: "Auto never selects DeepSeek, so you can leave it unconfigured.",
  },
];
type SettingsTab =
  "providers" | "models" | "terminal" | "loop" | "improve" | "appearance";
const SETTINGS_TABS: [SettingsTab, string][] = [
  ["providers", "Providers"],
  ["models", "Models & budgets"],
  ["terminal", "Terminal & web"],
  ["loop", "Loop & research"],
  ["improve", "Self-improvement"],
  ["appearance", "Appearance"],
];
function SettingsView({
  data,
  busy,
  run,
  refresh,
  notify,
  theme,
  setTheme,
}: {
  data: Awaited<ReturnType<typeof api.settings>> | null;
  busy: boolean;
  run: (f: () => Promise<unknown>) => Promise<void>;
  refresh: () => Promise<void>;
  notify: (s: string) => void;
  theme: Theme;
  setTheme: (t: Theme) => void;
}) {
  const [values, setValues] = useState<Settings | null>(null),
    [keys, setKeys] = useState<Record<string, string>>({}),
    [status, setStatus] = useState(""),
    [tab, setTab] = useState<SettingsTab>(() => {
      try {
        const saved = localStorage.getItem("asgard.settingsTab");
        return SETTINGS_TABS.some(([id]) => id === saved)
          ? (saved as SettingsTab)
          : "providers";
      } catch {
        return "providers";
      }
    });
  useEffect(() => {
    if (data) setValues(data.values);
  }, [data]);
  useEffect(() => {
    try {
      localStorage.setItem("asgard.settingsTab", tab);
    } catch {
      /* per-viewer convenience only */
    }
  }, [tab]);
  if (!values || !data) return <div className="page">Loading settings…</div>;
  // Which council seats are actually usable right now, mirroring the engine's
  // deny-first rule: a key must be saved and a model must resolve.
  const roleModel = (r: Role) =>
    r.model.trim() ||
    (r.provider === "claude"
      ? values.anthropicWorkerModel
      : r.provider === "chatgpt"
        ? values.openaiModel
        : r.provider === "gemini"
          ? values.geminiModel
          : r.provider === "pool"
            ? "pool"
            : values.deepseekModel);
  // The pool has no key of its own: it is usable when any pooled provider is.
  const hasKey = (p: Provider) =>
    p === "pool"
      ? data.pool.some(
          (row) => row.state === "ready" || row.state === "resting",
        )
      : data.keys[CREDENTIAL[p]];
  const seated = values.roles.filter(
    (r) => r.council && hasKey(r.provider) && roleModel(r).trim(),
  );
  const vendors = [...new Set(seated.map((r) => r.provider))];
  const field = (name: keyof Settings, label: string, type = "text") => (
    <label key={name}>
      {label}
      <input
        type={type}
        value={String(values[name])}
        onChange={(e) =>
          setValues({
            ...values,
            [name]: type === "number" ? Number(e.target.value) : e.target.value,
          })
        }
      />
    </label>
  );
  return (
    <div className="page">
      <div className="page-inner">
        <h1>Settings</h1>
        <p className="page-intro">
          Claude is wired in as Astro’s reasoning layer. Add its key to begin,
          and connect the others whenever you want them. Keys are encrypted by
          your operating system and never returned to this screen.
        </p>
        <div className="settings-status">
          <ShieldCheck size={15} />
          {data.secureStorage
            ? "OS secure storage is available."
            : "OS secure storage is unavailable. Saving keys is disabled."}{" "}
          · Asgard build {__APP_VERSION__}
        </div>
        <nav className="settings-tabs" aria-label="Settings sections">
          {SETTINGS_TABS.map(([id, label]) => (
            <button
              key={id}
              type="button"
              className={tab === id ? "on" : ""}
              onClick={() => setTab(id)}
            >
              {label}
            </button>
          ))}
        </nav>
        {tab === "providers" &&
          PROVIDER_CARDS.map((card) => (
            <section className="card" key={card.provider}>
              <div className="card-heading">
                <h3>
                  {PROVIDER_LABEL[card.provider]}
                  {card.provider === "claude" && (
                    <em className="builtin">built in</em>
                  )}
                </h3>
                <span className="connection">
                  {data.keys[card.credential] ? "Key saved" : "Not connected"}
                </span>
              </div>
              <p className="muted">{card.blurb}</p>
              <label>
                API key
                <input
                  type="password"
                  autoComplete="off"
                  value={keys[card.credential] ?? ""}
                  placeholder={
                    data.keys[card.credential]
                      ? "Saved securely · leave blank to keep"
                      : card.keyHint
                  }
                  onChange={(e) =>
                    setKeys({ ...keys, [card.credential]: e.target.value })
                  }
                />
              </label>
              <div className="form-grid">
                {(card.models ?? [[card.modelField, "Model ID"]]).map(
                  ([name, label]) => field(name as keyof Settings, label),
                )}
                {field(card.urlField, "API base URL")}
              </div>
              <p className="muted small">{card.note}</p>
              <button
                disabled={
                  busy ||
                  !data.keys[card.credential] ||
                  !String(data.values[card.modelField]).trim()
                }
                onClick={() =>
                  void run(async () => {
                    const r = await api.testProvider(card.provider);
                    notify(r.text + " Cached tokens: " + r.cachedTokens);
                  })
                }
              >
                Test saved connection
              </button>
            </section>
          ))}
        {tab === "providers" && (
          <section className="card">
            <div className="card-heading">
              <h3>{PROVIDER_LABEL.pool}</h3>
              <span className="connection">
                {data.pool.filter((p) => p.state === "ready").length} of{" "}
                {data.pool.length} ready
              </span>
            </div>
            <p className="muted">
              Several providers' free tiers behind one name · used when you pick
              it, or when a role is set to it
            </p>
            <p className="muted small">
              One key per provider, from your own account. A turn is served by
              the strongest pooled model with capacity and moves to the next
              when one is rate limited. It is never answered by a model under
              the floor for its tier: when nothing that strong is free, the turn
              says so. Private memory never reaches the pool. Free line-ups
              change often, so a model that has gone rests for an hour and the
              next one serves.
            </p>
            {data.pool.map((row) => (
              <div className="pool-row" key={row.id}>
                <div className="card-heading">
                  <h4>{row.name}</h4>
                  <span className="connection">
                    {
                      {
                        ready: "Ready",
                        resting: "Resting after a rate limit",
                        rejected: "Key refused",
                        "no-key": "No key",
                        off: "Off",
                      }[row.state]
                    }
                  </span>
                </div>
                {row.slot && row.slot !== "gemini" && (
                  <label>
                    API key
                    <input
                      type="password"
                      autoComplete="off"
                      value={keys[row.slot] ?? ""}
                      placeholder={
                        data.keys[row.slot]
                          ? "Saved securely · leave blank to keep"
                          : "Get one at " + row.keyPage
                      }
                      onChange={(e) =>
                        setKeys({ ...keys, [row.slot!]: e.target.value })
                      }
                    />
                  </label>
                )}
                <p className="muted small">
                  {row.reason ? row.reason + " " : ""}
                  {row.note} Models:{" "}
                  {row.models.map((m) => `${m.model} (${m.score})`).join(", ")}
                </p>
              </div>
            ))}
            <div className="form-grid">
              {(["deep", "quick", "worker"] as const).map((t) => (
                <label key={t}>
                  Lowest score for {t} turns
                  <input
                    type="number"
                    min="0"
                    max="100"
                    value={values.poolFloor[t]}
                    onChange={(e) =>
                      setValues({
                        ...values,
                        poolFloor: {
                          ...values.poolFloor,
                          [t]: Number(e.target.value),
                        },
                      })
                    }
                  />
                </label>
              ))}
            </div>
            <label className="checkbox">
              <input
                type="checkbox"
                checked={values.poolAnonymous}
                onChange={(e) =>
                  setValues({ ...values, poolAnonymous: e.target.checked })
                }
              />
              Use the keyless gateway too (requests go to a provider you have no
              account with)
            </label>
            <button
              disabled={busy || !hasKey("pool")}
              onClick={() =>
                void run(async () => {
                  const r = await api.testProvider("pool");
                  notify(r.text);
                })
              }
            >
              Test the pool
            </button>
          </section>
        )}
        {tab === "models" && (
          <section className="card">
            <h3>Reasoning & budgets</h3>
            <p className="muted">
              Thinking is drawn from the same budget as the answer, so keep the
              output ceiling generous. Lower effort means faster, cheaper
              replies. Set delegated sub-tasks to 0 to turn the mesh off and let
              the orchestrator do everything itself.
            </p>
            <div className="form-grid">
              <label>
                Reasoning effort
                <select
                  value={values.effort}
                  onChange={(e) =>
                    setValues({ ...values, effort: e.target.value as any })
                  }
                >
                  {(["low", "medium", "high", "max"] as const).map((e) => (
                    <option key={e} value={e}>
                      {e}
                    </option>
                  ))}
                </select>
              </label>
              {field("hardMaxTokens", "Claude max output tokens", "number")}
              {field(
                "delegationLimit",
                "Delegated sub-tasks per deep turn",
                "number",
              )}
              {field("easyMaxTokens", "Cheap-tier max output tokens", "number")}
              {field("compactionThreshold", "Compact chat at tokens", "number")}
              {field("toolOutputTokens", "Tool output token limit", "number")}
              {field("retrievalLimit", "Retrieved memories per turn", "number")}
            </div>
            <label className="checkbox">
              <input
                type="checkbox"
                checked={values.thinking}
                onChange={(e) =>
                  setValues({ ...values, thinking: e.target.checked })
                }
              />{" "}
              Show the thought process (adaptive thinking, summarised). Current
              Claude models think whether or not this is on — turning it off
              hides the reasoning without making the answer any faster. Lower
              the effort above to actually speed a turn up.
            </label>
          </section>
        )}
        {tab === "appearance" && (
          <section className="card">
            <h3>Appearance</h3>
            <p className="muted">
              Light is the default. System follows your operating system.
            </p>
            <div className="theme-picker">
              {(["light", "system", "dark"] as const).map((option) => (
                <button
                  key={option}
                  className={theme === option ? "on" : ""}
                  onClick={() => setTheme(option)}
                >
                  {option === "light" ? (
                    <Sun size={14} />
                  ) : option === "dark" ? (
                    <Moon size={14} />
                  ) : (
                    <Monitor size={14} />
                  )}
                  {option}
                </button>
              ))}
            </div>
          </section>
        )}
        {tab === "appearance" && (
          <section className="card">
            <h3>Notifications</h3>
            <p className="muted">
              A line on this Mac, and on your phone if you set that up below.
            </p>
            <label className="checkbox">
              <input
                type="checkbox"
                checked={values.notifyDesktop}
                onChange={(e) =>
                  setValues({ ...values, notifyDesktop: e.target.checked })
                }
              />{" "}
              Show notifications on this Mac
            </label>
            <label className="checkbox">
              <input
                type="checkbox"
                checked={values.notifyPhone}
                onChange={(e) =>
                  setValues({ ...values, notifyPhone: e.target.checked })
                }
              />{" "}
              Also send them to my phone and other devices
            </label>
            <p className="muted small">
              This uses ntfy. Install the ntfy app (iPhone, Android or its web
              page) and subscribe to the topic below. The line then leaves this
              machine: it goes to the server named here and to whoever knows the
              topic, so the topic is a long random one, not a name. A chat that
              used private memory sends a fixed line instead of its own text,
              and a prompt is announced by its kind, never by the command in it.
            </p>
            <div className="form-grid">
              <label>
                Topic
                <input
                  value={values.notifyTopic}
                  spellCheck={false}
                  placeholder="Press Generate"
                  onChange={(e) =>
                    setValues({ ...values, notifyTopic: e.target.value.trim() })
                  }
                />
              </label>
              <label>
                Server
                <input
                  value={values.notifyServer}
                  spellCheck={false}
                  onChange={(e) =>
                    setValues({
                      ...values,
                      notifyServer: e.target.value.trim(),
                    })
                  }
                />
              </label>
            </div>
            <button
              onClick={() =>
                setValues({
                  ...values,
                  notifyTopic:
                    "asgard-" +
                    Array.from(
                      crypto.getRandomValues(new Uint8Array(24)),
                      (b) => "abcdefghijklmnopqrstuvwxyz0123456789"[b % 36],
                    ).join(""),
                })
              }
            >
              Generate a topic
            </button>
            <p className="muted">Notify me when, and only if I am away:</p>
            {(
              [
                ["notifyDone", "A reply is finished"],
                ["notifyApproval", "A prompt is waiting for my answer"],
                ["notifyBest", "A scored attempt sets a new best"],
                ["notifyAway", "Only when the window is not in front"],
              ] as const
            ).map(([key, label]) => (
              <label className="checkbox" key={key}>
                <input
                  type="checkbox"
                  checked={values[key]}
                  onChange={(e) =>
                    setValues({ ...values, [key]: e.target.checked })
                  }
                />{" "}
                {label}
              </label>
            ))}
            <button
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  const r = await api.testNotify();
                  notify(`This Mac: ${r.desktop}. Phone: ${r.phone}.`);
                })
              }
            >
              Send a test with the saved settings
            </button>
          </section>
        )}
        {tab === "terminal" && (
          <section className="card">
            <h3>Terminal & web</h3>
            <p className="muted">
              Commands run on this machine by default, in your home folder (or
              the working directory below), inside a sandbox that keeps keys,
              browser data, messages and shell startup files out of reach. Each
              command asks first, showing what will run, where, and what it is
              for; answer &ldquo;run and don&rsquo;t ask again&rdquo; and the
              rest of that conversation runs without asking. Commands on the
              allowlist never ask. Web pages are digested by a worker before the
              orchestrator sees them; on a turn holding private memory a fetch
              or search asks you first, with the address shown, and a chat
              locked to Claude never sends one. Once a turn has read a page, any
              command it then wants to run always asks — that pairing is how a
              web page ends up running code.
            </p>
            <div className="form-grid">
              {field("spendPerTurn", "Ask above $ per turn", "number")}
              {field("spendPerDay", "Ask above $ per day", "number")}
            </div>
            <p className="muted small">
              Estimated from the prices above, so only as accurate as those.
              Zero on either removes that ceiling. Asking again at each further
              tranche, so a long turn cannot drift past what you agreed to.
            </p>
            <label className="checkbox">
              <input
                type="checkbox"
                checked={values.execution}
                onChange={(e) =>
                  setValues({ ...values, execution: e.target.checked })
                }
              />{" "}
              Sandboxed command execution
            </label>
            <div className="form-grid">
              <label>
                Where commands run
                <select
                  value={values.executionScope}
                  onChange={(e) =>
                    setValues({
                      ...values,
                      executionScope: e.target.value as
                        "isolated" | "home" | "full",
                    })
                  }
                >
                  <option value="home">
                    Your files (home folder or the directory below)
                  </option>
                  <option value="full">
                    Full disk (macOS permissions apply)
                  </option>
                  <option value="isolated">Isolated throwaway directory</option>
                </select>
              </label>
            </div>
            <label className="field">
              <span>Working directory — blank means your home folder</span>
              <input
                type="text"
                spellCheck={false}
                placeholder="e.g. /Users/you/Documents/project"
                value={values.workspaceDir}
                onChange={(e) =>
                  setValues({ ...values, workspaceDir: e.target.value })
                }
              />
            </label>
            <p className="muted small">
              Home scope reads and writes your home folder. Full disk scope
              reaches other paths allowed by macOS. Isolated scope uses a
              throwaway folder with no access to your files and no network.
              Credentials, browser data, Mail, Messages and shell startup
              persistence files stay blocked. Commands that touch your files
              still ask for approval, including during auto-loop; interactive
              prompts need your own terminal.
            </p>
            <label className="field">
              <span>
                Skill graph folder — blank means
                ~/Documents/claude_projects/repo-skill-graph
              </span>
              <input
                type="text"
                spellCheck={false}
                placeholder="/Users/you/Documents/claude_projects/repo-skill-graph"
                value={values.skillGraphDir}
                onChange={(e) =>
                  setValues({ ...values, skillGraphDir: e.target.value })
                }
              />
            </label>
            <p className="muted small">
              Your local graph of vetted repositories and design-reference
              sites. When the folder and its .venv exist, Astro gets a
              skill_graph tool (querying runs freely; adding a repository or
              site, or marking one recommendable, asks you first) and the rail
              gets a button that opens the map.
            </p>
            <label className="checkbox">
              <input
                type="checkbox"
                checked={values.commandNetwork}
                onChange={(e) =>
                  setValues({ ...values, commandNetwork: e.target.checked })
                }
              />{" "}
              Commands may use the network (home scope only)
            </label>
            <label className="field">
              <span>
                Command search path — blank uses your login shell&rsquo;s
              </span>
              <input
                type="text"
                spellCheck={false}
                placeholder="/opt/homebrew/bin:/Users/you/.local/bin"
                value={values.commandPath}
                onChange={(e) =>
                  setValues({ ...values, commandPath: e.target.value })
                }
              />
            </label>
            <p className="muted small">
              Blank reads PATH from your login shell once per app run, so conda,
              nvm, cargo and the rest are found the way they are in a terminal.
              Commands cannot read from the keyboard, so an interactive login
              has to be done in a real terminal; a session it leaves behind is
              then used here.
            </p>
            <label className="field">
              <span>
                Run before trust is given — one command prefix per line
              </span>
              <textarea
                rows={4}
                spellCheck={false}
                placeholder={"git status\nls\nnpm test"}
                value={values.allowedCommands.join("\n")}
                onChange={(e) =>
                  setValues({
                    ...values,
                    allowedCommands: e.target.value
                      .split("\n")
                      .map((line) => line.trim())
                      .filter(Boolean)
                      .slice(0, 60),
                  })
                }
              />
            </label>
            <p className="muted small">
              Matched against the whole command on a word boundary, so{" "}
              <code>ls</code> does not allow <code>lsof</code>. Any command
              containing a pipe, a semicolon, a backtick or a redirect is never
              treated as allowlisted, however it starts — a chained command is a
              new command.
            </p>
            <label className="checkbox">
              <input
                type="checkbox"
                checked={values.webAccess}
                onChange={(e) =>
                  setValues({ ...values, webAccess: e.target.checked })
                }
              />{" "}
              Read public web pages
            </label>
            <div className="form-grid">
              <label>
                Page fetching
                <select
                  value={values.pageFetcher}
                  onChange={(e) =>
                    setValues({
                      ...values,
                      pageFetcher: e.target.value as "direct" | "browserbase",
                    })
                  }
                >
                  <option value="direct">Direct from this machine</option>
                  <option value="browserbase">
                    Browserbase (proxy network, browser when needed)
                  </option>
                </select>
              </label>
              {field("browserbaseProject", "Browserbase project id (optional)")}
            </div>
            <label className="field">
              <span>
                Browserbase API key{" "}
                {data.keys.browserbase ? "— saved" : "— not set"}
              </span>
              <input
                type="password"
                autoComplete="off"
                placeholder={
                  data.keys.browserbase
                    ? "Saved. Type to replace."
                    : "bb_live_… — from browserbase.com settings"
                }
                value={keys.browserbase ?? ""}
                onChange={(e) =>
                  setKeys({ ...keys, browserbase: e.target.value })
                }
              />
            </label>
            <p className="muted small">
              With Browserbase, every page the model reads goes through
              Browserbase&rsquo;s servers: first its Fetch API, which returns
              the page as markdown through a proxy network, then a real browser
              session when a site blocks the fetch or renders nothing without
              JavaScript. Sessions are released as soon as the page is read. The
              same rule as search applies: a turn holding private memory does
              not fetch at all.
            </p>
            <label className="field">
              <span>
                Brave Search API key {data.keys.brave ? "— saved" : "— not set"}
              </span>
              <input
                type="password"
                autoComplete="off"
                placeholder={
                  data.keys.brave
                    ? "Saved. Type to replace."
                    : "BSA… — enables web_search"
                }
                value={keys.brave ?? ""}
                onChange={(e) => setKeys({ ...keys, brave: e.target.value })}
              />
            </label>
            <p className="muted small">
              Without this, pages can be fetched but not found — the
              orchestrator has to already know the address. There is no keyless
              alternative: every general search engine answers an unattended
              request with a CAPTCHA or a block. Brave&rsquo;s free tier is
              2,000 queries a month at <code>brave.com/search/api</code>.
              Queries are sent to Brave, so a turn holding private memory will
              not search at all.
            </p>
          </section>
        )}
        {tab === "loop" && (
          <>
            <section className="card">
              <h3>Turn limits</h3>
              <p className="muted">
                Ordinary turns run on the quick tier and hand off to the deep
                tier when the task needs it. These cap how far one turn can go.
              </p>
              <div className="form-grid">
                {field("toolRounds", "Tool rounds per turn", "number")}
                {field(
                  "turnBudget",
                  "Spend ceiling per turn ($, 0 = none)",
                  "number",
                )}
              </div>
            </section>
            <section className="card">
              <h3>Skills</h3>
              <p className="muted">
                Procedures you write as Markdown files with front matter (name,
                description) in the skills folder of Asgard’s data directory, or
                as nodes under /skills in memory. The model sees one line per
                skill on every turn and opens the full text only when a task
                calls for it.
              </p>
              <button
                type="button"
                onClick={() =>
                  void api
                    .reloadSkills()
                    .then((paths) =>
                      setStatus(
                        paths.length
                          ? `Imported ${paths.length} skill${paths.length === 1 ? "" : "s"}.`
                          : "Skills are up to date.",
                      ),
                    )
                }
              >
                Reload skills from folder
              </button>
              {status && <p className="page-intro">{status}</p>}
            </section>
          </>
        )}
        {tab === "improve" && (
          <section className="card">
            <h3>Self-improvement</h3>
            <p className="muted">
              Asgard keeps a ledger of what it could not do: files it had to
              skip, requests it could not satisfy, replies you flag. A coding
              agent works each gap in an isolated copy of Asgard’s own code, the
              test suite checks the result, and the change appears as a proposal
              for you to approve. Nothing changes until you say so unless you
              choose “apply when tests pass”.
            </p>
            <div className="form-grid">
              <label>
                Mode
                <select
                  value={values.selfImprove}
                  onChange={(e) =>
                    setValues({ ...values, selfImprove: e.target.value as any })
                  }
                >
                  <option value="off">off — only log gaps</option>
                  <option value="propose">propose — ask before applying</option>
                  <option value="auto">auto — apply when tests pass</option>
                </select>
              </label>
              {field("improveRunsPerDay", "Improvement runs per day", "number")}
              {field(
                "docGardenDays",
                "Days between doc-gardening scans (0 is off)",
                "number",
              )}
              {field(
                "repoPath",
                "Asgard source folder (blank = the folder this build was made from)",
              )}
            </div>
            <label className="checkbox">
              <input
                type="checkbox"
                checked={values.docGardenPr}
                onChange={(e) =>
                  setValues({ ...values, docGardenPr: e.target.checked })
                }
              />{" "}
              Open a GitHub pull request for each doc-gardening change. Asgard
              asks before every push, and pushes the docs change only.
            </label>
          </section>
        )}
        {tab === "loop" && (
          <section className="card">
            <h3>Subagents</h3>
            <p className="muted">
              Named roles the orchestrator can delegate to on a deep research
              turn. Each runs in a fresh context holding only the task it was
              given; a role marked for the council also takes part in a
              brainstorm. A role is offered only when its provider has a key. A
              chat you have locked drops every role that is not Claude;
              otherwise every role takes part, and a non-Claude role is simply
              refused private memory and told a reply was withheld. On ordinary
              turns — no Deep research, no Meshing — Claude can still consult
              one model per other vendor for an independent view before it
              commits, and must say where that view agreed and where it did not.
              It decides when a question is worth it, so simple questions cost
              nothing extra.
            </p>
            <div
              className={"council-summary" + (vendors.length > 1 ? " ok" : "")}
            >
              {seated.length < 2 ? (
                <>
                  <TriangleAlert size={14} />
                  Not enough council seats are configured, so a council would
                  seat the orchestrator against {seated[0]?.name ?? "itself"}.
                  Add a key for another provider to get an independent view.
                </>
              ) : (
                <>
                  {vendors.length > 1 ? (
                    <Check size={14} />
                  ) : (
                    <TriangleAlert size={14} />
                  )}
                  Council seats:{" "}
                  {seated
                    .slice(0, values.councilSeats)
                    .map((r) => `${r.name} (${PROVIDER_LABEL[r.provider]})`)
                    .join(" + ")}
                  {vendors.length > 1
                    ? ` — ${vendors.length} vendors`
                    : " — one vendor only; agreement here is one model agreeing with itself"}
                </>
              )}
            </div>
            {values.roles.map((role, i) => (
              <div className="role-card" key={i}>
                <div className="role-head">
                  <input
                    className="role-name"
                    value={role.name}
                    onChange={(e) =>
                      setValues({
                        ...values,
                        roles: values.roles.map((r, j) =>
                          j === i ? { ...r, name: e.target.value } : r,
                        ),
                      })
                    }
                  />
                  <code>{role.id}</code>
                  <label className="checkbox">
                    <input
                      type="checkbox"
                      checked={role.council}
                      onChange={(e) =>
                        setValues({
                          ...values,
                          roles: values.roles.map((r, j) =>
                            j === i ? { ...r, council: e.target.checked } : r,
                          ),
                        })
                      }
                    />
                    Council
                  </label>
                  <button
                    aria-label={"Remove " + role.name}
                    title="Remove role"
                    onClick={() =>
                      setValues({
                        ...values,
                        roles: values.roles.filter((_, j) => j !== i),
                      })
                    }
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
                <div className="form-grid">
                  {(
                    [
                      ["provider", "Provider", PROVIDERS],
                      ["effort", "Effort", ["low", "medium", "high", "max"]],
                      ["context", "Context", ["isolated", "brief"]],
                      ["tools", "Tools", ["none", "read", "research"]],
                    ] as const
                  ).map(([field, label, options]) => (
                    <label key={field}>
                      {label}
                      <select
                        value={role[field]}
                        onChange={(e) =>
                          setValues({
                            ...values,
                            roles: values.roles.map((r, j) =>
                              j === i ? { ...r, [field]: e.target.value } : r,
                            ),
                          })
                        }
                      >
                        {options.map((o) => (
                          <option key={o} value={o}>
                            {field === "provider"
                              ? PROVIDER_LABEL[o as Provider]
                              : o}
                          </option>
                        ))}
                      </select>
                    </label>
                  ))}
                  <label>
                    Model <small>blank = provider default</small>
                    <input
                      value={role.model}
                      placeholder={
                        role.provider === "claude"
                          ? values.anthropicWorkerModel
                          : "provider default"
                      }
                      onChange={(e) =>
                        setValues({
                          ...values,
                          roles: values.roles.map((r, j) =>
                            j === i ? { ...r, model: e.target.value } : r,
                          ),
                        })
                      }
                    />
                  </label>
                  <label>
                    Max output tokens
                    <input
                      type="number"
                      value={role.maxTokens}
                      onChange={(e) =>
                        setValues({
                          ...values,
                          roles: values.roles.map((r, j) =>
                            j === i
                              ? { ...r, maxTokens: Number(e.target.value) }
                              : r,
                          ),
                        })
                      }
                    />
                  </label>
                </div>
                <label>
                  Purpose{" "}
                  <small>the orchestrator reads this when choosing</small>
                  <textarea
                    rows={2}
                    value={role.purpose}
                    onChange={(e) =>
                      setValues({
                        ...values,
                        roles: values.roles.map((r, j) =>
                          j === i ? { ...r, purpose: e.target.value } : r,
                        ),
                      })
                    }
                  />
                </label>
              </div>
            ))}
            <div className="form-grid">
              {field("councilSeats", "Council seats", "number")}
              {field("councilRounds", "Council exchange rounds", "number")}
            </div>
            <button
              className="ghost"
              disabled={values.roles.length >= 8}
              onClick={() =>
                setValues({
                  ...values,
                  roles: [
                    ...values.roles,
                    {
                      id: "role-" + (values.roles.length + 1),
                      name: "New role",
                      purpose:
                        "Describe when the orchestrator should use this.",
                      provider: "claude",
                      model: "",
                      effort: "medium",
                      context: "isolated",
                      tools: "none",
                      maxTokens: 4096,
                      council: false,
                    },
                  ],
                })
              }
            >
              <Plus size={14} /> Add role
            </button>
          </section>
        )}
        {tab === "models" && (
          <section className="card">
            <h3>Cost estimates</h3>
            <p className="muted">
              USD per million tokens. Claude ships with its published rates;
              enter your own for the rest. Zero means unconfigured, not free.
            </p>
            {PROVIDER_CARDS.flatMap((card) =>
              (
                card.prices ?? [
                  [card.priceField, PROVIDER_LABEL[card.provider]],
                ]
              ).map(([key, label]) => (
                <div key={key}>
                  <h4>
                    {card.prices
                      ? PROVIDER_LABEL[card.provider] + " · " + label
                      : label}
                  </h4>
                  <div className="form-grid four">
                    {(["input", "cached", "cacheWrite", "output"] as const).map(
                      (name) => (
                        <label key={name}>
                          {
                            {
                              input: "Input",
                              cached: "Cache read",
                              cacheWrite: "Cache write",
                              output: "Output",
                            }[name]
                          }
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            value={(values[key as keyof Settings] as any)[name]}
                            onChange={(e) =>
                              setValues({
                                ...values,
                                [key]: {
                                  ...(values[key as keyof Settings] as any),
                                  [name]: Number(e.target.value),
                                },
                              })
                            }
                          />
                        </label>
                      ),
                    )}
                  </div>
                </div>
              )),
            )}
          </section>
        )}
        <div className="save-settings">
          <p className="muted small">
            Requests go to the configured endpoints. Verify custom URLs before
            saving.
          </p>
          <button
            className="primary"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                // Every slot the user typed into, pooled providers included;
                // a blank field keeps whatever is already saved.
                await api.saveSettings(
                  values,
                  Object.fromEntries(Object.entries(keys).filter(([, v]) => v)),
                );
                setKeys({});
                await refresh();
                notify("Settings saved. Credentials stay encrypted here.");
              })
            }
          >
            Save settings <Check size={15} />
          </button>
        </div>
      </div>
    </div>
  );
}
function DashboardView({
  data,
  config,
}: {
  data: Dashboard | null;
  config: Awaited<ReturnType<typeof api.settings>> | null;
}) {
  const providers = useMemo(() => {
    const seen = new Set<string>(PROVIDERS);
    for (const r of data?.routes ?? []) seen.add(r.provider);
    return [...seen];
  }, [data]);
  if (!data) return <div className="page">Loading usage…</div>;
  const total = data.routes.reduce((s, r) => s + r.count, 0);
  return (
    <div className="page">
      <div className="page-inner">
        <h1>Usage</h1>
        <p className="page-intro">
          Every model call Astro made, counted locally. Nothing is reported
          anywhere.
        </p>
        {config &&
          Object.values(config.values.anthropicPrice).every((v) => v === 0) && (
            <div className="banner">
              <TriangleAlert size={15} /> Configure provider prices in Settings
              for meaningful cost estimates.
            </div>
          )}
        <div className="metrics">
          {[
            ["Estimated spend", money(data.cost), data.calls + " model calls"],
            [
              "Cache hit rate",
              (data.cacheRate * 100).toFixed(1) + "%",
              count(data.cached) + " cached input tokens",
            ],
            [
              "Escalation rate",
              (data.escalationRate * 100).toFixed(1) + "%",
              "Answers needing escalation",
            ],
            [
              "Average latency",
              (data.latency / 1000).toFixed(1) + "s",
              "Across all calls",
            ],
          ].map(([label, value, sub]) => (
            <div className="metric" key={label}>
              <span>{label}</span>
              <strong>{value}</strong>
              <small>{sub}</small>
            </div>
          ))}
        </div>
        <section className="card">
          <h3>Daily cost</h3>
          <div className="bar-chart">
            {data.days.length ? (
              data.days
                .slice()
                .reverse()
                .map((day) => (
                  <div
                    className="bar-column"
                    key={day.day}
                    title={day.day + " · " + money(day.cost)}
                  >
                    <small>{money(day.cost)}</small>
                    <div
                      style={{
                        height: Math.max(
                          3,
                          (day.cost /
                            Math.max(
                              0.000001,
                              ...data.days.map((d) => d.cost),
                            )) *
                            130,
                        ),
                      }}
                    />
                    <span>{day.day.slice(5)}</span>
                  </div>
                ))
            ) : (
              <p className="muted">Your first call starts the story.</p>
            )}
          </div>
        </section>
        <section className="card">
          <h3>Model distribution</h3>
          {providers.map((p) => {
            const n = data.routes.find((r) => r.provider === p)?.count ?? 0;
            return (
              <div className="route-stat" key={p}>
                <div>
                  <span>{providerLabel(p)}</span>
                  <strong>{total ? ((n / total) * 100).toFixed(0) : 0}%</strong>
                </div>
                <div className="route-track">
                  <span
                    style={{ width: (total ? (n / total) * 100 : 0) + "%" }}
                  />
                </div>
                <small>{n} calls</small>
              </div>
            );
          })}
        </section>
        <section className="card">
          <h3>Recent calls</h3>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  {[
                    "Time",
                    "Model / purpose",
                    "Input",
                    "Cached",
                    "Output",
                    "Cost",
                    "Latency",
                    "Verification",
                  ].map((s) => (
                    <th key={s}>{s}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.recent.map((r, i) => (
                  <tr key={r.id ?? i}>
                    <td>{new Date(r.timestamp!).toLocaleTimeString()}</td>
                    <td>
                      {r.model}
                      <small>{r.tier}</small>
                    </td>
                    <td>{count(r.input_tokens)}</td>
                    <td>{count(r.cached_tokens)}</td>
                    <td>{count(r.output_tokens)}</td>
                    <td>{money(r.cost)}</td>
                    <td>{(r.latency / 1000).toFixed(1)}s</td>
                    <td>{r.verification}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!data.calls && (
              <p className="muted">
                No calls yet. Add your Claude key in Settings and send a
                message.
              </p>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
