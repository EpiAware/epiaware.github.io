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

// Julia General registry package name: explicit `package` override when a
// repository is not named `<Package>.jl` (for example EpiAware/skills ->
// EpiAwareSkills), otherwise `name` without a trailing `.jl`.
export const registryName = (
  pkg: { name: string; package?: string },
): string => (pkg.package ?? pkg.name).replace(/\.jl$/, "");
