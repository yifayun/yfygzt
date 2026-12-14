/**
 * Wraps the NSIS installer in a tiny bootstrap EXE that forces TEMP/TMP onto
 * %SystemDrive%\yfy-temp before launching NSIS. This avoids the common
 * "Error writing temporary file" failure on Chinese Windows usernames.
 *
 * Layout of the final Setup.exe:
 *   [launcher stub][raw NSIS installer bytes][int64 LE payload length]
 *
 * Usage:
 *   node scripts/make-setup-launcher.mjs
 *   node scripts/make-setup-launcher.mjs --from artifacts
 */
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const defaultArtifactsDir = path.join(root, 'artifacts');
const launcherDir = path.join(root, 'build', 'setup-launcher');
const launcherCs = path.join(launcherDir, 'Program.cs');
const stubOut = path.join(launcherDir, 'setup-launcher.exe');
const helperCmd = path.join(root, 'build', 'install-with-custom-temp.cmd');

function fail(message) {
  console.error(`[setup-launcher] ${message}`);
  process.exit(1);
}

function parseFromArg(argv) {
  const index = argv.indexOf('--from');
  if (index >= 0 && argv[index + 1]) return path.resolve(argv[index + 1]);
  return defaultArtifactsDir;
}

function readVersion() {
  return JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
}

function findNsisInstaller(dir, version) {
  if (!fs.existsSync(dir)) fail(`installer dir missing: ${dir}`);
  // Pick by the version in package.json, not by size: a previously wrapped
  // installer is *larger* than a fresh raw one (stub + payload + 8 bytes), so
  // sorting by size would happily re-wrap the last release instead of this one.
  const picked = pickInstaller(dir, version);
  if (!picked) fail(`no NSIS installer found in ${dir}`);
  return picked;
}

/**
 * Exposed for the unit test: given a directory of releases, which file would
 * the wrap step pick? Deliberately version-first so wrapping 0.10.18 can never
 * accidentally re-wrap the (larger, already wrapped) 0.10.17 installer.
 */
export function pickInstaller(dir, version, minSize = 10 * 1024 * 1024) {
  const all = fs
    .readdirSync(dir)
    .filter((name) => /^Yifuyun-Workspace-Setup-.*\.exe$/i.test(name))
    .filter((name) => !/portable|nsis-inner/i.test(name))
    .map((name) => {
      const full = path.join(dir, name);
      return { name, full, size: fs.statSync(full).size };
    })
    .filter((item) => item.size > minSize);
  const matching = all.filter((item) => item.name.includes(`-${version}.exe`));
  const candidates = matching.length ? matching : all;
  if (!candidates.length) return null;
  return candidates.sort((a, b) => b.size - a.size)[0];
}

function findCsc() {
  const candidates = [
    process.env.WINDIR && path.join(process.env.WINDIR, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
    process.env.WINDIR && path.join(process.env.WINDIR, 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe'),
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  fail('csc.exe not found (need .NET Framework 4+ to compile the installer launcher)');
}

function compileLauncher(csc) {
  fs.mkdirSync(launcherDir, { recursive: true });
  if (fs.existsSync(stubOut)) fs.unlinkSync(stubOut);
  const result = spawnSync(
    csc,
    ['/nologo', '/optimize+', '/target:winexe', `/out:${stubOut}`, '/reference:System.dll', launcherCs],
    { encoding: 'utf8' },
  );
  if (result.status !== 0 || !fs.existsSync(stubOut)) {
    fail(`csc failed:\n${result.stdout || ''}\n${result.stderr || ''}`);
  }
}

export function concatPayload(stubPath, nsisPath, outPath) {
  const stub = fs.readFileSync(stubPath);
  const nsisSize = fs.statSync(nsisPath).size;
  const lengthBuf = Buffer.alloc(8);
  lengthBuf.writeBigInt64LE(BigInt(nsisSize));

  const tmp = `${outPath}.wrapping`;
  const out = fs.createWriteStream(tmp);
  out.write(stub);
  const input = fs.createReadStream(nsisPath);
  return new Promise((resolve, reject) => {
    input.on('error', reject);
    out.on('error', reject);
    out.on('finish', () => {
      try {
        fs.renameSync(tmp, outPath);
        resolve({ stubSize: stub.length, nsisSize, total: stub.length + nsisSize + 8 });
      } catch (error) {
        reject(error);
      }
    });
    input.on('end', () => {
      out.write(lengthBuf);
      out.end();
    });
    input.pipe(out, { end: false });
  });
}

function ensureArtifactsDir() {
  fs.mkdirSync(defaultArtifactsDir, { recursive: true });
  return defaultArtifactsDir;
}

/**
 * `latest.yml` is what `electron-updater` reads from the GitHub release. It must
 * describe the file users actually download — the launcher-wrapped installer —
 * because the updater verifies the downloaded bytes against `sha512` and `size`
 * before running them. electron-builder writes a `latest.yml` for the *raw*
 * NSIS file that no longer exists after wrapping, so that file is deleted and
 * regenerated here. Exported for the unit test.
 */
export function buildLatestYml({ version, fileName, sha512, size, releaseDate, releaseNotes }) {
  const lines = [
    `version: ${version}`,
    'files:',
    `  - url: ${fileName}`,
    `    sha512: ${sha512}`,
    `    size: ${size}`,
    `path: ${fileName}`,
    `sha512: ${sha512}`,
    `releaseDate: '${releaseDate}'`,
  ];
  if (releaseNotes) {
    // YAML block scalar; the notes are plain text with no leading spaces.
    lines.push('releaseNotes: |-');
    for (const line of String(releaseNotes).split('\n')) lines.push(`  ${line}`);
  }
  lines.push('');
  return lines.join('\n');
}

/** SHA-512 in base64, streamed so a 168 MB installer never lands in memory. */
export function hashFileSha512(file) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha512');
    const input = fs.createReadStream(file);
    input.on('error', reject);
    input.on('data', (chunk) => hash.update(chunk));
    input.on('end', () => resolve(hash.digest('base64')));
  });
}

function copyHelper(destDir) {
  if (!fs.existsSync(helperCmd)) return;
  fs.copyFileSync(helperCmd, path.join(destDir, 'install-with-custom-temp.cmd'));
}

async function main() {
  const sourceDir = parseFromArg(process.argv.slice(2));
  const version = readVersion();
  const nsis = findNsisInstaller(sourceDir, version);
  const csc = findCsc();
  console.log(`[setup-launcher] compiling bootstrap with ${csc}`);
  compileLauncher(csc);

  const artifactsDir = ensureArtifactsDir();
  const backupName = nsis.name.replace(/\.exe$/i, '.nsis-inner.exe');
  const backupPath = path.join(artifactsDir, backupName);
  const finalPath = path.join(artifactsDir, nsis.name);

  // Keep the raw NSIS binary for debugging / unblock scenarios, and wrap from that
  // copy so we never read+overwrite the same path.
  fs.copyFileSync(nsis.full, backupPath);

  console.log(`[setup-launcher] wrapping ${nsis.name} (${(nsis.size / 1024 / 1024).toFixed(1)} MB)`);
  const info = await concatPayload(stubOut, backupPath, finalPath);

  // Blockmap / latest.yml from electron-builder describe the unwrapped NSIS file.
  for (const stale of [`${nsis.name}.blockmap`, 'latest.yml']) {
    const stalePath = path.join(artifactsDir, stale);
    if (fs.existsSync(stalePath)) fs.unlinkSync(stalePath);
    const sourceStale = path.join(sourceDir, stale);
    if (sourceDir !== artifactsDir && fs.existsSync(sourceStale)) {
      // leave source dir alone; only clean artifacts
    }
  }

  copyHelper(artifactsDir);
  if (sourceDir !== artifactsDir) copyHelper(sourceDir);

  // Keep portable / debug metadata, but never copy latest.yml / .blockmap here:
  // they describe the *inner* NSIS file and would mislead an auto-updater after
  // the launcher wrapped the installer.
  if (sourceDir !== artifactsDir) {
    for (const name of fs.readdirSync(sourceDir)) {
      if (/portable/i.test(name) || name === 'builder-debug.yml') {
        fs.copyFileSync(path.join(sourceDir, name), path.join(artifactsDir, name));
      }
    }
  }

  // Regenerate latest.yml for the wrapped installer. Without this the updater
  // would download our Setup.exe and then reject it, because the sha512 in
  // electron-builder's latest.yml belongs to the pre-wrap NSIS binary.
  const sha512 = await hashFileSha512(finalPath);
  const size = fs.statSync(finalPath).size;
  fs.writeFileSync(
    path.join(artifactsDir, 'latest.yml'),
    buildLatestYml({ version, fileName: nsis.name, sha512, size, releaseDate: new Date().toISOString() }),
    'utf8',
  );

  console.log(
    `[setup-launcher] wrote ${path.relative(root, finalPath)} (${(info.total / 1024 / 1024).toFixed(1)} MB) = stub ${info.stubSize}B + nsis ${info.nsisSize}B`,
  );
  console.log(`[setup-launcher] raw NSIS kept as ${backupName}`);
  console.log(`[setup-launcher] latest.yml v${version} sha512=${sha512} size=${size}`);
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  main().catch((error) => fail(error instanceof Error ? error.message : String(error)));
}
