// Quarto pre-render script: fills in package status, releases, logos and
// feeds for packages/, writing packages/releases.yml beside packages.yml.
// It only contacts GitHub in GitHub Actions or with
// EPIAWARE_REFRESH_PACKAGES=1, and never fails the build (see README.md).

import {
  darkLogoPath,
  dependentName,
  displayDate,
  esc,
  highestTag,
  installRow,
  isPerson,
  latestLive,
  mentionsQuery,
  monthCounts,
  people as peopleOf,
  registryName,
  requestColumns,
  slug,
  statusOf,
  TarReader,
  yearsActive,
} from "./release-utils.ts";

// Imported in main() so a failed import falls back to the snapshot.
let parseYaml: (text: string) => unknown;
let parseToml: (text: string) => Record<string, unknown>;

const DIR = "packages";
const SNAPSHOT = `${DIR}/releases.yml`;
// Totals across packages, read by the packages page and the org profile.
const STATS = `${DIR}/stats.yml`;
const SITE = "https://epiaware.org";
const TIMEOUT_MS = 15000;
const FEED_LIMIT = 50;

interface Package {
  name: string;
  package?: string;
  repo: string;
  docs: string;
  logo?: string;
}

// label, display_date, version and url are HTML-escaped for the templates.
interface Release {
  version: string;
  date: string | null;
  display_date: string | null;
  url: string;
  source: "release" | "tag";
  label: string;
}

interface Entry {
  "release-package": string;
  repo: string;
  registered: string | null;
  status: ReturnType<typeof statusOf> | null;
  release: Release | null;
  logo: string | null;
  // Optional dark-background variant; templates fall back to `logo`.
  logo_dark?: string | null;
  feed: string | null;
  checked: string | null;
  checked_display: string | null;
  // Impact stats, kept from the last refresh that reached each source.
  stars?: number;
  created?: string;
  pushed?: string;
  releases_count?: number;
  // Monthly counts ("YYYY-MM" to n) for the charts over time.
  star_months?: Record<string, number>;
  release_months?: Record<string, number>;
  // GitHub logins of people who committed, for the contributor filter.
  collaborators?: string[];
  mentions?: number;
  people?: number;
  installs?: number;
  dependents?: number;
}

interface FeedItem {
  pkg: string;
  title: string;
  url: string;
  id: number;
  date: string;
  html: string;
  tag?: string;
}

// GitHub is out of reach or rate limiting us: stop asking for every package.
class NetworkError extends Error {}
// Any other failed request: give up on this package only.
class HttpError extends Error {}

const token = Deno.env.get("GITHUB_TOKEN") ?? Deno.env.get("GH_TOKEN");
// The token GitHub Actions gives a workflow is refused for star dates and
// code search, so those use PUBLIC_TOKEN, a personal token with no scopes.
// Locally any GitHub token works.
const publicToken = Deno.env.get("PUBLIC_TOKEN") ||
  (Deno.env.get("GITHUB_ACTIONS") === "true" ? undefined : token);
const refresh = Deno.env.get("EPIAWARE_REFRESH_PACKAGES") === "1" ||
  Deno.env.get("GITHUB_ACTIONS") === "true";

const today = () => new Date().toISOString().slice(0, 10);

async function get(
  url: string,
  accept?: string,
  timeout = TIMEOUT_MS,
  auth = token,
): Promise<Response | null> {
  const headers: Record<string, string> = { "User-Agent": "epiaware-site" };
  if (accept) headers["Accept"] = accept;
  if (auth && url.startsWith("https://api.github.com/")) {
    headers["Authorization"] = `Bearer ${auth}`;
  }
  let res: Response;
  try {
    res = await fetch(url, {
      headers,
      signal: AbortSignal.timeout(timeout),
    });
  } catch (err) {
    throw new NetworkError(`${url}: ${err}`);
  }
  if (res.status === 404) {
    await res.body?.cancel();
    return null;
  }
  if (!res.ok) {
    await res.body?.cancel();
    const Err = res.status === 403 || res.status === 429
      ? NetworkError
      : HttpError;
    throw new Err(`${url}: HTTP ${res.status}`);
  }
  return res;
}

async function getJson(url: string, accept?: string, auth = token) {
  const res = await get(
    url,
    accept ?? "application/vnd.github+json",
    TIMEOUT_MS,
    auth,
  );
  return res ? await res.json() : null;
}

// Latest non-yanked version of a package in the General registry, or null if
// the package is not registered.
async function registeredVersion(pkg: Package): Promise<string | null> {
  const bare = registryName(pkg);
  const url = "https://raw.githubusercontent.com/JuliaRegistries/General/" +
    `HEAD/${bare[0].toUpperCase()}/${bare}/Versions.toml`;
  const res = await get(url);
  if (!res) return null;
  return latestLive(
    parseToml(await res.text()) as Record<string, { yanked?: boolean }>,
  );
}

// Published, non-prerelease GitHub releases, newest first.
async function releases(repo: string): Promise<FeedItem[]> {
  const data = await getJson(
    `https://api.github.com/repos/${repo}/releases?per_page=100`,
    "application/vnd.github.html+json",
  );
  if (!data) return [];
  return (data as Array<Record<string, unknown>>)
    .filter((r) => !r.draft && !r.prerelease && r.published_at)
    .map((r) => ({
      pkg: "",
      title: String(r.name || r.tag_name),
      url: String(r.html_url),
      id: Number(r.id),
      date: String(r.published_at),
      html: String(r.body_html ?? ""),
      tag: String(r.tag_name),
    }))
    .sort((a, b) => b.date.localeCompare(a.date));
}

function release(
  version: string,
  date: string | null,
  url: string,
  source: Release["source"],
): Release {
  return {
    version: esc(version),
    date,
    display_date: date ? displayDate(date) : null,
    url: esc(url),
    source,
    label: source === "tag" ? "Latest tag" : "Latest release",
  };
}

// Highest vX.Y.Z tag, for packages without GitHub releases.
async function latestTag(repo: string): Promise<Release | null> {
  const tags = await getJson(
    `https://api.github.com/repos/${repo}/tags?per_page=100`,
  );
  if (!tags) return null;
  const best = highestTag(
    tags as Array<{ name: string; commit: { sha: string } }>,
  );
  if (!best) return null;
  const commit = await getJson(
    `https://api.github.com/repos/${repo}/commits/${best.commit.sha}`,
  );
  return release(
    best.name,
    commit?.commit?.committer?.date?.slice(0, 10) ?? null,
    `https://github.com/${repo}/tree/${best.name}`,
    "tag",
  );
}

// Copies one logo file from the package repository into logos/, or removes
// the local copy when the repository no longer has it.
async function logoFile(
  pkg: Package,
  path: string,
  file: string,
): Promise<string | null> {
  const res = await get(
    `https://raw.githubusercontent.com/${pkg.repo}/HEAD/${path}`,
  );
  if (!res) {
    await Deno.remove(`${DIR}/${file}`).catch(() => {});
    return null;
  }
  await Deno.mkdir(`${DIR}/logos`, { recursive: true });
  await Deno.writeTextFile(`${DIR}/${file}`, await res.text());
  return file;
}

// The package logo and, when the package has one, its dark-background
// variant (logo-dark.svg next to logo.svg).
async function logo(
  pkg: Package,
): Promise<{ logo: string | null; logo_dark: string | null }> {
  const path = pkg.logo ?? "docs/src/assets/logo.svg";
  const stem = `logos/${slug(pkg.name)}`;
  const light = await logoFile(pkg, path, `${stem}.svg`);
  if (!light) {
    await Deno.remove(`${DIR}/${stem}-dark.svg`).catch(() => {});
    return { logo: null, logo_dark: null };
  }
  const dark = await logoFile(pkg, darkLogoPath(path), `${stem}-dark.svg`);
  return { logo: light, logo_dark: dark };
}

// RSS ----------------------------------------------------------------------

function rss(
  title: string,
  description: string,
  self: string,
  items: FeedItem[],
): string {
  const built = items.length
    ? `  <lastBuildDate>${new Date(items[0].date).toUTCString()}` +
      `</lastBuildDate>\n`
    : "";
  const body = items.map((i) =>
    `  <item>
    <title>${esc(`${i.pkg} ${i.title}`)}</title>
    <link>${esc(i.url)}</link>
    <guid isPermaLink="false">github-release:${i.id}</guid>
    <pubDate>${new Date(i.date).toUTCString()}</pubDate>
    <category>${esc(i.pkg)}</category>
    <description>${esc(i.html)}</description>
  </item>
`
  ).join("");
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
<channel>
  <title>${esc(title)}</title>
  <link>${SITE}/packages/</link>
  <description>${esc(description)}</description>
  <language>en-gb</language>
  <atom:link href="${SITE}/${self}" rel="self" type="application/rss+xml"/>
${built}${body}</channel>
</rss>
`;
}

// Impact stats -------------------------------------------------------------

// Stars, creation date and latest push of a repository.
async function repoInfo(repo: string) {
  const info = await getJson(`https://api.github.com/repos/${repo}`);
  const day = (d: unknown) => (d ? String(d).slice(0, 10) : undefined);
  return {
    stars: Number(info?.stargazers_count ?? 0),
    created: day(info?.created_at),
    pushed: day(info?.pushed_at),
  };
}

// Stars by month, from the date of each star. Needs PUBLIC_TOKEN in GitHub
// Actions, so without it the last known counts stay.
async function starMonths(
  repo: string,
): Promise<Record<string, number> | undefined> {
  if (!publicToken) return undefined;
  const stamps: string[] = [];
  for (let page = 1; page <= 50; page++) {
    const stars = await getJson(
      `https://api.github.com/repos/${repo}/stargazers?per_page=100&page=${page}`,
      "application/vnd.github.star+json",
      publicToken,
    ) as Array<{ starred_at?: string }> | null;
    if (!stars?.length) break;
    stamps.push(...stars.map((s) => s.starred_at ?? ""));
    if (stars.length < 100) break;
  }
  return monthCounts(stamps);
}

// People, not bots, who committed to a repository.
async function collaborators(repo: string): Promise<string[]> {
  const out: string[] = [];
  for (let page = 1; page <= 5; page++) {
    const users = await getJson(
      `https://api.github.com/repos/${repo}/contributors?per_page=100&page=${page}`,
    ) as Array<{ login?: string; type?: string }> | null;
    if (!users?.length) break;
    out.push(...peopleOf(users));
    if (users.length < 100) break;
  }
  return out;
}

// Files on GitHub outside the package's organisation that load it, from
// GitHub code search. Needs PUBLIC_TOKEN in GitHub Actions.
async function mentions(pkg: Package): Promise<number | undefined> {
  if (!publicToken) return undefined;
  const q = encodeURIComponent(
    mentionsQuery(registryName(pkg), pkg.repo.split("/")[0]),
  );
  // Code search allows 10 requests a minute.
  await new Promise((resolve) => setTimeout(resolve, 7000));
  const res = await getJson(
    `https://api.github.com/search/code?q=${q}&per_page=1`,
    undefined,
    publicToken,
  );
  return res ? Number(res.total_count ?? 0) : undefined;
}

// Display names of people who committed to two or more packages, for the
// contributor filter. GitHub logins are used where no name is set.
async function names(entries: Entry[]): Promise<Record<string, string>> {
  const counts = new Map<string, number>();
  for (const e of entries) {
    for (const login of e.collaborators ?? []) {
      counts.set(login, (counts.get(login) ?? 0) + 1);
    }
  }
  const out: Record<string, string> = {};
  for (const [login, n] of counts) {
    if (n < 2) continue;
    const user = await getJson(`https://api.github.com/users/${login}`)
      .catch(() => null);
    const name = String(user?.name ?? "").trim();
    if (name) out[login] = esc(name);
  }
  return out;
}

// People, not bots, who opened an issue or pull request on a repository.
async function repoPeople(repo: string): Promise<Set<string>> {
  const people = new Set<string>();
  for (let page = 1; page <= 30; page++) {
    const issues = await getJson(
      `https://api.github.com/repos/${repo}/issues?state=all&per_page=100&page=${page}`,
    ) as Array<{ user?: { login?: string; type?: string } }> | null;
    if (!issues?.length) break;
    for (const i of issues) {
      if (isPerson(i.user)) people.add(i.user!.login!.toLowerCase());
    }
    if (issues.length < 100) break;
  }
  return people;
}

// UUID of a package in the General registry, or null if it is not registered.
async function juliaUuid(pkg: Package): Promise<string | null> {
  const bare = registryName(pkg);
  const res = await get(
    "https://raw.githubusercontent.com/JuliaRegistries/General/" +
      `HEAD/${bare[0].toUpperCase()}/${bare}/Package.toml`,
  );
  if (!res) return null;
  const uuid = parseToml(await res.text()).uuid;
  return typeof uuid === "string" ? uuid : null;
}

// Lines of a gzipped text response, one at a time.
async function* gzipLines(res: Response): AsyncGenerator<string> {
  const text = res.body!
    .pipeThrough(new DecompressionStream("gzip"))
    .pipeThrough(new TextDecoderStream());
  let rest = "";
  for await (const chunk of text) {
    const lines = (rest + chunk).split("\n");
    rest = lines.pop() ?? "";
    yield* lines;
  }
  if (rest) yield rest;
}

// Unique users of each package on the Julia package server, from its public
// request logs, leaving out requests flagged as CI.
async function installs(uuids: Set<string>): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  const res = await get(
    "https://julialang-logs.s3.amazonaws.com/public_outputs/current/" +
      "package_requests.csv.gz",
    undefined,
    300000,
  );
  if (!res) throw new Error("package_requests.csv.gz not found");
  let cols: ReturnType<typeof requestColumns> | null = null;
  for await (const line of gzipLines(res)) {
    if (!cols) {
      cols = requestColumns(line);
      continue;
    }
    const row = installRow(line, cols, uuids);
    if (row) counts.set(row[0], Math.max(counts.get(row[0]) ?? 0, row[1]));
  }
  return counts;
}

// General registry packages that list each UUID in their Deps.toml or
// WeakDeps.toml, for any version, leaving out the packages in `own`.
async function dependents(
  uuids: Set<string>,
  own: Set<string>,
): Promise<Map<string, number>> {
  const list = await get("https://pkg.julialang.org/registries", "text/plain");
  const path = (await list!.text()).split("\n")
    .find((l) => l.includes("23338594-aafe-5451-b93e-139f81909106"))?.trim();
  if (!path) throw new Error("General registry not listed");
  // The server redirects to a regional mirror, and the path is relative to it.
  const res = await get(new URL(path, list!.url).href, undefined, 300000);
  if (!res) throw new Error("General registry tarball not found");
  const users = new Map<string, Set<string>>();
  const reader = new TarReader((p) => dependentName(p) !== null);
  const bytes = res.body!.pipeThrough(new DecompressionStream("gzip"));
  for await (const chunk of bytes) {
    for (const file of reader.push(chunk)) {
      const name = dependentName(file.path)!;
      if (own.has(name)) continue;
      for (const uuid of uuids) {
        if (!file.text.includes(uuid)) continue;
        if (!users.has(uuid)) users.set(uuid, new Set());
        users.get(uuid)!.add(name);
      }
    }
  }
  return new Map([...users].map(([u, s]) => [u, s.size]));
}

// Julia installs and dependents for each registered package. Either source
// can fail on its own; then its last known values stay.
async function addJuliaStats(packages: Package[], entries: Entry[]) {
  const byUuid = new Map<string, Entry>();
  for (const [i, pkg] of packages.entries()) {
    const uuid = await juliaUuid(pkg).catch(() => null);
    if (uuid) byUuid.set(uuid, entries[i]);
  }
  if (!byUuid.size) return;
  const uuids = new Set(byUuid.keys());
  try {
    const counts = await installs(uuids);
    for (const [uuid, entry] of byUuid) entry.installs = counts.get(uuid) ?? 0;
  } catch (err) {
    console.warn(`  Julia installs kept: ${(err as Error).message}`);
  }
  try {
    const own = new Set(packages.map(registryName));
    const counts = await dependents(uuids, own);
    for (const [uuid, entry] of byUuid) {
      entry.dependents = counts.get(uuid) ?? 0;
    }
  } catch (err) {
    console.warn(`  dependents kept: ${(err as Error).message}`);
  }
}

// Totals across packages for the packages page and the org profile README.
// The people total is kept from the last complete count when some
// repositories could not be read.
async function writeStats(
  entries: Entry[],
  people: number | null,
  logins: Record<string, string> | null,
) {
  const previous = await Deno.readTextFile(STATS)
    .then((t) => (JSON.parse(t) as Array<Record<string, unknown>>)[0])
    .catch(() => null);
  const sum = (key: keyof Entry) =>
    entries.reduce((n, e) => n + (Number(e[key] ?? 0) || 0), 0);
  const summary = {
    "stats-summary": true,
    updated: today(),
    updated_display: displayDate(today()),
    packages: entries.length,
    stars: sum("stars"),
    installs: sum("installs"),
    releases: sum("releases_count"),
    dependents: sum("dependents"),
    mentions: sum("mentions"),
    longstanding: entries
      .filter((e) => yearsActive(e.created, e.pushed) >= 3).length,
    people: people ?? Number(previous?.people ?? 0),
    names: logins ?? previous?.names ?? {},
    package_stats: entries.map((e) => ({
      name: e["release-package"],
      repo: e.repo,
      status: e.status,
      stars: e.stars ?? null,
      installs: e.installs ?? null,
      releases: e.releases_count ?? null,
      dependents: e.dependents ?? null,
      people: e.people ?? null,
      mentions: e.mentions ?? null,
      created: e.created ?? null,
      pushed: e.pushed ?? null,
    })),
  };
  const same = (a: unknown, b: unknown) =>
    JSON.stringify({ ...(a as object), updated: 0, updated_display: 0 }) ===
      JSON.stringify({ ...(b as object), updated: 0, updated_display: 0 });
  if (previous && same(previous, summary)) return;
  // JSON is valid YAML, so Quarto lists it and the org profile reads it.
  await Deno.writeTextFile(STATS, JSON.stringify([summary], null, 2) + "\n");
}

// Main ---------------------------------------------------------------------

// The last known values, or null if the snapshot exists but cannot be read,
// in which case it is left alone rather than overwritten with empty entries.
async function readSnapshot(): Promise<Map<string, Entry> | null> {
  let text: string;
  try {
    text = await Deno.readTextFile(SNAPSHOT);
  } catch (err) {
    if (err instanceof Deno.errors.NotFound) return new Map();
    throw err;
  }
  try {
    const data = parseYaml(text) as Entry[];
    return new Map((data ?? []).map((e) => [e["release-package"], e]));
  } catch (err) {
    console.warn(
      `  ${SNAPSHOT} could not be read, so it will not be rewritten: ` +
        (err as Error).message,
    );
    return null;
  }
}

async function main() {
  ({ parse: parseYaml } = await import("stdlib/yaml"));
  ({ parse: parseToml } = await import("stdlib/toml"));
  const packages = parseYaml(
    await Deno.readTextFile(`${DIR}/packages.yml`),
  ) as Package[];
  const snapshot = await readSnapshot();
  const previous = snapshot ?? new Map<string, Entry>();
  const entries: Entry[] = [];
  const allItems: FeedItem[] = [];
  let complete = true;
  let fresh = 0;
  let reachable = refresh;
  // Everyone who opened an issue or pull request on any package, counted
  // once. A total from only some repositories would undercount.
  const everyone = new Set<string>();
  let peopleComplete = true;

  for (const pkg of packages) {
    const base: Entry = previous.get(pkg.name) ?? {
      "release-package": pkg.name,
      repo: pkg.repo,
      registered: null,
      status: null,
      release: null,
      logo: null,
      feed: null,
      checked: null,
      checked_display: null,
    };
    if (!reachable) {
      complete = false;
      peopleComplete = false;
      entries.push({ ...base, repo: pkg.repo });
      continue;
    }
    try {
      const registered = await registeredVersion(pkg);
      const items = await releases(pkg.repo);
      items.forEach((i) => (i.pkg = pkg.name));
      const latest = items[0];
      const newest: Release | null = latest
        ? release(
          latest.tag ?? latest.title,
          latest.date.slice(0, 10),
          latest.url,
          "release",
        )
        : await latestTag(pkg.repo);
      const feed = `feeds/${slug(pkg.name)}.xml`;
      await Deno.mkdir(`${DIR}/feeds`, { recursive: true });
      await Deno.writeTextFile(
        `${DIR}/${feed}`,
        rss(
          `EpiAware releases: ${pkg.name}`,
          `GitHub releases of ${pkg.name}.`,
          `packages/${feed}`,
          items.slice(0, FEED_LIMIT),
        ),
      );
      const info = await repoInfo(pkg.repo);
      const who = await repoPeople(pkg.repo);
      // Optional extras: a failure keeps the last known values.
      const keep = <T>(what: string, last: T) => (err: Error) => {
        console.warn(`  ${what} for ${pkg.name} kept: ${err.message}`);
        return last;
      };
      const stars = info.stars
        ? await starMonths(pkg.repo).catch(keep("star dates", undefined))
        : {};
      const mentioned = await mentions(pkg)
        .catch(keep("code mentions", undefined));
      const committers = await collaborators(pkg.repo)
        .catch(keep("contributors", base.collaborators));
      who.forEach((p) => everyone.add(p));
      allItems.push(...items);
      entries.push({
        "release-package": pkg.name,
        repo: pkg.repo,
        registered,
        status: statusOf(registered),
        release: newest,
        ...await logo(pkg).catch((err) => {
          console.warn(`  logo for ${pkg.name} kept: ${err.message}`);
          return { logo: base.logo, logo_dark: base.logo_dark ?? null };
        }),
        feed,
        checked: today(),
        checked_display: displayDate(today()),
        stars: info.stars,
        created: info.created,
        pushed: info.pushed,
        releases_count: items.length,
        star_months: stars ?? base.star_months,
        release_months: monthCounts(items.map((i) => i.date)),
        collaborators: committers,
        mentions: mentioned ?? base.mentions,
        people: who.size,
        installs: base.installs,
        dependents: base.dependents,
      });
      fresh++;
    } catch (err) {
      complete = false;
      peopleComplete = false;
      if (err instanceof NetworkError) reachable = false;
      console.warn(
        `  could not refresh ${pkg.name}: ${(err as Error).message}`,
      );
      entries.push({ ...base, repo: pkg.repo });
    }
  }

  if (reachable) await addJuliaStats(packages, entries);

  // The combined feed needs every package, so only rewrite it when all
  // refreshed. Otherwise the last complete copy stays.
  if (refresh && complete) {
    allItems.sort((a, b) => b.date.localeCompare(a.date));
    await Deno.writeTextFile(
      `${DIR}/releases.xml`,
      rss(
        "EpiAware package releases",
        "GitHub releases from packages in the EpiAware ecosystem.",
        "packages/releases.xml",
        allItems.slice(0, FEED_LIMIT),
      ),
    );
  }

  if (snapshot) {
    const logins = reachable ? await names(entries).catch(() => null) : null;
    await writeStats(entries, peopleComplete ? everyone.size : null, logins);
  }

  // JSON is valid YAML, and Quarto listings read .yml files.
  const text = JSON.stringify(entries, null, 2) + "\n";
  const old = await Deno.readTextFile(SNAPSHOT).catch(() => "");
  if (snapshot && text !== old) await Deno.writeTextFile(SNAPSHOT, text);
  console.log(
    refresh
      ? `Package releases: refreshed ${fresh} of ${entries.length}` +
        (fresh < entries.length
          ? ", kept last known values for the rest."
          : ".")
      : "Package releases: using the saved snapshot " +
        "(set EPIAWARE_REFRESH_PACKAGES=1 to refresh).",
  );
}

if (import.meta.main) {
  try {
    await main();
  } catch (err) {
    // Never fail the build over release data.
    console.warn(`Package releases: skipped (${(err as Error).message}).`);
  }
}

export { dependents, installs };
