import { Task } from "./tasks";
/**
 * Research questions: broad enough to split into facets, and answerable only
 * by reading the web. They carry no substring contract on purpose. A research
 * answer is right or wrong in ways a substring cannot see (is each claim
 * supported by the page it cites, are the facets all covered), so these are
 * scored by the rubric judge (`--judge`) and nothing else. They need web
 * access and a search key (`BRAVE_API_KEY`), and each costs real money.
 */
export const TASKS_RESEARCH: Task[] = [
  {
    id: "sqlite-wal-vs-rollback",
    category: "research",
    prompt:
      "Compare SQLite's WAL mode with its rollback-journal mode: how each handles concurrent readers and writers, what each costs on checkpoint or commit, and one situation where WAL is the wrong choice. Cite the pages you read.",
    expect: {},
  },
  {
    id: "http-caching-headers",
    category: "research",
    prompt:
      "Explain how Cache-Control, ETag and Last-Modified interact when a browser revalidates a cached response, and what a server should send to make a response cacheable but always revalidated. Cite the pages you read.",
    expect: {},
  },
  {
    id: "macos-sandbox-options",
    category: "research",
    prompt:
      "What are the ways to sandbox a command-line process on macOS today (sandbox-exec, App Sandbox entitlements, containers or virtual machines), and what is the support status of sandbox-exec? Cite the pages you read.",
    expect: {},
  },
  {
    id: "prompt-cache-breakpoints",
    category: "research",
    prompt:
      "How does prompt caching work in Anthropic's API: where can cache breakpoints go, how long does a cache entry live, and what makes a request miss the cache? Cite the pages you read.",
    expect: {},
  },
];
