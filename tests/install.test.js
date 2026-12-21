"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const SCRIPT = path.join(
  __dirname, "..", "skills", "skill-auto-installer", "scripts", "install.js"
);
const {
  normalizeMode,
  frontmatterName,
  canonicalEntries,
  manifestDigest,
} = require(SCRIPT);

const IS_WIN = process.platform === "win32";
const tempRoots = [];

function makeHome(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "sai-test-"));
  tempRoots.push(root);
  if (t && typeof t.after === "function") {
    t.after(() => {
      try { fs.rmSync(root, { recursive: true, force: true }); } catch { /* ignore */ }
    });
  }
  return root;
}

function writeSkill(dir, name, extra = {}) {
  fs.mkdirSync(dir, { recursive: true });
  const description = extra.description || `${name} demo skill`;
  fs.writeFileSync(
    path.join(dir, "SKILL.md"),
    `---\nname: ${name}\ndescription: ${description}\n---\n# ${name}\n`,
    "utf8"
  );
  for (const [rel, content] of Object.entries(extra.files || {})) {
    const file = path.join(dir, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content, "utf8");
  }
}

function marketplaceSkill(home, marketplace, layout, name) {
  const base = path.join(home, ".claude", "plugins", "marketplaces", marketplace);
  const dir = layout === "plugin"
    ? path.join(base, "plugins", "some-plugin", "skills", name)
    : path.join(base, "skills", name);
  writeSkill(dir, name);
  return dir;
}

function run(home, args) {
  const result = spawnSync(process.execPath, [SCRIPT, ...args], {
    encoding: "utf8",
    env: { ...process.env, HOME: home, USERPROFILE: home },
  });
  let json = null;
  try {
    json = JSON.parse(result.stdout);
  } catch {
    // leave null; assertion will show stdout
  }
  return { code: result.status, json, stdout: result.stdout, stderr: result.stderr };
}

function skillsDir(home) {
  return path.join(home, ".claude", "skills");
}

test("normalizeMode strips group/other write and special bits", () => {
  assert.equal(normalizeMode(0o666), 0o644);
  assert.equal(normalizeMode(0o777), 0o755);
  assert.equal(normalizeMode(0o775), 0o755);
  assert.equal(normalizeMode(0o4755), 0o755);
  assert.equal(normalizeMode(0o7777 & 0o777), 0o755);
});

test("frontmatterName parses quoted and plain names", () => {
  assert.equal(frontmatterName("---\nname: pdf\ndescription: x\n---\n# PDF\n"), "pdf");
  assert.equal(frontmatterName("---\nname: \"frontend-design\"\n---\n"), "frontend-design");
  assert.equal(frontmatterName("---\nname: pdf # inline comment\n---\n"), "pdf");
  assert.equal(frontmatterName("---\nname: \"pdf\" # comment\n---\n"), "pdf");
  assert.equal(frontmatterName("---\nname: 'pdf''s'\n---\n"), "pdf's");
  assert.equal(frontmatterName("---\nname: \"pdf's\"\n---\n"), "pdf's");
  assert.equal(frontmatterName("---\nname: 'pdf' garbage\n---\n"), null);
  assert.equal(frontmatterName("---\nname: \"pdf\n---\n"), null);
  assert.equal(frontmatterName("---\nname: \"pdf\\n\"\n---\n"), "pdf\n");
  assert.equal(frontmatterName("---\nname: \" pdf \"\n---\n"), " pdf ");
  assert.equal(frontmatterName("# no frontmatter\n"), null);
});

test("escaped whitespace in a quoted name does not pass validation", (t) => {
  const home = makeHome(t);
  const dir = path.join(
    home, ".claude", "plugins", "marketplaces", "m1", "skills", "pdf"
  );
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "SKILL.md"), "---\nname: \"pdf\\n\"\n---\n", "utf8");
  const res = run(home, ["inspect", "pdf"]);
  assert.equal(res.code, 1);
  assert.equal(res.json.code, "NAME_MISMATCH");
});

test("a quoted mismatched name does not pass validation", (t) => {
  const home = makeHome(t);
  const dir = path.join(
    home, ".claude", "plugins", "marketplaces", "m1", "skills", "pdf"
  );
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "SKILL.md"), "---\nname: 'pdf''s'\n---\n", "utf8");
  const res = run(home, ["inspect", "pdf"]);
  assert.equal(res.code, 1);
  assert.equal(res.json.code, "NAME_MISMATCH");
});

test("allowlist rejects unknown or path-like skill names", (t) => {
  const home = makeHome(t);
  for (const bad of ["../pdf", "evil", "PDF", "pdf/../../x", ""]) {
    const res = run(home, ["inspect", bad]);
    assert.equal(res.code, 1, `expected failure for ${JSON.stringify(bad)}`);
    assert.equal(res.json.status, "error");
    assert.equal(res.json.code, "INVALID_SKILL_NAME");
  }
});

test("inspect reports installed when SKILL.md exists", (t) => {
  const home = makeHome(t);
  const dir = path.join(skillsDir(home), "pdf");
  writeSkill(dir, "pdf");
  const res = run(home, ["inspect", "pdf"]);
  assert.equal(res.code, 0);
  assert.equal(res.json.status, "installed");
});

test("inspect reports blocked_existing for a destination without SKILL.md", (t) => {
  const home = makeHome(t);
  const dir = path.join(skillsDir(home), "pdf");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "marker.txt"), "keep me");
  const res = run(home, ["inspect", "pdf"]);
  assert.equal(res.code, 0);
  assert.equal(res.json.status, "blocked_existing");
  assert.equal(fs.readFileSync(path.join(dir, "marker.txt"), "utf8"), "keep me");
});

test("inspect reports not_found when no marketplace has the skill", (t) => {
  const home = makeHome(t);
  const res = run(home, ["inspect", "pdf"]);
  assert.equal(res.code, 0);
  assert.equal(res.json.status, "not_found");
});

test("discovery supports top-level and plugin-packaged layouts", (t) => {
  const homeTop = makeHome(t);
  const top = marketplaceSkill(homeTop, "official", "top", "pdf");
  let res = run(homeTop, ["inspect", "pdf"]);
  assert.equal(res.code, 0);
  assert.equal(res.json.status, "ready");
  assert.equal(path.resolve(res.json.source), path.resolve(top));
  run(homeTop, ["discard", res.json.snapshotDir]);

  const homePlugin = makeHome(t);
  const pluginSkill = marketplaceSkill(homePlugin, "toolkit", "plugin", "pdf");
  // A same-named plugin folder without SKILL.md must be ignored.
  fs.mkdirSync(
    path.join(homePlugin, ".claude", "plugins", "marketplaces", "toolkit", "plugins", "pdf"),
    { recursive: true }
  );
  res = run(homePlugin, ["inspect", "pdf"]);
  assert.equal(res.code, 0);
  assert.equal(res.json.status, "ready");
  assert.equal(path.resolve(res.json.source), path.resolve(pluginSkill));
  run(homePlugin, ["discard", res.json.snapshotDir]);
});

test("multiple candidates require --source selection", (t) => {
  const home = makeHome(t);
  const a = marketplaceSkill(home, "m1", "top", "pdf");
  const b = marketplaceSkill(home, "m2", "plugin", "pdf");
  let res = run(home, ["inspect", "pdf"]);
  assert.equal(res.code, 0);
  assert.equal(res.json.status, "multiple");
  assert.equal(res.json.candidates.length, 2);

  res = run(home, ["inspect", "pdf", "--source", b]);
  assert.equal(res.code, 0);
  assert.equal(res.json.status, "ready");
  assert.equal(path.resolve(res.json.source), path.resolve(b));
  run(home, ["discard", res.json.snapshotDir]);

  res = run(home, ["inspect", "pdf", "--source", path.join(home, "not-a-candidate")]);
  assert.equal(res.code, 1);
  assert.equal(res.json.code, "SOURCE_NOT_FOUND");
  assert.ok(fs.existsSync(a));
});

test("SKILL.md frontmatter name must match the requested skill", (t) => {
  const home = makeHome(t);
  const dir = path.join(
    home, ".claude", "plugins", "marketplaces", "m1", "skills", "pdf"
  );
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "SKILL.md"), "---\nname: docx\n---\n", "utf8");
  const res = run(home, ["inspect", "pdf"]);
  assert.equal(res.code, 1);
  assert.equal(res.json.code, "NAME_MISMATCH");
});

test("symlinks inside a skill are rejected", (t) => {
  if (IS_WIN) {
    // Symlink creation may require Developer Mode; skip if unavailable.
    try {
      const probeDir = makeHome(t);
      fs.writeFileSync(path.join(probeDir, "target.txt"), "x");
      fs.symlinkSync(path.join(probeDir, "target.txt"), path.join(probeDir, "link.txt"));
    } catch {
      t.skip("symlink creation is not permitted on this Windows host");
      return;
    }
  }
  const home = makeHome(t);
  const dir = marketplaceSkill(home, "m1", "top", "pdf");
  const outside = path.join(home, "outside.txt");
  fs.writeFileSync(outside, "secret");
  fs.symlinkSync(outside, path.join(dir, "link.txt"));
  const res = run(home, ["inspect", "pdf"]);
  assert.equal(res.code, 1);
  assert.equal(res.json.code, "NON_REGULAR_ENTRY");
});

test("inspect produces a deterministic manifest with hashes and sizes", (t) => {
  const home = makeHome(t);
  marketplaceSkill(home, "m1", "top", "pdf");
  const res = run(home, ["inspect", "pdf"]);
  assert.equal(res.code, 0);
  assert.equal(res.json.status, "ready");
  const paths = res.json.entries.map((e) => e.path);
  assert.deepEqual(paths, [...paths].sort());
  const md = res.json.entries.find((e) => e.path === "SKILL.md");
  assert.equal(md.type, "file");
  assert.match(md.sha256, /^[0-9a-f]{64}$/);
  assert.ok(md.size > 0);
  assert.equal(res.json.manifestDigest, manifestDigest(res.json.entries));
  assert.deepEqual(canonicalEntries(res.json.entries), res.json.entries);
  run(home, ["discard", res.json.snapshotDir]);
});

test("publish installs the complete tree, removes staging/snapshot and logs", (t) => {
  const home = makeHome(t);
  const dir = marketplaceSkill(home, "m1", "plugin", "pdf");
  fs.writeFileSync(path.join(dir, "helper.txt"), "helper");
  const inspect = run(home, ["inspect", "pdf"]);
  assert.equal(inspect.json.status, "ready");

  const publish = run(home, [
    "publish", "pdf", inspect.json.snapshotDir, "--trigger", "生成PDF报告",
  ]);
  assert.equal(publish.code, 0, publish.stdout);
  assert.equal(publish.json.status, "success");
  assert.equal(publish.json.logged, true);

  const dst = path.join(skillsDir(home), "pdf");
  assert.ok(fs.existsSync(path.join(dst, "SKILL.md")));
  assert.equal(fs.readFileSync(path.join(dst, "helper.txt"), "utf8"), "helper");
  assert.deepEqual(fs.readdirSync(skillsDir(home)), ["pdf"]);
  assert.equal(fs.existsSync(inspect.json.snapshotDir), false);

  const log = fs.readFileSync(
    path.join(home, ".claude", "skill-auto-installer.log"), "utf8"
  );
  assert.match(log, /ACTION=install SKILL=pdf /);
  assert.match(log, /TRIGGER=生成PDF报告 /);
  assert.match(log, /STATUS=success CONFIRMED=yes/);
});

test("publish refuses an existing destination without overwriting or nesting", (t) => {
  const home = makeHome(t);
  marketplaceSkill(home, "m1", "top", "pdf");
  const inspect = run(home, ["inspect", "pdf"]);
  assert.equal(inspect.json.status, "ready");

  const dst = path.join(skillsDir(home), "pdf");
  fs.mkdirSync(dst, { recursive: true });
  fs.writeFileSync(path.join(dst, "marker.txt"), "do not touch");

  const publish = run(home, ["publish", "pdf", inspect.json.snapshotDir]);
  assert.equal(publish.code, 1);
  assert.equal(publish.json.code, "ALREADY_EXISTS");
  assert.equal(fs.readFileSync(path.join(dst, "marker.txt"), "utf8"), "do not touch");
  assert.equal(fs.existsSync(path.join(dst, "SKILL.md")), false);
  assert.equal(fs.existsSync(path.join(dst, "pdf")), false);
  assert.deepEqual(fs.readdirSync(skillsDir(home)), ["pdf"]);
  // Snapshot is preserved for retry/discard after ALREADY_EXISTS.
  assert.ok(fs.existsSync(inspect.json.snapshotDir));
  run(home, ["discard", inspect.json.snapshotDir]);
});

test("publish rejects snapshot changes made after approval", (t) => {
  const home = makeHome(t);
  marketplaceSkill(home, "m1", "top", "pdf");
  const inspect = run(home, ["inspect", "pdf"]);
  assert.equal(inspect.json.status, "ready");

  const snapSkill = path.join(inspect.json.snapshotDir, "pdf", "SKILL.md");
  fs.appendFileSync(snapSkill, "\n# tampered\n");

  const publish = run(home, ["publish", "pdf", inspect.json.snapshotDir]);
  assert.equal(publish.code, 1);
  assert.equal(publish.json.code, "SNAPSHOT_CHANGED");
  assert.equal(fs.existsSync(path.join(skillsDir(home), "pdf")), false);
  run(home, ["discard", inspect.json.snapshotDir]);
});

test("publish rejects tampered manifest entries", (t) => {
  const home = makeHome(t);
  marketplaceSkill(home, "m1", "top", "pdf");
  const inspect = run(home, ["inspect", "pdf"]);
  const manifestPath = path.join(inspect.json.snapshotDir, "manifest.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  manifest.entries[0].mode = "777";
  fs.writeFileSync(manifestPath, JSON.stringify(manifest));
  const publish = run(home, ["publish", "pdf", inspect.json.snapshotDir]);
  assert.equal(publish.code, 1);
  assert.equal(publish.json.code, "INVALID_SNAPSHOT");
  run(home, ["discard", inspect.json.snapshotDir]);
});

test("discard only removes skill-auto-installer snapshot directories", (t) => {
  const home = makeHome(t);
  const other = makeHome(t);
  fs.writeFileSync(path.join(other, "keep.txt"), "keep");
  let res = run(home, ["discard", other]);
  assert.equal(res.code, 1);
  assert.equal(res.json.code, "INVALID_SNAPSHOT");
  assert.ok(fs.existsSync(path.join(other, "keep.txt")));

  marketplaceSkill(home, "m1", "top", "pdf");
  const inspect = run(home, ["inspect", "pdf"]);
  res = run(home, ["discard", inspect.json.snapshotDir]);
  assert.equal(res.code, 0);
  assert.equal(fs.existsSync(inspect.json.snapshotDir), false);
});

test("read-only skill directories and normalized modes (POSIX)", (t) => {
  if (IS_WIN) {
    t.skip("POSIX mode bits are not enforced on Windows");
    return;
  }
  const home = makeHome(t);
  const dir = marketplaceSkill(home, "m1", "top", "pdf");
  fs.writeFileSync(path.join(dir, "SKILL.md"), "---\nname: pdf\n---\n");
  const scripts = path.join(dir, "scripts");
  fs.mkdirSync(scripts);
  const hook = path.join(scripts, "run.sh");
  fs.writeFileSync(hook, "#!/bin/sh\necho hi\n");
  fs.chmodSync(hook, 0o775);
  const tools = path.join(dir, "tools");
  fs.mkdirSync(tools);
  const extensionless = path.join(tools, "runner");
  fs.writeFileSync(extensionless, "#!/bin/sh\nexit 0\n");
  fs.chmodSync(extensionless, 0o755);
  fs.chmodSync(path.join(dir, "SKILL.md"), 0o664);
  fs.chmodSync(scripts, 0o775);
  fs.chmodSync(tools, 0o755);
  fs.chmodSync(dir, 0o555);

  const inspect = run(home, ["inspect", "pdf"]);
  assert.equal(inspect.code, 0, inspect.stdout);
  assert.equal(inspect.json.status, "ready");
  const modes = Object.fromEntries(inspect.json.entries.map((e) => [e.path, e.mode]));
  assert.equal(modes["SKILL.md"], "644");
  assert.equal(modes.scripts, "755");
  assert.equal(modes["scripts/run.sh"], "755");
  assert.equal(modes["tools/runner"], "755");
  assert.ok(inspect.json.flaggedFiles.includes("scripts/run.sh"));
  assert.ok(inspect.json.flaggedFiles.includes("tools/runner"));

  const publish = run(home, ["publish", "pdf", inspect.json.snapshotDir]);
  assert.equal(publish.code, 0, publish.stdout);
  const dst = path.join(skillsDir(home), "pdf");
  assert.equal(fs.statSync(dst).mode & 0o777, 0o755);
  assert.equal(fs.statSync(path.join(dst, "SKILL.md")).mode & 0o777, 0o644);
  assert.equal(fs.statSync(path.join(dst, "scripts", "run.sh")).mode & 0o777, 0o755);
});

test("failed inspect leaves no snapshot directory behind", (t) => {
  const home = makeHome(t);
  const dir = path.join(home, ".claude", "plugins", "marketplaces", "m1", "skills", "pdf");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "SKILL.md"), "---\nname: wrong\n---\n");
  const tmp = os.tmpdir();
  const before = new Set(fs.readdirSync(tmp).filter((n) => n.startsWith("skill-auto-installer-snap-")));
  const res = run(home, ["inspect", "pdf"]);
  assert.equal(res.code, 1);
  const after = fs.readdirSync(tmp).filter((n) => n.startsWith("skill-auto-installer-snap-"));
  assert.deepEqual(after.filter((n) => !before.has(n)), []);
});

test.after(() => {
  for (const root of tempRoots) {
    try { fs.rmSync(root, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});
