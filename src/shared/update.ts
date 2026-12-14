import { compareVersions } from './version';

/** `0.10.19`, `v1.2.3`, `2.0.0-rc.1` — a dotted numeric core with an optional tag. */
const VERSION_PATTERN = /^v?\d+(?:\.\d+)*(?:[-+][0-9A-Za-z.-]+)?$/;

/**
 * Where the desktop shell is in the update lifecycle. The web UI mirrors this
 * verbatim so the banner, the settings row and the main process can never
 * disagree — there is exactly one state object, owned by
 * `src/desktop/updater.ts`.
 */
export type UpdatePhase =
  /** Browser form, dev run, or `YFY_DISABLE_UPDATE=1`: there is nothing to update. */
  | 'disabled'
  | 'idle'
  | 'checking'
  /** Checked successfully and already on the newest release. */
  | 'none'
  /** A newer release exists and can be downloaded. */
  | 'available'
  | 'downloading'
  /** Downloaded and verified; the next restart installs it. */
  | 'downloaded'
  | 'error';

export interface UpdateState {
  phase: UpdatePhase;
  /** The running build, e.g. `0.10.19`. */
  currentVersion: string;
  /** The newest release the channel offers, when known. */
  latestVersion: string | null;
  /** 0–100 while downloading. */
  progress: number;
  /** Release notes text from `latest.yml`, if the release carries them. */
  notes: string | null;
  /** Human-readable failure reason for `phase: 'error'`. */
  error: string | null;
  /** ISO timestamp of the last completed check. */
  checkedAt: string | null;
  /** A version the user chose to ignore; no prompt while it is the newest. */
  skippedVersion: string | null;
}

export const IDLE_UPDATE: UpdateState = {
  phase: 'idle',
  currentVersion: '',
  latestVersion: null,
  progress: 0,
  notes: null,
  error: null,
  checkedAt: null,
  skippedVersion: null,
};

/**
 * True when `candidate` is a strictly newer release than `current`.
 *
 * The candidate must look like a version at all: `compareVersions` sorts a
 * non-numeric segment above digits (`not-a-version` > `0.10.18`), which is the
 * right rule for the plugin market but catastrophic as an upgrade signal — a
 * malformed `latest.yml` would prompt every user to "update" forever.
 */
export function isNewerVersion(candidate: string | null | undefined, current: string | null | undefined): boolean {
  if (!candidate || !current) return false;
  if (!VERSION_PATTERN.test(candidate.trim())) return false;
  return compareVersions(candidate, current) > 0;
}

/** Clamps a download percentage into 0–100 and rounds away float noise. */
export function clampProgress(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, Math.round(value * 10) / 10));
}

/**
 * Whether the UI should actively prompt. A downloaded update always prompts —
 * ignoring a version only silences the "download available" nudge, it must not
 * hide an installer that is already on disk waiting for a restart.
 */
export function shouldPrompt(state: UpdateState): boolean {
  if (state.phase === 'downloaded') return true;
  if (state.phase !== 'available') return false;
  return !state.latestVersion || state.latestVersion !== state.skippedVersion;
}

/**
 * `releaseNotes` in `latest.yml` is either a plain string (one release) or an
 * array of `{ version, note }` (a changelog window). Normalise both into one
 * short block of text for the banner; unknown shapes degrade to null instead of
 * rendering `[object Object]`.
 */
export function normalizeReleaseNotes(value: unknown, limit = 4000): string | null {
  const pieces: string[] = [];
  const push = (text: unknown) => {
    if (typeof text !== 'string') return;
    const trimmed = text.trim();
    if (trimmed) pieces.push(trimmed);
  };
  if (typeof value === 'string') {
    push(value);
  } else if (Array.isArray(value)) {
    for (const entry of value) {
      if (entry && typeof entry === 'object') {
        const note = (entry as { note?: unknown }).note;
        push(note);
      } else {
        push(entry);
      }
    }
  }
  if (!pieces.length) return null;
  const joined = pieces.join('\n\n');
  // The ellipsis counts toward the budget: callers size text boxes, so
  // "at most limit characters" is the promise that matters.
  return joined.length > limit ? `${joined.slice(0, Math.max(0, limit - 1))}…` : joined;
}
