package cache

import (
	"sync"
	"time"
)

type item struct {
	value     any
	expiresAt time.Time
}

const defaultMaxCacheEntries = 2500

// Cache provides thread-safe in-memory TTL caching with bounded capacity.
type Cache struct {
	mu         sync.RWMutex
	entries    map[string]item
	ttl        time.Duration
	maxEntries int
	stopCh     chan struct{}
}

func New(defaultTTL time.Duration) *Cache {
	if defaultTTL <= 0 {
		defaultTTL = 5 * time.Minute
	}
	c := &Cache{
		entries:    make(map[string]item),
		ttl:        defaultTTL,
		maxEntries: defaultMaxCacheEntries,
		stopCh:     make(chan struct{}),
	}
	go c.cleanupLoop()
	return c
}

func (c *Cache) Close() {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.stopCh != nil {
		select {
		case <-c.stopCh:
		default:
			close(c.stopCh)
		}
	}
}

func (c *Cache) Get(key string) (any, bool) {
	c.mu.RLock()
	it, ok := c.entries[key]
	c.mu.RUnlock()
	if !ok || time.Now().After(it.expiresAt) {
		if ok {
			c.Delete(key)
		}
		return nil, false
	}
	return it.value, true
}

func (c *Cache) Set(key string, value any, ttl ...time.Duration) {
	d := c.ttl
	if len(ttl) > 0 && ttl[0] > 0 {
		d = ttl[0]
	}
	now := time.Now()
	c.mu.Lock()
	if len(c.entries) >= c.maxEntries {
		// Evict expired entries first, then a small batch if still at capacity
		for k, v := range c.entries {
			if now.After(v.expiresAt) {
				delete(c.entries, k)
			}
		}
		if len(c.entries) >= c.maxEntries {
			evicted := 0
			for k := range c.entries {
				delete(c.entries, k)
				evicted++
				if evicted >= 64 {
					break
				}
			}
		}
	}
	c.entries[key] = item{
		value:     value,
		expiresAt: now.Add(d),
	}
	c.mu.Unlock()
}

func (c *Cache) Delete(key string) {
	c.mu.Lock()
	delete(c.entries, key)
	c.mu.Unlock()
}

// DeletePrefix removes all cached entries whose key starts with prefix.
func (c *Cache) DeletePrefix(prefix string) {
	if prefix == "" {
		return
	}
	c.mu.Lock()
	for k := range c.entries {
		if len(k) >= len(prefix) && k[:len(prefix)] == prefix {
			delete(c.entries, k)
		}
	}
	c.mu.Unlock()
}

func (c *Cache) cleanupLoop() {
	ticker := time.NewTicker(2 * time.Minute)
	defer ticker.Stop()
	for {
		select {
		case <-ticker.C:
			now := time.Now()
			c.mu.Lock()
			for k, v := range c.entries {
				if now.After(v.expiresAt) {
					delete(c.entries, k)
				}
			}
			c.mu.Unlock()
		case <-c.stopCh:
			return
		}
	}
}
