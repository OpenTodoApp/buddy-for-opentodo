// Checks and plans a release before any installer is built. Run by the release
// workflow in seconds on Linux, so a mismatch fails there and not after a queue.
import { appendFileSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const TAG = /^v(\d+\.\d+\.\d+(?:-(?:alpha|beta|rc)\.\d+)?)$/;

const PLATFORMS = {
  "macos-arm64": { name: "macOS (arm64)", runner: "macos-15-intel", target: "aarch64-apple-darwin", args: "--target aarch64-apple-darwin", cache: "macos-latest" },
  "macos-x64": { name: "macOS (x64)", runner: "macos-15-intel", target: "x86_64-apple-darwin", args: "--target x86_64-apple-darwin", cache: "macos-latest" },
  linux: { name: "Linux (x64)", runner: "ubuntu-24.04", target: "x86_64-unknown-linux-gnu", args: "", cache: "ubuntu-24.04" },
  windows: { name: "Windows (x64)", runner: "windows-latest", target: "x86_64-pc-windows-msvc", args: "--config src-tauri/tauri.windows.release.conf.json", cache: "windows-latest" },
};

/** The version a tag names, or an error when it is not a Buddy release tag. */
export function tagVersion(tag) {
  const match = TAG.exec(tag);
  if (!match) throw new Error(`Release tag ${tag} must look like v1.2.3 or v1.2.3-alpha.1`);
  return match[1];
}

/** Versions of the packages in Cargo.lock that come from this repository (they have no source). */
export function workspaceLockVersions(lock) {
  return lock
    .split("[[package]]")
    .slice(1)
    .filter((block) => !/^source = /m.test(block))
    .map((block) => ({ name: /^name = "([^"]+)"/m.exec(block)?.[1], version: /^version = "([^"]+)"/m.exec(block)?.[1] }));
}

/** Throws when the tag, the product files, or Cargo.lock name different versions. */
export function checkVersions(tag, { packageJson, tauriConf, cargoToml, cargoLock }) {
  const expected = tagVersion(tag);
  const found = {
    "package.json": JSON.parse(packageJson).version,
    "src-tauri/tauri.conf.json": JSON.parse(tauriConf).version,
    "Cargo.toml": /^version = "([^"]+)"/m.exec(cargoToml)?.[1],
  };
  for (const { name, version } of workspaceLockVersions(cargoLock)) found[`Cargo.lock (${name})`] = version;
  const wrong = Object.entries(found).filter(([, version]) => version !== expected);
  if (wrong.length > 0) {
    throw new Error(`Tag ${tag} needs version ${expected}, but ${wrong.map(([file, version]) => `${file} has ${version ?? "none"}`).join("; ")}`);
  }
}

/** The platform matrix for a comma-separated choice; empty or `all` builds everything. */
export function planMatrix(choice) {
  const wanted = (choice ?? "").split(",").map((item) => item.trim()).filter(Boolean);
  const keys = wanted.length === 0 || wanted.includes("all") ? Object.keys(PLATFORMS) : [...new Set(wanted)];
  const unknown = keys.filter((key) => !PLATFORMS[key]);
  if (unknown.length > 0) throw new Error(`Unknown platform ${unknown.join(", ")}; choose from all, ${Object.keys(PLATFORMS).join(", ")}`);
  return { include: keys.map((key) => ({ key, ...PLATFORMS[key] })) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const tag = process.env.RELEASE_TAG ?? "";
  checkVersions(tag, {
    packageJson: readFileSync("package.json", "utf8"),
    tauriConf: readFileSync("src-tauri/tauri.conf.json", "utf8"),
    cargoToml: readFileSync("Cargo.toml", "utf8"),
    cargoLock: readFileSync("Cargo.lock", "utf8"),
  });
  const matrix = planMatrix(process.env.PLATFORMS);
  const out = process.env.GITHUB_OUTPUT;
  const lines = [`matrix=${JSON.stringify(matrix)}`, `windows=${matrix.include.some((item) => item.key === "windows")}`];
  if (out) appendFileSync(out, `${lines.join("\n")}\n`);
  else console.log(lines.join("\n"));
  console.log(`Release ${tag}: ${matrix.include.map((item) => item.name).join(", ")}`);
}
