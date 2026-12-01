import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const TESTS_DIR = path.dirname(fileURLToPath(import.meta.url));
const LIB_DIR = path.resolve(TESTS_DIR, "../src/lib");

function listTsFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...listTsFiles(full));
    } else if (entry.isFile() && entry.name.endsWith(".ts")) {
      results.push(full);
    }
  }
  return results;
}

function extractImports(filePath: string): string[] {
  const content = fs.readFileSync(filePath, "utf-8");
  const matches = content.matchAll(
    /\b(?:import|export)\b[\s\S]*?\bfrom\s+["']([^"']+)["']/g,
  );
  return Array.from(matches, (m) => m[1]);
}

function resolveImportTarget(filePath: string, spec: string): string | null {
  if (spec.startsWith(".")) {
    const resolved = path.resolve(path.dirname(filePath), spec);
    return path.relative(LIB_DIR, resolved).replace(/\\/g, "/");
  }
  if (spec.startsWith("@/lib/")) {
    return spec.slice("@/lib/".length);
  }
  return null;
}

test("src/lib/** contains only domain/, adapters/, and features/ layers", () => {
  const topEntries = fs
    .readdirSync(LIB_DIR, { withFileTypes: true })
    .map((e) => e.name)
    .sort();
  assert.deepEqual(topEntries, ["adapters", "domain", "features"]);
});

test("src/lib/** never imports React, Next.js, or outer UI layers (src/components, src/hooks, src/app)", () => {
  const libFiles = listTsFiles(LIB_DIR);
  assert.ok(libFiles.length >= 20);

  for (const file of libFiles) {
    const rel = path.relative(LIB_DIR, file).replace(/\\/g, "/");
    for (const spec of extractImports(file)) {
      assert.equal(
        spec === "react" ||
          spec.startsWith("react/") ||
          spec === "next" ||
          spec.startsWith("next/") ||
          spec.startsWith("@/components") ||
          spec.startsWith("@/hooks") ||
          spec.startsWith("@/app") ||
          spec.includes("/components/") ||
          spec.includes("/hooks/") ||
          spec.includes("/app/"),
        false,
        `src/lib/${rel} violates Dependency Rule by importing UI/framework module '${spec}'`,
      );
    }
  }
});

test("Domain and feature modules never access browser globals window or document", () => {
  const pureFiles = [
    ...listTsFiles(path.join(LIB_DIR, "domain")),
    ...listTsFiles(path.join(LIB_DIR, "features")),
  ];
  for (const file of pureFiles) {
    const rel = path.relative(LIB_DIR, file).replace(/\\/g, "/");
    const content = fs.readFileSync(file, "utf-8");
    assert.equal(
      /\b(?:window|document)\b/.test(content),
      false,
      `src/lib/${rel} accesses browser DOM globals; move DOM I/O into adapters/ or hooks/`,
    );
  }
});

test("Circle 1 (src/lib/domain/**) has zero outer dependencies", () => {
  const domainFiles = listTsFiles(path.join(LIB_DIR, "domain"));
  assert.ok(domainFiles.length >= 8);

  for (const file of domainFiles) {
    const rel = path.relative(LIB_DIR, file).replace(/\\/g, "/");
    for (const spec of extractImports(file)) {
      assert.equal(
        spec === "react" || spec.startsWith("next"),
        false,
        `Domain file src/lib/${rel} imports external framework '${spec}'`,
      );
      const target = resolveImportTarget(file, spec);
      if (target !== null) {
        assert.ok(
          target.startsWith("domain/"),
          `Domain file src/lib/${rel} imports non-domain module '${target}'`,
        );
      }
    }
  }
});

test("Circle 3 (src/lib/adapters/**) never imports features, React, or Next", () => {
  const adapterFiles = listTsFiles(path.join(LIB_DIR, "adapters"));
  assert.ok(adapterFiles.length >= 2);

  for (const file of adapterFiles) {
    const rel = path.relative(LIB_DIR, file).replace(/\\/g, "/");
    for (const spec of extractImports(file)) {
      assert.equal(
        spec === "react" || spec.startsWith("next"),
        false,
        `Adapter file src/lib/${rel} imports UI framework '${spec}'`,
      );
      const target = resolveImportTarget(file, spec);
      if (target !== null) {
        assert.equal(
          target.startsWith("features/"),
          false,
          `Adapter file src/lib/${rel} imports feature module '${target}'`,
        );
      }
    }
  }
});

test("Vertical feature modules stay isolated (no cross-feature tangles)", () => {
  const featuresDir = path.join(LIB_DIR, "features");
  const featureNames = fs
    .readdirSync(featuresDir, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name);
  assert.ok(featureNames.includes("workspace"));
  assert.ok(featureNames.includes("grading"));
  assert.ok(featureNames.includes("review-queue"));
  assert.ok(featureNames.includes("item-analysis"));

  for (const featureName of featureNames) {
    const files = listTsFiles(path.join(featuresDir, featureName));
    for (const file of files) {
      const rel = path.relative(LIB_DIR, file).replace(/\\/g, "/");
      for (const spec of extractImports(file)) {
        const target = resolveImportTarget(file, spec);
        if (!target || !target.startsWith("features/")) continue;
        const targetFeature = target.split("/")[1];
        if (featureName === "workspace") {
          assert.equal(
            targetFeature,
            "workspace",
            `features/workspace file src/lib/${rel} must not depend on sibling feature '${targetFeature}'`,
          );
        } else {
          assert.ok(
            targetFeature === featureName || targetFeature === "workspace",
            `Feature '${featureName}' (${rel}) must not import sibling feature '${targetFeature}'`,
          );
        }
      }
    }
  }
});

test("Zero autosave guarantee: src/lib/** never reads or writes localStorage or indexedDB", () => {
  const libFiles = listTsFiles(LIB_DIR);
  for (const file of libFiles) {
    const rel = path.relative(LIB_DIR, file).replace(/\\/g, "/");
    const content = fs.readFileSync(file, "utf-8");
    assert.equal(
      /\b(?:localStorage|sessionStorage|indexedDB)\b/.test(content),
      false,
      `src/lib/${rel} touches browser persistence APIs, violating the zero-autosave rule`,
    );
  }
});
