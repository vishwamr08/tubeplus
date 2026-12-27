package config

import (
	"fmt"
	"os"
	"strconv"
	"strings"
	"time"
)

type Config struct {
	Host                       string
	Port                       string
	Env                        string
	AppBaseURL                 string
	FrontendOrigins            []string
	JWTSecret                  string
	MediaSigningSecret         string
	TokenEncryptionKey         string
	JWTTTL                     time.Duration
	GoogleClientID             string
	GoogleClientSecret         string
	GoogleAndroidClientID      string
	GoogleRedirectURI          string
	YouTubeRedirectURI         string
	DataPortabilityEnabled     bool
	DataPortabilityRedirectURI string
	DatabaseURL                string
	SupabaseURL                string
	YouTubeAPIKey              string
	DiscoverySyncMinutes       int
	MediaStorageDir            string
	MaxUploadBytes             int64
	FFmpegPath                 string
	FFprobePath                string
	SignedURLTTL               time.Duration
	GroqAPIKey                 string
	GroqModel                  string
	CacheTTL                   time.Duration
	RedisURL                   string
	RateLimitRPS               float64
	RateLimitBurst             int
	R2AccountID                string
	S3Endpoint                 string
	S3Region                   string
	S3Bucket                   string
	S3AccessKey                string
	S3SecretKey                string
	S3PublicBaseURL            string
}

func Load() (*Config, error) {
	loadDotEnv(".env")
	loadDotEnv("../.env")

	env := getEnv("ENV", "development")
	jwtSecret := getEnv("JWT_SECRET", "dev-only-change-this-jwt-secret-key-before-prod")
	mediaSecret := getEnv("MEDIA_SIGNING_SECRET", "dev-only-change-this-media-secret-key-before-prod")

	if env == "production" {
		if len(jwtSecret) < 32 || strings.Contains(jwtSecret, "dev-only") || strings.Contains(jwtSecret, "replace-with") {
			return nil, fmt.Errorf("JWT_SECRET must be set to a strong >=32 char secret in production")
		}
		if len(mediaSecret) < 32 || strings.Contains(mediaSecret, "dev-only") || strings.Contains(mediaSecret, "replace-with") {
			return nil, fmt.Errorf("MEDIA_SIGNING_SECRET must be set to a strong >=32 char secret in production")
		}
	}

	originsRaw := getEnv("FRONTEND_ORIGINS", "")
	var origins []string
	originSeen := make(map[string]struct{})
	addOrigin := func(raw string) {
		trimmed := strings.TrimRight(strings.TrimSpace(raw), "/")
		if trimmed == "" {
			return
		}
		if trimmed != "*" && !strings.Contains(trimmed, "://") {
			trimmed = "https://" + trimmed
		}
		if _, exists := originSeen[trimmed]; !exists {
			originSeen[trimmed] = struct{}{}
			origins = append(origins, trimmed)
		}
	}
	const defaultProductionFrontendURL = "https://tubeplus-frontend.onrender.com"
	rawFrontendURL := strings.TrimSpace(os.Getenv("FRONTEND_URL"))
	if env == "production" && (rawFrontendURL == "" || isLocalhostURL(rawFrontendURL)) {
		rawFrontendURL = defaultProductionFrontendURL
	}
	addOrigin(rawFrontendURL)
	if originsRaw == "" {
		if env == "production" {
			originsRaw = defaultProductionFrontendURL
		} else {
			originsRaw = "http://localhost:5173,http://127.0.0.1:5173,http://localhost:4173,http://127.0.0.1:4173"
		}
	}
	for _, o := range strings.Split(originsRaw, ",") {
		addOrigin(o)
	}
	if env == "production" {
		addOrigin(defaultProductionFrontendURL)
	}
	// Always allow native Capacitor mobile app WebView origins when connecting to hosted HTTPS backends
	addOrigin("https://localhost")
	addOrigin("capacitor://localhost")
	if csName := strings.TrimSpace(os.Getenv("CODESPACE_NAME")); csName != "" {
		csDomain := getEnv("GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN", "app.github.dev")
		addOrigin(fmt.Sprintf("https://%s-5173.%s", csName, csDomain))
		addOrigin(fmt.Sprintf("https://%s-4173.%s", csName, csDomain))
	}

	jwtHours := getEnvInt("JWT_TTL_HOURS", 168)
	maxUploadMB := getEnvInt("MAX_UPLOAD_MB", 250)
	signedTTLSec := getEnvInt("SIGNED_URL_TTL_SECONDS", 3600)
	cacheTTLSec := getEnvInt("CACHE_TTL_SECONDS", 300)
	rps := getEnvFloat("RATE_LIMIT_RPS", 20)
	burst := getEnvInt("RATE_LIMIT_BURST", 40)

	defaultAppBase := firstNonEmpty(os.Getenv("RENDER_EXTERNAL_URL"), "http://localhost:8080")
	if env == "production" {
		defaultAppBase = firstNonEmpty(os.Getenv("RENDER_EXTERNAL_URL"), "https://tubeplus-backend.onrender.com")
	}
	rawAppBase := strings.TrimSpace(os.Getenv("APP_BASE_URL"))
	if env == "production" && isLocalhostURL(rawAppBase) {
		rawAppBase = defaultAppBase
	}
	appBase := strings.TrimRight(firstNonEmpty(rawAppBase, defaultAppBase), "/")
	if !strings.Contains(appBase, "://") {
		appBase = "https://" + appBase
	}
	if env == "production" && strings.HasPrefix(appBase, "http://") && !isLocalhostURL(appBase) {
		appBase = "https://" + strings.TrimPrefix(appBase, "http://")
	}

	rawGoogleRedirect := strings.TrimSpace(os.Getenv("GOOGLE_REDIRECT_URI"))
	if env == "production" && isLocalhostURL(rawGoogleRedirect) && !isLocalhostURL(appBase) {
		rawGoogleRedirect = ""
	}
	googleRedirect := strings.TrimRight(firstNonEmpty(rawGoogleRedirect, appBase+"/api/auth/google/callback"), "/")
	if env == "production" && strings.HasPrefix(googleRedirect, "http://") && !isLocalhostURL(googleRedirect) {
		googleRedirect = "https://" + strings.TrimPrefix(googleRedirect, "http://")
	}

	rawYTRedirect := strings.TrimSpace(os.Getenv("YOUTUBE_REDIRECT_URI"))
	if env == "production" && isLocalhostURL(rawYTRedirect) && !isLocalhostURL(appBase) {
		rawYTRedirect = ""
	}
	ytRedirect := strings.TrimRight(firstNonEmpty(rawYTRedirect, appBase+"/api/youtube/connect/callback"), "/")
	if env == "production" && strings.HasPrefix(ytRedirect, "http://") && !isLocalhostURL(ytRedirect) {
		ytRedirect = "https://" + strings.TrimPrefix(ytRedirect, "http://")
	}

	rawDPRedirect := strings.TrimSpace(os.Getenv("DATA_PORTABILITY_REDIRECT_URI"))
	if env == "production" && isLocalhostURL(rawDPRedirect) && !isLocalhostURL(appBase) {
		rawDPRedirect = ""
	}
	dpRedirect := strings.TrimRight(firstNonEmpty(rawDPRedirect, appBase+"/api/auth/google/data-portability/callback"), "/")
	if env == "production" && strings.HasPrefix(dpRedirect, "http://") && !isLocalhostURL(dpRedirect) {
		dpRedirect = "https://" + strings.TrimPrefix(dpRedirect, "http://")
	}
	dpEnabled := strings.EqualFold(strings.TrimSpace(os.Getenv("DATA_PORTABILITY_ENABLED")), "true") || strings.TrimSpace(os.Getenv("DATA_PORTABILITY_ENABLED")) == "1"

	googleClientID := strings.TrimSpace(os.Getenv("GOOGLE_CLIENT_ID"))
	if env == "production" && googleClientID != "" {
		if !strings.HasPrefix(googleRedirect, "https://") || isLocalhostURL(googleRedirect) {
			return nil, fmt.Errorf("GOOGLE_REDIRECT_URI must be an explicit non-localhost https:// URL in production (got %q)", googleRedirect)
		}
		if !strings.HasPrefix(ytRedirect, "https://") || isLocalhostURL(ytRedirect) {
			return nil, fmt.Errorf("YOUTUBE_REDIRECT_URI must be an explicit non-localhost https:// URL in production (got %q)", ytRedirect)
		}
	}
	r2AccountID := strings.TrimSpace(os.Getenv("R2_ACCOUNT_ID"))
	s3Endpoint := strings.TrimSpace(firstNonEmpty(os.Getenv("R2_ENDPOINT"), os.Getenv("S3_ENDPOINT")))
	if s3Endpoint == "" && r2AccountID != "" {
		s3Endpoint = fmt.Sprintf("https://%s.r2.cloudflarestorage.com", r2AccountID)
	}

	return &Config{
		Host:                       getEnv("HOST", "0.0.0.0"),
		Port:                       getEnv("PORT", "8080"),
		Env:                        env,
		AppBaseURL:                 appBase,
		FrontendOrigins:            origins,
		JWTSecret:                  jwtSecret,
		MediaSigningSecret:         mediaSecret,
		TokenEncryptionKey:         firstNonEmpty(os.Getenv("TOKEN_ENCRYPTION_KEY"), jwtSecret),
		JWTTTL:                     time.Duration(jwtHours) * time.Hour,
		GoogleClientID:             strings.TrimSpace(os.Getenv("GOOGLE_CLIENT_ID")),
		GoogleClientSecret:         strings.TrimSpace(os.Getenv("GOOGLE_CLIENT_SECRET")),
		GoogleAndroidClientID:      strings.TrimSpace(os.Getenv("GOOGLE_ANDROID_CLIENT_ID")),
		GoogleRedirectURI:          googleRedirect,
		YouTubeRedirectURI:         ytRedirect,
		DataPortabilityEnabled:     dpEnabled,
		DataPortabilityRedirectURI: dpRedirect,
		DatabaseURL:                strings.TrimSpace(os.Getenv("DATABASE_URL")),
		SupabaseURL:                strings.TrimRight(strings.TrimSpace(os.Getenv("SUPABASE_URL")), "/"),
		YouTubeAPIKey:              os.Getenv("YOUTUBE_API_KEY"),
		DiscoverySyncMinutes:       getEnvInt("DISCOVERY_SYNC_MINUTES", 30),
		MediaStorageDir:            getEnv("MEDIA_STORAGE_DIR", "./storage"),
		MaxUploadBytes:             int64(maxUploadMB) * 1024 * 1024,
		FFmpegPath:                 getEnv("FFMPEG_PATH", "ffmpeg"),
		FFprobePath:                getEnv("FFPROBE_PATH", "ffprobe"),
		SignedURLTTL:               time.Duration(signedTTLSec) * time.Second,
		GroqAPIKey:                 os.Getenv("GROQ_API_KEY"),
		GroqModel:                  getEnv("GROQ_MODEL", "llama-3.3-70b-versatile"),
		CacheTTL:                   time.Duration(cacheTTLSec) * time.Second,
		RedisURL:                   os.Getenv("REDIS_URL"),
		RateLimitRPS:               rps,
		RateLimitBurst:             burst,
		R2AccountID:                r2AccountID,
		S3Endpoint:                 s3Endpoint,
		S3Region:                   getEnv("S3_REGION", "auto"),
		S3Bucket:                   strings.TrimSpace(firstNonEmpty(os.Getenv("R2_BUCKET_NAME"), os.Getenv("S3_BUCKET"))),
		S3AccessKey:                strings.TrimSpace(firstNonEmpty(os.Getenv("R2_ACCESS_KEY_ID"), os.Getenv("S3_ACCESS_KEY"))),
		S3SecretKey:                strings.TrimSpace(firstNonEmpty(os.Getenv("R2_SECRET_ACCESS_KEY"), os.Getenv("S3_SECRET_KEY"))),
		S3PublicBaseURL:            strings.TrimRight(strings.TrimSpace(os.Getenv("S3_PUBLIC_BASE_URL")), "/"),
	}, nil
}

func firstNonEmpty(vals ...string) string {
	for _, v := range vals {
		if strings.TrimSpace(v) != "" {
			return v
		}
	}
	return ""
}

func isLocalhostURL(raw string) bool {
	s := strings.ToLower(strings.TrimSpace(raw))
	if s == "" {
		return false
	}
	return strings.Contains(s, "://localhost") ||
		strings.Contains(s, "://127.0.0.1") ||
		strings.Contains(s, "://[::1]") ||
		strings.HasPrefix(s, "localhost") ||
		strings.HasPrefix(s, "127.0.0.1")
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
