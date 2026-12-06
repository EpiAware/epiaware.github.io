// Quarto pre-render script: fills in package status, releases, logos and
// feeds for packages/, writing packages/releases.yml beside packages.yml.
// It only contacts GitHub in GitHub Actions or with
// EPIAWARE_REFRESH_PACKAGES=1, and never fails the build (see README.md).

import {
  displayDate,
  esc,
  highestTag,
  latestLive,
  statusOf,
} from "./release-utils.ts";

// Imported in main() so a failed import falls back to the snapshot.
let parseYaml: (text: string) => unknown;
let parseToml: (text: string) => Record<string, unknown>;

const DIR = "packages";
const SNAPSHOT = `${DIR}/releases.yml`;
const SITE = "https://epiaware.org";
const TIMEOUT_MS = 15000;
const FEED_LIMIT = 50;

interface Package {
  name: string;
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
  feed: string | null;
  checked: string | null;
  checked_display: string | null;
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
const refresh = Deno.env.get("EPIAWARE_REFRESH_PACKAGES") === "1" ||
  Deno.env.get("GITHUB_ACTIONS") === "true";

const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
const today = () => new Date().toISOString().slice(0, 10);

async function get(url: string, accept?: string): Promise<Response | null> {
  const headers: Record<string, string> = { "User-Agent": "epiaware-site" };
  if (accept) headers["Accept"] = accept;
  if (token && url.startsWith("https://api.github.com/")) {
    headers["Authorization"] = `Bearer ${token}`;
  }
  let res: Response;
  try {
    res = await fetch(url, {
      headers,
      signal: AbortSignal.timeout(TIMEOUT_MS),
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

async function getJson(url: string, accept?: string) {
  const res = await get(url, accept ?? "application/vnd.github+json");
  return res ? await res.json() : null;
}

// Latest non-yanked version of a package in the General registry, or null if
// the package is not registered.
async function registeredVersion(name: string): Promise<string | null> {
  const bare = name.replace(/\.jl$/, "");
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

async function logo(pkg: Package): Promise<string | null> {
  const path = pkg.logo ?? "docs/src/assets/logo.svg";
  const res = await get(
    `https://raw.githubusercontent.com/${pkg.repo}/HEAD/${path}`,
  );
  const file = `logos/${slug(pkg.name)}.svg`;
  if (!res) {
    await Deno.remove(`${DIR}/${file}`).catch(() => {});
    return null;
  }
  await Deno.mkdir(`${DIR}/logos`, { recursive: true });
  await Deno.writeTextFile(`${DIR}/${file}`, await res.text());
  return file;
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
      entries.push({ ...base, repo: pkg.repo });
      continue;
    }
    try {
      const registered = await registeredVersion(pkg.name);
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
      allItems.push(...items);
      entries.push({
        "release-package": pkg.name,
        repo: pkg.repo,
        registered,
        status: statusOf(registered),
        release: newest,
        logo: await logo(pkg).catch((err) => {
          console.warn(`  logo for ${pkg.name} kept: ${err.message}`);
          return base.logo;
        }),
        feed,
        checked: today(),
        checked_display: displayDate(today()),
      });
      fresh++;
    } catch (err) {
      complete = false;
      if (err instanceof NetworkError) reachable = false;
      console.warn(
        `  could not refresh ${pkg.name}: ${(err as Error).message}`,
      );
      entries.push({ ...base, repo: pkg.repo });
    }
  }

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

try {
  await main();
} catch (err) {
  // Never fail the build over release data.
  console.warn(`Package releases: skipped (${(err as Error).message}).`);
}
