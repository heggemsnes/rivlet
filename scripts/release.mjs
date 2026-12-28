// Lockstep release helper for rivlet, rivlet-migrate, and rivlet-cli.
// Usage: bun run release <patch|minor|major|X.Y.Z> [--dry-run] [--skip-checks]
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const PACKAGES = [
  "packages/rivlet/package.json",
  "packages/rivlet-migrate/package.json",
  "packages/rivlet-cli/package.json",
];

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const skipChecks = args.includes("--skip-checks");
const bump = args.find((a) => !a.startsWith("-"));

if (!bump) {
  console.error("Usage: bun run release <patch|minor|major|X.Y.Z> [--dry-run] [--skip-checks]");
  process.exit(2);
}

const run = (cmd, cmdArgs, opts = {}) =>
  execFileSync(cmd, cmdArgs, { cwd: root, stdio: "inherit", ...opts });
const capture = (cmd, cmdArgs) =>
  execFileSync(cmd, cmdArgs, { cwd: root, encoding: "utf8" }).trim();

const readJson = (rel) => JSON.parse(readFileSync(`${root}${rel}`, "utf8"));
const writeJson = (rel, data) => writeFileSync(`${root}${rel}`, `${JSON.stringify(data, null, 2)}\n`);

const current = readJson(PACKAGES[0]).version;
const parsed = /^(\d+)\.(\d+)\.(\d+)$/.exec(current);
if (!parsed) throw new Error(`Current version "${current}" is not X.Y.Z`);
let [major, minor, patch] = parsed.slice(1).map(Number);

let next;
if (bump === "patch") next = `${major}.${minor}.${patch + 1}`;
else if (bump === "minor") next = `${major}.${minor + 1}.0`;
else if (bump === "major") next = `${major + 1}.0.0`;
else if (/^\d+\.\d+\.\d+$/.test(bump)) next = bump;
else {
  console.error(`Invalid version or bump "${bump}". Use patch, minor, major, or X.Y.Z.`);
  process.exit(2);
}

if (next === current) {
  console.error(`Packages are already at ${current}.`);
  process.exit(1);
}

const status = capture("git", ["status", "--porcelain"]);
if (status && !dryRun) {
  console.error("Working tree is not clean. Commit or stash changes before releasing.");
  process.exit(1);
}

const tag = `v${next}`;
const existingTag = capture("git", ["tag", "-l", tag]);
if (existingTag) {
  console.error(`Tag ${tag} already exists.`);
  process.exit(1);
}

console.log(`${dryRun ? "[dry-run] " : ""}Release ${current} -> ${next} (${tag})`);

const [nextMajor, nextMinor] = next.split(".").map(Number);
const cdnRange = nextMajor === 0 ? `0.${nextMinor}` : `${nextMajor}`;

if (!dryRun) {
  for (const rel of PACKAGES) {
    const pkg = readJson(rel);
    pkg.version = next;
    for (const field of ["dependencies", "devDependencies", "peerDependencies"]) {
      if (!pkg[field]) continue;
      for (const dep of ["rivlet-web", "rivlet-migrate", "rivlet-cli"]) {
        if (dep in pkg[field]) pkg[field][dep] = `^${next}`;
      }
    }
    writeJson(rel, pkg);
  }

  // Keep Studio's jsDelivr CDN snippet aligned with the major/minor version.
  const snippetPath = `${root}studio/js/snippet.js`;
  const snippet = readFileSync(snippetPath, "utf8");
  const updated = snippet.replace(/^const VERSION = "[^"]+";$/m, `const VERSION = "${cdnRange}";`);
  if (updated !== snippet) writeFileSync(snippetPath, updated);

  if (!skipChecks) {
    run("bun", ["run", "build"]);
    run("blood", ["check"]);
    run("blood", ["lint"]);
    run("blood", ["test"]);
    run("bun", ["run", "typecheck"]);
    run("bun", ["run", "test"]);
    run("bun", ["run", "smoke"]);
  }

  run("git", ["add", ...PACKAGES, "studio/js/snippet.js"]);
  run("git", ["commit", "-m", `release: ${tag}`]);
  run("git", ["tag", "-a", tag, "-m", `Rivlet ${tag}`]);
  console.log(`\nCreated commit and tag ${tag}.`);
  console.log(`Push to trigger GitHub Actions release:\n  git push origin main --follow-tags`);
} else {
  console.log(`Would update ${PACKAGES.join(", ")} to ${next} and studio CDN range to @${cdnRange}.`);
}
