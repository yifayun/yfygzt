// Single runtime source of truth for the version shown in the UI and stored in
// settings. `package.json` / `package-lock.json` must match; `tests/version.test.ts`
// enforces that so a release bump can never leave the running app reporting an
// older version (which happened between 0.10.11 and 0.10.14).
export const APP_VERSION = '0.10.18';
