import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Copy, KeyRound, Loader2, RefreshCw, ShieldCheck } from 'lucide-react';
import { BrandMark } from './Brand';
import { useT } from '../i18n';

export function ActivationGate({ onActivated }: { onActivated: () => void }) {
  const t = useT();
  const [deviceCode, setDeviceCode] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | null>(null);

  useEffect(() => {
    let alive = true;
    void window.yfy?.licenseRegister?.().then((result) => {
      if (!alive) return;
      setDeviceCode(result.deviceCode);
      if (result.error) setError(result.error);
    });
    return () => {
      alive = false;
      if (timer.current) window.clearInterval(timer.current);
    };
  }, []);

  const activate = useCallback(
    async (value: string) => {
      setBusy(true);
      setError(null);
      try {
        const result = await window.yfy?.licenseActivate?.(value.trim());
        if (result?.valid) {
          setWaiting(false);
          onActivated();
          return true;
        }
        setError(t('license.invalid'));
        return false;
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
        return false;
      } finally {
        setBusy(false);
      }
    },
    [onActivated, t],
  );

  const claim = useCallback(async () => {
    setError(null);
    setWaiting(true);
    try {
      const result = await window.yfy?.licenseClaim?.();
      if (result?.valid) {
        onActivated();
        return;
      }
    } catch {
      // keep waiting; the user may not have sent the message yet
    }
    if (timer.current) window.clearInterval(timer.current);
    timer.current = window.setInterval(async () => {
      try {
        const result = await window.yfy?.licenseClaim?.();
        if (result?.valid) {
          if (timer.current) window.clearInterval(timer.current);
          setWaiting(false);
          onActivated();
        }
      } catch {
        // ignore while polling
      }
    }, 5000);
  }, [onActivated]);

  return (
    <div className="flex h-full min-h-0 items-center justify-center overflow-auto bg-canvas px-4 py-10">
      <div className="w-full max-w-[560px] rounded-2xl border border-line bg-surface p-7 shadow-2xl">
        <div className="flex items-center gap-2.5">
          <BrandMark size={30} />
          <div>
            <div className="text-[15px] font-semibold text-ink">{t('license.title')}</div>
            <div className="text-[11px] text-faint">{t('license.subtitle')}</div>
          </div>
        </div>

        <p className="mt-4 text-[12px] leading-6 text-muted">{t('license.intro')}</p>

        <ol className="mt-3 space-y-1.5 text-[11.5px] leading-5 text-muted">
          <li>1. {t('license.step1')}</li>
          <li>2. {t('license.step2')}</li>
          <li>3. {t('license.step3')}</li>
          <li>4. {t('license.step4')}</li>
        </ol>

        <div className="mt-4 rounded-xl border border-line bg-canvas/60 p-3">
          <div className="text-[10.5px] uppercase tracking-wide text-faint">{t('license.deviceCode')}</div>
          <div className="mt-1 flex items-center gap-3">
            <span className="font-mono text-[22px] font-semibold tracking-[0.18em] text-ink">{deviceCode ?? '……'}</span>
            <button
              type="button"
              className="flex items-center gap-1 rounded-md border border-line px-2 py-1 text-[10.5px] text-muted hover:bg-raised hover:text-ink"
              onClick={async () => {
                if (!deviceCode) return;
                await navigator.clipboard.writeText(deviceCode).catch(() => undefined);
                setCopied(true);
                window.setTimeout(() => setCopied(false), 1500);
              }}
            >
              {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
              {copied ? t('license.copied') : t('license.copy')}
            </button>
          </div>
          <div className="mt-1.5 text-[10.5px] text-faint">{t('license.deviceHint')}</div>
        </div>

        <div className="mt-4 flex items-center gap-2">
          <div className="flex h-9 flex-1 items-center gap-2 rounded-lg border border-line bg-canvas px-3">
            <KeyRound className="h-3.5 w-3.5 text-faint" />
            <input
              value={code}
              onChange={(event) => setCode(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && code.trim()) void activate(code);
              }}
              placeholder={t('license.codePlaceholder')}
              className="h-full w-full bg-transparent font-mono text-[12.5px] text-ink outline-none placeholder:text-faint"
            />
          </div>
          <button
            type="button"
            disabled={busy || !code.trim()}
            onClick={() => void activate(code)}
            className="flex h-9 items-center gap-1.5 rounded-lg bg-brand px-4 text-[12px] font-medium text-canvas disabled:opacity-50"
          >
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="h-3.5 w-3.5" />}
            {t('license.activate')}
          </button>
        </div>

        {error ? <div className="mt-2 text-[11px] text-danger">{error}</div> : null}

        <div className="mt-4 border-t border-line pt-4">
          <button
            type="button"
            className="flex items-center gap-1.5 text-[11.5px] text-brand hover:underline"
            onClick={() => void claim()}
            disabled={waiting}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${waiting ? 'animate-spin' : ''}`} />
            {waiting ? t('license.waiting') : t('license.sponsorClaim')}
          </button>
          <p className="mt-1 text-[10.5px] leading-5 text-faint">{t('license.sponsorHint')}</p>
        </div>

        <button
          type="button"
          className="mt-4 text-[10.5px] text-faint hover:text-muted"
          onClick={() => void window.yfy?.openExternal?.('https://edgeone.yfyidc.cn/ecosystem')}
        >
          {t('license.details')}
        </button>
      </div>
    </div>
  );
}
