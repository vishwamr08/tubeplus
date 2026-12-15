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
)

func main() {
	logger := slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{Level: slog.LevelInfo}))

	cfg, err := config.Load()
	if err != nil {
		logger.Error("config_load_failed", "error", err)
		os.Exit(1)
	}

	// Stateless, database-free runtime store with optional local snapshot persistence across restarts
	ephemeral := state.NewEphemeralStore()
	if snapErr := ephemeral.EnableSnapshot(filepath.Join(cfg.MediaStorageDir, "runtime_state.json")); snapErr != nil {
		logger.Warn("runtime_snapshot_enable_failed", "error", snapErr)
	}
	defer ephemeral.Close()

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
	mediaPipeline := media.NewPipeline(cfg, ephemeral, logger, objStorage)
	aiSvc := recommendations.NewService(cfg.GroqAPIKey, cfg.GroqModel, appCache)
	searchSvc := search.NewService(ephemeral, ytClient, nil, aiSvc, streamSvc, itClient)
	ytSearchSvc := search.NewYouTubeSearchService(ephemeral, ytClient, aiSvc)
	ytSearchSvc.SetInnerTube(itClient)
	wsHub := websocket.NewHub(ephemeral, logger, cfg.FrontendOrigins)

	srv := &handlers.Server{
		Cfg:              cfg,
		Store:            ephemeral,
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
			"mode", "stateless_no_database",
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
