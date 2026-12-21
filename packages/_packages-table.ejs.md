<%
// Renders the packages table from packages.yml (entries with a `category`)
// and releases.yml (entries with a `release-package`), written at build time
// by fetch-releases.ts. Paths are relative to packages/.
const packages = items.filter((item) => item.category !== undefined);
const data = new Map(items
  .filter((item) => item["release-package"] !== undefined)
  .map((item) => [item["release-package"], item]));
// Release fields are already HTML-escaped by fetch-releases.ts.
const releaseLine = (info) => {
  const r = info.release;
  if (r) {
    const when = r.date
      ? ` <time datetime="${r.date}">${r.display_date}</time>` : "";
    return `${r.label}: <a href="${r.url}">${r.version}</a>${when}`;
  }
  if (info.registered) return `Registered version: v${info.registered}`;
  if (info.checked) return "No release yet";
  return "";
};
const checked = [...data.values()].filter((d) => d.checked)
  .sort((a, b) => a.checked.localeCompare(b.checked));
// Packages from built-on.yml that use each EpiAware package.
const usedBy = new Map();
for (const ext of items.filter((item) => item["part-of"] !== undefined)) {
  for (const name of [...(ext["builds-on"] ?? []), ...(ext["works-with"] ?? [])]) {
    if (!usedBy.has(name)) usedBy.set(name, []);
    usedBy.get(name).push(ext.name);
  }
}
const extSlug = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
// Impact totals written by fetch-releases.ts to stats.yml. The tiles and
// charts add up the packages shown, so they follow the filters, except
// people, which counts everyone across all packages once and so only shows
// while nothing is filtered out.
const stats = items.find((item) => item["stats-summary"]) ?? {};
const fmt = (n) => Number(n).toLocaleString("en-GB");
const plural = (n, one, many) => `${fmt(n)} ${n === 1 ? one : many}`;
// Hover text for each metric, on the tiles and on each package.
const tips = {
  stars: "GitHub stars",
  installs: "Unique Julia installers from the Julia package server, excluding installs flagged as CI",
  releases: "GitHub releases",
  dependents: "Packages in the Julia General registry, outside EpiAware, that depend on it",
  mentions: "Files on GitHub that load the package with using, outside EpiAware, from GitHub code search",
  people: "GitHub users, other than bots, who opened an issue or pull request",
  years: "Time maintained, from the repository's creation to its latest commit",
  longstanding: "Packages with three or more years from the repository's creation to its latest commit",
};
const yearOf = (d) => (d ? Number(String(d).slice(0, 4)) : null);
const yearsActive = (info) => {
  if (!info.created || !info.pushed) return 0;
  return Math.max(0, (new Date(info.pushed) - new Date(info.created)) / (365.25 * 864e5));
};
// Under a year shows months, so every package has a time.
const yearsLabel = (info) => {
  if (!info.created || !info.pushed) return "";
  const years = yearsActive(info);
  if (years >= 1) return plural(Math.floor(years), "year", "years");
  return plural(Math.min(11, Math.max(1, Math.round(years * 12))), "month", "months");
};
const mentionsUrl = (pkg) => {
  const name = (pkg.package ?? pkg.name).replace(/\.jl$/, "");
  const q = `"using ${name}" -org:${pkg.repo.split("/")[0]}`;
  return `https://github.com/search?q=${encodeURIComponent(q)}&type=code`;
};
const infoOf = (pkg) => data.get(pkg.name) ?? {};
// Package names wrap only between words of a CamelCase name, as in
// ComposableTuring<wbr>IDModels.jl, never mid-word.
const nameBreaks = (name) => name
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
  .replace(/([a-z])(?=[A-Z])/g, "$1<wbr>");
const tiles = [
  { key: "stars", label: "GitHub stars", tip: `${tips.stars}, summed across the packages shown` },
  { key: "installs", label: "Julia installs", tip: `${tips.installs}, summed across the packages shown` },
  { key: "releases", label: "releases", tip: `${tips.releases}, summed across the packages shown` },
  { key: "dependents", label: "packages depend on ours", tip: `${tips.dependents}, summed across the packages shown, so a package using two of ours counts twice` },
  { key: "mentions", label: "code mentions", tip: `${tips.mentions}, summed across the packages shown` },
  { key: "longstanding", label: "packages maintained for 3+ years", tip: tips.longstanding },
].map((t) => ({ ...t, n: packages.reduce((n, pkg) => n + Number(t.key === "longstanding"
  ? yearsActive(infoOf(pkg)) >= 3
  : infoOf(pkg)[t.key === "releases" ? "releases_count" : t.key] ?? 0), 0) }));
const showTiles = tiles.some((t) => t.n) || stats.people;
// Totals over time, by month: stars from the date of each GitHub star and
// releases from each GitHub release. _includes/package-filters.qmd draws
// each running total so it follows the filters.
const monthIndex = (m) => {
  const [y, mo] = String(m).slice(0, 7).split("-").map(Number);
  return y * 12 + mo - 1;
};
const monthsOf = (info, key) => Object.entries(info[key] ?? {});
const monthData = (info, key) => monthsOf(info, key).map(([m, n]) => `${m}:${n}`).join(" ");
const series = [
  { key: "star_months", id: "stars", label: "Stars", one: "star", many: "stars" },
  { key: "release_months", id: "releases", label: "Releases", one: "release", many: "releases" },
].filter((s) => packages.some((pkg) => monthsOf(infoOf(pkg), s.key).length));
const seriesIdx = series.flatMap((s) => packages.flatMap((pkg) =>
  monthsOf(infoOf(pkg), s.key).map(([m]) => monthIndex(m))));
const tFrom = seriesIdx.length ? Math.min(...seriesIdx) : null;
const tTo = seriesIdx.length
  ? Math.max(...seriesIdx, stats.updated ? monthIndex(stats.updated) : 0) : null;
const TW = 360, TH = 100, TX0 = 6, TX1 = 354, TY0 = 8, TY1 = 76;
const txOf = (i) => TX0 + (tTo === tFrom ? 0 : (i - tFrom) / (tTo - tFrom)) * (TX1 - TX0);
const tYears = [];
if (tFrom !== null) {
  for (let y = Math.ceil(tFrom / 12); y * 12 <= tTo; y++) tYears.push(y);
}
// Contributors for the filter, most packages first. Display names come from
// stats.yml for people on two or more packages; otherwise the login shows.
const collabCounts = new Map();
for (const pkg of packages) {
  for (const login of infoOf(pkg).collaborators ?? []) {
    collabCounts.set(login, (collabCounts.get(login) ?? 0) + 1);
  }
}
const nameOf = (login) => (stats.names ?? {})[login] ?? login;
const collaborators = [...collabCounts.entries()]
  .sort((a, b) => b[1] - a[1] || nameOf(a[0]).localeCompare(nameOf(b[0])));
const collabOf = (info) => (info.collaborators ?? []).map((c) => c.toLowerCase()).join(" ");
const startedYears = [...new Set(packages.map((pkg) => yearOf(infoOf(pkg).created)).filter(Boolean))]
  .sort((a, b) => b - a);
const updatedYears = [...new Set(packages.map((pkg) => yearOf(infoOf(pkg).pushed)).filter(Boolean))]
  .sort((a, b) => b - a);
// Each package's metrics, with hover text and, where there is one, a link.
const metrics = (pkg, info) => {
  const repo = `https://github.com/${pkg.repo}`;
  return [
    info.stars ? [`★ ${fmt(info.stars)}`, tips.stars, `${repo}/stargazers`] : null,
    info.installs ? [plural(info.installs, "install", "installs"), tips.installs, null] : null,
    info.releases_count ? [plural(info.releases_count, "release", "releases"), tips.releases, `${repo}/releases`] : null,
    info.dependents ? [`used by ${plural(info.dependents, "package", "packages")}`, tips.dependents, null] : null,
    info.mentions ? [plural(info.mentions, "code mention", "code mentions"), tips.mentions, mentionsUrl(pkg)] : null,
    info.people ? [plural(info.people, "person", "people"), tips.people, `${repo}/issues?q=`] : null,
    yearsLabel(info) ? [yearsLabel(info), `${tips.years}, ${yearOf(info.created)} to ${yearOf(info.pushed)}`, null] : null,
  ].filter(Boolean);
};
// Years worked on, as shown in the pop-up: anything pushed in the six
// months before the data were fetched counts as current.
const fetched = stats.updated ? new Date(stats.updated) : new Date();
const span = (info) => {
  const from = yearOf(info.created);
  if (!from) return "";
  const to = info.pushed && (fetched - new Date(info.pushed)) / 864e5 < 183
    ? "now" : yearOf(info.pushed);
  return to === from ? `${from}` : `${from} to ${to}`;
};
// Short numbers for the tiles, e.g. 1,234 becomes 1.2K.
const compact = (n) => new Intl.NumberFormat("en-GB",
  { notation: "compact", maximumFractionDigits: 1 }).format(n);
const tileStats = (info) => [
  info.stars ? `★ ${compact(info.stars)}` : null,
  info.installs ? `${compact(info.installs)} installs` : null,
  yearsLabel(info) || null,
  info.people ? `${compact(info.people)} ${info.people === 1 ? "person" : "people"}` : null,
].filter(Boolean);
const categories = [...new Set(packages.map((pkg) => pkg.category))];
const capitalise = (word) => word.charAt(0).toUpperCase() + word.slice(1);
// Packages are grouped by release status, most settled first. The line under
// each pitch is generated from the status, so no package writes its own.
const statusOrder = ["stable", "maturing", "experimental", "archived", "unchecked"];
const statusLine = {
  stable: "Stable: 1.0 or later, with a semantically versioned API.",
  maturing: "Maturing: registered, with the API settling on a 0.x version.",
  experimental: "Experimental: no registered release yet, so expect the API to change.",
  archived: "Archived: no longer developed.",
  unchecked: "Status not checked yet.",
};
const statusOf = (pkg) => (data.get(pkg.name) ?? {}).status ?? "unchecked";
const groups = statusOrder
  .map((status) => [status, packages
    .map((pkg, i) => [pkg, i])
    .filter(([pkg]) => statusOf(pkg) === status)
    .sort(([a, i], [b, j]) =>
      categories.indexOf(a.category) - categories.indexOf(b.category) || i - j)
    .map(([pkg]) => pkg)])
  .filter(([, pkgs]) => pkgs.length);
%>

```{=html}
<div class="filter-wrap package-filter-wrap" data-filter-noun="package">
<% if (showTiles) { %>
<div class="impact-tiles">
<% for (const t of tiles.filter((t) => t.n)) { %>
  <div class="impact-tile" title="<%= t.tip %>"><span class="impact-n" data-total="<%= t.key %>"><%= fmt(t.n) %></span><span class="impact-l"><%= t.label %></span></div>
<% } %>
<% if (stats.people) { %>
  <div class="impact-tile" title="<%= tips.people %> on any package listed here. It cannot be split by package, so it hides while a filter is on." data-total-unfiltered><span class="impact-n"><%= fmt(stats.people) %></span><span class="impact-l">people opened issues or pull requests</span></div>
<% } %>
</div>
<% } %>
<% if (series.length) { %>
<div class="time-chart">
<% for (const s of series) { %>
<figure class="time-panel">
<figcaption><%= s.label %> <span class="series-total" data-one="<%= s.one %>" data-many="<%= s.many %>"></span></figcaption>
<svg class="stars-chart" data-series="<%= s.id %>" data-from="<%= tFrom %>" data-to="<%= tTo %>" data-x0="<%= TX0 %>" data-x1="<%= TX1 %>" data-y0="<%= TY0 %>" data-y1="<%= TY1 %>" viewBox="0 0 <%= TW %> <%= TH %>" role="img" aria-label="<%= s.label %> over time for the packages shown">
<% for (const y of tYears) { const x = txOf(y * 12); %>
  <line class="stars-tick" x1="<%= x %>" x2="<%= x %>" y1="<%= TY0 %>" y2="<%= TY1 %>"></line>
  <text x="<%= x %>" y="<%= TH - 6 %>" text-anchor="middle">'<%= String(y).slice(2) %></text>
<% } %>
  <path class="stars-area" d=""></path>
  <path class="stars-line" d=""><title></title></path>
</svg>
</figure>
<% } %>
</div>
<% } %>
<% if (showTiles || series.length) { %>
<% if (stats.updated) { %><p class="impact-note">Updated <time datetime="<%= stats.updated %>"><%= stats.updated_display %></time>.</p><% } %>
<% } %>
<div class="filter-controls">
  <input type="search" class="filter-search" placeholder="Search packages" aria-label="Search packages" data-filter-param="q">
  <select class="filter-select" aria-label="Filter by category" data-filter-key="category" data-filter-param="category">
    <option value="all">Any category</option>
<% for (const category of categories) { %>
    <option value="<%= category %>"><%= capitalise(category) %></option>
<% } %>
  </select>
  <select class="filter-select" aria-label="Filter by status" data-filter-key="status" data-filter-param="status">
    <option value="all">Any status</option>
<% for (const [status] of groups) { %>
    <option value="<%= status %>"><%= capitalise(status) %></option>
<% } %>
  </select>
<% if (collaborators.length) { %>
  <select class="filter-select" aria-label="Add a contributor to filter by" data-filter-key="collab" data-filter-param="with" data-filter-multi>
    <option value="all">Any contributor</option>
<% for (const [login, n] of collaborators) { %>
    <option value="<%= login.toLowerCase() %>"><%= nameOf(login) %> (<%= n %>)</option>
<% } %>
  </select>
<% } %>
<% if (startedYears.length) { %>
  <select class="filter-select" aria-label="Filter by year started" data-filter-key="started" data-filter-param="started">
    <option value="all">Started any year</option>
<% for (const y of startedYears) { %>
    <option value="<%= y %>">Started <%= y %></option>
<% } %>
  </select>
<% } %>
<% if (updatedYears.length) { %>
  <select class="filter-select" aria-label="Filter by year last updated" data-filter-key="updated" data-filter-param="updated">
    <option value="all">Updated any year</option>
<% for (const y of updatedYears) { %>
    <option value="<%= y %>">Updated <%= y %></option>
<% } %>
  </select>
<% } %>
</div>
<p class="filter-count" role="status" aria-live="polite"></p>

<nav class="section-bar" aria-label="Jump to a section">
  <a href="#packages-all" data-section="all">All <span class="section-n" data-count="all"><%= packages.length %></span></a>
<% for (const [status, pkgs] of groups) { %>
  <a href="#<%= status %>" data-section="<%= status %>"><%= capitalise(status) %> <span class="section-n" data-count="<%= status %>"><%= pkgs.length %></span></a>
<% } %>
  <a href="#built-on-epiaware">Built on EpiAware</a>
  <a href="#related-tools">Related tools</a>
</nav>
<span id="packages-all" class="section-anchor"></span>

<% for (const [status, pkgs] of groups) { %>
<section class="filter-group sw-section" id="<%= status %>" data-section="<%= status %>">
<h3 class="sw-section-title"><%= capitalise(status) %></h3>
<p class="sw-section-note"><%= statusLine[status] %></p>
<div class="sw-tiles">
<% for (const pkg of pkgs) {
  const info = infoOf(pkg);
  const repo = `https://github.com/${pkg.repo}`;
  const line = releaseLine(info);
  const shown = metrics(pkg, info);
%>
  <article class="sw-tile filter-item" tabindex="0" id="pkg-<%= extSlug(pkg.name) %>" aria-label="<%= pkg.name %>" data-category="<%= pkg.category %>" data-status="<%= status %>" data-started="<%= yearOf(info.created) ?? "" %>" data-updated="<%= yearOf(info.pushed) ?? "" %>" data-collab="<%= collabOf(info) %>" data-stars="<%= info.stars ?? 0 %>" data-installs="<%= info.installs ?? 0 %>" data-releases="<%= info.releases_count ?? 0 %>" data-dependents="<%= info.dependents ?? 0 %>" data-mentions="<%= info.mentions ?? 0 %>" data-longstanding="<%= yearsActive(info) >= 3 ? 1 : 0 %>" data-stars-months="<%= monthData(info, "star_months") %>" data-releases-months="<%= monthData(info, "release_months") %>">
<% if (info.logo && info.logo_dark) { %>
    <img class="pkg-logo light-only" src="<%= info.logo %>" alt="<%= pkg.name %>" loading="lazy">
    <img class="pkg-logo dark-only" src="<%= info.logo_dark %>" alt="<%= pkg.name %>" loading="lazy">
<% } else if (info.logo) { %>
    <img class="pkg-logo" src="<%= info.logo %>" alt="<%= pkg.name %>" loading="lazy">
<% } else { %>
    <span class="pkg-logo blank" aria-hidden="true"><%= pkg.name.charAt(0).toUpperCase() %></span>
<% } %>
    <h4 class="sw-name"><%= nameBreaks(pkg.name) %></h4>
<% if (tileStats(info).length) { %>
    <p class="sw-stats"><%= tileStats(info).map((t) => `<span>${t}</span>`).join("") %></p>
<% } %>
    <div class="sw-pop">
      <h4><a href="<%= pkg.docs %>"><%= pkg.name %></a></h4>
      <div class="card-meta">
        <span><%= capitalise(pkg.category) %></span>
        <% if (info.status) { %><span class="status-pill status-<%= info.status %>" title="<%= statusLine[status] %>"><%= info.status %></span><% } %>
        <% if (span(info)) { %><span title="<%= tips.years %>"><%= span(info) %></span><% } %>
      </div>
      <p class="desc"><%= pkg.description %></p>
<% if (shown.length) { %>
      <p class="card-links"><span class="sw-row"><%= shown.map(([text, tip, url]) => url ? `<a class="sw-metric" href="${url}" title="${tip}">${text}</a>` : `<span title="${tip}">${text}</span>`).join("") %></span></p>
<% } %>
<% if (line) { %>
      <p class="card-links"><%= line %></p>
<% } %>
<% if (usedBy.has(pkg.name)) { %>
      <p class="card-links">Used by <%= usedBy.get(pkg.name).map((name) => `<a href="#built-on-${extSlug(name)}">${name}</a>`).join(", ") %></p>
<% } %>
      <p class="card-links"><span class="sw-row"><a href="<%= pkg.docs %>">Docs</a><a href="<%= repo %>">Source</a><a href="<%= repo %>/issues">Issues</a><% if (info.feed) { %><a href="<%= info.feed %>" aria-label="<%= pkg.name %> release feed">RSS</a><% } %></span></p>
      <p class="sw-status-note"><%= statusLine[status] %></p>
    </div>
  </article>
<% } %>
</div>
</section>
<% } %>

<p class="filter-empty" hidden>No packages match those filters.</p>
</div>
<% if (checked.length) { %>
<p class="package-checked">Release details from GitHub and the General registry, checked <time datetime="<%= checked[0].checked %>"><%= checked[0].checked_display %></time>.</p>
<% } %>
```
