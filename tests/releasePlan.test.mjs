import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { checkVersions, planMatrix, tagVersion, workspaceLockVersions } from "../scripts/release-plan.mjs";

const files = (version, lockVersion = version) => ({
  packageJson: JSON.stringify({ version }),
  tauriConf: JSON.stringify({ version }),
  cargoToml: `[workspace.package]\nversion = "${version}"\n`,
  cargoLock: `[[package]]\nname = "serde"\nversion = "1.0.0"\nsource = "registry+x"\n\n[[package]]\nname = "buddy"\nversion = "${lockVersion}"\n`,
});

test("reads the version a tag names", () => {
  assert.equal(tagVersion("v0.12.0"), "0.12.0");
  assert.equal(tagVersion("v0.10.4-alpha.3"), "0.10.4-alpha.3");
  assert.throws(() => tagVersion("0.12.0"));
  assert.throws(() => tagVersion("v1.0.0; rm -rf"));
});

test("only this repository's packages count in Cargo.lock", () => {
  assert.deepEqual(workspaceLockVersions(files("1.0.0").cargoLock), [{ name: "buddy", version: "1.0.0" }]);
});

test("passes when every file agrees and names the one that does not", () => {
  checkVersions("v0.12.0", files("0.12.0"));
  assert.throws(() => checkVersions("v0.12.0", files("0.12.0", "0.11.0")), /Cargo\.lock \(buddy\) has 0\.11\.0/);
  assert.throws(() => checkVersions("v0.12.1", files("0.12.0")), /package\.json has 0\.12\.0/);
});

test("the repository itself is in step", () => {
  const version = JSON.parse(readFileSync("package.json", "utf8")).version;
  checkVersions(`v${version}`, {
    packageJson: readFileSync("package.json", "utf8"),
    tauriConf: readFileSync("src-tauri/tauri.conf.json", "utf8"),
    cargoToml: readFileSync("Cargo.toml", "utf8"),
    cargoLock: readFileSync("Cargo.lock", "utf8"),
  });
});

test("plans every platform, or only the ones asked for", () => {
  assert.deepEqual(planMatrix("").include.map((item) => item.key), ["macos-arm64", "macos-x64", "linux", "windows"]);
  assert.deepEqual(planMatrix("all").include.length, 4);
  assert.deepEqual(planMatrix(" linux , windows,linux ").include.map((item) => item.key), ["linux", "windows"]);
  assert.throws(() => planMatrix("linux,beos"), /Unknown platform beos/);
});
