import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { Store } from "./store";

/**
 * Skills: procedures the user writes once and the model follows when a task
 * calls for one. Each is a Markdown file with YAML front matter; the front
 * matter (name, description) is what the model sees on every turn, as a
 * short index in the stable part of the system prompt, and the body is read
 * on demand with tree_read. That is progressive disclosure: an index costs a
 * line per skill, the full text costs tokens only when it is used.
 *
 * Skills live in the memory tree under /skills as nodes of kind "skill", so
 * the usual tools, privacy flags and approval flow apply: the model may
 * propose a new skill, and it takes effect only when the user approves, like
 * a rule. Files in the data directory's skills/ folder (either name.md or
 * name/SKILL.md) are imported at launch and whenever the user reloads.
 */
export const SKILLS_ROOT = "/skills";

export interface SkillFile {
  name: string;
  description: string;
  body: string;
}

/** Parse `---` front matter. Only `name` and `description` are read. */
export function parseSkill(text: string, fallbackName: string): SkillFile {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  const meta: Record<string, string> = {};
  let body = text;
  if (m) {
    body = m[2];
    for (const line of m[1].split(/\r?\n/)) {
      const kv = line.match(/^([A-Za-z_][\w-]*):\s*(.*)$/);
      if (kv)
        meta[kv[1].toLowerCase()] = kv[2].trim().replace(/^["']|["']$/g, "");
    }
  }
  return {
    name: (meta.name || fallbackName).trim().slice(0, 120),
    description: (
      meta.description ||
      // The first line that says something: a front-matter fence left open
      // is not a description.
      body
        .split(/\r?\n/)
        .map((l) => l.trim())
        .find((l) => l && !/^-{3,}$/.test(l)) ||
      ""
    ).slice(0, 400),
    body: body.trim(),
  };
}

export const skillSlug = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "skill";

const EXAMPLE = `---
name: Weekly review
description: How to run my weekly review of open projects and decisions.
---
1. List every node under /projects changed in the last 7 days (tree_search with the date).
2. For each project, read its latest decision and note anything blocked.
3. Draft the review as: Done / Blocked / Next, one line each, no more than 12 lines total.
4. Ask before writing anything to memory.
`;

/**
 * Import every skill file under `dir` into the tree. Returns the paths
 * written. Unchanged skills are left alone, so re-importing is cheap and
 * never touches the user's edits to nodes that no longer have a file.
 */
export function importSkills(store: Store, dir: string): string[] {
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, "README.md"),
      "Put skills here as name.md or name/SKILL.md, each starting with YAML front matter (name, description). They are imported when Asgard starts.\n",
    );
    writeFileSync(join(dir, "weekly-review.md.example"), EXAMPLE);
  }
  store.ensureFolder(SKILLS_ROOT, "Skills");
  const files: { file: string; fallback: string }[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    // `lstat`, so a link is seen as a link. A symbolic link in the skills
    // folder could point anywhere the user can read, and its target would be
    // imported into memory and indexed in every prompt; only real files and
    // real folders inside the folder are skills.
    const real = (p: string) => {
      try {
        const st = lstatSync(p);
        return st.isSymbolicLink() ? null : st;
      } catch {
        return null;
      }
    };
    const st = real(full);
    if (!st) continue;
    if (st.isFile() && /\.md$/i.test(entry) && !/^readme\.md$/i.test(entry))
      files.push({ file: full, fallback: entry.replace(/\.md$/i, "") });
    else if (st.isDirectory() && real(join(full, "SKILL.md"))?.isFile())
      files.push({ file: join(full, "SKILL.md"), fallback: entry });
  }
  const written: string[] = [];
  for (const { file, fallback } of files.slice(0, 200)) {
    let text: string;
    try {
      text = readFileSync(file, "utf8").slice(0, 200_000);
    } catch {
      continue;
    }
    const skill = parseSkill(text, fallback);
    if (!skill.body) continue;
    const path = `${SKILLS_ROOT}/${skillSlug(skill.name)}`;
    const existing = store.get(path);
    if (
      existing &&
      existing.title === skill.name &&
      existing.summary === skill.description &&
      existing.content === skill.body
    )
      continue;
    store.write({
      path,
      kind: "skill",
      title: skill.name,
      summary: skill.description,
      content: skill.body,
    } as any);
    written.push(path);
  }
  return written;
}

/** The index the system prompt carries: one line per skill, never the body. */
export function skillsIndex(
  skills: { path: string; title: string; summary?: string | null }[],
) {
  if (!skills.length) return "";
  return (
    "\n\nSKILLS (procedures the user wrote; when a task matches one, open it with tree_read and follow it):\n" +
    skills
      .map(
        (k) => `- ${k.path}: ${k.title}${k.summary ? " — " + k.summary : ""}`,
      )
      .join("\n")
  );
}
