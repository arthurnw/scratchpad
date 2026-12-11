#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, "package.json"), "utf8"));
const lock = JSON.parse(
  fs.readFileSync(path.join(rootDir, "package-lock.json"), "utf8"),
);

const allowedScripts = new Set(
  Object.entries(pkg.allowScripts ?? {})
    .filter(([, enabled]) => enabled === true)
    .map(([spec]) => spec),
);

const errors = [];

for (const [pkgPath, meta] of Object.entries(lock.packages ?? {})) {
  if (!pkgPath || pkgPath.startsWith("packages/") || meta.link || meta.inBundle) {
    continue;
  }

  if (
    !meta.resolved ||
    !meta.resolved.startsWith("https://registry.npmjs.org/")
  ) {
    errors.push(
      `Non-npmjs registry URL for ${pkgPath}: ${String(meta.resolved)}`,
    );
  }

  if (!meta.integrity || !meta.integrity.startsWith("sha512-")) {
    errors.push(
      `Missing or non-sha512 integrity hash for ${pkgPath}: ${String(meta.integrity)}`,
    );
  }

  if (meta.hasInstallScript) {
    const name = pkgPath.replace(/^.*node_modules\//, "");
    const exactSpec = `${name}@${meta.version}`;
    if (!allowedScripts.has(exactSpec) && !allowedScripts.has(name)) {
      errors.push(
        `Unapproved install script in ${pkgPath} (${exactSpec}). Review and add to allowScripts only if required.`,
      );
    }
  }
}

if (errors.length > 0) {
  console.error("Lockfile supply-chain check failed:");
  for (const err of errors) {
    console.error(`  - ${err}`);
  }
  process.exit(1);
}

console.log(
  `Lockfile supply-chain check passed (${allowedScripts.size} allowlisted install-script package(s)).`,
);

execFileSync("npm", ["audit", "--audit-level=moderate"], {
  cwd: rootDir,
  stdio: "inherit",
});
