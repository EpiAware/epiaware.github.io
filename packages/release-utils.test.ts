import assert from "node:assert/strict";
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
  people,
  registryName,
  requestColumns,
  semver,
  slug,
  statusOf,
  TarReader,
  yearsActive,
} from "./release-utils.ts";

Deno.test("semver parses plain and v-prefixed versions only", () => {
  assert.deepEqual(semver("1.2.3"), [1, 2, 3]);
  assert.deepEqual(semver("v1.2.3"), [1, 2, 3]);
  assert.equal(semver("1.2.3-rc1"), null);
  assert.equal(semver("1.2"), null);
  assert.equal(semver("release-1.2.3"), null);
});

Deno.test("statusOf follows the registered version", () => {
  assert.equal(statusOf(null), "experimental");
  assert.equal(statusOf("0.9.9"), "maturing");
  assert.equal(statusOf("1.0.0"), "stable");
  assert.equal(statusOf("12.0.1"), "stable");
});

Deno.test("latestLive skips yanked versions", () => {
  const versions = {
    "0.9.0": {},
    "1.1.0": {},
    "1.2.0": { yanked: true },
    "0.10.0": {},
  };
  assert.equal(latestLive(versions), "1.1.0");
  assert.equal(latestLive({ "0.1.0": { yanked: true } }), null);
  assert.equal(latestLive({}), null);
});

Deno.test("latestLive compares numerically, not as text", () => {
  assert.equal(latestLive({ "0.9.0": {}, "0.10.0": {} }), "0.10.0");
});

Deno.test("highestTag picks the highest version and ignores others", () => {
  const tags = [
    { name: "v0.2.0" },
    { name: "v0.10.0" },
    { name: "v1.0.0-rc1" },
    { name: "docs-preview" },
  ];
  assert.equal(highestTag(tags)?.name, "v0.10.0");
  assert.equal(highestTag([{ name: "nightly" }]), null);
});

Deno.test("esc escapes HTML and XML specials", () => {
  assert.equal(
    esc(`<a href="x">&</a>`),
    "&lt;a href=&quot;x&quot;&gt;&amp;&lt;/a&gt;",
  );
});

Deno.test("displayDate formats in UK style, in UTC", () => {
  assert.equal(displayDate("2026-08-14"), "14 Aug 2026");
});

Deno.test("slug turns package and repo names into safe filename stems", () => {
  assert.equal(
    slug("ComposableTuringIDModels.jl"),
    "composableturingidmodels-jl",
  );
  assert.equal(slug("EpiAware/skills"), "epiaware-skills");
  assert.equal(slug("  EpiAware / skills! "), "epiaware-skills");
});

Deno.test("darkLogoPath adds a -dark suffix before the extension", () => {
  assert.equal(
    darkLogoPath("docs/src/assets/logo.svg"),
    "docs/src/assets/logo-dark.svg",
  );
  assert.equal(
    darkLogoPath("assets/v1.2/mark.svg"),
    "assets/v1.2/mark-dark.svg",
  );
  assert.equal(darkLogoPath("assets/logo"), "assets/logo-dark");
});

Deno.test("registryName uses explicit package override or strips .jl", () => {
  assert.equal(
    registryName({ name: "ComposableTuringIDModels.jl" }),
    "ComposableTuringIDModels",
  );
  assert.equal(
    registryName({ name: "EpiAware/skills", package: "EpiAwareSkills" }),
    "EpiAwareSkills",
  );
  assert.equal(
    registryName({ name: "EpiAware/skills", package: "EpiAwareSkills.jl" }),
    "EpiAwareSkills",
  );
});

Deno.test("isPerson leaves out bots and automation accounts", () => {
  assert.equal(isPerson({ login: "seabbs", type: "User" }), true);
  assert.equal(isPerson({ login: "dependabot[bot]", type: "Bot" }), false);
  assert.equal(isPerson({ login: "github-actions", type: "User" }), false);
  assert.equal(isPerson({ login: "Claude", type: "User" }), false);
  assert.equal(isPerson(null), false);
});

Deno.test("isPerson treats logins ending in -bot as automation", () => {
  assert.equal(isPerson({ login: "sbfnk-bot", type: "User" }), false);
  assert.equal(isPerson({ login: "Some-Bot", type: "User" }), false);
  assert.equal(isPerson({ login: "sbfnk", type: "User" }), true);
  assert.equal(isPerson({ login: "robotics", type: "User" }), true);
});

Deno.test("installRow counts successful requests from people only", () => {
  const cols = requestColumns(
    '"package_uuid","status","client_type","request_addrs","date"',
  );
  const uuids = new Set(["u1"]);
  assert.deepEqual(installRow("u1,200,user,42,x", cols, uuids), ["u1", 42]);
  assert.deepEqual(installRow('"u1","302","user","7","x"', cols, uuids), [
    "u1",
    7,
  ]);
  assert.equal(installRow("u1,200,ci,42,x", cols, uuids), null);
  assert.equal(installRow("u1,404,user,42,x", cols, uuids), null);
  assert.equal(installRow("u2,200,user,42,x", cols, uuids), null);
  assert.equal(installRow("u1,200,user", cols, uuids), null);
  assert.throws(() => requestColumns("package_uuid,status"));
});

// A minimal ustar archive of the given files, as the registry tarball is.
function tar(files: Record<string, string>): Uint8Array {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  for (const [name, text] of Object.entries(files)) {
    const body = enc.encode(text);
    const head = new Uint8Array(512);
    head.set(enc.encode(name), 0);
    head.set(enc.encode(body.length.toString(8).padStart(11, "0")), 124);
    head.set(enc.encode("0"), 156);
    parts.push(head, body, new Uint8Array((512 - body.length % 512) % 512));
  }
  parts.push(new Uint8Array(1024));
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

Deno.test("TarReader yields wanted files across chunk boundaries", () => {
  const bytes = tar({
    "A/Alpha/Deps.toml": 'Foo = "u1"\n',
    "A/Alpha/Package.toml": 'name = "Alpha"\n',
    "B/Beta/WeakDeps.toml": 'Bar = "u2"\n',
  });
  const reader = new TarReader((p) => dependentName(p) !== null);
  const seen: string[] = [];
  for (let at = 0; at < bytes.length; at += 300) {
    for (const f of reader.push(bytes.subarray(at, at + 300))) {
      seen.push(`${f.path}=${f.text.trim()}`);
    }
  }
  assert.deepEqual(seen, [
    'A/Alpha/Deps.toml=Foo = "u1"',
    'B/Beta/WeakDeps.toml=Bar = "u2"',
  ]);
});

Deno.test("dependentName reads the package from a registry path", () => {
  assert.equal(
    dependentName("C/CensoredDistributions/Deps.toml"),
    "CensoredDistributions",
  );
  assert.equal(dependentName("W/Wren/WeakDeps.toml"), "Wren");
  assert.equal(dependentName("C/Foo/Package.toml"), null);
});

Deno.test("monthCounts groups stamps by month in date order", () => {
  assert.deepEqual(
    monthCounts([
      "2025-03-02T10:00:00Z",
      "2024-11-30",
      "2025-03-31T23:59:59Z",
      null,
      "not a date",
    ]),
    { "2024-11": 1, "2025-03": 2 },
  );
  assert.deepEqual(Object.keys(monthCounts(["2025-02-01", "2024-12-01"])), [
    "2024-12",
    "2025-02",
  ]);
});

Deno.test("mentionsQuery searches for using outside the owner", () => {
  assert.equal(
    mentionsQuery("CensoredDistributions", "EpiAware"),
    '"using CensoredDistributions" -org:EpiAware',
  );
});

Deno.test("people keeps contributors who are not bots", () => {
  assert.deepEqual(
    people([
      { login: "seabbs", type: "User" },
      { login: "dependabot[bot]", type: "Bot" },
      { login: "seabbs-bot", type: "User" },
      { login: "sbfnk-bot", type: "User" },
      { login: "SamuelBrand1", type: "User" },
    ]),
    ["seabbs", "SamuelBrand1"],
  );
});

Deno.test("yearsActive measures creation to latest push", () => {
  assert.equal(yearsActive("2021-01-01", null), 0);
  assert.ok(Math.abs(yearsActive("2021-01-01", "2024-01-01") - 3) < 0.01);
  assert.equal(yearsActive("2024-01-01", "2023-01-01"), 0);
});
