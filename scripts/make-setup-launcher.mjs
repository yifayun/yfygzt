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
 *   node scripts/make-setup-launcher.mjs --from D:/yfy-dist
 */
import { spawnSync } from 'node:child_process';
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

function findNsisInstaller(dir) {
  if (!fs.existsSync(dir)) fail(`installer dir missing: ${dir}`);
  const files = fs
    .readdirSync(dir)
    .filter((name) => /^Yifuyun-Workspace-Setup-.*\.exe$/i.test(name))
    .filter((name) => !/portable|nsis-inner/i.test(name))
    .map((name) => {
      const full = path.join(dir, name);
      return { name, full, size: fs.statSync(full).size };
    })
    // Prefer the freshly built NSIS payload (large). Ignore leftover tiny stubs.
    .filter((item) => item.size > 10 * 1024 * 1024)
    .sort((a, b) => b.size - a.size);
  if (!files.length) fail(`no NSIS installer found in ${dir}`);
  return files[0];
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

function copyHelper(destDir) {
  if (!fs.existsSync(helperCmd)) return;
  fs.copyFileSync(helperCmd, path.join(destDir, 'install-with-custom-temp.cmd'));
}

async function main() {
  const sourceDir = parseFromArg(process.argv.slice(2));
  const nsis = findNsisInstaller(sourceDir);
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

  console.log(
    `[setup-launcher] wrote ${path.relative(root, finalPath)} (${(info.total / 1024 / 1024).toFixed(1)} MB) = stub ${info.stubSize}B + nsis ${info.nsisSize}B`,
  );
  console.log(`[setup-launcher] raw NSIS kept as ${backupName}`);
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  main().catch((error) => fail(error instanceof Error ? error.message : String(error)));
}
