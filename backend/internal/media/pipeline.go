package media

import (
	"bytes"
	"context"
	"encoding/json"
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
	"github.com/vishwamr08/tubeplus/backend/internal/models"
	"github.com/vishwamr08/tubeplus/backend/internal/state"
	"github.com/vishwamr08/tubeplus/backend/internal/storage"
)

var allowedExtensions = map[string]bool{
	".mp4":  true,
	".webm": true,
	".mov":  true,
	".mkv":  true,
}

type Pipeline struct {
	cfg    *config.Config
	store  state.Store
	obj    storage.ObjectStore
	logger *slog.Logger
}

func NewPipeline(cfg *config.Config, store state.Store, logger *slog.Logger, obj ...storage.ObjectStore) *Pipeline {
	_ = os.MkdirAll(filepath.Join(cfg.MediaStorageDir, "originals"), 0o755)
	_ = os.MkdirAll(filepath.Join(cfg.MediaStorageDir, "hls"), 0o755)
	_ = os.MkdirAll(filepath.Join(cfg.MediaStorageDir, "thumbs"), 0o755)
	var objStore storage.ObjectStore
	if len(obj) > 0 && obj[0] != nil {
		objStore = obj[0]
	} else {
		objStore = storage.NewFromConfig(cfg)
	}
	return &Pipeline{cfg: cfg, store: store, obj: objStore, logger: logger}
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
	ThumbFile   multipart.File
	ThumbHeader *multipart.FileHeader
}

const maxThumbnailBytes = 5 * 1024 * 1024

func validateAndSaveThumbnail(file multipart.File, header *multipart.FileHeader, destPath string) (string, error) {
	if header == nil || header.Size <= 0 || header.Size > maxThumbnailBytes {
		return "", fmt.Errorf("thumbnail must be between 1 byte and 5 MB")
	}
	head := make([]byte, 512)
	n, err := file.Read(head)
	if err != nil && err != io.EOF {
		return "", fmt.Errorf("failed reading thumbnail header: %w", err)
	}
	sniffed := http.DetectContentType(head[:n])
	if sniffed != "image/jpeg" && sniffed != "image/png" && sniffed != "image/webp" {
		return "", fmt.Errorf("unsupported thumbnail format %q; allowed: JPEG, PNG, WebP", sniffed)
	}
	if seeker, ok := file.(io.Seeker); ok {
		_, _ = seeker.Seek(0, io.SeekStart)
	}
	dst, err := os.Create(destPath)
	if err != nil {
		return "", fmt.Errorf("failed creating thumbnail file: %w", err)
	}
	written, copyErr := io.Copy(dst, io.LimitReader(file, maxThumbnailBytes+1))
	closeErr := dst.Close()
	if copyErr != nil || closeErr != nil || written > maxThumbnailBytes {
		_ = os.Remove(destPath)
		return "", fmt.Errorf("failed saving thumbnail file")
	}
	return sniffed, nil
}

// ValidateMediaSignature inspects container magic bytes (ISO BMFF ftyp / EBML) alongside detected MIME.
func ValidateMediaSignature(ext string, header []byte) (string, error) {
	if len(header) < 12 {
		return "", fmt.Errorf("file too small to validate media signature")
	}
	sniffed := http.DetectContentType(header)
	switch ext {
	case ".mp4", ".mov":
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

// ProcessUpload executes: VALIDATE -> STORE ORIGINAL -> PUBLISH METADATA -> PROBE & TRANSCODE HLS -> SYNC STORAGE.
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
		ID:                 videoID,
		OwnerUserID:        params.User.ID,
		SourceType:         models.SourceOwn,
		SourceID:           videoID,
		Title:              strings.TrimSpace(params.Title),
		Description:        strings.TrimSpace(params.Description),
		ThumbnailURL:       thumbURL,
		DurationSeconds:    0,
		PublishedAt:        time.Now().UTC(),
		ChannelID:          channelID,
		ChannelName:        params.User.DisplayName,
		ChannelAvatar:      params.User.AvatarURL,
		ChannelHandle:      "@" + params.User.Username,
		Category:           params.Category,
		IsShort:            params.IsShort,
		IsPublic:           params.IsPublic,
		MP4URL:             streamURL,
		StreamURL:          streamURL,
		License:            "TubePlus Creator Upload",
		Attribution:        params.User.DisplayName,
		PlaybackMethod:     "html5",
		AvailabilityStatus: "available",
		Downloadable:       true,
		Status:             "ready",
		Transcript:         strings.TrimSpace(params.Transcript),
		Tags:               []string{},
		LocalFilePath:      origPath,
		MimeType:           mimeType,
	}

	if p.obj != nil && p.obj.Mode() != "local" {
		_ = p.obj.PutFile(ctx, "originals/"+videoID+ext, origPath, mimeType)
	}

	if params.ThumbFile != nil && params.ThumbHeader != nil {
		thumbPath := filepath.Join(p.cfg.MediaStorageDir, "thumbs", videoID+".jpg")
		if thumbMime, tErr := validateAndSaveThumbnail(params.ThumbFile, params.ThumbHeader, thumbPath); tErr != nil {
			_ = os.Remove(origPath)
			return nil, tErr
		} else {
			video.LocalThumbPath = thumbPath
			if p.obj != nil && p.obj.Mode() != "local" {
				_ = p.obj.PutFile(ctx, "thumbs/"+videoID+".jpg", thumbPath, thumbMime)
			}
		}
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

	dur, meta, hasAudio := p.ProbeFullMetadata(ctx, origPath)
	if dur > 0 {
		video.DurationSeconds = dur
	}
	if meta != nil {
		video.MediaMetadata = meta
	}

	inputHeight := 0
	if meta != nil {
		inputHeight = meta.Height
	}

	thumbPath := filepath.Join(p.cfg.MediaStorageDir, "thumbs", video.ID+".jpg")
	if _, err := exec.LookPath(p.cfg.FFmpegPath); err == nil {
		if video.LocalThumbPath == "" {
			cmd := exec.CommandContext(ctx, p.cfg.FFmpegPath,
				"-y", "-ss", "00:00:01", "-i", origPath, "-vframes", "1", "-q:v", "2", thumbPath,
			)
			if err := cmd.Run(); err == nil {
				video.LocalThumbPath = thumbPath
				if p.obj != nil && p.obj.Mode() != "local" {
					_ = p.obj.PutFile(ctx, "thumbs/"+video.ID+".jpg", thumbPath, "image/jpeg")
				}
			}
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
				video.PlaybackMethod = "hls"
				if p.obj != nil && p.obj.Mode() != "local" {
					if entries, err := os.ReadDir(hlsDir); err == nil {
						for _, e := range entries {
							if !e.IsDir() {
								ct := "video/mp2t"
								if strings.HasSuffix(e.Name(), ".m3u8") {
									ct = "application/vnd.apple.mpegurl"
								}
								_ = p.obj.PutFile(ctx, fmt.Sprintf("hls/%s/%s", video.ID, e.Name()), filepath.Join(hlsDir, e.Name()), ct)
							}
						}
					}
				}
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

// ProbeFullMetadata runs ffprobe JSON output to extract container, codecs, resolution, fps, bitrate, sample rate, and channels.
func (p *Pipeline) ProbeFullMetadata(ctx context.Context, filePath string) (int, *models.MediaMetadata, bool) {
	if _, err := exec.LookPath(p.cfg.FFprobePath); err != nil {
		return 0, nil, true
	}
	out, err := exec.CommandContext(ctx, p.cfg.FFprobePath,
		"-v", "quiet", "-print_format", "json", "-show_format", "-show_streams", filePath,
	).Output()
	if err != nil {
		return 0, nil, true
	}

	var parsed struct {
		Format struct {
			FormatName string `json:"format_name"`
			Duration   string `json:"duration"`
			BitRate    string `json:"bit_rate"`
		} `json:"format"`
		Streams []struct {
			CodecType    string `json:"codec_type"`
			CodecName    string `json:"codec_name"`
			Width        int    `json:"width"`
			Height       int    `json:"height"`
			AvgFrameRate string `json:"avg_frame_rate"`
			SampleRate   string `json:"sample_rate"`
			Channels     int    `json:"channels"`
			BitRate      string `json:"bit_rate"`
		} `json:"streams"`
	}
	if json.Unmarshal(out, &parsed) != nil {
		return 0, nil, true
	}

	dur := 0
	if f, err := strconv.ParseFloat(parsed.Format.Duration, 64); err == nil {
		dur = int(f)
	}
	bitrateKbps := 0
	if br, err := strconv.ParseInt(parsed.Format.BitRate, 10, 64); err == nil && br > 0 {
		bitrateKbps = int(br / 1000)
	}

	meta := &models.MediaMetadata{
		Container:   parsed.Format.FormatName,
		BitrateKbps: bitrateKbps,
	}
	hasAudio := false
	for _, st := range parsed.Streams {
		switch st.CodecType {
		case "video":
			meta.VideoCodec = st.CodecName
			meta.Width = st.Width
			meta.Height = st.Height
			meta.FPS = parseFPS(st.AvgFrameRate)
		case "audio":
			hasAudio = true
			meta.AudioCodec = st.CodecName
			meta.Channels = st.Channels
			if sr, err := strconv.Atoi(st.SampleRate); err == nil {
				meta.SampleRate = sr
			}
		}
	}
	return dur, meta, hasAudio
}

func parseFPS(rate string) float64 {
	parts := strings.Split(rate, "/")
	if len(parts) == 2 {
		num, err1 := strconv.ParseFloat(parts[0], 64)
		den, err2 := strconv.ParseFloat(parts[1], 64)
		if err1 == nil && err2 == nil && den > 0 {
			return float64(int((num/den)*100)) / 100
		}
	}
	f, _ := strconv.ParseFloat(rate, 64)
	return f
}
