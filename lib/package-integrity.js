// 包内文件完整性自检与升级前备份（对比 package-checksums.json，提示手工改动会被 dsh plugin update 覆盖）。
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const MANIFEST_FILE = "package-checksums.json";

const FIXED_FILES = [
  "cordis.patch.yml",
  "presets/flash-lean-ptc-v3.patch.yml",
  "presets/flash-lean-ptc-v3-balance.patch.yml",
  "presets/legacy-preset-map.json",
  "presets/compat-exceptions.json",
  // 以下均为 package.json.files 实际打进 npm 包、且会被 dsh plugin update 覆盖的文件。
  // package-checksums.json 自身不能纳入（无法自哈希）。
  ".gitattributes",
  "LICENSE",
  "NOTICE",
  "README.en.md",
  "README.md",
  "package.json",
  "docs/CHANGELOG.md",
  "docs/plugin-detail.en.md",
  "docs/plugin-detail.zh.md",
  "docs/实测证据.md",
  "docs/技术文档-省token四机制.md",
  "docs/技术文档-精简预设实现.md",
  "docs/版本与兼容性.md",
  "docs/预设-id-契约与升级.md",
  "scripts/audit-align.mjs",
  "scripts/audit-compat.mjs",
  "scripts/check-preset-compat.mjs",
  "scripts/compose-bundle-patch.mjs",
  "scripts/diag-preset-load.mjs",
  "scripts/doctor.mjs",
  "scripts/install.ps1",
  "scripts/install.sh",
  "scripts/lib/desktop-crash.mjs",
  "scripts/lib/run-dsh.mjs",
  "scripts/lib/zstd-frames.mjs",
  "scripts/merge-presets.mjs",
  "scripts/platform-tags.mjs",
  "scripts/tune-runtime.mjs",
  "scripts/verify-presets.mjs",
  "scripts/verify-runtime.mjs",
  "scripts/verify-yaml.mjs",
  "vendor/win32-x64/NOTICE",
  "vendor/win32-x64/THIRD_PARTY_LICENSES.md",
  "vendor/win32-x64/THIRD_PARTY_LICENSE_TEXTS.txt",
];

// 随包树中按扩展名收录（locale 文案与 Windows 原生 exe/校验和同样会被宿主覆盖，需一并校验）
const EXTRA_TREES = [
  { dir: "locale", exts: [".json"] },
  { dir: "vendor", exts: [".exe", ".sha256"] },
];

function walkJs(rootDir, curDir, out) {
  if (!fs.existsSync(curDir)) return;
  const entries = fs.readdirSync(curDir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const entry of entries) {
    const abs = path.join(curDir, entry.name);
    if (entry.isDirectory()) {
      walkJs(rootDir, abs, out);
    } else if (entry.isFile() && entry.name.endsWith(".js")) {
      out.push(path.relative(rootDir, abs).split(path.sep).join("/"));
    }
  }
}

function walkExt(rootDir, curDir, exts, out) {
  if (!fs.existsSync(curDir)) return;
  const entries = fs.readdirSync(curDir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const entry of entries) {
    const abs = path.join(curDir, entry.name);
    if (entry.isDirectory()) {
      walkExt(rootDir, abs, exts, out);
    } else if (entry.isFile() && exts.some((ext) => entry.name.endsWith(ext))) {
      out.push(path.relative(rootDir, abs).split(path.sep).join("/"));
    }
  }
}

export function listTrackedFiles(pkgRoot) {
  const files = [];
  for (const rel of FIXED_FILES) {
    if (fs.existsSync(path.join(pkgRoot, rel))) files.push(rel);
  }
  walkJs(pkgRoot, path.join(pkgRoot, "lib"), files);
  for (const tree of EXTRA_TREES) walkExt(pkgRoot, path.join(pkgRoot, tree.dir), tree.exts, files);
  return [...new Set(files)].sort();
}

export function sha256File(absPath) {
  return crypto.createHash("sha256").update(fs.readFileSync(absPath)).digest("hex");
}

export function computePackageChecksums(pkgRoot) {
  const files = {};
  for (const rel of listTrackedFiles(pkgRoot)) {
    files[rel] = sha256File(path.join(pkgRoot, rel));
  }
  return { version: 1, files };
}

function isSafeRelative(rootDir, absPath) {
  const rel = path.relative(rootDir, absPath);
  return rel !== "" && rel !== ".." && !rel.startsWith(".." + path.sep) && !path.isAbsolute(rel);
}

function isRegularFileInside(rootReal, absPath) {
  let st;
  try { st = fs.lstatSync(absPath); } catch (error) { return { exists: false, regular: false }; }
  if (st.isSymbolicLink() || !st.isFile()) return { exists: true, regular: false, symlink: st.isSymbolicLink() };
  try {
    const fileReal = fs.realpathSync(absPath);
    if (!isSafeRelative(rootReal, fileReal)) return { exists: true, regular: false, outside: true };
  } catch (error) {
    return { exists: true, regular: false };
  }
  return { exists: true, regular: true };
}

export function checkPackageIntegrity(pkgRoot) {
  const manifestPath = path.join(pkgRoot, MANIFEST_FILE);
  if (!fs.existsSync(manifestPath)) {
    return { ok: true, skipped: "no-manifest", checked: 0, modified: [], missing: [], extra: [] };
  }
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  } catch (error) {
    return { ok: false, skipped: "invalid-manifest", checked: 0, modified: [], missing: [], extra: [] };
  }
  const expected = manifest && typeof manifest.files === "object" && manifest.files !== null && !Array.isArray(manifest.files) ? manifest.files : null;
  if (!expected) {
    return { ok: false, skipped: "empty-manifest", checked: 0, modified: [], missing: [], extra: [] };
  }
  let rootReal;
  try { rootReal = fs.realpathSync(pkgRoot); } catch (error) { rootReal = path.resolve(pkgRoot); }
  const modified = [];
  const missing = [];
  let checked = 0;
  for (const [rel, wantHash] of Object.entries(expected)) {
    if (typeof wantHash !== "string" || !/^[0-9a-f]{64}$/i.test(wantHash)) {
      modified.push(rel);
      continue;
    }
    const abs = path.resolve(pkgRoot, rel);
    if (!isSafeRelative(pkgRoot, abs)) {
      modified.push(rel);
      continue;
    }
    checked += 1;
    const probe = isRegularFileInside(rootReal, abs);
    if (!probe.exists) {
      missing.push(rel);
      continue;
    }
    if (!probe.regular) {
      modified.push(rel);
      continue;
    }
    try {
      const actual = sha256File(abs);
      if (actual.toLowerCase() !== wantHash.toLowerCase()) modified.push(rel);
    } catch (error) {
      modified.push(rel);
    }
  }
  const extra = listTrackedFiles(pkgRoot).filter((rel) => !Object.prototype.hasOwnProperty.call(expected, rel));
  return { ok: modified.length === 0 && missing.length === 0 && extra.length === 0, checked, modified, missing, extra };
}

export function backupModifiedFiles(pkgRoot, relFiles, backupRoot) {
  const saved = [];
  let rootReal;
  try { rootReal = fs.realpathSync(pkgRoot); } catch (error) { rootReal = path.resolve(pkgRoot); }
  const absBackupRoot = path.resolve(backupRoot);
  for (const rel of relFiles) {
    if (typeof rel !== "string" || rel.length === 0) continue;
    const src = path.resolve(pkgRoot, rel);
    if (!isSafeRelative(pkgRoot, src)) continue;
    const probe = isRegularFileInside(rootReal, src);
    if (!probe.exists || !probe.regular) continue;
    const dest = path.resolve(absBackupRoot, rel);
    if (!isSafeRelative(absBackupRoot, dest)) continue;
    try {
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(src, dest);
      saved.push({ rel, dest });
    } catch (error) {}
  }
  return saved;
}
