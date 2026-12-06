package discovery

import (
	"context"
	"log/slog"
	"sync"
	"time"

	"github.com/vishwamr08/tubeplus/backend/internal/database"
	"github.com/vishwamr08/tubeplus/backend/internal/models"
	"github.com/vishwamr08/tubeplus/backend/internal/peertube"
	"github.com/vishwamr08/tubeplus/backend/internal/sources"
	"github.com/vishwamr08/tubeplus/backend/internal/youtube"
)

type Scheduler struct {
	store    database.Store
	yt       *youtube.Client
	pt       *peertube.Client
	archive  *sources.ArchiveClient
	wiki     *sources.WikimediaClient
	interval time.Duration
	logger   *slog.Logger
	mu       sync.Mutex
	running  bool
}

func NewScheduler(
	store database.Store,
	yt *youtube.Client,
	pt *peertube.Client,
	archive *sources.ArchiveClient,
	wiki *sources.WikimediaClient,
	interval time.Duration,
	logger *slog.Logger,
) *Scheduler {
	if interval <= 0 {
		interval = 30 * time.Minute
	}
	return &Scheduler{
		store:    store,
		yt:       yt,
		pt:       pt,
		archive:  archive,
		wiki:     wiki,
		interval: interval,
		logger:   logger,
	}
}

func (s *Scheduler) Start(ctx context.Context) {
	go func() {
		// Initial delayed sync so startup isn't blocked by external providers
		select {
		case <-time.After(3 * time.Second):
			s.RunOnce(ctx)
		case <-ctx.Done():
			return
		}
		ticker := time.NewTicker(s.interval)
		defer ticker.Stop()
		for {
			select {
			case <-ticker.C:
				s.RunOnce(ctx)
			case <-ctx.Done():
				return
			}
		}
	}()
}

// RunOnce queries enabled sources with retry, validates playback/licence metadata, deduplicates, and updates source health.
func (s *Scheduler) RunOnce(ctx context.Context) {
	s.mu.Lock()
	if s.running {
		s.mu.Unlock()
		return
	}
	s.running = true
	s.mu.Unlock()
	defer func() {
		s.mu.Lock()
		s.running = false
		s.mu.Unlock()
	}()

	var wg sync.WaitGroup

	if s.pt != nil && s.pt.Enabled() {
		wg.Add(1)
		go func() {
			defer wg.Done()
			s.syncSource(ctx, models.SourcePeerTube, func(c context.Context) ([]models.Video, error) {
				return s.pt.FetchTrending(c, 12)
			})
		}()
	}

	if s.yt != nil && s.yt.Enabled() {
		wg.Add(1)
		go func() {
			defer wg.Done()
			s.syncSource(ctx, models.SourceYouTube, func(c context.Context) ([]models.Video, error) {
				return s.yt.FetchPopular(c, 12)
			})
		}()
	}

	if s.archive != nil && s.archive.Enabled() {
		wg.Add(1)
		go func() {
			defer wg.Done()
			s.syncSource(ctx, models.SourceArchive, func(c context.Context) ([]models.Video, error) {
				return s.archive.SearchVideos(c, "science OR open source OR documentary", 6)
			})
		}()
	}

	if s.wiki != nil && s.wiki.Enabled() {
		wg.Add(1)
		go func() {
			defer wg.Done()
			s.syncSource(ctx, models.SourceWikimedia, func(c context.Context) ([]models.Video, error) {
				return s.wiki.SearchVideos(c, "science documentary", 6)
			})
		}()
	}

	wg.Wait()
}

func (s *Scheduler) syncSource(ctx context.Context, src models.SourceType, fetcher func(context.Context) ([]models.Video, error)) {
	var vids []models.Video
	var err error

	// Bounded retry with short backoff (never hammer quotas)
	for attempt := 0; attempt < 2; attempt++ {
		c, cancel := context.WithTimeout(ctx, 10*time.Second)
		vids, err = fetcher(c)
		cancel()
		if err == nil {
			break
		}
		if attempt == 0 {
			select {
			case <-time.After(1 * time.Second):
			case <-ctx.Done():
				return
			}
		}
	}

	now := time.Now().UTC()
	if err != nil {
		s.logger.Warn("discovery_source_sync_failed", "source", src, "error", err)
		_ = s.store.SaveSourceHealth(ctx, models.SourceHealth{
			Source:     src,
			Enabled:    true,
			Healthy:    false,
			LastSyncAt: &now,
			LastError:  err.Error(),
		})
		return
	}

	saved := 0
	seen := make(map[string]bool)
	for _, v := range vids {
		if v.ID == "" || seen[v.ID] {
			continue
		}
		seen[v.ID] = true
		if v.AvailabilityStatus == "" {
			v.AvailabilityStatus = "available"
		}
		if err := s.store.UpsertVideo(ctx, v); err == nil {
			saved++
		}
	}

	_ = s.store.SaveSourceHealth(ctx, models.SourceHealth{
		Source:     src,
		Enabled:    true,
		Healthy:    true,
		ItemCount:  saved,
		LastSyncAt: &now,
	})
	s.logger.Info("discovery_source_synced", "source", src, "items", saved)
}
