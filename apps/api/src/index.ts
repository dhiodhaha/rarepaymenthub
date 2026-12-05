import { createApp } from './app';
import { createDb } from './db/client';
import { deliverWebhookById } from './services/webhooks';
import type { Env, WebhookQueueMessage } from './types/env';

const app = createApp();

export default {
  fetch: app.fetch,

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
