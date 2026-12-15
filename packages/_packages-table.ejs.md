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
// Impact totals written by fetch-releases.ts to stats.yml. The tiles add up
// the packages shown, so they follow the filters, except people, which is a
// count of everyone across all packages.
const stats = items.find((item) => item["stats-summary"]) ?? null;
const fmt = (n) => Number(n).toLocaleString("en-GB");
const tiles = stats ? [
  { key: "stars", label: "GitHub stars" },
  { key: "installs", label: "Julia installs" },
  { key: "releases", label: "releases" },
  { key: "dependents", label: "packages depend on ours" },
].filter((t) => stats[t.key]) : [];
const statsLine = (info) => [
  info.stars ? `★ ${fmt(info.stars)}` : null,
  info.installs ? `${fmt(info.installs)} installs` : null,
  info.releases_count ? `${fmt(info.releases_count)} ${info.releases_count === 1 ? "release" : "releases"}` : null,
  info.dependents ? `used by ${fmt(info.dependents)}` : null,
  info.people ? `${fmt(info.people)} ${info.people === 1 ? "person" : "people"}` : null,
  info.created ? `since ${String(info.created).slice(0, 4)}` : null,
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
<div class="filter-table-wrap">
<% if (tiles.length) { %>
<div class="impact-tiles">
<% for (const t of tiles) { %>
  <div class="impact-tile"><span class="impact-n" data-sum="<%= t.key %>"><%= fmt(stats[t.key]) %></span><span class="impact-l"><%= t.label %></span></div>
<% } %>
<% if (stats.people) { %>
  <div class="impact-tile"><span class="impact-n"><%= fmt(stats.people) %></span><span class="impact-l">people opened issues or pull requests</span></div>
<% } %>
</div>
<p class="impact-note">Totals for the packages shown, so they follow the filters; people counts everyone across all packages. Installs are unique users of the Julia package server, leaving out CI. Packages depending on ours are other General registry packages. Updated <time datetime="<%= stats.updated %>"><%= stats.updated_display %></time>.</p>
<% } %>
<div class="filter-controls">
  <input type="search" class="filter-search"
         placeholder="Search packages" aria-label="Search packages">
  <div class="filter-buttons" role="group" aria-label="Filter packages by category">
    <button class="filter-btn is-active" data-category="all">All</button>
<% for (const category of categories) { %>
    <button class="filter-btn" data-category="<%= category %>"><%= capitalise(category) %></button>
<% } %>
  </div>
  <div class="filter-buttons" role="group" aria-label="Filter packages by status">
    <button class="filter-btn is-active" data-status="all">Any status</button>
<% for (const [status] of groups) { %>
    <button class="filter-btn" data-status="<%= status %>"><%= capitalise(status) %></button>
<% } %>
  </div>
</div>

<table class="data-table package-table caption-top table" data-quarto-disable-processing="true">
  <thead>
    <tr><th scope="col">Package</th><th scope="col">What it does</th></tr>
  </thead>
<% for (const [status, pkgs] of groups) { %>
  <tbody data-status="<%= status %>">
    <tr class="status-heading"><th scope="rowgroup" colspan="2"><%= capitalise(status) %></th></tr>
<% for (const pkg of pkgs) {
  const info = data.get(pkg.name) ?? {};
  const repo = `https://github.com/${pkg.repo}`;
  const line = releaseLine(info);
%>
    <tr data-category="<%= pkg.category %>" data-status="<%= status %>" data-stars="<%= info.stars ?? 0 %>" data-installs="<%= info.installs ?? 0 %>" data-releases="<%= info.releases_count ?? 0 %>" data-dependents="<%= info.dependents ?? 0 %>">
      <td class="data-name">
        <span class="package-logo"><% if (info.logo) { %><img src="<%= info.logo %>" alt="" loading="lazy"><% } %></span>
        <a href="<%= pkg.docs %>"><%= pkg.name %></a>
        <% if (info.status) { %><span class="status-pill status-<%= info.status %>"><%= info.status %></span><% } %>
      </td>
      <td>
        <%= pkg.description %>
        <div class="package-status-line"><%= statusLine[status] %></div>
        <% const line2 = statsLine(info); if (line2.length) { %><div class="package-stats"><%= line2.join(" · ") %></div><% } %>
        <div class="package-meta">
          <span class="package-links">
            <a href="<%= pkg.docs %>" aria-label="<%= pkg.name %> documentation">Docs</a>
            <a href="<%= repo %>" aria-label="<%= pkg.name %> on GitHub">GitHub</a>
            <a href="<%= repo %>/issues" aria-label="<%= pkg.name %> issues">Issues</a>
            <% if (info.feed) { %><a href="<%= info.feed %>" aria-label="<%= pkg.name %> release feed">RSS</a><% } %>
          </span>
          <% if (line) { %><span class="package-release"><%= line %></span><% } %>
          <% if (usedBy.has(pkg.name)) { %><span class="package-release">Used by <%= usedBy.get(pkg.name).map((name) => `<a href="#built-on-${extSlug(name)}">${name}</a>`).join(", ") %></span><% } %>
        </div>
      </td>
    </tr>
<% } %>
  </tbody>
<% } %>
</table>

<p class="filter-empty" hidden>No packages match that search.</p>
</div>
<% if (checked.length) { %>
<p class="package-checked">Release details from GitHub and the General registry, checked <time datetime="<%= checked[0].checked %>"><%= checked[0].checked_display %></time>.</p>
<% } %>
```
