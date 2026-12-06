<%
// Renders the packages table from packages.yml (entries with a `category`)
// and releases.yml (entries with a `release-package`), written at build time
// by fetch-releases.ts. Paths are relative to packages/.
const packages = items.filter((item) => item.category !== undefined);
const data = new Map(items
  .filter((item) => item["release-package"] !== undefined)
  .map((item) => [item["release-package"], item]));
const esc = (text) => String(text).replace(/[&<>"]/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const day = (date) => new Intl.DateTimeFormat("en-GB", {
  day: "numeric", month: "short", year: "numeric", timeZone: "UTC",
}).format(new Date(date));
const releaseLine = (info) => {
  const r = info.release;
  if (r) {
    const label = r.source === "tag" ? "Latest tag" : "Latest release";
    const when = r.date
      ? ` <time datetime="${r.date}">${day(r.date)}</time>` : "";
    return `${label}: <a href="${esc(r.url)}">${esc(r.version)}</a>${when}`;
  }
  if (info.registered) return `Registered version: v${esc(info.registered)}`;
  if (info.checked) return "No release yet";
  return "";
};
const checked = [...data.values()].map((d) => d.checked).filter(Boolean).sort();
const categories = [...new Set(packages.map((pkg) => pkg.category))];
const capitalise = (word) => word.charAt(0).toUpperCase() + word.slice(1);
%>

```{=html}
<div class="filter-table-wrap">
<div class="filter-controls">
  <input type="search" class="filter-search"
         placeholder="Search packages" aria-label="Search packages">
  <div class="filter-buttons" role="group" aria-label="Filter packages by category">
    <button class="filter-btn is-active" data-category="all">All</button>
<% for (const category of categories) { %>
    <button class="filter-btn" data-category="<%= category %>"><%= capitalise(category) %></button>
<% } %>
  </div>
</div>

<table class="data-table package-table caption-top table" data-quarto-disable-processing="true">
  <thead>
    <tr><th scope="col">Package</th><th scope="col">What it does</th></tr>
  </thead>
  <tbody>
<% for (const pkg of packages) {
  const info = data.get(pkg.name) ?? {};
  const repo = `https://github.com/${pkg.repo}`;
  const line = releaseLine(info);
%>
    <tr data-category="<%= pkg.category %>">
      <td class="data-name">
        <span class="package-logo"><% if (info.logo) { %><img src="<%= info.logo %>" alt="" loading="lazy"><% } %></span>
        <a href="<%= pkg.docs %>"><%= pkg.name %></a>
        <% if (info.status) { %><span class="status-pill status-<%= info.status %>"><%= info.status %></span><% } %>
      </td>
      <td>
        <%= pkg.description %>
        <div class="package-meta">
          <span class="package-links">
            <a href="<%= pkg.docs %>" aria-label="<%= pkg.name %> documentation">Docs</a>
            <a href="<%= repo %>" aria-label="<%= pkg.name %> on GitHub">GitHub</a>
            <a href="<%= repo %>/issues" aria-label="<%= pkg.name %> issues">Issues</a>
            <% if (info.feed) { %><a href="<%= info.feed %>" aria-label="<%= pkg.name %> release feed">RSS</a><% } %>
          </span>
          <% if (line) { %><span class="package-release"><%= line %></span><% } %>
        </div>
      </td>
    </tr>
<% } %>
  </tbody>
</table>

<p class="filter-empty" hidden>No packages match that search.</p>
</div>
<% if (checked.length) { %>
<p class="package-checked">Release details from GitHub and the General registry, checked <time datetime="<%= checked[0] %>"><%= day(checked[0]) %></time>.</p>
<% } %>
```
