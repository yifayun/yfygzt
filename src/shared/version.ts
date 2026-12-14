// Single runtime source of truth for the version shown in the UI and stored in
// settings. `package.json` / `package-lock.json` must match; `tests/version.test.ts`
// enforces that so a release bump can never leave the running app reporting an
// older version (which happened between 0.10.11 and 0.10.14).
export const APP_VERSION = '0.10.19';

/**
 * Compares two dotted versions (`1.2.3`, `2.0.0-rc.1`). Numeric segments compare
 * as numbers so `1.10.0` sorts above `1.9.0`; a pre-release tail on an otherwise
 * equal version sorts below the release, which is what "is there an upgrade"
 * means for a pack that publishes release candidates.
 *
 * Lives in `shared` because three consumers need it: the plugin market
 * (`src/server/plugins.ts`), the desktop auto-updater (`src/desktop/updater.ts`)
 * and the web update banner. Keeping one implementation means an in-app upgrade
 * can never disagree with the updater about which version is newer.
 */
export function compareVersions(a: string, b: string): number {
  const split = (value: string) => {
    const [core, ...pre] = value.trim().replace(/^v/i, '').split('+')[0]!.split('-');
    return { core: (core ?? '').split('.'), pre: pre.join('-') };
  };
  const left = split(a);
  const right = split(b);
  const length = Math.max(left.core.length, right.core.length);
  for (let index = 0; index < length; index += 1) {
    const leftRaw = left.core[index] ?? '0';
    const rightRaw = right.core[index] ?? '0';
    const leftNum = Number(leftRaw);
    const rightNum = Number(rightRaw);
    const leftIsNum = Number.isFinite(leftNum);
    const rightIsNum = Number.isFinite(rightNum);
    if (leftIsNum && rightIsNum) {
      if (leftNum !== rightNum) return leftNum < rightNum ? -1 : 1;
      continue;
    }
    const compared = leftRaw.localeCompare(rightRaw);
    if (compared !== 0) return compared < 0 ? -1 : 1;
  }
  if (left.pre === right.pre) return 0;
  if (!left.pre) return 1;
  if (!right.pre) return -1;
  return left.pre.localeCompare(right.pre) < 0 ? -1 : 1;
}
