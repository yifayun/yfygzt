import * as webpush from 'web-push';
import type { Repo } from '../db/repo';
import type { SecretCodec } from './crypto';

export interface PushSubscriptionRecord {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

interface VapidKeys {
  publicKey: string;
  privateKey: string;
}

export async function ensureVapid(repo: Repo, codec: SecretCodec): Promise<VapidKeys> {
  const publicKey = repo.getMeta('push_public_key');
  const cipher = repo.getMeta('push_private_key_cipher');
  if (publicKey && cipher) {
    return { publicKey, privateKey: await codec.decrypt(cipher) };
  }
  const generated = webpush.generateVAPIDKeys();
  repo.setMeta('push_public_key', generated.publicKey);
  repo.setMeta('push_private_key_cipher', await codec.encrypt(generated.privateKey));
  return generated;
}

export function listSubscriptions(repo: Repo): PushSubscriptionRecord[] {
  const raw = repo.getMeta('push_subscriptions');
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as PushSubscriptionRecord[];
    return Array.isArray(parsed) ? parsed.filter((item) => item.endpoint && item.keys?.p256dh && item.keys?.auth) : [];
  } catch {
    return [];
  }
}

export function saveSubscription(repo: Repo, subscription: PushSubscriptionRecord): void {
  const current = listSubscriptions(repo).filter((item) => item.endpoint !== subscription.endpoint);
  current.push(subscription);
  repo.setMeta('push_subscriptions', JSON.stringify(current));
}

export function removeSubscription(repo: Repo, endpoint: string): void {
  repo.setMeta('push_subscriptions', JSON.stringify(listSubscriptions(repo).filter((item) => item.endpoint !== endpoint)));
}

export async function sendToAll(
  repo: Repo,
  codec: SecretCodec,
  payload: { title: string; body: string; url?: string },
): Promise<{ sent: number; failed: number }> {
  const subscriptions = listSubscriptions(repo);
  if (!subscriptions.length) return { sent: 0, failed: 0 };
  const keys = await ensureVapid(repo, codec);
  webpush.setVapidDetails('mailto:agent@yfy.local', keys.publicKey, keys.privateKey);
  let sent = 0;
  let failed = 0;
  await Promise.all(
    subscriptions.map(async (subscription) => {
      try {
        await webpush.sendNotification(subscription, JSON.stringify(payload));
        sent += 1;
      } catch {
        failed += 1;
      }
    }),
  );
  return { sent, failed };
}
