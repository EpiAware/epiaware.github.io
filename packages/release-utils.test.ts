import assert from "node:assert/strict";
import {
  displayDate,
  esc,
  highestTag,
  latestLive,
  registryName,
  semver,
  slug,
  statusOf,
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
  assert.equal(slug("ComposableTuringIDModels.jl"), "composableturingidmodels-jl");
  assert.equal(slug("EpiAware/skills"), "epiaware-skills");
  assert.equal(slug("  EpiAware / skills! "), "epiaware-skills");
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
