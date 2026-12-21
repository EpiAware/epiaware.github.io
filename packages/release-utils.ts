// Pure helpers for fetch-releases.ts, kept apart so they can be tested
// without network access. Run the tests with `deno test packages/`.

export type Semver = [number, number, number];
export type Status = "experimental" | "maturing" | "stable";

export const semver = (v: string): Semver | null => {
  const m = v.match(/^v?(\d+)\.(\d+)\.(\d+)$/);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
};

export const cmp = (a: Semver, b: Semver) =>
  a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

// Latest non-yanked version in a parsed General registry Versions.toml.
export function latestLive(
  versions: Record<string, { yanked?: boolean }>,
): string | null {
  const live = Object.entries(versions)
    .filter(([, info]) => !info.yanked)
    .map(([v]) => [v, semver(v)] as const)
    .filter((x): x is readonly [string, Semver] => x[1] !== null)
    .sort((a, b) => cmp(b[1], a[1]));
  return live.length ? live[0][0] : null;
}

export const statusOf = (registered: string | null): Status => {
  if (registered === null) return "experimental";
  return (semver(registered)?.[0] ?? 0) >= 1 ? "stable" : "maturing";
};

// Highest X.Y.Z tag name, ignoring anything that is not a plain version.
export function highestTag<T extends { name: string }>(tags: T[]): T | null {
  const best = tags
    .map((t) => ({ t, v: semver(t.name) }))
    .filter((x): x is { t: T; v: Semver } => x.v !== null)
    .sort((a, b) => cmp(b.v, a.v))[0];
  return best ? best.t : null;
}

export const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

// "2026-08-14" -> "14 Aug 2026", as shown on the site.
export const displayDate = (date: string) =>
  new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(date));

// Safe filename stem for a package logo or RSS feed.
export const slug = (name: string) =>
  name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

// Path of a logo's dark-background variant, next to it with a -dark suffix:
// docs/src/assets/logo.svg -> docs/src/assets/logo-dark.svg.
export const darkLogoPath = (path: string) =>
  path.replace(/(\.[^./]+)?$/, (ext) => `-dark${ext}`);

// Julia General registry package name: explicit `package` override when a
// repository is not named `<Package>.jl` (for example EpiAware/skills ->
// EpiAwareSkills), otherwise `name` without a trailing `.jl`.
export const registryName = (
  pkg: { name: string; package?: string },
): string => (pkg.package ?? pkg.name).replace(/\.jl$/, "");

// Impact stats --------------------------------------------------------------

// Accounts that open issues or pull requests automatically. GitHub marks
// most bots with type "Bot", but not all of them, so logins ending in
// "-bot" (such as sbfnk-bot) also count as automation.
const NOT_PEOPLE = new Set([
  "claude",
  "copilot",
  "actions-user",
  "github-actions",
  "web-flow",
  "dependabot",
  "seabbs-bot",
]);

// Whether a GitHub user who opened an issue or pull request is a person.
export const isPerson = (
  user: { login?: string; type?: string } | null | undefined,
): boolean => {
  const login = user?.login?.toLowerCase();
  if (!login || user?.type === "Bot") return false;
  if (login.endsWith("[bot]") || login.endsWith("-bot")) return false;
  return !NOT_PEOPLE.has(login);
};

// Columns of the Julia package-server package_requests.csv used to count
// installs, found by name so a reordered file still parses.
export interface RequestColumns {
  uuid: number;
  status: number;
  client: number;
  addrs: number;
  width: number;
}

const csvFields = (line: string) => line.replace(/"/g, "").split(",");

export function requestColumns(header: string): RequestColumns {
  const head = csvFields(header);
  const col = (name: string) => {
    const i = head.indexOf(name);
    if (i < 0) throw new Error(`package_requests.csv has no ${name} column`);
    return i;
  };
  return {
    uuid: col("package_uuid"),
    status: col("status"),
    client: col("client_type"),
    addrs: col("request_addrs"),
    width: head.length,
  };
}

// Unique users from one row of package_requests.csv, or null when the row is
// for another package, failed, or came from CI rather than a person.
export function installRow(
  line: string,
  cols: RequestColumns,
  uuids: Set<string>,
): [string, number] | null {
  const f = csvFields(line);
  if (f.length !== cols.width || !uuids.has(f[cols.uuid])) return null;
  if (!["200", "302"].includes(f[cols.status])) return null;
  if (f[cols.client] !== "user") return null;
  const n = Number(f[cols.addrs]);
  return Number.isFinite(n) ? [f[cols.uuid], n] : null;
}

// A tar archive read a chunk at a time, yielding the files a test accepts.
// Only plain files are returned; the registry tarball has nothing else of use.
export class TarReader {
  #buf = new Uint8Array(0);
  constructor(private wanted: (path: string) => boolean) {}

  *push(chunk: Uint8Array): Generator<{ path: string; text: string }> {
    const merged = new Uint8Array(this.#buf.length + chunk.length);
    merged.set(this.#buf);
    merged.set(chunk, this.#buf.length);
    let at = 0;
    const decoder = new TextDecoder();
    while (merged.length - at >= 512) {
      const head = merged.subarray(at, at + 512);
      if (head.every((b) => b === 0)) {
        at += 512;
        continue;
      }
      const field = (from: number, len: number) =>
        decoder.decode(head.subarray(from, from + len)).replace(/\0.*$/s, "");
      const size = parseInt(field(124, 12).trim() || "0", 8);
      const total = 512 + Math.ceil(size / 512) * 512;
      if (merged.length - at < total) break;
      const prefix = field(345, 155);
      const name = field(0, 100);
      const path = (prefix ? `${prefix}/${name}` : name).replace(/^\.\//, "");
      const type = field(156, 1);
      if ((type === "0" || type === "") && this.wanted(path)) {
        yield {
          path,
          text: decoder.decode(merged.subarray(at + 512, at + 512 + size)),
        };
      }
      at += total;
    }
    this.#buf = merged.slice(at);
  }
}

// The registry package whose Deps.toml or WeakDeps.toml this is, from its
// path in the General registry (for example "C/Foo/Deps.toml" -> "Foo").
export const dependentName = (path: string): string | null => {
  const m = path.match(/(?:^|\/)([^/]+)\/(?:Weak)?Deps\.toml$/);
  return m ? m[1] : null;
};

// Counts of timestamps by month, as "YYYY-MM" keys in date order, for the
// stars and releases over time charts.
export function monthCounts(
  stamps: Array<string | null | undefined>,
): Record<string, number> {
  const counts = new Map<string, number>();
  for (const stamp of stamps) {
    const month = String(stamp ?? "").slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(month)) continue;
    counts.set(month, (counts.get(month) ?? 0) + 1);
  }
  return Object.fromEntries([...counts].sort(([a], [b]) => a.localeCompare(b)));
}

// GitHub code search query for files that load a Julia package, leaving out
// its own organisation, whose tests and docs would otherwise dominate.
export const mentionsQuery = (name: string, owner: string) =>
  `"using ${name}" -org:${owner}`;

// Logins of people among a repository's contributors, in GitHub's order.
export const people = (
  users: Array<{ login?: string; type?: string }>,
): string[] => users.filter(isPerson).map((u) => u.login!);

// Years from a repository's creation to its latest push, or 0 if either
// date is missing.
export function yearsActive(
  created: string | null | undefined,
  pushed: string | null | undefined,
): number {
  if (!created || !pushed) return 0;
  const days = (Date.parse(pushed) - Date.parse(created)) / 864e5;
  return Number.isFinite(days) ? Math.max(0, days / 365.25) : 0;
}
