<%
// Homepage "Core Packages" cards: packages marked `core: true` in
// packages.yml, with status and latest release from releases.yml.
// Rendered from index.qmd, so paths are prefixed with packages/.
const packages = items.filter((item) => item.core === true);
const data = new Map(items
  .filter((item) => item["release-package"] !== undefined)
  .map((item) => [item["release-package"], item]));
const esc = (text) => String(text).replace(/[&<>"]/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const day = (date) => new Intl.DateTimeFormat("en-GB", {
  day: "numeric", month: "short", year: "numeric", timeZone: "UTC",
}).format(new Date(date));
%>

```{=html}
<div class="core-packages-grid section-end-space">
<% for (const pkg of packages) {
  const info = data.get(pkg.name) ?? {};
  const r = info.release;
%>
  <div class="package-card box">
    <% if (info.logo) { %><img class="package-card-logo" src="packages/<%= info.logo %>" alt="" loading="lazy"><% } %>
    <h5><a class="panel-title" href="<%= pkg.docs %>"><%= pkg.name %> <i class="bi bi-box-arrow-up-right" style="font-size: 0.4em;"></i></a></h5>
    <p><%= pkg.summary ?? pkg.description %></p>
    <div class="package-card-meta">
      <% if (info.status) { %><span class="status-pill status-<%= info.status %>"><%= info.status %></span><% } %>
      <% if (r) { %><a href="<%= esc(r.url) %>"><%= esc(r.version) %></a><% if (r.date) { %> <time datetime="<%= r.date %>"><%= day(r.date) %></time><% } %><% } else if (info.registered) { %>v<%= esc(info.registered) %><% } %>
    </div>
  </div>
<% } %>
</div>
```
