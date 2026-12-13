import { useEffect, useState } from 'react';
import { Bell } from 'lucide-react';
import { toast } from 'sonner';
import { api } from '../lib/api';
import { useT } from '../i18n';
import { Button } from './ui';

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const raw = atob((base64String + padding).replace(/-/g, '+').replace(/_/g, '/'));
  const output = new Uint8Array(raw.length);
  for (let index = 0; index < raw.length; index += 1) output[index] = raw.charCodeAt(index);
  return output;
}

export function PushSettings() {
  const t = useT();
  const [subscriptions, setSubscriptions] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.get<{ publicKey: string; subscriptions: number }>('/api/push/key').then((data) => setSubscriptions(data.subscriptions)).catch(() => undefined);
  }, []);

  const enable = async () => {
    setBusy(true);
    try {
      if (!('serviceWorker' in navigator) || !('PushManager' in window)) throw new Error(t('settings.pushUnsupported'));
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') throw new Error(t('settings.pushDenied'));
      const registration = await navigator.serviceWorker.register('/sw.js');
      await navigator.serviceWorker.ready;
      const { publicKey } = await api.get<{ publicKey: string; subscriptions: number }>('/api/push/key');
      const existing = await registration.pushManager.getSubscription();
      const subscription =
        existing ??
        (await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(publicKey) as BufferSource,
        }));
      const payload = subscription.toJSON() as { endpoint?: string; keys?: { p256dh?: string; auth?: string } };
      if (!payload.endpoint || !payload.keys?.p256dh || !payload.keys.auth) throw new Error(t('settings.pushUnsupported'));
      const result = await api.post<{ subscriptions: number }>('/api/push/subscribe', {
        endpoint: payload.endpoint,
        keys: { p256dh: payload.keys.p256dh, auth: payload.keys.auth },
      });
      setSubscriptions(result.subscriptions);
      toast.success(t('settings.pushEnabled'));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  const test = async () => {
    setBusy(true);
    try {
      const result = await api.post<{ sent: number; failed: number }>('/api/push/test', {});
      if (result.sent) toast.success(t('settings.pushSent').replace('{count}', String(result.sent)));
      else toast.error(t('settings.pushNone'));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="rounded-2xl border border-line bg-surface p-5 shadow-[var(--shadow-card)]">
      <div className="flex items-center gap-2">
        <Bell className="h-3.5 w-3.5 text-brand" />
        <h2 className="text-[13px] font-semibold text-ink">{t('settings.push')}</h2>
        <span className="ml-auto text-[10px] text-faint">
          {subscriptions === null ? '' : t('settings.pushSubscriptions').replace('{count}', String(subscriptions))}
        </span>
      </div>
      <p className="mt-1.5 text-[10.5px] leading-relaxed text-muted">{t('settings.pushHint')}</p>
      <div className="mt-2 flex items-center gap-1.5">
        <Button variant="secondary" size="sm" disabled={busy} onClick={enable}>
          {t('settings.pushEnable')}
        </Button>
        <Button variant="ghost" size="sm" disabled={busy || !subscriptions} onClick={test}>
          {t('settings.pushTest')}
        </Button>
      </div>
    </section>
  );
}
