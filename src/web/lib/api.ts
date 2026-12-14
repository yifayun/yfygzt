import type { UpdateState } from '../../shared/update';

interface YfyBridge {
  token: string;
  dataDir: string;
  isDesktop: boolean;
  pickDirectory: (title?: string) => Promise<string | null>;
  pickFile: (title?: string) => Promise<string | null>;
  openExternal: (url: string) => Promise<void>;
  openPath: (target: string) => Promise<void>;
  appInfo: () => Promise<{ version: string; dataDir: string; platform: string }>;
  setMenuLanguage?: (language: string) => Promise<boolean>;
  onCommand?: (callback: (command: string) => void) => () => void;
  licenseStatus?: () => Promise<{ valid: boolean; deviceCode: string | null; expiresAt: string | null; sponsor: boolean; bypass?: boolean }>;
  licenseRegister?: () => Promise<{ deviceCode: string | null; error?: string }>;
  licenseActivate?: (code: string) => Promise<{ valid: boolean; expiresAt: string | null; sponsor: boolean }>;
  licenseClaim?: () => Promise<{ valid: boolean; expiresAt: string | null; sponsor: boolean } | null>;
  licenseReset?: () => Promise<{ valid: boolean; deviceCode: string | null; expiresAt: string | null; sponsor: boolean }>;
  terminalStart?: (id: string, cwd: string) => Promise<{ ok: boolean; shell?: string; error?: string }>;
  terminalWrite?: (id: string, data: string) => Promise<boolean>;
  terminalKill?: (id: string) => Promise<boolean>;
  onTerminalData?: (callback: (payload: { id: string; data: string }) => void) => () => void;
  onTerminalExit?: (callback: (payload: { id: string; code: number | null }) => void) => () => void;
  updateState?: () => Promise<UpdateState>;
  updateCheck?: () => Promise<UpdateState>;
  updateDownload?: () => Promise<UpdateState>;
  updateInstall?: () => Promise<boolean>;
  updateSkip?: () => Promise<UpdateState>;
  onUpdateState?: (callback: (payload: UpdateState) => void) => () => void;
}

declare global {
  interface Window {
    yfy?: YfyBridge;
  }
}

function resolveToken(): string {
  const bridge = window.yfy;
  if (bridge?.token) return bridge.token;
  const params = new URLSearchParams(window.location.search);
  const fromUrl = params.get('t') ?? params.get('token');
  if (fromUrl) {
    try {
      localStorage.setItem('yfy.token', fromUrl);
    } catch {
      // storage unavailable
    }
    return fromUrl;
  }
  try {
    return localStorage.getItem('yfy.token') ?? '';
  } catch {
    return '';
  }
}

/**
 * The browser sign-in session. Kept in localStorage rather than only in the
 * cookie so the header path also works when the page is served from a
 * different origin than the API (the desktop shell does this) and so a
 * refreshed tab can say who it is before the first request.
 */
function readSession(): string {
  try {
    return localStorage.getItem('yfy.session') ?? '';
  } catch {
    return '';
  }
}

let SESSION = readSession();

export function setSession(sessionId: string | null): void {
  SESSION = sessionId ?? '';
  try {
    if (sessionId) localStorage.setItem('yfy.session', sessionId);
    else localStorage.removeItem('yfy.session');
  } catch {
    // storage unavailable
  }
}

export function currentSession(): string {
  return SESSION;
}

const TOKEN = resolveToken();

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly body?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  const response = await fetch(url, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(TOKEN ? { 'x-yfy-token': TOKEN } : {}),
      ...(SESSION ? { 'x-yfy-session': SESSION } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) {
    let payload: unknown = null;
    try {
      payload = await response.json();
    } catch {
      payload = await response.text().catch(() => null);
    }
    const message =
      payload && typeof payload === 'object' && 'error' in payload
        ? String((payload as { error: unknown }).error)
        : `请求失败 (${response.status})`;
    throw new ApiError(message, response.status, payload);
  }
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

export const api = {
  get: <T>(url: string) => request<T>('GET', url),
  post: <T>(url: string, body?: unknown) => request<T>('POST', url, body),
  patch: <T>(url: string, body?: unknown) => request<T>('PATCH', url, body),
  put: <T>(url: string, body?: unknown) => request<T>('PUT', url, body),
  del: <T>(url: string) => request<T>('DELETE', url),
  token: TOKEN,
  setSession,
  currentSession,
};

export const bridge = {
  get isDesktop(): boolean {
    return Boolean(window.yfy?.isDesktop);
  },
  async pickDirectory(title?: string): Promise<string | null> {
    if (window.yfy) return window.yfy.pickDirectory(title);
    return null;
  },
  async pickFile(title?: string): Promise<string | null> {
    if (window.yfy) return window.yfy.pickFile(title);
    return null;
  },
  async openPath(target: string): Promise<void> {
    if (window.yfy) return window.yfy.openPath(target);
  },
  async openExternal(url: string): Promise<void> {
    if (window.yfy) return window.yfy.openExternal(url);
    window.open(url, '_blank', 'noopener');
  },
};
