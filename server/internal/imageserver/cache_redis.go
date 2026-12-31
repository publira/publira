package imageserver

import (
	"bytes"
	"context"
	"strings"
	"time"

	"github.com/redis/go-redis/v9"

	"github.com/publira/publira/server/internal/imagecachekey"
)

const redisKeyPrefix = imagecachekey.RedisPrefix

type redisCache struct {
	client *redis.Client
	ttl    time.Duration
}

func newRedisCache(url string, ttl time.Duration) (*redisCache, error) {
	opts, err := redis.ParseURL(url)
	if err != nil {
		return nil, err
	}
	client := redis.NewClient(opts)
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	if err := client.Ping(ctx).Err(); err != nil {
		_ = client.Close()
		return nil, err
	}
	if ttl <= 0 {
		ttl = defaultCacheTTL
	}
	return &redisCache{client: client, ttl: ttl}, nil
}

func (c *redisCache) Get(ctx context.Context, key string) (CacheEntry, bool) {
	raw, err := c.client.Get(ctx, redisKeyPrefix+key).Bytes()
	if err != nil {
		return CacheEntry{}, false
	}
	return splitCachePayload(raw)
}

func (c *redisCache) Set(ctx context.Context, key string, entry CacheEntry) {
	_ = c.client.Set(ctx, redisKeyPrefix+key, joinCachePayload(entry), c.ttl).Err()
}

// joinCachePayload writes an entry as its content type, a NUL, and its data. The
// puzzle of an atlas is on a line of its own after the content type, so an entry
// without one is written as the previous release writes it.
func joinCachePayload(entry CacheEntry) []byte {
	out := make([]byte, 0, len(entry.ContentType)+1+len(entry.Puzzle)+1+len(entry.Data))
	out = append(out, entry.ContentType...)
	if entry.Puzzle != "" {
		out = append(out, '\n')
		out = append(out, entry.Puzzle...)
	}
	out = append(out, 0)
	out = append(out, entry.Data...)
	return out
}

func splitCachePayload(raw []byte) (CacheEntry, bool) {
	n := bytes.IndexByte(raw, 0)
	if n < 0 {
		return CacheEntry{}, false
	}
	contentType, puzzle, _ := strings.Cut(string(raw[:n]), "\n")
	return CacheEntry{ContentType: contentType, Data: raw[n+1:], Puzzle: puzzle}, true
}
