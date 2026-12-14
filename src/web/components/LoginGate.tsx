import { useCallback, useState } from 'react';
import { KeyRound, Loader2, LogIn, User, ShieldAlert } from 'lucide-react';
import { BrandMark } from './Brand';
import { useT } from '../i18n';
import { api, ApiError, setSession } from '../lib/api';

/**
 * Browser sign-in card. The desktop shell passes its app token through
 * window.yfy and never sees this; it appears when the API answers 401 on a
 * plain browser URL (LAN address, tunnel, mdns name) where no token exists.
 */
export function LoginGate({ onSignedIn, expired }: { onSignedIn: () => void; expired?: boolean }) {
  const t = useT();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(expired ? t('license.sessionExpired') : null);

  const submit = useCallback(async () => {
    if (!username.trim() || !password) return;
    setBusy(true);
    setError(null);
    try {
      const result = await api.post<{ member: { id: string; name: string; role: string }; session: string }>(
        '/api/auth/login',
        { username: username.trim(), password },
      );
      setSession(result.session);
      onSignedIn();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) setError(t('license.signInFailed'));
      else setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }, [username, password, onSignedIn, t]);

  return (
    <div className="flex h-full min-h-0 items-center justify-center overflow-auto bg-canvas px-4 py-10">
      <form
        className="w-full max-w-[420px] rounded-2xl border border-line bg-surface p-7 shadow-2xl"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <div className="flex items-center gap-2.5">
          <BrandMark size={30} />
          <div>
            <div className="text-[15px] font-semibold text-ink">{t('license.signInTitle')}</div>
            <div className="text-[11px] text-faint">{t('license.signInSubtitle')}</div>
          </div>
        </div>

        <div className="mt-5 space-y-2.5">
          <label className="block">
            <span className="text-[10.5px] uppercase tracking-wide text-faint">{t('license.username')}</span>
            <div className="mt-1 flex h-9 items-center gap-2 rounded-lg border border-line bg-canvas px-3 focus-within:border-line-strong">
              <User className="h-3.5 w-3.5 text-faint" />
              <input
                autoFocus
                autoComplete="username"
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                className="h-full w-full bg-transparent text-[12.5px] text-ink outline-none"
              />
            </div>
          </label>
          <label className="block">
            <span className="text-[10.5px] uppercase tracking-wide text-faint">{t('license.password')}</span>
            <div className="mt-1 flex h-9 items-center gap-2 rounded-lg border border-line bg-canvas px-3 focus-within:border-line-strong">
              <KeyRound className="h-3.5 w-3.5 text-faint" />
              <input
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                className="h-full w-full bg-transparent text-[12.5px] text-ink outline-none"
              />
            </div>
          </label>
        </div>

        {error ? (
          <div className="mt-2.5 flex items-start gap-1.5 text-[11px] text-danger">
            <ShieldAlert className="mt-0.5 h-3 w-3 shrink-0" />
            <span>{error}</span>
          </div>
        ) : null}

        <button
          type="submit"
          disabled={busy || !username.trim() || !password}
          className="mt-4 flex h-9 w-full items-center justify-center gap-1.5 rounded-lg bg-brand text-[12px] font-medium text-canvas disabled:opacity-50"
        >
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <LogIn className="h-3.5 w-3.5" />}
          {busy ? t('license.signingIn') : t('license.signIn')}
        </button>

        <p className="mt-3 text-[10.5px] leading-5 text-faint">{t('license.noAccountHint')}</p>
      </form>
    </div>
  );
}