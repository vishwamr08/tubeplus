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
	"github.com/vishwamr08/tubeplus/backend/internal/recommendations"
	"github.com/vishwamr08/tubeplus/backend/internal/search"
	"github.com/vishwamr08/tubeplus/backend/internal/state"
	"github.com/vishwamr08/tubeplus/backend/internal/storage"
	"github.com/vishwamr08/tubeplus/backend/internal/streaming"
	"github.com/vishwamr08/tubeplus/backend/internal/websocket"
	"github.com/vishwamr08/tubeplus/backend/internal/youtube"
	"github.com/vishwamr08/tubeplus/backend/migrations"
)

func main() {
	logger := slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{Level: slog.LevelInfo}))

	cfg, err := config.Load()
	if err != nil {
		logger.Error("config_load_failed", "error", err)
		os.Exit(1)
	}

	var store state.Store
	storeMode := "ephemeral_snapshot"
	if cfg.DatabaseURL != "" {
		pgStore, pgErr := state.NewPostgresStore(context.Background(), cfg.DatabaseURL)
		if pgErr != nil {
			if cfg.Env == "production" {
				logger.Error("postgres_connect_failed_in_production", "error", pgErr)
				os.Exit(1)
			}
			logger.Warn("postgres_connect_failed_falling_back_to_ephemeral", "error", pgErr)
		} else {
			if migErr := pgStore.EnsureSchemaFS(context.Background(), migrations.Files); migErr != nil {
				pgStore.Close()
				if cfg.Env == "production" {
					logger.Error("postgres_migration_failed", "error", migErr)
					os.Exit(1)
				}
				logger.Warn("postgres_migration_warning", "error", migErr)
			} else {
				logger.Info("database_connected", "driver", "supabase_postgres")
				store = pgStore
				storeMode = "supabase_postgres"
			}
		}
	}
	if store == nil {
		if cfg.DatabaseURL == "" {
			logger.Warn("database_url_unset_using_ephemeral_snapshot_fallback")
		}
		ephemeral := state.NewEphemeralStore()
		if snapErr := ephemeral.EnableSnapshot(filepath.Join(cfg.MediaStorageDir, "runtime_state.json")); snapErr != nil {
			logger.Warn("runtime_snapshot_enable_failed", "error", snapErr)
		}
		store = ephemeral
	}
	defer store.Close()

	appCache := cache.New(cfg.CacheTTL)
	googleSvc := auth.NewGoogleService(cfg.GoogleClientID, cfg.GoogleClientSecret, cfg.GoogleRedirectURI, cfg.YouTubeRedirectURI)
	googleSvc.SetAndroidClientID(cfg.GoogleAndroidClientID)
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

	objStorage := storage.NewFromConfig(cfg)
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
		ObjStorage:       objStorage,
		Media:            mediaPipeline,
		Streaming:        streamSvc,
		AI:               aiSvc,
		SearchSvc:        searchSvc,
		YouTubeSearchSvc: ytSearchSvc,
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
