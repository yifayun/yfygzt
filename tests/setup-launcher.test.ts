import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { concatPayload, pickInstaller } from '../scripts/make-setup-launcher.mjs';

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('setup launcher packaging', () => {
  it('picks the current version even when an older wrapped installer is larger', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yfy-launcher-pick-'));
    tempDirs.push(dir);
    // A wrapped installer = stub + payload + 8-byte trailer, so it is always a
    // few bytes LARGER than the raw NSIS file of the same build. That is exactly
    // how wrapping 0.10.18 once re-wrapped 0.10.17 instead.
    const previousWrapped = path.join(dir, 'Yifuyun-Workspace-Setup-0.10.17.exe');
    const currentRaw = path.join(dir, 'Yifuyun-Workspace-Setup-0.10.18.exe');
    const currentInner = path.join(dir, 'Yifuyun-Workspace-Setup-0.10.18.nsis-inner.exe');
    const portable = path.join(dir, 'Yifuyun-Workspace-Setup-0.10.18-portable.exe');
    fs.writeFileSync(previousWrapped, Buffer.alloc(500, 1));
    fs.writeFileSync(currentRaw, Buffer.alloc(400, 2));
    fs.writeFileSync(currentInner, Buffer.alloc(450, 3));
    fs.writeFileSync(portable, Buffer.alloc(900, 4));

    const picked = pickInstaller(dir, '0.10.18', 10);
    expect(picked?.name).toBe('Yifuyun-Workspace-Setup-0.10.18.exe');
    expect(picked?.size).toBe(400);
  });

  it('falls back to the largest real installer when the version is absent', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yfy-launcher-fallback-'));
    tempDirs.push(dir);
    fs.writeFileSync(path.join(dir, 'Yifuyun-Workspace-Setup-0.10.17.exe'), Buffer.alloc(500, 1));
    fs.writeFileSync(path.join(dir, 'Yifuyun-Workspace-Setup-0.10.16.exe'), Buffer.alloc(300, 1));

    expect(pickInstaller(dir, '0.10.18', 10)?.name).toBe('Yifuyun-Workspace-Setup-0.10.17.exe');

    const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yfy-launcher-empty-'));
    tempDirs.push(emptyDir);
    expect(pickInstaller(emptyDir, '0.10.18')).toBe(null);
  });

  it('appends an NSIS payload and little-endian length trailer', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yfy-launcher-'));
    tempDirs.push(dir);
    const stubPath = path.join(dir, 'stub.exe');
    const nsisPath = path.join(dir, 'inner.exe');
    const outPath = path.join(dir, 'setup.exe');
    const stub = Buffer.from('STUBDATA!!');
    const nsis = Buffer.from('MZ-FAKE-NSIS-PAYLOAD-BYTES');
    fs.writeFileSync(stubPath, stub);
    fs.writeFileSync(nsisPath, nsis);

    const info = await concatPayload(stubPath, nsisPath, outPath);
    expect(info.stubSize).toBe(stub.length);
    expect(info.nsisSize).toBe(nsis.length);
    expect(info.total).toBe(stub.length + nsis.length + 8);

    const packed = fs.readFileSync(outPath);
    expect(packed.subarray(0, stub.length).equals(stub)).toBe(true);
    expect(packed.subarray(stub.length, stub.length + nsis.length).equals(nsis)).toBe(true);
    const trailer = packed.subarray(packed.length - 8);
    expect(Number(trailer.readBigInt64LE(0))).toBe(nsis.length);
  });
});
