import Redis from "ioredis";
import { config } from "../config";

export const redis = new Redis(config.redisUrl, {
  maxRetriesPerRequest: 3,
  enableReadyCheck: true,
  lazyConnect: false,
});

export async function invalidateSessionQueueCache(slotId: string, queueEntryIds: string[]): Promise<void> {
  const keys = [`slot:queue:${slotId}`, ...queueEntryIds.map((id) => `patient:queue:${id}`)];
  if (keys.length > 0) {
    await redis.del(...keys).catch(() => undefined);
  }
}
