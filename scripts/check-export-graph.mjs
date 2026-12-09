#!/usr/bin/env node
/**
 * Packaging guard rails that a type checker cannot express:
 *
 * 1. Every `exports` target exists in `dist` (ESM + CJS + declarations).
 * 2. The root entry never reaches a provider adapter, directly or transitively.
 * 3. No universal entry imports a `node:` builtin.
 * 4. The root entry does not import the testing or provider kit entries.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8"));
const failures = [];

for (const [subpath, conditions] of Object.entries(pkg.exports)) {
  if (subpath === "./package.json") continue;
  for (const [condition, target] of Object.entries(conditions)) {
    const paths = typeof target === "string" ? [target] : Object.values(target);
    for (const path of paths) {
      if (!existsSync(resolve(root, path))) {
        failures.push(`exports["${subpath}"].${condition} points at missing file ${path}`);
      }
    }
  }
}

const entries = ["index", "openai", "anthropic", "google", "testing", "provider"];
for (const entry of entries) {
  for (const ext of [".js", ".cjs", ".d.ts", ".d.cts"]) {
    const file = resolve(root, "dist", `${entry}${ext}`);
    if (!existsSync(file)) failures.push(`missing build output dist/${entry}${ext}`);
  }
}

const IMPORT_RE = /(?:from\s*|import\s*\(\s*)["']([^"']+)["']/g;

function importsOf(file) {
  const source = readFileSync(file, "utf8");
  const found = [];
  for (const match of source.matchAll(IMPORT_RE)) {
    const specifier = match[1];
    if (specifier.startsWith(".")) {
      const base = resolve(dirname(file), specifier);
      for (const candidate of [base, `${base}.js`, `${base}.cjs`, resolve(base, "index.js")]) {
        if (existsSync(candidate)) {
          found.push(candidate);
          break;
        }
      }
    } else {
      found.push(specifier);
    }
  }
  return found;
}

function walk(entryFile) {
  const seen = new Set();
  const stack = [entryFile];
  const specifiers = [];
  while (stack.length > 0) {
    const file = stack.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    for (const specifier of importsOf(file)) {
      specifiers.push({ from: file, specifier });
      if (specifier.startsWith("/") || /^[A-Za-z]:/.test(specifier)) stack.push(specifier);
    }
  }
  return specifiers;
}

const rootEntry = resolve(root, "dist", "index.js");
for (const { from, specifier } of walk(rootEntry)) {
  const normalized = specifier.split(sep).join("/");
  if (normalized.includes("/dist/providers/")) {
    failures.push(`root entry reaches provider code: ${relative(root, from)} -> ${specifier}`);
  }
  if (normalized.endsWith("/dist/testing.js") || normalized.endsWith("/dist/provider.js")) {
    failures.push(`root entry imports a non-root entry: ${relative(root, from)} -> ${specifier}`);
  }
  if (normalized.startsWith("node:")) {
    failures.push(`root entry imports a Node builtin: ${relative(root, from)} -> ${specifier}`);
  }
}

for (const entry of ["openai", "anthropic", "google", "testing", "provider"]) {
  for (const { from, specifier } of walk(resolve(root, "dist", `${entry}.js`))) {
    const normalized = specifier.split(sep).join("/");
    if (normalized.startsWith("node:")) {
      failures.push(
        `${entry} entry imports a Node builtin: ${relative(root, from)} -> ${specifier}`,
      );
    }
  }
}

if (failures.length > 0) {
  console.error("Export graph check failed:\n" + failures.map((line) => `  - ${line}`).join("\n"));
  process.exit(1);
}

console.log("Export graph check passed: entries present, root entry provider-free and universal.");
