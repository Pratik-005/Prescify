import Redis from "ioredis";

export const redisUrl = process.env.REDIS_URL ?? "redis://localhost:6379";

// BullMQ requires maxRetriesPerRequest: null on worker/queue connections
export const bullConnection = new Redis(redisUrl, {
  maxRetriesPerRequest: null,
  enableReadyCheck: true,
});

export const emitterRedis = new Redis(redisUrl, {
  maxRetriesPerRequest: 3,
});
