package main

import (
	"context"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"

	"github.com/vishwamr08/tubeplus/backend/internal/auth"
	"github.com/vishwamr08/tubeplus/backend/internal/cache"
	"github.com/vishwamr08/tubeplus/backend/internal/config"
	"github.com/vishwamr08/tubeplus/backend/internal/handlers"
	"github.com/vishwamr08/tubeplus/backend/internal/innertube"
	"github.com/vishwamr08/tubeplus/backend/internal/media"
	"github.com/vishwamr08/tubeplus/backend/internal/metadata"
	"github.com/vishwamr08/tubeplus/backend/internal/recommendations"
	"github.com/vishwamr08/tubeplus/backend/internal/search"
	"github.com/vishwamr08/tubeplus/backend/internal/state"
	"github.com/vishwamr08/tubeplus/backend/internal/storage"
	"github.com/vishwamr08/tubeplus/backend/internal/streaming"
	"github.com/vishwamr08/tubeplus/backend/internal/websocket"
	"github.com/vishwamr08/tubeplus/backend/internal/youtube"
)

func main() {
	logger := slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{Level: slog.LevelInfo}))

	cfg, err := config.Load()
	if err != nil {
		logger.Error("config_load_failed", "error", err)
		os.Exit(1)
	}

	objStorage := storage.NewFromConfig(cfg)
	snapshotPath := filepath.Join(cfg.MediaStorageDir, "runtime_state.json")

	// Prefer persistent Supabase PostgreSQL store when DATABASE_URL is set; fall back cleanly to snapshot store otherwise.
	var store state.Store
	var metaCache metadata.CacheStore
	storeMode := "stateless"
	if cfg.DatabaseURL != "" {
		pgStore, pgErr := state.NewPostgresStore(context.Background(), cfg.DatabaseURL)
		if pgErr != nil {
			logger.Error("postgres_init_failed_falling_back", "error", pgErr)
		} else {
			store = pgStore
			metaCache = pgStore
			storeMode = "postgresql"
			logger.Info("postgres_store_initialized", "migrations", "001,002")
		}
	}
	if store == nil {
		ephemeral := state.NewEphemeralStore()
		if objStorage.Mode() != "local" {
			const remoteSnapKey = "state/runtime_state.json"
			if raw, getErr := objStorage.GetBytes(context.Background(), remoteSnapKey); getErr == nil && len(raw) > 0 {
				if loadErr := ephemeral.LoadSnapshotBytes(raw); loadErr != nil {
					logger.Warn("remote_snapshot_load_failed", "error", loadErr)
				} else {
					logger.Info("remote_snapshot_loaded", "bytes", len(raw))
				}
			}
			ephemeral.SetRemoteSnapshotSave(func(filePath string) error {
				ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
				defer cancel()
				if err := objStorage.PutFile(ctx, remoteSnapKey, filePath, "application/json"); err != nil {
					logger.Warn("remote_snapshot_save_failed", "error", err)
					return err
				}
				return nil
			})
		}
		if snapErr := ephemeral.EnableSnapshot(snapshotPath); snapErr != nil {
			logger.Warn("runtime_snapshot_enable_failed", "error", snapErr)
		}
		store = ephemeral
		metaCache = ephemeral
	}
	defer store.Close()

	appCache := cache.New(cfg.CacheTTL)
	googleSvc := auth.NewGoogleService(cfg.GoogleClientID, cfg.GoogleClientSecret, cfg.GoogleRedirectURI, cfg.YouTubeRedirectURI)
	googleSvc.SetAndroidClientID(cfg.GoogleAndroidClientID)
	googleSvc.SetDataPortability(cfg.DataPortabilityEnabled, cfg.DataPortabilityRedirectURI)
	googleSvc.SetCache(appCache)
	googleSvc.SetLogger(logger)

	ytClient := youtube.NewClient(cfg.YouTubeAPIKey, appCache)
	itClient := innertube.NewClient(innertube.Config{
		Enabled: os.Getenv("INNERTUBE_DISABLED") != "true",
		BaseURL: os.Getenv("INNERTUBE_URL"),
		Port:    os.Getenv("INNERTUBE_PORT"),
		Cache:   appCache,
		Logger:  logger,
	})
	defer itClient.Close()

	metaResolver := metadata.NewResolver(metadata.Config{
		YT:    ytClient,
		IT:    itClient,
		Cache: metaCache,
	})

	streamSvc := streaming.NewService(cfg)
	mediaPipeline := media.NewPipeline(cfg, store, logger, objStorage)
	aiSvc := recommendations.NewService(cfg.GroqAPIKey, cfg.GroqModel, appCache)
	searchSvc := search.NewService(store, ytClient, nil, aiSvc, streamSvc, itClient)
	ytSearchSvc := search.NewYouTubeSearchService(store, ytClient, aiSvc)
	ytSearchSvc.SetInnerTube(itClient)
	wsHub := websocket.NewHub(store, logger, cfg.FrontendOrigins)

	srv := &handlers.Server{
		Cfg:              cfg,
		Store:            store,
		Logger:           logger,
		Google:           googleSvc,
		YT:               ytClient,
		IT:               itClient,
		Meta:             metaResolver,
		ObjStorage:       objStorage,
		Media:            mediaPipeline,
		Streaming:        streamSvc,
		AI:               aiSvc,
		SearchSvc:        searchSvc,
		YouTubeSearchSvc: ytSearchSvc,
		Hub:              wsHub,
	}

	srv.ResumePendingTakeoutJobs(context.Background())

	httpServer := &http.Server{
		Addr:              net.JoinHostPort(cfg.Host, cfg.Port),
		Handler:           srv.Router(),
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       5 * time.Minute,
		WriteTimeout:      5 * time.Minute,
		IdleTimeout:       60 * time.Second,
	}

	go func() {
		logger.Info("tubeplus_server_listening",
			"host", cfg.Host,
			"port", cfg.Port,
			"addr", httpServer.Addr,
			"mode", storeMode,
			"youtube_enabled", ytClient.Enabled(),
			"innertube_enabled", itClient.Enabled(),
			"groq_enabled", aiSvc.Enabled(),
		)
		if err := httpServer.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			logger.Error("server_error", "error", err)
			os.Exit(1)
		}
	}()

	quit := make(chan os.Signal, 1)
	signal.Notify(quit, syscall.SIGINT, syscall.SIGTERM)
	<-quit

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	_ = httpServer.Shutdown(ctx)
	logger.Info("tubeplus_server_stopped")
}
