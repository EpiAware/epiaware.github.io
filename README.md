# epiaware.github.io

Source for the [EpiAware](https://github.com/EpiAware) organisation website — the
meta-site for a composable Julia ecosystem for infectious disease modelling.

The site is the ecosystem's shared front door: an inventory of every package
linking out to its own documentation, the approaches that tie them together,
and org-level material (using Julia, FAQ, contributing, developer, funding,
getting involved) alongside a gallery and team page.

## Build

The site is built with [Quarto](https://quarto.org/).

```bash
quarto preview      # live local preview
quarto render       # build into _site/
```

Every push and pull request builds the site in CI
(`.github/workflows/publish.yml`), so a broken build is caught before merge.
Pushes to `main` deploy it to GitHub Pages.

## Adding a package

Add an entry to `packages/packages.yml` with the package name, repository,
documentation URL, category (`modelling`, `distributions`, or
`infrastructure`) and a one-sentence description, then open a pull request.
Set `core: true` and a short `summary` to show it on the homepage too.
The packages page and the homepage cards are both rendered from this file.

Status, latest release, logo and release feed are filled in at build time by
`packages/fetch-releases.ts`, a Quarto pre-render script.
Status comes from the General registry: unregistered packages are
experimental, `0.x` releases are maturing, and `1.0` and later are stable.
The script contacts GitHub only in GitHub Actions or when
`EPIAWARE_REFRESH_PACKAGES=1` is set, and keeps the last known values in
`packages/releases.yml`, `packages/logos/` and `packages/feeds/`.
If GitHub cannot be reached the build uses those, so it never fails on them.
To refresh the snapshot locally:

```bash
EPIAWARE_REFRESH_PACKAGES=1 GITHUB_TOKEN=$(gh auth token) quarto render
```

The publish workflow also runs daily, so new releases appear without a commit.

The pure helpers in `packages/release-utils.ts` have tests, which CI runs with `deno test packages/`.

### Package network

`packages/network.qmd` draws how the packages depend on each other.
Each package's layer and support tier live in `packages/ecosystem.yml`; edit that file, not the page.
`packages/fetch-network.ts`, a second pre-render script, reads each package's `Project.toml` for the edges, from its main branch as that is what users install, and writes `packages/network.json`.
It follows the same refresh rules as the release data above and keeps the last known edges when a `Project.toml` cannot be read.
A mistake in `ecosystem.yml`, such as an unknown layer or tier, fails the build.
Packages in `packages.yml` that `ecosystem.yml` does not place are listed under the graph as not yet placed.
Packages in `packages/built-on.yml` join the downstream layer, and an R package there uses its `builds-on` and `works-with` lists.

## Structure

- `index.qmd` — home
- `packages/` — the ecosystem inventory: `packages.yml` (package details),
  `index.qmd` (the filterable table) and the release data, logos and feeds,
  plus `ecosystem.yml` and `network.qmd` (the package network)
- `approaches/` — the modelling approaches (composed distributions, composable
  Turing models, composable recurrences) and their shared overview
- `tutorials/index.qmd` — a filterable listing of runnable tutorials, each
  living in its own package's documentation
- `gallery.qmd`, `team.qmd`, `funding.qmd`, `get-involved.qmd`, `community.qmd`
- `using-julia.qmd`, `faq.qmd`, `contributing.qmd`, `developer.qmd` — org-level guides
- `news/` — blog posts
- `theme-light.scss`, `theme-dark.scss`, `styles.css` — theme
- `assets/img/logo.svg` — org logo

## Custom domain

The site is served at `https://epiaware.github.io`. To use a custom domain
(e.g. `epiaware.org`), add a `CNAME` file and update `site-url` in `_quarto.yml`.
