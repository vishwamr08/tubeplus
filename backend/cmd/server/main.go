package main

import (
	"context"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/vishwamr08/tubeplus/backend/internal/auth"
	"github.com/vishwamr08/tubeplus/backend/internal/cache"
	"github.com/vishwamr08/tubeplus/backend/internal/config"
	"github.com/vishwamr08/tubeplus/backend/internal/database"
	"github.com/vishwamr08/tubeplus/backend/internal/discovery"
	"github.com/vishwamr08/tubeplus/backend/internal/handlers"
	"github.com/vishwamr08/tubeplus/backend/internal/history"
	"github.com/vishwamr08/tubeplus/backend/internal/media"
	"github.com/vishwamr08/tubeplus/backend/internal/peertube"
	"github.com/vishwamr08/tubeplus/backend/internal/playlists"
	"github.com/vishwamr08/tubeplus/backend/internal/recommendations"
	"github.com/vishwamr08/tubeplus/backend/internal/search"
	"github.com/vishwamr08/tubeplus/backend/internal/sources"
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

	var store database.Store
	if cfg.DatabaseURL != "" {
		pgStore, err := database.NewPostgresStore(context.Background(), cfg.DatabaseURL)
		if err != nil {
			if cfg.Env == "production" {
				logger.Error("postgres_connect_failed_in_production", "error", err)
				os.Exit(1)
			}
			logger.Warn("postgres_connect_failed_falling_back_to_memory", "error", err)
			store = database.NewMemoryStore()
		} else {
			logger.Info("database_connected", "driver", "supabase_postgres")
			migDir := os.Getenv("MIGRATIONS_DIR")
			if migDir == "" {
				migDir = "./migrations"
			}
			if err := pgStore.EnsureSchema(context.Background(), migDir); err != nil {
				if cfg.Env == "production" {
					logger.Error("postgres_migration_failed", "error", err)
					os.Exit(1)
				}
				logger.Warn("postgres_migration_warning", "error", err)
			} else {
				logger.Info("database_schema_verified", "migrations_dir", migDir)
			}
			store = pgStore
		}
	} else {
		if cfg.Env == "production" {
			logger.Error("database_url_required_in_production")
			os.Exit(1)
		}
		logger.Info("database_mode", "driver", "in_memory_dev_store")
		store = database.NewMemoryStore()
	}
	defer store.Close()

	appCache := cache.New(cfg.CacheTTL)
	googleSvc := auth.NewGoogleService(cfg.GoogleClientID, cfg.GoogleClientSecret, cfg.GoogleRedirectURI, cfg.YouTubeRedirectURI)
	googleSvc.SetAndroidClientID(cfg.GoogleAndroidClientID)
	ytClient := youtube.NewClient(cfg.YouTubeAPIKey, appCache)
	ptClient := peertube.NewClient(nil, appCache)
	archiveClient := sources.NewArchiveClient(false, appCache)
	wikiClient := sources.NewWikimediaClient(false, appCache)
	objStorage := storage.NewFromConfig(cfg)
	streamSvc := streaming.NewService(cfg)
	mediaPipeline := media.NewPipeline(cfg, store, logger, objStorage)
	aiSvc := recommendations.NewService(cfg.GroqAPIKey, cfg.GroqModel, appCache)
	searchSvc := search.NewService(store, ytClient, ptClient, aiSvc, streamSvc, archiveClient, wikiClient)
	ytSearchSvc := search.NewYouTubeSearchService(store, ytClient, aiSvc)
	playlistSvc := playlists.NewService(store)
	historySvc := history.NewService(store)
	wsHub := websocket.NewHub(store, logger, cfg.FrontendOrigins)
	scheduler := discovery.NewScheduler(store, ytClient, ptClient, archiveClient, wikiClient, time.Duration(cfg.DiscoverySyncMinutes)*time.Minute, logger)

	schedCtx, cancelSched := context.WithCancel(context.Background())
	defer cancelSched()
	scheduler.Start(schedCtx)

	srv := &handlers.Server{
		Cfg:              cfg,
		Store:            store,
		Logger:           logger,
		Google:           googleSvc,
		YT:               ytClient,
		PT:               ptClient,
		Archive:          archiveClient,
		Wikimedia:        wikiClient,
		Scheduler:        scheduler,
		ObjStorage:       objStorage,
		Media:            mediaPipeline,
		Streaming:        streamSvc,
		AI:               aiSvc,
		SearchSvc:        searchSvc,
		YouTubeSearchSvc: ytSearchSvc,
		Playlists:        playlistSvc,
		History:          historySvc,
		Hub:              wsHub,
	}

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
			"youtube_enabled", ytClient.Enabled(),
			"peertube_enabled", ptClient.Enabled(),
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
