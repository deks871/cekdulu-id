interface RateLimitRecord {
  count: number;
  startTime: number;
}

/**
 * Creates a lightweight in-memory per-IP rate limiter for API routes.
 */
export function createRateLimiter(windowMs: number, maxRequests: number) {
  const ipMap = new Map<string, RateLimitRecord>();

  return function checkRateLimit(ip: string): boolean {
    const now = Date.now();

    // Prune expired entries occasionally to bound memory usage
    if (ipMap.size > 1000) {
      for (const [key, entry] of ipMap.entries()) {
        if (now - entry.startTime > windowMs) {
          ipMap.delete(key);
        }
      }
    }

    const record = ipMap.get(ip);
    if (!record || now - record.startTime > windowMs) {
      ipMap.set(ip, { count: 1, startTime: now });
      return true;
    }

    if (record.count >= maxRequests) {
      return false;
    }

    record.count++;
    return true;
  };
}
