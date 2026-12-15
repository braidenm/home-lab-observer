// Runs one Linux race-detector lane of the runtime workflow.
//
// The lanes partition `go list ./...` by construction: the two slow SQLite storage packages get their own lane,
// every other package under internal/ goes to race-internal and everything else to race-cmd. A package can never
// be dropped or run twice, and a renamed storage package fails loudly instead of silently rebalancing the lanes.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export const lanes = Object.freeze(["race-storage", "race-internal", "race-cmd"]);
export const storagePackages = Object.freeze(["internal/uploadledger", "internal/history"]);

export function laneOf(module, pkg) {
  if (!pkg.startsWith(`${module}/`)) throw new Error(`package outside module ${module}: ${pkg}`);
  const relative = pkg.slice(module.length + 1);
  if (storagePackages.includes(relative)) return "race-storage";
  return relative.startsWith("internal/") ? "race-internal" : "race-cmd";
}

export function partition(module, packages) {
  const result = Object.fromEntries(lanes.map((lane) => [lane, []]));
  const seen = new Set();
  for (const pkg of packages) {
    if (seen.has(pkg)) throw new Error(`duplicate package: ${pkg}`);
    seen.add(pkg);
    result[laneOf(module, pkg)].push(pkg);
  }
  for (const relative of storagePackages) {
    if (!seen.has(`${module}/${relative}`)) throw new Error(`storage lane package is missing: ${relative}`);
  }
  for (const lane of lanes) {
    if (result[lane].length === 0) throw new Error(`race lane selects no packages: ${lane}`);
  }
  return result;
}

function goLines(args) {
  const result = spawnSync("go", args, { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`go ${args.join(" ")} failed:\n${result.stderr}`);
  return result.stdout.split(/\r?\n/u).map((line) => line.trim()).filter(Boolean);
}

function main(lane) {
  if (!lanes.includes(lane)) {
    console.error(`usage: node scripts/runtime-race-lane.mjs <${lanes.join("|")}>`);
    return 2;
  }
  const [module] = goLines(["list", "-m"]);
  const selected = partition(module, goLines(["list", "./..."]))[lane];
  console.log(`${lane}: go test -race over ${selected.length} packages`);
  const test = spawnSync("go", ["test", "-race", ...selected], { stdio: "inherit" });
  if (test.error) throw test.error;
  return test.status ?? 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  process.exitCode = main(process.argv[2]);
}
