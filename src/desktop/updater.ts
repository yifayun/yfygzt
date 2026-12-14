/**
 * Desktop auto-update.
 *
 * The renderer never talks to `electron-updater` directly: the main process owns
 * one `UpdateState` object, pushes every transition over `yfy:update-state`, and
 * the renderer pulls the current snapshot once on mount. That keeps the banner
 * and the settings row consistent even when the window was created after a
 * background check had already finished.
 *
 * Two shapes are deliberately unsupported:
 * - the browser build (`node dist/server/index.js`) has no installer, so the
 *   state is `disabled`;
 * - `npm run desktop` / `desktop:dev` are unpackaged, so `electron-updater`
 *   would look for an `app-update.yml` that only exists inside a packaged app.
 *
 * `latest.yml` on the release describes the *launcher-wrapped* installer, not
 * the raw NSIS file electron-builder produced; see `scripts/make-setup-launcher.mjs`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import { autoUpdater } from 'electron-updater';
import { IDLE_UPDATE, clampProgress, isNewerVersion, normalizeReleaseNotes, type UpdateState } from '../shared/update';

const FIRST_CHECK_DELAY_MS = 20_000;
const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
const STORE_FILE = 'updates.json';

interface PersistedUpdateState {
  skippedVersion: string | null;
  checkedAt: string | null;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

export class UpdateManager {
  private state: UpdateState;
  private persisted: PersistedUpdateState = { skippedVersion: null, checkedAt: null };
  private firstTimer: NodeJS.Timeout | null = null;
  private intervalTimer: NodeJS.Timeout | null = null;
  private busy = false;
  private wired = false;

  constructor(
    private readonly dataDir: string,
    private readonly log: (line: string) => void,
    private readonly publish: (state: UpdateState) => void,
  ) {
    this.state = { ...IDLE_UPDATE, currentVersion: app.getVersion() };
  }

  get current(): UpdateState {
    return this.state;
  }

  /** Whether this build can update itself at all. */
  static supported(): boolean {
    return app.isPackaged && process.env.YFY_DISABLE_UPDATE !== '1';
  }

  start(): void {
    if (!UpdateManager.supported()) {
      this.setState({ phase: 'disabled' });
      return;
    }
    if (!fs.existsSync(path.join(process.resourcesPath, 'app-update.yml'))) {
      this.log('app-update.yml missing; auto-update disabled for this build');
      this.setState({ phase: 'disabled', error: null });
      return;
    }
    this.load();
    this.wire();
    // Escape hatch for self-hosted mirrors and for verifying the pipeline
    // against a local `latest.yml` without publishing a real release.
    const feed = process.env.YFY_UPDATE_FEED?.trim();
    if (feed) {
      this.log(`update feed overridden by YFY_UPDATE_FEED=${feed}`);
      autoUpdater.setFeedURL({ provider: 'generic', url: feed });
    }
    this.setState({
      phase: 'idle',
      skippedVersion: this.persisted.skippedVersion,
      checkedAt: this.persisted.checkedAt,
    });
    this.firstTimer = setTimeout(() => void this.check(false), FIRST_CHECK_DELAY_MS);
    this.firstTimer.unref?.();
    this.intervalTimer = setInterval(() => void this.check(false), CHECK_INTERVAL_MS);
    this.intervalTimer.unref?.();
  }

  stop(): void {
    if (this.firstTimer) clearTimeout(this.firstTimer);
    if (this.intervalTimer) clearInterval(this.intervalTimer);
    this.firstTimer = null;
    this.intervalTimer = null;
  }

  /** Manual check (settings button) or the scheduled background check. */
  async check(manual: boolean): Promise<UpdateState> {
    if (this.state.phase === 'disabled') return this.state;
    // Once an installer is verified on disk the only useful action is a restart.
    // Re-checking would report the same (still-newer) release as "available" and
    // offer a second download of a file that is already there.
    if (this.state.phase === 'downloaded') return this.state;
    if (this.busy) return this.state;
    this.busy = true;
    this.setState({ phase: 'checking', error: null });
    this.log(`update check (${manual ? 'manual' : 'scheduled'}) current=${this.state.currentVersion}`);
    try {
      await autoUpdater.checkForUpdates();
    } catch (error) {
      const message = errorMessage(error);
      this.log(`update check failed: ${message}`);
      this.setState({ phase: 'error', error: message });
    } finally {
      this.busy = false;
    }
    return this.state;
  }

  async download(): Promise<UpdateState> {
    if (this.state.phase !== 'available') return this.state;
    this.setState({ phase: 'downloading', progress: 0, error: null });
    this.log(`downloading update ${this.state.latestVersion ?? '?'}`);
    try {
      await autoUpdater.downloadUpdate();
    } catch (error) {
      const message = errorMessage(error);
      this.log(`update download failed: ${message}`);
      this.setState({ phase: 'error', error: message });
    }
    return this.state;
  }

  /** Quit, run the downloaded installer silently, and relaunch the new build. */
  install(): boolean {
    if (this.state.phase !== 'downloaded') return false;
    this.log(`installing update ${this.state.latestVersion ?? '?'}`);
    this.stop();
    // `isSilent` → /S, `isForceRunAfter` → --force-run. The launcher stub
    // forwards both to the embedded NSIS installer, which upgrades in place and
    // starts the app again when it is done.
    setImmediate(() => {
      try {
        autoUpdater.quitAndInstall(true, true);
      } catch (error) {
        this.log(`quitAndInstall failed: ${errorMessage(error)}`);
      }
    });
    return true;
  }

  /** "Ignore this version": no prompt until a newer release appears. */
  skip(): UpdateState {
    const version = this.state.latestVersion;
    if (!version) return this.state;
    this.persisted.skippedVersion = version;
    this.save();
    this.setState({ skippedVersion: version });
    this.log(`update ${version} skipped by user`);
    return this.state;
  }

  private wire(): void {
    if (this.wired) return;
    this.wired = true;
    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = false;
    autoUpdater.allowPrerelease = false;
    autoUpdater.logger = {
      info: (message?: unknown) => this.log(`updater: ${String(message ?? '')}`),
      warn: (message?: unknown) => this.log(`updater warn: ${String(message ?? '')}`),
      error: (message?: unknown) => this.log(`updater error: ${String(message ?? '')}`),
      debug: (message?: unknown) => this.log(`updater debug: ${String(message ?? '')}`),
    };

    autoUpdater.on('update-available', (info) => {
      const latestVersion = typeof info?.version === 'string' ? info.version : null;
      this.setState({
        phase: 'available',
        latestVersion,
        progress: 0,
        notes: normalizeReleaseNotes((info as { releaseNotes?: unknown } | null)?.releaseNotes),
        error: null,
      });
      this.log(`update available ${latestVersion ?? '?'} (current ${this.state.currentVersion})`);
    });

    autoUpdater.on('update-not-available', () => {
      this.markChecked();
      this.setState({ phase: 'none', latestVersion: null, notes: null, progress: 0, error: null });
      this.log('update check: already current');
    });

    autoUpdater.on('download-progress', (progress) => {
      this.setState({ phase: 'downloading', progress: clampProgress(progress?.percent ?? 0) });
    });

    autoUpdater.on('update-downloaded', (info) => {
      const latestVersion = typeof info?.version === 'string' ? info.version : this.state.latestVersion;
      this.markChecked();
      this.setState({ phase: 'downloaded', latestVersion, progress: 100, error: null });
      this.log(`update downloaded ${latestVersion ?? '?'}`);
    });

    autoUpdater.on('error', (error) => {
      const message = errorMessage(error);
      this.log(`updater error: ${message}`);
      this.setState({ phase: 'error', error: message });
    });
  }

  private markChecked(): void {
    this.persisted.checkedAt = new Date().toISOString();
    this.save();
    this.setState({ checkedAt: this.persisted.checkedAt });
  }

  private setState(patch: Partial<UpdateState>): void {
    const next = { ...this.state, ...patch };
    if (!isNewerVersion(next.latestVersion, next.currentVersion) && next.phase === 'available') {
      // Guard against a release feed that points at our own version.
      next.phase = 'none';
      next.latestVersion = null;
    }
    this.state = next;
    this.publish(next);
  }

  private load(): void {
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(this.dataDir, STORE_FILE), 'utf8')) as Partial<PersistedUpdateState>;
      this.persisted = {
        skippedVersion: typeof raw.skippedVersion === 'string' ? raw.skippedVersion : null,
        checkedAt: typeof raw.checkedAt === 'string' ? raw.checkedAt : null,
      };
    } catch {
      this.persisted = { skippedVersion: null, checkedAt: null };
    }
  }

  private save(): void {
    try {
      fs.mkdirSync(this.dataDir, { recursive: true });
      const target = path.join(this.dataDir, STORE_FILE);
      const temp = `${target}.tmp`;
      fs.writeFileSync(temp, JSON.stringify(this.persisted, null, 2), 'utf8');
      fs.renameSync(temp, target);
    } catch (error) {
      this.log(`update state write failed: ${errorMessage(error)}`);
    }
  }
}
