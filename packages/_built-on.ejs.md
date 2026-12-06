<%
// Renders built-on.yml (entries with `part-of`), linking the EpiAware
// packages each one uses to their docs from packages.yml.
const docs = new Map(items
  .filter((item) => item.category !== undefined)
  .map((item) => [item.name, item.docs]));
const external = items.filter((item) => item["part-of"] !== undefined);
const slug = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
for (const ext of external) {
  for (const name of [...(ext["builds-on"] ?? []), ...(ext["works-with"] ?? [])]) {
    if (!docs.has(name)) {
      throw new Error(`built-on.yml: ${ext.name} names ${name}, which is not in packages.yml`);
    }
  }
}
const links = (names) => (names ?? [])
  .map((name) => `<a href="${docs.get(name)}">${name}</a>`).join(", ");
%>

```{=html}
<table class="data-table package-table caption-top table" data-quarto-disable-processing="true">
  <thead>
    <tr><th scope="col">Package</th><th scope="col">What it does</th></tr>
  </thead>
  <tbody>
<% for (const ext of external) {
  const repo = `https://github.com/${ext.repo}`;
%>
    <tr id="built-on-<%= slug(ext.name) %>">
      <td class="data-name">
        <a href="<%= ext.docs ?? repo %>"><%= ext.name %></a>
        <span class="language-pill"><%= ext.language %></span>
        <div class="built-on-by">by <%= ext["part-of"] %></div>
      </td>
      <td>
        <%= ext.description %>
        <div class="package-meta">
          <span class="package-links">
            <% if (ext.docs) { %><a href="<%= ext.docs %>" aria-label="<%= ext.name %> documentation">Docs</a><% } %>
            <a href="<%= repo %>" aria-label="<%= ext.name %> on GitHub">GitHub</a>
          </span>
          <% if (ext["builds-on"]) { %><span class="package-release">Builds on <%= links(ext["builds-on"]) %></span><% } %>
          <% if (ext["works-with"]) { %><span class="package-release">Works with <%= links(ext["works-with"]) %></span><% } %>
        </div>
      </td>
    </tr>
<% } %>
  </tbody>
</table>
```
