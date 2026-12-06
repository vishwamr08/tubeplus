package media

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"log/slog"
	"mime/multipart"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/vishwamr08/tubeplus/backend/internal/config"
	"github.com/vishwamr08/tubeplus/backend/internal/database"
	"github.com/vishwamr08/tubeplus/backend/internal/models"
)

var allowedExtensions = map[string]bool{
	".mp4":  true,
	".webm": true,
	".mov":  true,
	".mkv":  true,
}

type Pipeline struct {
	cfg    *config.Config
	store  database.Store
	logger *slog.Logger
}

func NewPipeline(cfg *config.Config, store database.Store, logger *slog.Logger) *Pipeline {
	_ = os.MkdirAll(filepath.Join(cfg.MediaStorageDir, "originals"), 0o755)
	_ = os.MkdirAll(filepath.Join(cfg.MediaStorageDir, "hls"), 0o755)
	_ = os.MkdirAll(filepath.Join(cfg.MediaStorageDir, "thumbs"), 0o755)
	return &Pipeline{cfg: cfg, store: store, logger: logger}
}

type UploadParams struct {
	User        models.UserProfile
	Title       string
	Description string
	Category    string
	Transcript  string
	IsShort     bool
	IsPublic    bool
	File        multipart.File
	Header      *multipart.FileHeader
}

// ValidateMediaSignature inspects container magic bytes (ISO BMFF ftyp / EBML) alongside detected MIME.
func ValidateMediaSignature(ext string, header []byte) (string, error) {
	if len(header) < 12 {
		return "", fmt.Errorf("file too small to validate media signature")
	}
	sniffed := http.DetectContentType(header)
	switch ext {
	case ".mp4", ".mov":
		// ISO Base Media File Format: box size (4 bytes) followed by "ftyp"
		if bytes.Equal(header[4:8], []byte("ftyp")) {
			if ext == ".mov" {
				return "video/quicktime", nil
			}
			return "video/mp4", nil
		}
		if strings.HasPrefix(sniffed, "video/") {
			return sniffed, nil
		}
		return "", fmt.Errorf("invalid %s signature: missing ISO BMFF ftyp header (detected %s)", ext, sniffed)
	case ".webm", ".mkv":
		// Matroska / WebM EBML header: 0x1A 0x45 0xDF 0xA3
		if header[0] == 0x1A && header[1] == 0x45 && header[2] == 0xDF && header[3] == 0xA3 {
			if ext == ".webm" {
				return "video/webm", nil
			}
			return "video/x-matroska", nil
		}
		if sniffed == "video/webm" {
			return sniffed, nil
		}
		return "", fmt.Errorf("invalid %s signature: missing EBML container header (detected %s)", ext, sniffed)
	default:
		return "", fmt.Errorf("unsupported file extension %q", ext)
	}
}

// ProcessUpload executes: VALIDATE -> STORE ORIGINAL -> PUBLISH METADATA -> ASYNC TRANSCODE & HLS & THUMBNAIL.
func (p *Pipeline) ProcessUpload(ctx context.Context, params UploadParams) (*models.Video, error) {
	ext := strings.ToLower(filepath.Ext(params.Header.Filename))
	if !allowedExtensions[ext] {
		return nil, fmt.Errorf("unsupported file extension %q; allowed: .mp4, .webm, .mov, .mkv", ext)
	}
	if params.Header.Size <= 0 || params.Header.Size > p.cfg.MaxUploadBytes {
		return nil, fmt.Errorf("file size must be between 1 byte and %d MB", p.cfg.MaxUploadBytes/(1024*1024))
	}

	head := make([]byte, 512)
	n, err := params.File.Read(head)
	if err != nil && err != io.EOF {
		return nil, fmt.Errorf("failed reading upload header: %w", err)
	}
	mimeType, sigErr := ValidateMediaSignature(ext, head[:n])
	if sigErr != nil {
		return nil, sigErr
	}
	if seeker, ok := params.File.(io.Seeker); ok {
		_, _ = seeker.Seek(0, io.SeekStart)
	}

	videoID := "own_" + strings.ReplaceAll(uuid.NewString(), "-", "")[:16]
	origPath := filepath.Join(p.cfg.MediaStorageDir, "originals", videoID+ext)
	dst, err := os.Create(origPath)
	if err != nil {
		return nil, fmt.Errorf("failed creating storage file: %w", err)
	}

	written, copyErr := io.Copy(dst, io.LimitReader(params.File, p.cfg.MaxUploadBytes+1))
	closeErr := dst.Close()
	if copyErr != nil || closeErr != nil {
		_ = os.Remove(origPath)
		return nil, fmt.Errorf("failed writing media file")
	}
	if written > p.cfg.MaxUploadBytes {
		_ = os.Remove(origPath)
		return nil, fmt.Errorf("uploaded file exceeds max limit")
	}

	channelID := "own_user_" + params.User.ID
	_ = p.store.UpsertChannel(ctx, models.Channel{
		ID:          channelID,
		OwnerUserID: params.User.ID,
		SourceType:  models.SourceOwn,
		SourceID:    channelID,
		Name:        params.User.DisplayName,
		Handle:      "@" + params.User.Username,
		AvatarURL:   params.User.AvatarURL,
	})

	thumbURL := fmt.Sprintf("/api/media/%s/thumb", videoID)
	streamURL := fmt.Sprintf("/api/media/%s/stream", videoID)
	video := models.Video{
		ID:              videoID,
		OwnerUserID:     params.User.ID,
		SourceType:      models.SourceOwn,
		SourceID:        videoID,
		Title:           strings.TrimSpace(params.Title),
		Description:     strings.TrimSpace(params.Description),
		ThumbnailURL:    thumbURL,
		DurationSeconds: 0,
		PublishedAt:     time.Now().UTC(),
		ChannelID:       channelID,
		ChannelName:     params.User.DisplayName,
		ChannelAvatar:   params.User.AvatarURL,
		ChannelHandle:   "@" + params.User.Username,
		Category:        params.Category,
		IsShort:         params.IsShort,
		IsPublic:        params.IsPublic,
		MP4URL:          streamURL,
		StreamURL:       streamURL,
		Downloadable:    true,
		Status:          "ready",
		Transcript:      strings.TrimSpace(params.Transcript),
		Tags:            []string{},
		LocalFilePath:   origPath,
		MimeType:        mimeType,
	}

	if err := p.store.UpsertVideo(ctx, video); err != nil {
		return nil, err
	}

	go p.transcodeAsync(video, origPath)

	return &video, nil
}

type rendition struct {
	height    int
	bandwidth int
	vBitrate  string
	aBitrate  string
}

var targetRenditions = []rendition{
	{height: 360, bandwidth: 800000, vBitrate: "700k", aBitrate: "96k"},
	{height: 480, bandwidth: 1400000, vBitrate: "1200k", aBitrate: "128k"},
	{height: 720, bandwidth: 2800000, vBitrate: "2500k", aBitrate: "128k"},
	{height: 1080, bandwidth: 5000000, vBitrate: "4500k", aBitrate: "192k"},
}

// SelectRenditions chooses resolutions <= inputHeight without upscaling.
func SelectRenditions(inputHeight int) []rendition {
	if inputHeight <= 0 {
		return []rendition{{height: 480, bandwidth: 1400000, vBitrate: "1200k", aBitrate: "128k"}}
	}
	var chosen []rendition
	for _, r := range targetRenditions {
		if r.height <= inputHeight {
			chosen = append(chosen, r)
		}
	}
	if len(chosen) == 0 {
		// Keep native resolution when source is < 360p (never upscale)
		chosen = append(chosen, rendition{
			height:    inputHeight,
			bandwidth: 600000,
			vBitrate:  "500k",
			aBitrate:  "96k",
		})
	}
	return chosen
}

func (p *Pipeline) transcodeAsync(video models.Video, origPath string) {
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Minute)
	defer cancel()

	dur, inputHeight, hasAudio := p.probeInfo(ctx, origPath)
	if dur > 0 {
		video.DurationSeconds = dur
	}

	thumbPath := filepath.Join(p.cfg.MediaStorageDir, "thumbs", video.ID+".jpg")
	if _, err := exec.LookPath(p.cfg.FFmpegPath); err == nil {
		cmd := exec.CommandContext(ctx, p.cfg.FFmpegPath,
			"-y", "-ss", "00:00:01", "-i", origPath, "-vframes", "1", "-q:v", "2", thumbPath,
		)
		if err := cmd.Run(); err == nil {
			video.LocalThumbPath = thumbPath
		}

		hlsDir := filepath.Join(p.cfg.MediaStorageDir, "hls", video.ID)
		_ = os.MkdirAll(hlsDir, 0o755)

		renditions := SelectRenditions(inputHeight)
		var masterLines []string
		masterLines = append(masterLines, "#EXTM3U", "#EXT-X-VERSION:3")

		generatedCount := 0
		for idx, r := range renditions {
			variantPlaylist := fmt.Sprintf("v%d.m3u8", idx)
			args := []string{
				"-y", "-i", origPath,
				"-vf", fmt.Sprintf("scale=-2:%d", r.height),
				"-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-b:v", r.vBitrate,
			}
			if hasAudio {
				args = append(args, "-c:a", "aac", "-b:a", r.aBitrate)
			} else {
				args = append(args, "-an")
			}
			args = append(args,
				"-hls_time", "6",
				"-hls_playlist_type", "vod",
				"-hls_segment_filename", filepath.Join(hlsDir, fmt.Sprintf("v%d_seg_%%03d.ts", idx)),
				filepath.Join(hlsDir, variantPlaylist),
			)
			if err := exec.CommandContext(ctx, p.cfg.FFmpegPath, args...).Run(); err == nil {
				generatedCount++
				wEst := (r.height * 16) / 9
				if wEst%2 != 0 {
					wEst++
				}
				masterLines = append(masterLines,
					fmt.Sprintf("#EXT-X-STREAM-INF:BANDWIDTH=%d,RESOLUTION=%dx%d", r.bandwidth, wEst, r.height),
					variantPlaylist,
				)
			}
		}

		if generatedCount > 0 {
			masterPath := filepath.Join(hlsDir, "master.m3u8")
			if err := os.WriteFile(masterPath, []byte(strings.Join(masterLines, "\n")+"\n"), 0o644); err == nil {
				video.LocalHLSDir = hlsDir
				video.HLSURL = fmt.Sprintf("/api/media/%s/hls/master.m3u8", video.ID)
				p.logger.Info("hls_multi_rendition_complete", "video_id", video.ID, "renditions", generatedCount)
			}
		} else {
			p.logger.Warn("hls_transcode_skipped_fallback_mp4", "video_id", video.ID)
		}
	} else {
		p.logger.Info("ffmpeg_not_installed_using_direct_mp4_stream", "video_id", video.ID)
	}

	video.Status = "ready"
	_ = p.store.UpsertVideo(context.Background(), video)
}

func (p *Pipeline) probeInfo(ctx context.Context, filePath string) (durationSec int, height int, hasAudio bool) {
	if _, err := exec.LookPath(p.cfg.FFprobePath); err != nil {
		return 0, 0, true
	}
	if out, err := exec.CommandContext(ctx, p.cfg.FFprobePath,
		"-v", "error", "-show_entries", "format=duration",
		"-of", "default=noprint_wrappers=1:nokey=1", filePath,
	).Output(); err == nil {
		if f, err := strconv.ParseFloat(strings.TrimSpace(string(out)), 64); err == nil {
			durationSec = int(f)
		}
	}
	if out, err := exec.CommandContext(ctx, p.cfg.FFprobePath,
		"-v", "error", "-select_streams", "v:0", "-show_entries", "stream=height",
		"-of", "default=noprint_wrappers=1:nokey=1", filePath,
	).Output(); err == nil {
		if h, err := strconv.Atoi(strings.TrimSpace(string(out))); err == nil {
			height = h
		}
	}
	if out, err := exec.CommandContext(ctx, p.cfg.FFprobePath,
		"-v", "error", "-select_streams", "a:0", "-show_entries", "stream=codec_type",
		"-of", "default=noprint_wrappers=1:nokey=1", filePath,
	).Output(); err == nil {
		hasAudio = strings.Contains(string(out), "audio")
	}
	return durationSec, height, hasAudio
}
