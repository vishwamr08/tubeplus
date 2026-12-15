package streaming

import (
	"fmt"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/vishwamr08/tubeplus/backend/internal/auth"
	"github.com/vishwamr08/tubeplus/backend/internal/config"
	"github.com/vishwamr08/tubeplus/backend/internal/models"
)

type Service struct {
	cfg *config.Config
}

func NewService(cfg *config.Config) *Service {
	return &Service{cfg: cfg}
}

// SignVideoURLs populates short-lived HMAC-signed stream & HLS URLs for owned local files.
func (s *Service) SignVideoURLs(v *models.Video) {
	if v == nil || v.SourceType != models.SourceOwn {
		return
	}
	if strings.HasPrefix(v.StreamURL, "http://") || strings.HasPrefix(v.StreamURL, "https://") {
		return
	}
	exp := time.Now().Add(s.cfg.SignedURLTTL).Unix()
	sig := auth.SignMediaURL(s.cfg.MediaSigningSecret, v.ID, exp)
	v.StreamURL = fmt.Sprintf("/api/media/%s/stream?exp=%d&sig=%s", v.ID, exp, sig)
	v.MP4URL = v.StreamURL

	hlsDir := filepath.Join(s.cfg.MediaStorageDir, "hls", v.ID)
	for _, entry := range []string{"master.m3u8", "index.m3u8"} {
		if _, err := os.Stat(filepath.Join(hlsDir, entry)); err == nil {
			v.HLSURL = fmt.Sprintf("/api/media/%s/hls/%s?exp=%d&sig=%s", v.ID, entry, exp, sig)
			break
		}
	}
}

// VerifyRequest strictly validates HMAC-SHA256 signature and expiration on media & HLS requests.
func (s *Service) VerifyRequest(mediaID string, r *http.Request) bool {
	exp := r.URL.Query().Get("exp")
	sig := r.URL.Query().Get("sig")
	if exp == "" || sig == "" {
		return false
	}
	return auth.VerifyMediaSignature(s.cfg.MediaSigningSecret, mediaID, exp, sig)
}

// SignHLSPlaylist appends exp & sig query parameters to every relative .m3u8 and .ts entry in a playlist.
func (s *Service) SignHLSPlaylist(mediaID string, raw []byte, exp, sig string) []byte {
	lines := strings.Split(string(raw), "\n")
	for i, line := range lines {
		trimmed := strings.TrimSpace(line)
		if trimmed == "" || strings.HasPrefix(trimmed, "#") {
			continue
		}
		if strings.HasSuffix(trimmed, ".m3u8") || strings.HasSuffix(trimmed, ".ts") {
			base := filepath.Base(trimmed)
			lines[i] = fmt.Sprintf("%s?exp=%s&sig=%s", base, exp, sig)
		}
	}
	return []byte(strings.Join(lines, "\n"))
}

func (s *Service) SignDownloadURL(videoID, quality string) string {
	exp := time.Now().Add(s.cfg.SignedURLTTL).Unix()
	sig := auth.SignMediaURL(s.cfg.MediaSigningSecret, videoID, exp)
	if quality != "" {
		return fmt.Sprintf("/api/media/%s/download?quality=%s&exp=%d&sig=%s", videoID, url.QueryEscape(quality), exp, sig)
	}
	return fmt.Sprintf("/api/media/%s/download?exp=%d&sig=%s", videoID, exp, sig)
}

type HLSRendition struct {
	Width        int
	Height       int
	Bandwidth    int
	PlaylistFile string
}

// ParseHLSRenditions inspects master.m3u8 for locally generated HLS variants sorted highest-first.
func (s *Service) ParseHLSRenditions(videoID string) []HLSRendition {
	masterPath := filepath.Join(s.cfg.MediaStorageDir, "hls", videoID, "master.m3u8")
	raw, err := os.ReadFile(masterPath)
	if err != nil {
		return nil
	}
	lines := strings.Split(string(raw), "\n")
	var out []HLSRendition
	seen := make(map[int]bool)
	for i := 0; i < len(lines); i++ {
		line := strings.TrimSpace(lines[i])
		if !strings.HasPrefix(line, "#EXT-X-STREAM-INF:") {
			continue
		}
		var bw, w, h int
		for _, part := range strings.Split(strings.TrimPrefix(line, "#EXT-X-STREAM-INF:"), ",") {
			part = strings.TrimSpace(part)
			if strings.HasPrefix(part, "BANDWIDTH=") {
				bw, _ = strconv.Atoi(strings.TrimPrefix(part, "BANDWIDTH="))
			} else if strings.HasPrefix(part, "RESOLUTION=") {
				res := strings.Split(strings.TrimPrefix(part, "RESOLUTION="), "x")
				if len(res) == 2 {
					w, _ = strconv.Atoi(res[0])
					h, _ = strconv.Atoi(res[1])
				}
			}
		}
		playlist := ""
		if i+1 < len(lines) {
			next := strings.TrimSpace(lines[i+1])
			if next != "" && !strings.HasPrefix(next, "#") {
				playlist = filepath.Base(next)
				i++
			}
		}
		if h <= 0 || playlist == "" || seen[h] {
			continue
		}
		if _, statErr := s.ResolveHLSFile(videoID, playlist); statErr != nil {
			continue
		}
		seen[h] = true
		out = append(out, HLSRendition{Width: w, Height: h, Bandwidth: bw, PlaylistFile: playlist})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Height > out[j].Height })
	return out
}

func (s *Service) CachedDownloadRenditionPath(videoID string, height int) string {
	return filepath.Join(s.cfg.MediaStorageDir, "downloads", fmt.Sprintf("%s_%dp.mp4", videoID, height))
}

func (s *Service) ResolveOriginalFile(videoID string) (string, error) {
	originalsDir := filepath.Join(s.cfg.MediaStorageDir, "originals")
	entries, err := os.ReadDir(originalsDir)
	if err != nil {
		return "", err
	}
	for _, e := range entries {
		if !e.IsDir() && strings.HasPrefix(e.Name(), videoID+".") {
			return filepath.Join(originalsDir, e.Name()), nil
		}
	}
	return "", os.ErrNotExist
}

func (s *Service) ResolveHLSFile(videoID, fileName string) (string, error) {
	clean := filepath.Base(fileName)
	if clean == "." || clean == ".." || strings.Contains(clean, "..") {
		return "", os.ErrInvalid
	}
	full := filepath.Join(s.cfg.MediaStorageDir, "hls", videoID, clean)
	if _, err := os.Stat(full); err != nil {
		return "", err
	}
	return full, nil
}

func (s *Service) ResolveThumbnailFile(videoID string) (string, error) {
	full := filepath.Join(s.cfg.MediaStorageDir, "thumbs", videoID+".jpg")
	if _, err := os.Stat(full); err != nil {
		return "", err
	}
	return full, nil
}

// DefaultPosterSVG returns a clean fallback SVG thumbnail when ffmpeg hasn't extracted a JPEG frame.
func DefaultPosterSVG(title string) []byte {
	safe := strings.ReplaceAll(title, "<", "")
	safe = strings.ReplaceAll(safe, ">", "")
	if len(safe) > 48 {
		safe = safe[:45] + "..."
	}
	return []byte(fmt.Sprintf(`<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360">
  <rect width="640" height="360" fill="#181818"/>
  <rect x="276" y="132" width="88" height="60" rx="14" fill="#ff0000"/>
  <polygon points="310,148 310,176 334,162" fill="#ffffff"/>
  <text x="320" y="232" text-anchor="middle" fill="#f1f1f1" font-family="Arial,sans-serif" font-size="18" font-weight="bold">%s</text>
</svg>`, safe))
}
