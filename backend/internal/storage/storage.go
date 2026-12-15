package storage

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"github.com/vishwamr08/tubeplus/backend/internal/config"
)

type ObjectStore interface {
	Mode() string
	PutFile(ctx context.Context, key, localPath, contentType string) error
	GetBytes(ctx context.Context, key string) ([]byte, error)
	Stat(ctx context.Context, key string) (size int64, contentType string, exists bool, err error)
	OpenStream(ctx context.Context, key, rangeHeader string) (*http.Response, error)
	PresignedGetURL(key string, ttl time.Duration) string
}

func NewFromConfig(cfg *config.Config) ObjectStore {
	if cfg.S3Endpoint != "" && cfg.S3Bucket != "" && cfg.S3AccessKey != "" && cfg.S3SecretKey != "" {
		return &S3Storage{
			endpoint:      strings.TrimRight(cfg.S3Endpoint, "/"),
			region:        cfg.S3Region,
			bucket:        cfg.S3Bucket,
			accessKey:     cfg.S3AccessKey,
			secretKey:     cfg.S3SecretKey,
			publicBaseURL: cfg.S3PublicBaseURL,
			http:          &http.Client{Timeout: 60 * time.Second},
			streamHTTP: &http.Client{
				Transport: &http.Transport{
					ResponseHeaderTimeout: 30 * time.Second,
				},
			},
		}
	}
	return &LocalStorage{baseDir: cfg.MediaStorageDir}
}

type LocalStorage struct {
	baseDir string
}

func (l *LocalStorage) Mode() string { return "local" }

func (l *LocalStorage) PutFile(_ context.Context, key, localPath, _ string) error {
	dst := filepath.Join(l.baseDir, filepath.FromSlash(key))
	if filepath.Clean(dst) == filepath.Clean(localPath) {
		return nil
	}
	if err := os.MkdirAll(filepath.Dir(dst), 0o755); err != nil {
		return err
	}
	src, err := os.Open(localPath)
	if err != nil {
		return err
	}
	defer src.Close()
	out, err := os.Create(dst)
	if err != nil {
		return err
	}
	defer out.Close()
	_, err = io.Copy(out, src)
	return err
}

func (l *LocalStorage) GetBytes(_ context.Context, key string) ([]byte, error) {
	return os.ReadFile(filepath.Join(l.baseDir, filepath.FromSlash(key)))
}

func (l *LocalStorage) PresignedGetURL(_ string, _ time.Duration) string { return "" }

func (l *LocalStorage) Stat(_ context.Context, key string) (int64, string, bool, error) {
	st, err := os.Stat(filepath.Join(l.baseDir, filepath.FromSlash(key)))
	if err != nil {
		if os.IsNotExist(err) {
			return 0, "", false, nil
		}
		return 0, "", false, err
	}
	return st.Size(), "", true, nil
}

func (l *LocalStorage) OpenStream(_ context.Context, _ string, _ string) (*http.Response, error) {
	return nil, os.ErrNotExist
}

// S3Storage implements Cloudflare R2 / S3-compatible PutObject and AWS Signature v4 presigned GET URLs.
type S3Storage struct {
	endpoint      string
	region        string
	bucket        string
	accessKey     string
	secretKey     string
	publicBaseURL string
	http          *http.Client
	streamHTTP    *http.Client
}

func (s *S3Storage) Mode() string { return "r2_s3" }

func (s *S3Storage) objectURL(key string) string {
	clean := strings.TrimLeft(key, "/")
	return fmt.Sprintf("%s/%s/%s", s.endpoint, s.bucket, clean)
}

func (s *S3Storage) PutFile(ctx context.Context, key, localPath, contentType string) error {
	f, err := os.Open(localPath)
	if err != nil {
		return err
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		return err
	}
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return err
	}
	if _, err := f.Seek(0, io.SeekStart); err != nil {
		return err
	}
	if contentType == "" {
		contentType = "application/octet-stream"
	}
	target := s.objectURL(key)
	u, err := url.Parse(target)
	if err != nil {
		return err
	}

	now := time.Now().UTC()
	amzDate := now.Format("20060102T150405Z")
	dateStamp := now.Format("20060102")
	payloadHash := hex.EncodeToString(h.Sum(nil))

	req, err := http.NewRequestWithContext(ctx, http.MethodPut, target, f)
	if err != nil {
		return err
	}
	req.ContentLength = st.Size()
	req.Header.Set("Host", u.Host)
	req.Header.Set("Content-Type", contentType)
	req.Header.Set("X-Amz-Date", amzDate)
	req.Header.Set("X-Amz-Content-Sha256", payloadHash)

	signedHeaders := "host;x-amz-content-sha256;x-amz-date"
	canonicalHeaders := fmt.Sprintf("host:%s\nx-amz-content-sha256:%s\nx-amz-date:%s\n", u.Host, payloadHash, amzDate)
	canonicalReq := fmt.Sprintf("PUT\n%s\n\n%s\n%s\n%s", u.EscapedPath(), canonicalHeaders, signedHeaders, payloadHash)
	scope := fmt.Sprintf("%s/%s/s3/aws4_request", dateStamp, s.region)
	stringToSign := fmt.Sprintf("AWS4-HMAC-SHA256\n%s\n%s\n%s", amzDate, scope, sha256Hex([]byte(canonicalReq)))
	sig := hex.EncodeToString(hmacSHA256(s.signingKey(dateStamp), stringToSign))

	req.Header.Set("Authorization", fmt.Sprintf("AWS4-HMAC-SHA256 Credential=%s/%s, SignedHeaders=%s, Signature=%s",
		s.accessKey, scope, signedHeaders, sig))

	resp, err := s.http.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 400 {
		b, _ := io.ReadAll(io.LimitReader(resp.Body, 1024))
		return fmt.Errorf("s3 put %s failed (%d): %s", key, resp.StatusCode, string(b))
	}
	return nil
}

func (s *S3Storage) GetBytes(ctx context.Context, key string) ([]byte, error) {
	u := s.PresignedGetURL(key, 2*time.Minute)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return nil, err
	}
	resp, err := s.http.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 400 {
		return nil, fmt.Errorf("s3 get failed (%d)", resp.StatusCode)
	}
	return io.ReadAll(resp.Body)
}

func (s *S3Storage) Stat(ctx context.Context, key string) (int64, string, bool, error) {
	u := s.PresignedGetURL(key, 2*time.Minute)
	if u == "" {
		return 0, "", false, nil
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return 0, "", false, err
	}
	req.Header.Set("Range", "bytes=0-0")
	client := s.http
	if client == nil {
		client = http.DefaultClient
	}
	resp, err := client.Do(req)
	if err != nil {
		return 0, "", false, err
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusNotFound {
		return 0, "", false, nil
	}
	if resp.StatusCode == http.StatusRequestedRangeNotSatisfiable {
		return 0, resp.Header.Get("Content-Type"), true, nil
	}
	if resp.StatusCode == http.StatusPartialContent {
		total := parseContentRangeTotal(resp.Header.Get("Content-Range"))
		if total <= 0 && resp.ContentLength > 0 {
			total = resp.ContentLength
		}
		return total, resp.Header.Get("Content-Type"), true, nil
	}
	if resp.StatusCode == http.StatusOK {
		size := resp.ContentLength
		if size < 0 {
			size = 0
		}
		return size, resp.Header.Get("Content-Type"), true, nil
	}
	if resp.StatusCode == http.StatusForbidden {
		return 0, "", false, nil
	}
	return 0, "", false, fmt.Errorf("s3 stat failed (%d)", resp.StatusCode)
}

func (s *S3Storage) OpenStream(ctx context.Context, key, rangeHeader string) (*http.Response, error) {
	u := s.PresignedGetURL(key, 15*time.Minute)
	if u == "" {
		return nil, os.ErrNotExist
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return nil, err
	}
	if rangeHeader != "" {
		req.Header.Set("Range", rangeHeader)
	}
	client := s.streamHTTP
	if client == nil {
		client = s.http
	}
	if client == nil {
		client = http.DefaultClient
	}
	return client.Do(req)
}

func parseContentRangeTotal(header string) int64 {
	slash := strings.LastIndex(header, "/")
	if slash < 0 || slash+1 >= len(header) {
		return 0
	}
	var total int64
	_, _ = fmt.Sscanf(strings.TrimSpace(header[slash+1:]), "%d", &total)
	return total
}

func (s *S3Storage) PresignedGetURL(key string, ttl time.Duration) string {
	clean := strings.TrimLeft(key, "/")
	if s.publicBaseURL != "" {
		return fmt.Sprintf("%s/%s", s.publicBaseURL, clean)
	}
	base := s.objectURL(clean)
	u, err := url.Parse(base)
	if err != nil {
		return ""
	}
	now := time.Now().UTC()
	amzDate := now.Format("20060102T150405Z")
	dateStamp := now.Format("20060102")
	scope := fmt.Sprintf("%s/%s/s3/aws4_request", dateStamp, s.region)
	expSec := int(ttl.Seconds())
	if expSec <= 0 {
		expSec = 3600
	}

	q := url.Values{}
	q.Set("X-Amz-Algorithm", "AWS4-HMAC-SHA256")
	q.Set("X-Amz-Credential", s.accessKey+"/"+scope)
	q.Set("X-Amz-Date", amzDate)
	q.Set("X-Amz-Expires", fmt.Sprintf("%d", expSec))
	q.Set("X-Amz-SignedHeaders", "host")

	keys := make([]string, 0, len(q))
	for k := range q {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	var qp []string
	for _, k := range keys {
		qp = append(qp, url.QueryEscape(k)+"="+url.QueryEscape(q.Get(k)))
	}
	canonicalQuery := strings.Join(qp, "&")
	canonicalReq := fmt.Sprintf("GET\n%s\n%s\nhost:%s\n\nhost\nUNSIGNED-PAYLOAD", u.EscapedPath(), canonicalQuery, u.Host)
	stringToSign := fmt.Sprintf("AWS4-HMAC-SHA256\n%s\n%s\n%s", amzDate, scope, sha256Hex([]byte(canonicalReq)))
	sig := hex.EncodeToString(hmacSHA256(s.signingKey(dateStamp), stringToSign))
	return fmt.Sprintf("%s?%s&X-Amz-Signature=%s", base, canonicalQuery, sig)
}

func (s *S3Storage) signingKey(dateStamp string) []byte {
	kDate := hmacSHA256([]byte("AWS4"+s.secretKey), dateStamp)
	kRegion := hmacSHA256(kDate, s.region)
	kService := hmacSHA256(kRegion, "s3")
	return hmacSHA256(kService, "aws4_request")
}

func hmacSHA256(key []byte, data string) []byte {
	h := hmac.New(sha256.New, key)
	h.Write([]byte(data))
	return h.Sum(nil)
}

func sha256Hex(data []byte) string {
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}
