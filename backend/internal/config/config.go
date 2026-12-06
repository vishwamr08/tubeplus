package config

import (
	"fmt"
	"os"
	"strconv"
	"strings"
	"time"
)

type Config struct {
	Port               string
	Env                string
	AppBaseURL         string
	FrontendOrigins    []string
	JWTSecret          string
	MediaSigningSecret string
	JWTTTL             time.Duration
	DatabaseURL        string
	SupabaseURL        string
	SupabaseAnonKey    string
	YouTubeAPIKey      string
	PeerTubeInstances  []string
	MediaStorageDir    string
	MaxUploadBytes     int64
	FFmpegPath         string
	FFprobePath        string
	SignedURLTTL       time.Duration
	GroqAPIKey         string
	GroqModel          string
	CacheTTL           time.Duration
	RedisURL           string
	RateLimitRPS       float64
	RateLimitBurst     int
	S3Endpoint         string
	S3Region           string
	S3Bucket           string
	S3AccessKey        string
	S3SecretKey        string
	S3PublicBaseURL    string
}

func Load() (*Config, error) {
	loadDotEnv(".env")
	loadDotEnv("../.env")

	env := getEnv("ENV", "development")
	jwtSecret := getEnv("JWT_SECRET", "dev-only-change-this-jwt-secret-key-before-prod")
	mediaSecret := getEnv("MEDIA_SIGNING_SECRET", "dev-only-change-this-media-secret-key-before-prod")

	if env == "production" {
		if strings.TrimSpace(os.Getenv("DATABASE_URL")) == "" {
			return nil, fmt.Errorf("DATABASE_URL must be configured in production (MemoryStore fallback is disabled in production)")
		}
		if len(jwtSecret) < 32 || strings.Contains(jwtSecret, "dev-only") || strings.Contains(jwtSecret, "replace-with") {
			return nil, fmt.Errorf("JWT_SECRET must be set to a strong >=32 char secret in production")
		}
		if len(mediaSecret) < 32 || strings.Contains(mediaSecret, "dev-only") || strings.Contains(mediaSecret, "replace-with") {
			return nil, fmt.Errorf("MEDIA_SIGNING_SECRET must be set to a strong >=32 char secret in production")
		}
	}

	originsRaw := getEnv("FRONTEND_ORIGINS", "http://localhost:5173,http://localhost:4173")
	var origins []string
	for _, o := range strings.Split(originsRaw, ",") {
		o = strings.TrimSpace(o)
		if o != "" {
			origins = append(origins, o)
		}
	}

	ptRaw := getEnv("PEERTUBE_INSTANCES", "https://framatube.org,https://tilvids.com,https://peertube.tv")
	var ptInstances []string
	for _, p := range strings.Split(ptRaw, ",") {
		p = strings.TrimRight(strings.TrimSpace(p), "/")
		if p != "" {
			ptInstances = append(ptInstances, p)
		}
	}

	jwtHours := getEnvInt("JWT_TTL_HOURS", 168)
	maxUploadMB := getEnvInt("MAX_UPLOAD_MB", 250)
	signedTTLSec := getEnvInt("SIGNED_URL_TTL_SECONDS", 3600)
	cacheTTLSec := getEnvInt("CACHE_TTL_SECONDS", 300)
	rps := getEnvFloat("RATE_LIMIT_RPS", 20)
	burst := getEnvInt("RATE_LIMIT_BURST", 40)

	return &Config{
		Port:               getEnv("PORT", "8080"),
		Env:                env,
		AppBaseURL:         strings.TrimRight(getEnv("APP_BASE_URL", "http://localhost:8080"), "/"),
		FrontendOrigins:    origins,
		JWTSecret:          jwtSecret,
		MediaSigningSecret: mediaSecret,
		JWTTTL:             time.Duration(jwtHours) * time.Hour,
		DatabaseURL:        os.Getenv("DATABASE_URL"),
		SupabaseURL:        os.Getenv("SUPABASE_URL"),
		SupabaseAnonKey:    os.Getenv("SUPABASE_ANON_KEY"),
		YouTubeAPIKey:      os.Getenv("YOUTUBE_API_KEY"),
		PeerTubeInstances:  ptInstances,
		MediaStorageDir:    getEnv("MEDIA_STORAGE_DIR", "./storage"),
		MaxUploadBytes:     int64(maxUploadMB) * 1024 * 1024,
		FFmpegPath:         getEnv("FFMPEG_PATH", "ffmpeg"),
		FFprobePath:        getEnv("FFPROBE_PATH", "ffprobe"),
		SignedURLTTL:       time.Duration(signedTTLSec) * time.Second,
		GroqAPIKey:         os.Getenv("GROQ_API_KEY"),
		GroqModel:          getEnv("GROQ_MODEL", "llama-3.3-70b-versatile"),
		CacheTTL:           time.Duration(cacheTTLSec) * time.Second,
		RedisURL:           os.Getenv("REDIS_URL"),
		RateLimitRPS:       rps,
		RateLimitBurst:     burst,
		S3Endpoint:         strings.TrimSpace(os.Getenv("S3_ENDPOINT")),
		S3Region:           getEnv("S3_REGION", "auto"),
		S3Bucket:           strings.TrimSpace(os.Getenv("S3_BUCKET")),
		S3AccessKey:        strings.TrimSpace(os.Getenv("S3_ACCESS_KEY")),
		S3SecretKey:        strings.TrimSpace(os.Getenv("S3_SECRET_KEY")),
		S3PublicBaseURL:    strings.TrimRight(strings.TrimSpace(os.Getenv("S3_PUBLIC_BASE_URL")), "/"),
	}, nil
}

func loadDotEnv(path string) {
	data, err := os.ReadFile(path)
	if err != nil {
		return
	}
	for _, line := range strings.Split(string(data), "\n") {
		line = strings.TrimSpace(line)
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		idx := strings.IndexByte(line, '=')
		if idx <= 0 {
			continue
		}
		key := strings.TrimSpace(line[:idx])
		val := strings.TrimSpace(line[idx+1:])
		val = strings.Trim(val, `"'`)
		if os.Getenv(key) == "" {
			_ = os.Setenv(key, val)
		}
	}
}

func getEnv(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}

func getEnvInt(key string, fallback int) int {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n > 0 {
			return n
		}
	}
	return fallback
}

func getEnvFloat(key string, fallback float64) float64 {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		if f, err := strconv.ParseFloat(v, 64); err == nil && f > 0 {
			return f
		}
	}
	return fallback
}
