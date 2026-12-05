import { createApp } from './app';
import { createDb } from './db/client';
import { runSubscriptionMaintenance } from './services/commerce';
import { expireStaleManualTransfers } from './services/manual-transfer';
import { deliverWebhookById } from './services/webhooks';
import type { Env, WebhookQueueMessage } from './types/env';

const app = createApp();

export default {
  fetch: app.fetch,

  // Cron trigger (see wrangler.jsonc "triggers"): renewal reminders, past_due/expired
  // transitions, and freeing the unique amounts of expired manual transfers.
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    const db = createDb(env.DB);
    ctx.waitUntil(
      (async () => {
        await expireStaleManualTransfers(env, db);
        const report = await runSubscriptionMaintenance(env, db);
        console.log('[rare-cron] subscription maintenance', JSON.stringify(report));
      })(),
    );
  },

  async queue(batch: MessageBatch<WebhookQueueMessage>, env: Env): Promise<void> {
    const db = createDb(env.DB);

    for (const message of batch.messages) {
      try {
        const result = await deliverWebhookById(env, db, message.body.deliveryId);
        if (result.status === 'succeeded') {
          message.ack();
        } else {
          const delaySeconds = Math.min(3600, 15 * 2 ** Math.min(result.attempts, 8));
          message.retry({ delaySeconds });
        }
      } catch (err) {
        console.error('[rare-webhook-queue] failed', message.body.deliveryId, err);
        message.retry({ delaySeconds: 30 });
      }
    }
  },
};
