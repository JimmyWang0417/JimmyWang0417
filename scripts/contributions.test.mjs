import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { additions, authoredCommits, languagesFor, renderContribution } from "./contributions.mjs";

test("count source additions, excluding generated and vendored files", () => {
  const files = ["app.kt", "entry.ets", "lib.cpp", "include/lib.hpp", "dist/main.js",
    "cdnjs/chart.js", "script.min.js", "node_modules/x/index.ts", "input.out", "bundle.generated.py"];
  assert.deepEqual(additions([...files.map(filename => ({ filename, additions: 2 })),
    { filename: "a.py", additions: 123, patch: "@@ -0 +1 @@\n+# @generated" }]),
    { Kotlin: 2, ArkTS: 2, "C++": 4 });
});

test("deduplicate by SHA, including open PRs and unmerged branches, excluding others and merges", async () => {
  const commit = { author: { login: "me" }, parents: [{}], sha: "a", repository: { full_name: "org/main" } };
  const json = async path => {
    if (path.startsWith("search/commits")) return { items: [commit, { ...commit, parents: [{}, {}], sha: "merge" }] };
    if (path.startsWith("search/issues")) return { items: [{ number: 1, repository_url: "https://api.github.com/repos/org/main" }] };
    if (path.includes("/pulls/1/")) return [commit, { ...commit, sha: "b" }, { ...commit, sha: "c", author: null }];
    if (path.includes("/branches")) return [{ name: "feat/harmonyos" }];
    if (path.includes("sha=feat%2Fharmonyos")) return [{ ...commit, sha: "d" }];
    if (path.includes("sha=main")) return [commit];
    assert.fail(path);
  };
  const history = await authoredCommits(json, "me", [{ full_name: "me/dzhz", size: 1, fork: true, default_branch: "main" }]);
  assert.deepEqual([...history], [["a", "org/main"], ["b", "org/main"], ["d", "me/dzhz"]]);
});

test("page through files and reuse cached totals without counting stale commits", async t => {
  const cache = await mkdtemp(tmpdir() + "/test-languages-");
  t.after(() => rm(cache, { recursive: true }));
  const json = async path => ({ files: path.endsWith("&page=1")
    ? Array(100).fill({ filename: "main.py", additions: 1 })
    : [{ filename: "script.sh", additions: 100 }] });
  const commits = new Map([["a", "org/main"]]);
  const expected = [{ name: "Python", ratio: 50 }, { name: "Shell", ratio: 50 }];
  assert.deepEqual(await languagesFor(json, commits, cache), expected);
  assert.deepEqual(await languagesFor(assert.fail, commits, cache), expected);
  await assert.rejects(languagesFor(assert.fail, new Map(), cache), /No language/);
});

test("badges and links transition together as contribution types change", () => {
  const source = "<!-- org/a badge --><!-- /badge --><!-- org/a links --><!-- /links -->";
  const one = renderContribution(source, "org/a", "me", { issues: 1 });
  assert.match(one, /1_issue-/);
  assert.match(one, /a\/issues\?q=is%3Aissue%20author%3Ame/);
  const multi = renderContribution(one, "org/a", "me", { commits: 4, prs: 1, issues: 2 });
  assert.match(multi, /4_commits-/);
  assert.match(multi, /a\/commits\?author=me/);
  assert.match(multi, /a\/pulls.*1 PR<.*2 issues</);
  assert.equal(renderContribution(multi, "org/a", "me", {}), source);
  assert.throws(() => renderContribution("", "org/a", "me", {}), /Missing marker/);
});

test("split large commit searches into disjoint date ranges", async () => {
  const ranges = [];
  const json = async path => {
    if (path.startsWith("search/issues")) return { items: [] };
    const range = /author-date:([\d-]+)\.\.([\d-]+)/.exec(path);
    if (!range) return { total_count: 1001, items: [] };
    ranges.push(range);
    return { total_count: 0, items: [] };
  };
  await authoredCommits(json, "me", []);
  assert.equal(ranges.length, 2);
  assert.equal(Date.parse(ranges[1][1]) - Date.parse(ranges[0][2]), 86400000);
});

test("discussions work as a primary or additional contribution link", () => {
  const source = "<!-- org/a badge --><!-- /badge --><!-- org/a links --><!-- /links -->";
  const one = renderContribution(source, "org/a", "me", { discussions: 1 });
  assert.match(one, /1_discussion-/);
  assert.match(one, /discussions\?discussions_q=involves%3Ame/);
  const multi = renderContribution(one, "org/a", "me", { issues: 4, discussions: 3 });
  assert.match(multi, /4_issues-/);
  assert.match(multi, /3 discussions</);
  assert.equal(renderContribution(multi, "org/a", "me", { discussions: 0 }), source);
});
