import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { concatPayload } from '../scripts/make-setup-launcher.mjs';

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('setup launcher packaging', () => {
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
