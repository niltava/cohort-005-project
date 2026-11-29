// Pre-commit guardrail. Runs on staged files only, so existing files that
// still fail Prettier do not block unrelated commits.
//
//   1. prettier --check on staged files
//   2. a file-size check: no staged file may exceed MAX_TOKENS
//
// Token estimate is bytes / 4. Both checks always run so one commit attempt
// reports every problem.
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

const MAX_TOKENS = 5000;
const BYTES_PER_TOKEN = 4;
const ALLOWLIST_PATH = ".token-limit-allowlist";

// Generated or non-source files the size check does not apply to.
const EXEMPT = [
  /(^|\/)package-lock\.json$/,
  /(^|\/)_snapshot\.json$/,
  /^drizzle\//,
  /^public\//,
  /\.snap$/,
  /\.(png|jpe?g|gif|webp|ico|svg|woff2?|ttf|mp4|pdf|db)$/i,
];

const git = (...args) =>
  execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });

const stagedFiles = git(
  "diff",
  "--cached",
  "--name-only",
  "--diff-filter=ACMR",
  "-z"
)
  .split("\0")
  .filter(Boolean);

if (stagedFiles.length === 0) process.exit(0);

let failed = false;

// 1. Prettier ---------------------------------------------------------------
const prettier = spawnSync(
  "npx",
  ["prettier", "--check", "--ignore-unknown", "--", ...stagedFiles],
  { encoding: "utf8" }
);
if (prettier.status !== 0) {
  failed = true;
  console.error("\n✖ Prettier check failed on staged files:\n");
  console.error((prettier.stdout + prettier.stderr).trim());
  console.error(
    "\nFix: run `npx prettier --write <files>` and `git add` them again.\n"
  );
}

// 2. File size --------------------------------------------------------------
const allowlist = new Set(
  readOptional(ALLOWLIST_PATH)
    .split("\n")
    .map((line) => line.replace(/#.*/, "").trim())
    .filter(Boolean)
);

const tooBig = [];
for (const file of stagedFiles) {
  if (EXEMPT.some((pattern) => pattern.test(file))) continue;
  if (allowlist.has(file)) continue;
  // Measure the staged blob, not the working tree.
  const bytes = execFileSync("git", ["cat-file", "-s", `:${file}`], {
    encoding: "utf8",
  }).trim();
  const tokens = Math.ceil(Number(bytes) / BYTES_PER_TOKEN);
  if (tokens > MAX_TOKENS) tooBig.push({ file, tokens });
}

if (tooBig.length > 0) {
  failed = true;
  console.error(
    `\n✖ ${tooBig.length} staged file(s) exceed ${MAX_TOKENS} tokens (estimated as bytes / ${BYTES_PER_TOKEN}):\n`
  );
  for (const { file, tokens } of tooBig) {
    console.error(`  ${file}  (~${tokens} tokens)`);
  }
  console.error(`
Split each file above into smaller files before committing. Guidance for the
agent:

  1. Read the file and list its distinct responsibilities (for example: data
     loading, validation, one UI section, helpers, types, one group of tests).
     Each responsibility becomes its own file.
  2. Name each new file after what it does, in the same folder, or in the
     owning module under app/modules/<name>/ (see app/modules/README.md).
     Do not create utils.ts, helpers.ts or misc.ts.
  3. Route files (app/routes/*): keep loader, action and the default export in
     the route file. Move large components into app/components/ or a sibling
     file, and logic into the module that owns the data.
  4. Test files: split by behaviour (one file per feature or describe block).
     Move shared fixtures into a small helper file next to the tests.
  5. Move code verbatim. Do not change behaviour while splitting.
  6. Imports across module boundaries go through the module entry point
     (npm run lint:boundaries enforces this).
  7. Re-run \`npm run check\`, re-stage the new files, then commit again.

Not splittable (generated data, fixtures that are one big literal)? Add the
path to ${ALLOWLIST_PATH} with a comment saying why. Do not allowlist a file
just to get past this check.
`);
}

process.exit(failed ? 1 : 0);

function readOptional(path) {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}
