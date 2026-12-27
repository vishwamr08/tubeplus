package state

import (
	"archive/zip"
	"bufio"
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"io"
	"net/url"
	"os"
	"path"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/vishwamr08/tubeplus/backend/internal/models"
)

const (
	maxImportedHistoryEntries = 250000
	maxTakeoutExtractedBytes  = 512 << 20 // 512 MiB zip-bomb guard for single extracted history file
	maxTakeoutZIPNesting      = 2
	maxTakeoutZIPFiles        = 10000
)

var (
	utf8BOM             = []byte{0xEF, 0xBB, 0xBF}
	takeoutLinkRe       = regexp.MustCompile(`(?is)<a\b[^>]*\bhref\s*=\s*(?:"([^"]+)"|'([^']+)')[^>]*>(.*?)</a>`)
	takeoutTagRe        = regexp.MustCompile(`(?s)<[^>]+>`)
	takeoutBrRe         = regexp.MustCompile(`(?is)<(?:br\s*/?|/p|/div|/li)>`)
	takeoutAmPmLowerRe  = regexp.MustCompile(`(?i)\b(am|pm)\b`)
	takeoutMonthDotRe   = regexp.MustCompile(`\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\.\s`)
	takeoutISOPlainRe   = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?$`)
	takeoutNumericStrRe = regexp.MustCompile(`^\d{10,13}$`)
	takeoutVideoIDRe    = regexp.MustCompile(`^[A-Za-z0-9_-]{6,20}$`)
	takeoutSlashDateRe  = regexp.MustCompile(`^(\d{1,4})[/.](\d{1,2})[/.](\d{1,4})(?:[,\s]+(\d{1,2}:\d{2}(?::\d{2})?(?:\s*[AaPp][Mm])?)(?:\s*(.+))?)?$`)
)

// TakeoutParseResult contains deduplicated parsed entries plus non-sensitive diagnostics.
type TakeoutParseResult struct {
	Entries      []models.ImportedWatchHistoryEntry
	TotalParsed  int
	SkippedCount int
	SourceEntry  string
	Format       string // "json" | "html"
	IsZIP        bool
}

// TakeoutStreamMeta carries non-sensitive progress info during streaming parse callbacks.
type TakeoutStreamMeta struct {
	TotalParsed  int
	SkippedCount int
	SourceEntry  string
	Format       string
	IsZIP        bool
}

type rawTakeoutJSONEntry struct {
	// Official Google Takeout array fields
	Header    string          `json:"header"`
	Title     string          `json:"title"`
	TitleURL  string          `json:"titleUrl"`
	Time      json.RawMessage `json:"time"`
	Timestamp json.RawMessage `json:"timestamp"`
	Subtitles json.RawMessage `json:"subtitles"`
	Details   json.RawMessage `json:"details"`
	Products  json.RawMessage `json:"products"`
	// TubePlus pre-converted / alternate JSON object fields
	VideoID       string          `json:"videoId"`
	Channel       string          `json:"channel"`
	ChannelName   string          `json:"channelName"`
	ChannelURL    string          `json:"channelUrl"`
	ChannelID     string          `json:"channelId"`
	PlaylistID    string          `json:"playlistId"`
	PlaylistTitle string          `json:"playlistTitle"`
	WatchedAt     json.RawMessage `json:"watchedAt"`
	WatchedAtSn   json.RawMessage `json:"watched_at"`
	URL           string          `json:"url"`
	VideoURL      string          `json:"videoUrl"`
}

// ParseGoogleTakeoutHistory parses official Google Takeout YouTube watch-history JSON, HTML, or ZIP bytes.
func ParseGoogleTakeoutHistory(raw []byte, filename string) ([]models.ImportedWatchHistoryEntry, error) {
	entries, _, err := ParseGoogleTakeoutStream(bytes.NewReader(raw), int64(len(raw)), filename)
	return entries, err
}

// ParseGoogleTakeoutFile parses a disk-staged Google Takeout JSON, HTML, or ZIP export and returns
// the deduplicated newest-first entries alongside the total number of raw entries parsed.
func ParseGoogleTakeoutFile(filePath, filename string) ([]models.ImportedWatchHistoryEntry, int, error) {
	res, err := ParseGoogleTakeoutFileDetailed(filePath, filename)
	if err != nil {
		return nil, 0, err
	}
	return res.Entries, res.TotalParsed, nil
}

// ParseGoogleTakeoutFileDetailed parses a disk-staged Takeout file and returns non-sensitive diagnostics.
func ParseGoogleTakeoutFileDetailed(filePath, filename string) (*TakeoutParseResult, error) {
	f, err := os.Open(filePath)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		return nil, err
	}
	return ParseGoogleTakeoutStreamDetailed(f, st.Size(), filename)
}

// ParseGoogleTakeoutStream streams JSON, HTML, or ZIP Google Takeout history exports cleanly.
func ParseGoogleTakeoutStream(rs io.ReadSeeker, size int64, filename string) ([]models.ImportedWatchHistoryEntry, int, error) {
	res, err := ParseGoogleTakeoutStreamDetailed(rs, size, filename)
	if err != nil {
		return nil, 0, err
	}
	return res.Entries, res.TotalParsed, nil
}

// ParseGoogleTakeoutFileEvents parses a disk-staged Takeout/Portability archive while preserving repeated
// watches at distinct timestamps (deduplicating only identical videoId + watchedAt pairs).
func ParseGoogleTakeoutFileEvents(filePath, filename string) (*TakeoutParseResult, error) {
	f, err := os.Open(filePath)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		return nil, err
	}
	return parseTakeoutStreamWithDepth(f, st.Size(), filename, 0, true)
}

// ParseGoogleTakeoutStreamDetailedWithOptions streams JSON, HTML, or ZIP exports with optional repeated-watch preservation.
func ParseGoogleTakeoutStreamDetailedWithOptions(rs io.ReadSeeker, size int64, filename string, preserveRepeated bool) (*TakeoutParseResult, error) {
	return parseTakeoutStreamWithDepth(rs, size, filename, 0, preserveRepeated)
}

// ParseGoogleTakeoutFileDetailedWithOptions parses a disk-staged Takeout file with optional repeated-watch preservation.
func ParseGoogleTakeoutFileDetailedWithOptions(filePath, filename string, preserveRepeated bool) (*TakeoutParseResult, error) {
	f, err := os.Open(filePath)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		return nil, err
	}
	return parseTakeoutStreamWithDepth(f, st.Size(), filename, 0, preserveRepeated)
}

// ParseGoogleTakeoutStreamDetailed streams JSON, HTML, or ZIP exports and returns rich non-PII diagnostics.
func ParseGoogleTakeoutStreamDetailed(rs io.ReadSeeker, size int64, filename string) (*TakeoutParseResult, error) {
	return parseTakeoutStreamWithDepth(rs, size, filename, 0, false)
}

// StreamParseTakeoutFile invokes onBatch incrementally during parsing for bounded-memory background imports.
func StreamParseTakeoutFile(
	filePath, filename string,
	batchSize int,
	preserveRepeated bool,
	onBatch func(batch []models.ImportedWatchHistoryEntry, meta TakeoutStreamMeta) error,
) (*TakeoutStreamMeta, error) {
	f, err := os.Open(filePath)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		return nil, err
	}
	if batchSize <= 0 || batchSize > 2000 {
		batchSize = 500
	}
	return streamParseTakeoutWithDepth(f, st.Size(), filename, 0, batchSize, preserveRepeated, onBatch)
}

func computeTakeoutEventKey(rawID string, watchedAt time.Time, originalTitle, channelName, dateLabel, availability string) string {
	vidPart := "yt_" + rawID
	if !watchedAt.IsZero() && watchedAt.Year() >= 2005 {
		tsKey := watchedAt.UTC().Truncate(time.Second).Format(time.RFC3339)
		sum := sha256.Sum256([]byte("google_takeout|" + vidPart + "|" + tsKey))
		return "evt_" + hex.EncodeToString(sum[:10])
	}
	raw := strings.Join([]string{
		"google_takeout",
		vidPart,
		strings.ToLower(strings.TrimSpace(originalTitle)),
		strings.ToLower(strings.TrimSpace(channelName)),
		strings.ToLower(strings.TrimSpace(dateLabel)),
		strings.ToLower(strings.TrimSpace(availability)),
	}, "|")
	sum := sha256.Sum256([]byte(raw))
	return "evt_" + hex.EncodeToString(sum[:10])
}

func parseTakeoutStreamWithDepth(rs io.ReadSeeker, size int64, filename string, depth int, preserveRepeated bool) (*TakeoutParseResult, error) {
	if size == 0 {
		return nil, errors.New("takeout file is empty")
	}
	entries := make([]models.ImportedWatchHistoryEntry, 0, 1024)
	seen := make(map[string]struct{}, 1024)
	meta, err := streamParseTakeoutWithDepth(rs, size, filename, depth, 1000, preserveRepeated, func(batch []models.ImportedWatchHistoryEntry, _ TakeoutStreamMeta) error {
		for _, e := range batch {
			if e.VideoID == "" {
				continue
			}
			dedupeKey := e.VideoID
			if preserveRepeated {
				if e.EventKey != "" {
					dedupeKey = e.EventKey
				} else {
					tsKey := ""
					if !e.WatchedAt.IsZero() {
						tsKey = e.WatchedAt.UTC().Truncate(time.Second).Format(time.RFC3339)
					}
					dedupeKey = e.VideoID + "|" + tsKey + "|" + strings.ToLower(strings.TrimSpace(e.Title))
				}
			}
			if _, exists := seen[dedupeKey]; exists {
				continue
			}
			seen[dedupeKey] = struct{}{}
			entries = append(entries, e)
			if len(entries) >= maxImportedHistoryEntries {
				break
			}
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	if len(entries) == 0 {
		return nil, errors.New("no valid YouTube video URLs found in takeout export")
	}
	sort.SliceStable(entries, func(i, j int) bool {
		iz := entries[i].WatchedAt.IsZero()
		jz := entries[j].WatchedAt.IsZero()
		if iz != jz {
			return !iz
		}
		return entries[i].WatchedAt.After(entries[j].WatchedAt)
	})
	return &TakeoutParseResult{
		Entries:      entries,
		TotalParsed:  meta.TotalParsed,
		SkippedCount: meta.SkippedCount,
		SourceEntry:  meta.SourceEntry,
		Format:       meta.Format,
		IsZIP:        meta.IsZIP,
	}, nil
}

func streamParseTakeoutWithDepth(
	rs io.ReadSeeker,
	size int64,
	filename string,
	depth int,
	batchSize int,
	preserveRepeated bool,
	onBatch func(batch []models.ImportedWatchHistoryEntry, meta TakeoutStreamMeta) error,
) (*TakeoutStreamMeta, error) {
	if size == 0 {
		return nil, errors.New("takeout file is empty")
	}
	var head [128]byte
	n, _ := rs.Read(head[:])
	if _, err := rs.Seek(0, io.SeekStart); err != nil {
		return nil, err
	}
	lowerName := strings.ToLower(strings.TrimSpace(filename))
	isZipMagic := n >= 4 && head[0] == 'P' && head[1] == 'K' &&
		((head[2] == 0x03 && head[3] == 0x04) ||
			(head[2] == 0x05 && head[3] == 0x06) ||
			(head[2] == 0x07 && head[3] == 0x08))
	isZip := strings.HasSuffix(lowerName, ".zip") || isZipMagic
	if isZip {
		meta, err := streamParseTakeoutZIP(rs, size, depth, batchSize, preserveRepeated, onBatch)
		if err != nil {
			return nil, err
		}
		meta.IsZIP = true
		return meta, nil
	}

	// Strip optional UTF-8 BOM before sniffing and parsing
	headSlice := head[:n]
	if bytes.HasPrefix(headSlice, utf8BOM) {
		headSlice = headSlice[len(utf8BOM):]
		if _, err := rs.Seek(int64(len(utf8BOM)), io.SeekStart); err != nil {
			return nil, err
		}
	}

	trimmedHead := bytes.TrimSpace(headSlice)
	now := time.Now().UTC()
	sourceEntry := normalizeZIPEntryPath(filename)
	meta := &TakeoutStreamMeta{SourceEntry: sourceEntry}

	looksLikeJSON := len(trimmedHead) > 0 && (trimmedHead[0] == '[' || trimmedHead[0] == '{')
	looksLikeHTML := len(trimmedHead) > 0 && trimmedHead[0] == '<'
	var batch []models.ImportedWatchHistoryEntry
	flush := func() error {
		if len(batch) == 0 {
			return nil
		}
		toSend := batch
		batch = make([]models.ImportedWatchHistoryEntry, 0, batchSize)
		if onBatch != nil {
			return onBatch(toSend, *meta)
		}
		return nil
	}
	emit := func(entry models.ImportedWatchHistoryEntry) error {
		meta.TotalParsed++
		batch = append(batch, entry)
		if len(batch) >= batchSize {
			return flush()
		}
		return nil
	}

	var parseErr error
	if looksLikeJSON || (!looksLikeHTML && strings.HasSuffix(lowerName, ".json")) {
		meta.Format = "json"
		var skipped int
		skipped, parseErr = parseTakeoutJSONStreamCB(rs, now, preserveRepeated, emit)
		meta.SkippedCount = skipped
	} else {
		meta.Format = "html"
		var skipped int
		skipped, parseErr = parseTakeoutHTMLStreamCB(rs, now, preserveRepeated, emit)
		meta.SkippedCount = skipped
	}
	if parseErr != nil {
		return nil, parseErr
	}
	if err := flush(); err != nil {
		return nil, err
	}
	if meta.TotalParsed == 0 {
		if meta.SkippedCount > 0 {
			return nil, fmt.Errorf("no valid YouTube watch history entries found (%d records skipped)", meta.SkippedCount)
		}
		return nil, errors.New("no YouTube watch history entries found in file")
	}
	return meta, nil
}

func normalizeZIPEntryPath(raw string) string {
	s := strings.ReplaceAll(strings.TrimSpace(raw), "\\", "/")
	for strings.HasPrefix(s, "./") {
		s = strings.TrimPrefix(s, "./")
	}
	return strings.TrimLeft(s, "/")
}

func isUnsafeZIPPath(raw string) bool {
	norm := normalizeZIPEntryPath(raw)
	if strings.Contains(norm, "\x00") {
		return true
	}
	for _, seg := range strings.Split(norm, "/") {
		if seg == ".." {
			return true
		}
	}
	return false
}

func isIgnoredZIPMetadata(normLower string) bool {
	if strings.HasPrefix(normLower, "__macosx/") || strings.Contains(normLower, "/__macosx/") {
		return true
	}
	base := path.Base(normLower)
	return strings.HasPrefix(base, "._") || base == ".ds_store"
}

func scoreTakeoutZIPEntry(rawName string) int {
	if isUnsafeZIPPath(rawName) {
		return 0
	}
	norm := normalizeZIPEntryPath(rawName)
	l := strings.ToLower(norm)
	if isIgnoredZIPMetadata(l) {
		return 0
	}
	base := path.Base(l)
	ext := path.Ext(base)
	if ext != ".json" && ext != ".html" && ext != ".htm" {
		return 0
	}
	if strings.Contains(base, "search-history") || strings.Contains(base, "search_history") ||
		strings.Contains(base, "subscription") || strings.Contains(base, "playlist") ||
		strings.Contains(base, "comment") || strings.Contains(base, "live chat") {
		return 0
	}
	switch base {
	case "tubeplus-watch-history.json":
		return 100
	case "watch-history.json", "watch_history.json", "watch history.json", "watchhistory.json":
		return 96
	case "watch-history.html", "watch-history.htm", "watch_history.html", "watch history.html", "watchhistory.html":
		return 92
	}
	if strings.Contains(base, "watch-history") || strings.Contains(base, "watch_history") ||
		strings.Contains(base, "watch history") || strings.Contains(base, "watchhistory") {
		if ext == ".json" {
			return 86
		}
		return 82
	}
	if strings.Contains(l, "my activity/youtube") || strings.Contains(l, "myactivity/youtube") {
		if strings.Contains(base, "myactivity") || strings.Contains(base, "my activity") {
			if ext == ".json" {
				return 88
			}
			return 84
		}
	}
	if strings.Contains(l, "youtube") && strings.Contains(l, "history") {
		if ext == ".json" {
			return 74
		}
		return 70
	}
	return 0
}

func streamParseTakeoutZIP(
	rs io.ReadSeeker,
	size int64,
	depth int,
	batchSize int,
	preserveRepeated bool,
	onBatch func(batch []models.ImportedWatchHistoryEntry, meta TakeoutStreamMeta) error,
) (*TakeoutStreamMeta, error) {
	ra, ok := rs.(io.ReaderAt)
	if !ok {
		return nil, errors.New("zip stream does not support random reads")
	}
	zr, err := zip.NewReader(ra, size)
	if err != nil {
		return nil, errors.New("invalid or corrupted zip archive")
	}
	if len(zr.File) > maxTakeoutZIPFiles {
		return nil, errors.New("zip archive contains too many entries")
	}
	type candidate struct {
		file  *zip.File
		score int
	}
	candidates := make([]candidate, 0, 4)
	nestedZIPs := make([]*zip.File, 0, 2)
	for _, f := range zr.File {
		if f.FileInfo().IsDir() || isUnsafeZIPPath(f.Name) {
			continue
		}
		normLower := strings.ToLower(normalizeZIPEntryPath(f.Name))
		if isIgnoredZIPMetadata(normLower) {
			continue
		}
		if sc := scoreTakeoutZIPEntry(f.Name); sc > 0 {
			candidates = append(candidates, candidate{file: f, score: sc})
			continue
		}
		if depth < maxTakeoutZIPNesting && strings.HasSuffix(normLower, ".zip") {
			nestedZIPs = append(nestedZIPs, f)
		}
	}

	sort.SliceStable(candidates, func(i, j int) bool {
		if candidates[i].score != candidates[j].score {
			return candidates[i].score > candidates[j].score
		}
		return candidates[i].file.UncompressedSize64 > candidates[j].file.UncompressedSize64
	})

	tryEntry := func(f *zip.File, prefix string) (*TakeoutStreamMeta, error) {
		if f.Flags&0x1 != 0 {
			return nil, errors.New("zip archive entry is password-protected or encrypted")
		}
		rc, openErr := f.Open()
		if openErr != nil {
			if errors.Is(openErr, zip.ErrAlgorithm) {
				return nil, fmt.Errorf("unsupported ZIP compression method (%d) in %s", f.Method, path.Base(normalizeZIPEntryPath(f.Name)))
			}
			return nil, fmt.Errorf("failed opening %s inside zip archive", path.Base(normalizeZIPEntryPath(f.Name)))
		}
		tmp, tmpErr := os.CreateTemp("", prefix)
		if tmpErr != nil {
			_ = rc.Close()
			return nil, tmpErr
		}
		tmpPath := tmp.Name()
		written, copyErr := io.Copy(tmp, io.LimitReader(rc, maxTakeoutExtractedBytes+1))
		_ = rc.Close()
		if copyErr != nil {
			_ = tmp.Close()
			_ = os.Remove(tmpPath)
			return nil, fmt.Errorf("corrupted data while extracting %s from zip archive", path.Base(normalizeZIPEntryPath(f.Name)))
		}
		if written > maxTakeoutExtractedBytes {
			_ = tmp.Close()
			_ = os.Remove(tmpPath)
			return nil, errors.New("extracted watch-history file exceeds 512 MB safety limit")
		}
		if _, err := tmp.Seek(0, io.SeekStart); err != nil {
			_ = tmp.Close()
			_ = os.Remove(tmpPath)
			return nil, err
		}
		meta, pErr := streamParseTakeoutWithDepth(tmp, written, f.Name, depth+1, batchSize, preserveRepeated, onBatch)
		_ = tmp.Close()
		_ = os.Remove(tmpPath)
		return meta, pErr
	}

	if len(candidates) > 0 {
		var lastErr error
		for _, cand := range candidates {
			meta, pErr := tryEntry(cand.file, "tubeplus-zip-entry-*")
			if pErr == nil {
				return meta, nil
			}
			lastErr = pErr
		}
		if lastErr != nil {
			return nil, lastErr
		}
	}

	if depth < maxTakeoutZIPNesting && len(nestedZIPs) > 0 {
		var lastErr error
		for _, nf := range nestedZIPs {
			meta, pErr := tryEntry(nf, "tubeplus-nested-zip-*")
			if pErr == nil {
				return meta, nil
			}
			lastErr = pErr
		}
		if lastErr != nil {
			return nil, lastErr
		}
	}

	return nil, errors.New("zip archive does not contain a YouTube watch history file (expected watch-history.json, watch-history.html, tubeplus-watch-history.json, or My Activity/YouTube/MyActivity.json)")
}

func isYouTubeTakeoutHeader(header string) bool {
	h := strings.ToLower(strings.TrimSpace(header))
	if h == "" {
		return true
	}
	return strings.Contains(h, "youtube")
}

func isYouTubeProductsList(raw json.RawMessage) bool {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || bytes.Equal(trimmed, []byte("null")) {
		return true
	}
	var products []string
	if err := json.Unmarshal(trimmed, &products); err != nil || len(products) == 0 {
		return true
	}
	for _, p := range products {
		if strings.Contains(strings.ToLower(p), "youtube") {
			return true
		}
	}
	return false
}

func parseSubtitlesFirst(raw json.RawMessage) (name, chURL string) {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || bytes.Equal(trimmed, []byte("null")) {
		return "", ""
	}
	if trimmed[0] == '[' {
		var arr []struct {
			Name string `json:"name"`
			URL  string `json:"url"`
		}
		if json.Unmarshal(trimmed, &arr) == nil && len(arr) > 0 {
			return strings.TrimSpace(arr[0].Name), strings.TrimSpace(arr[0].URL)
		}
		var strArr []string
		if json.Unmarshal(trimmed, &strArr) == nil && len(strArr) > 0 {
			return strings.TrimSpace(strArr[0]), ""
		}
	} else if trimmed[0] == '"' {
		var s string
		if json.Unmarshal(trimmed, &s) == nil {
			return strings.TrimSpace(s), ""
		}
	} else if trimmed[0] == '{' {
		var obj struct {
			Name string `json:"name"`
			URL  string `json:"url"`
		}
		if json.Unmarshal(trimmed, &obj) == nil {
			return strings.TrimSpace(obj.Name), strings.TrimSpace(obj.URL)
		}
	}
	return "", ""
}

func parseRawJSONTime(raw json.RawMessage) (time.Time, bool) {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || bytes.Equal(trimmed, []byte("null")) {
		return time.Time{}, false
	}
	if trimmed[0] == '"' {
		var s string
		if err := json.Unmarshal(trimmed, &s); err == nil {
			s = strings.TrimSpace(s)
			if s == "" {
				return time.Time{}, false
			}
			if t := parseAnyTakeoutTime(s); !t.IsZero() && t.Year() >= 2005 {
				return t, true
			}
		}
		return time.Time{}, false
	}
	var f float64
	if err := json.Unmarshal(trimmed, &f); err == nil && f > 0 {
		t := parseUnixNumericTime(int64(f))
		if t.Year() >= 2005 && t.Before(time.Now().UTC().Add(48*time.Hour)) {
			return t, true
		}
	}
	return time.Time{}, false
}

func parseUnixNumericTime(v int64) time.Time {
	if v > 1_000_000_000_000 {
		return time.UnixMilli(v).UTC()
	}
	return time.Unix(v, 0).UTC()
}

func looksLikeURLTitle(s string) bool {
	l := strings.ToLower(strings.TrimSpace(s))
	return strings.HasPrefix(l, "https://") || strings.HasPrefix(l, "http://")
}

func isRawMissingPlaceholderTitle(s string) bool {
	l := strings.ToLower(strings.TrimSpace(s))
	return l == "" ||
		l == "unavailable" ||
		l == "[unavailable video]" ||
		l == "unavailable video" ||
		l == "[deleted video]" ||
		l == "[private video]" ||
		looksLikeURLTitle(l)
}

func convertRawTakeoutRow(row rawTakeoutJSONEntry, importedAt time.Time, preserveRepeated bool) (models.ImportedWatchHistoryEntry, bool) {
	if !isYouTubeTakeoutHeader(row.Header) || !isYouTubeProductsList(row.Products) {
		return models.ImportedWatchHistoryEntry{}, false
	}
	vURL := strings.TrimSpace(row.TitleURL)
	if vURL == "" {
		vURL = strings.TrimSpace(row.VideoURL)
	}
	if vURL == "" {
		vURL = strings.TrimSpace(row.URL)
	}
	rawID := strings.TrimPrefix(strings.TrimSpace(row.VideoID), "yt_")
	if rawID != "" && !takeoutVideoIDRe.MatchString(rawID) {
		rawID = ""
	}
	if rawID == "" {
		rawID = extractTakeoutVideoID(vURL)
	}
	// If title itself is "Watched https://www.youtube.com/watch?v=...", extract video ID from it too
	origRawTitle := strings.TrimSpace(row.Title)
	cleanedTitle := cleanTakeoutTitle(origRawTitle)
	if rawID == "" && looksLikeURLTitle(cleanedTitle) {
		rawID = extractTakeoutVideoID(cleanedTitle)
		if vURL == "" && rawID != "" {
			vURL = cleanedTitle
		}
	}

	avail := DetectVideoAvailability(rawID, origRawTitle, "")
	// Skip non-video rows (searches, visits, ads) that have no video ID and are not genuine removed/deleted/private placeholders
	if rawID == "" && avail == "available" {
		return models.ImportedWatchHistoryEntry{}, false
	}

	// Preserve original Takeout title text if cleanTakeoutTitle stripped it away
	title := cleanedTitle
	if title == "" {
		if origRawTitle != "" && !strings.EqualFold(origRawTitle, "watched") && !strings.EqualFold(origRawTitle, "viewed") {
			title = origRawTitle
		} else if avail == "deleted" {
			title = "[Deleted video]"
		} else if avail == "private" {
			title = "[Private video]"
		} else if avail == "unavailable" {
			title = "[Unavailable video]"
		}
	}
	if rawID == "" && title == "" {
		return models.ImportedWatchHistoryEntry{}, false
	}

	chName := strings.TrimSpace(row.ChannelName)
	if chName == "" {
		chName = strings.TrimSpace(row.Channel)
	}
	chURL := strings.TrimSpace(row.ChannelURL)
	chID := strings.TrimSpace(row.ChannelID)
	if subName, subURL := parseSubtitlesFirst(row.Subtitles); subName != "" || subURL != "" {
		if chName == "" {
			chName = subName
		}
		if chURL == "" {
			chURL = subURL
		}
	}
	if chID == "" && chURL != "" {
		chID = extractTakeoutChannelID(chURL)
	}

	playlistID := strings.TrimSpace(row.PlaylistID)
	if playlistID == "" && vURL != "" {
		playlistID = extractTakeoutPlaylistID(vURL)
	}

	// NEVER fabricate watchedAt from importedAt when timestamp is missing/unparseable!
	var watchedAt time.Time
	precision := "unknown"
	for _, candidate := range []json.RawMessage{row.Time, row.WatchedAt, row.WatchedAtSn, row.Timestamp} {
		if t, ok := parseRawJSONTime(candidate); ok {
			watchedAt = t
			precision = "exact"
			break
		}
	}

	effectiveRawID := rawID
	if effectiveRawID == "" {
		sum := sha256.Sum256([]byte(avail + "|" + origRawTitle + "|" + watchedAt.UTC().Format(time.RFC3339)))
		effectiveRawID = "missing_" + hex.EncodeToString(sum[:5])
	}
	if vURL == "" && rawID != "" {
		vURL = "https://www.youtube.com/watch?v=" + rawID
	}

	thumbURL := ""
	if rawID != "" {
		thumbURL = "https://i.ytimg.com/vi/" + rawID + "/hqdefault.jpg"
	}

	metaStatus := models.MetadataStatusPending
	if rawID == "" {
		metaStatus = models.MetadataStatusUnavailable
	} else if !isRawMissingPlaceholderTitle(title) && chName != "" {
		metaStatus = models.MetadataStatusResolved
	}

	eventID := "takeout_" + effectiveRawID
	eventKey := ""
	if preserveRepeated {
		eventKey = computeTakeoutEventKey(effectiveRawID, watchedAt, origRawTitle, chName, "", avail)
		eventID = eventKey
	}

	isShort := strings.Contains(strings.ToLower(vURL), "/shorts/") || strings.Contains(strings.ToLower(title), "#shorts")
	return models.ImportedWatchHistoryEntry{
		ID:                 eventID,
		EventKey:           eventKey,
		VideoID:            "yt_" + effectiveRawID,
		SourceID:           effectiveRawID,
		Title:              title,
		OriginalTitle:      origRawTitle,
		VideoURL:           vURL,
		ThumbnailURL:       thumbURL,
		ChannelName:        chName,
		ChannelURL:         chURL,
		ChannelID:          chID,
		PlaylistID:         playlistID,
		PlaylistTitle:      strings.TrimSpace(row.PlaylistTitle),
		IsShort:            isShort,
		WatchedAt:          watchedAt,
		ImportedAt:         importedAt,
		CreatedAt:          importedAt,
		UpdatedAt:          importedAt,
		Availability:       avail,
		TimestampPrecision: precision,
		MetadataStatus:     metaStatus,
		Source:             "google_takeout",
	}, true
}

func isTakeoutWrapperArrayKey(key string) bool {
	switch strings.ToLower(strings.TrimSpace(key)) {
	case "items", "history", "entries", "videos", "records", "watchhistory", "watch_history":
		return true
	default:
		return false
	}
}

func parseTakeoutJSONStreamCB(
	r io.Reader,
	importedAt time.Time,
	preserveRepeated bool,
	emit func(models.ImportedWatchHistoryEntry) error,
) (int, error) {
	dec := json.NewDecoder(bufio.NewReaderSize(r, 64*1024))
	tok, err := dec.Token()
	if err != nil {
		return 0, errors.New("invalid Google Takeout JSON format")
	}
	delim, ok := tok.(json.Delim)
	if !ok {
		return 0, errors.New("invalid Google Takeout JSON format; expected array or object containing watch history items")
	}

	skipped := 0
	processArray := func(d *json.Decoder) error {
		for d.More() {
			var rawElem json.RawMessage
			if err := d.Decode(&rawElem); err != nil {
				return errors.New("malformed JSON array in Google Takeout watch history")
			}
			var row rawTakeoutJSONEntry
			if err := json.Unmarshal(rawElem, &row); err != nil {
				skipped++
				continue
			}
			if entry, keep := convertRawTakeoutRow(row, importedAt, preserveRepeated); keep {
				if err := emit(entry); err != nil {
					return err
				}
			} else {
				skipped++
			}
		}
		_, _ = d.Token()
		return nil
	}

	if delim == '[' {
		return skipped, processArray(dec)
	}

	if delim == '{' {
		for dec.More() {
			keyTok, err := dec.Token()
			if err != nil {
				return skipped, errors.New("invalid Google Takeout JSON object")
			}
			key, _ := keyTok.(string)
			if isTakeoutWrapperArrayKey(key) {
				nextTok, err := dec.Token()
				if err != nil {
					return skipped, errors.New("invalid history array in watch history JSON")
				}
				if d, isDelim := nextTok.(json.Delim); isDelim && d == '[' {
					if err := processArray(dec); err != nil {
						return skipped, err
					}
				} else {
					var skip json.RawMessage
					_ = dec.Decode(&skip)
				}
			} else {
				var skip json.RawMessage
				if err := dec.Decode(&skip); err != nil {
					return skipped, errors.New("invalid field in watch history JSON")
				}
			}
		}
		return skipped, nil
	}

	return skipped, errors.New("invalid Google Takeout JSON format; expected array or object containing watch history items")
}

func asciiLower(b byte) byte {
	if b >= 'A' && b <= 'Z' {
		return b + ('a' - 'A')
	}
	return b
}

// indexASCIIFold finds the first index of lowerNeedle (already lowercase ASCII) in haystack.
func indexASCIIFold(haystack []byte, lowerNeedle string) int {
	n := len(lowerNeedle)
	if n == 0 {
		return 0
	}
	if len(haystack) < n {
		return -1
	}
	first := lowerNeedle[0]
	limit := len(haystack) - n
	for i := 0; i <= limit; i++ {
		if asciiLower(haystack[i]) != first {
			continue
		}
		match := true
		for j := 1; j < n; j++ {
			if asciiLower(haystack[i+j]) != lowerNeedle[j] {
				match = false
				break
			}
		}
		if match {
			return i
		}
	}
	return -1
}

// findNextContentCell locates the next `<div ... class="...content-cell..." ...>` opening tag in linear time.
func findNextContentCell(buf []byte, from int) (tagStart int, bodyStart int) {
	pos := from
	for pos < len(buf) {
		rel := indexASCIIFold(buf[pos:], "<div")
		if rel < 0 {
			return -1, -1
		}
		start := pos + rel
		afterName := start + 4
		if afterName < len(buf) {
			ch := buf[afterName]
			if ch != ' ' && ch != '\t' && ch != '\n' && ch != '\r' && ch != '>' {
				pos = afterName
				continue
			}
		}
		gtRel := bytes.IndexByte(buf[afterName:], '>')
		if gtRel < 0 {
			return start, -1
		}
		tagBytes := buf[start : afterName+gtRel+1]
		if indexASCIIFold(tagBytes, "class") >= 0 && indexASCIIFold(tagBytes, "content-cell") >= 0 {
			return start, afterName + gtRel + 1
		}
		pos = afterName + gtRel + 1
	}
	return -1, -1
}

// findMatchingDivClose finds the matching `</div>` index relative to buf starting at bodyStart, tracking nested divs.
func findMatchingDivClose(buf []byte, bodyStart int) int {
	depth := 1
	pos := bodyStart
	for pos < len(buf) {
		relOpen := indexASCIIFold(buf[pos:], "<div")
		relClose := indexASCIIFold(buf[pos:], "</div>")
		if relClose < 0 {
			return -1
		}
		if relOpen >= 0 && relOpen < relClose {
			after := pos + relOpen + 4
			if after < len(buf) {
				ch := buf[after]
				if ch == ' ' || ch == '\t' || ch == '\n' || ch == '\r' || ch == '>' {
					depth++
				}
			}
			pos += relOpen + 4
			continue
		}
		depth--
		if depth == 0 {
			return pos + relClose
		}
		pos += relClose + 6
	}
	return -1
}

func isBoilerplateTakeoutCell(plain string) bool {
	trimmed := strings.TrimSpace(plain)
	if trimmed == "" {
		return true
	}
	l := strings.ToLower(trimmed)
	if strings.HasPrefix(l, "products:") || strings.Contains(l, "why is this here?") {
		return true
	}
	if strings.HasPrefix(l, "details:") && !strings.Contains(l, "watched") {
		return true
	}
	return false
}

func parseTakeoutHTMLStreamCB(
	r io.Reader,
	importedAt time.Time,
	preserveRepeated bool,
	emit func(models.ImportedWatchHistoryEntry) error,
) (int, error) {
	reader := bufio.NewReaderSize(r, 512*1024)
	skipped := 0
	var cbErr error

	processBody := func(bodyBytes []byte) {
		if cbErr != nil {
			return
		}
		body := string(bodyBytes)
		var links [][]string
		if indexASCIIFold(bodyBytes, "<a") >= 0 {
			links = takeoutLinkRe.FindAllStringSubmatch(body, -1)
		}
		videoIdx := -1
		var videoURL, rawID, title, origTitle string
		for i, lk := range links {
			href := lk[1]
			if href == "" {
				href = lk[2]
			}
			u := html.UnescapeString(strings.TrimSpace(href))
			id := extractTakeoutVideoID(u)
			if id == "" {
				continue
			}
			rawLinkText := strings.TrimSpace(html.UnescapeString(takeoutTagRe.ReplaceAllString(lk[3], "")))
			origTitle = rawLinkText
			t := cleanTakeoutTitle(rawLinkText)
			if t == "" && rawLinkText != "" {
				t = rawLinkText
			}
			if t == "" {
				avail := DetectVideoAvailability(id, rawLinkText, "")
				if avail == "deleted" {
					t = "[Deleted video]"
				} else if avail == "private" {
					t = "[Private video]"
				} else {
					t = "[Unavailable video]"
				}
			}
			videoIdx = i
			videoURL = u
			rawID = id
			title = t
			break
		}

		plainText := html.UnescapeString(takeoutTagRe.ReplaceAllString(takeoutBrRe.ReplaceAllString(body, "\n"), " "))
		if videoIdx < 0 {
			// Skip empty right-aligned cells and "Products: / Why is this here?" caption cells cleanly!
			if isBoilerplateTakeoutCell(plainText) {
				skipped++
				return
			}
			avail := DetectVideoAvailability("", plainText, "")
			if avail == "available" {
				skipped++
				return
			}
			origTitle = strings.TrimSpace(strings.Split(plainText, "\n")[0])
			switch avail {
			case "deleted":
				title = "[Deleted video]"
			case "private":
				title = "[Private video]"
			default:
				if strings.Contains(strings.ToLower(plainText), "watched a video that has been removed") {
					title = "Watched a video that has been removed"
				} else {
					title = "[Unavailable video]"
				}
			}
		}

		var chName, chURL, chID string
		if videoIdx >= 0 {
			for i := videoIdx + 1; i < len(links); i++ {
				href := links[i][1]
				if href == "" {
					href = links[i][2]
				}
				candURL := html.UnescapeString(strings.TrimSpace(href))
				candName := strings.TrimSpace(html.UnescapeString(takeoutTagRe.ReplaceAllString(links[i][3], "")))
				if strings.Contains(strings.ToLower(candURL), "myactivity.google.com") ||
					strings.Contains(strings.ToLower(candURL), "support.google.com") {
					continue
				}
				if candName != "" || candURL != "" {
					chURL = candURL
					chName = candName
					chID = extractTakeoutChannelID(chURL)
					break
				}
			}
		}

		// NEVER fabricate watchedAt from importedAt when timestamp is missing/unparseable!
		watchedAt := time.Time{}
		precision := "unknown"
		for _, line := range strings.Split(plainText, "\n") {
			if parsed := parseAnyTakeoutTime(strings.TrimSpace(line)); !parsed.IsZero() && parsed.Year() >= 2005 {
				watchedAt = parsed
				precision = "exact"
				break
			}
		}

		avail := DetectVideoAvailability(rawID, title, "")
		effectiveRawID := rawID
		if effectiveRawID == "" {
			if avail == "available" {
				avail = "unavailable"
			}
			sum := sha256.Sum256([]byte(avail + "|" + origTitle + "|" + watchedAt.UTC().Format(time.RFC3339)))
			effectiveRawID = "missing_" + hex.EncodeToString(sum[:5])
			videoURL = ""
		}

		playlistID := ""
		if videoURL != "" {
			playlistID = extractTakeoutPlaylistID(videoURL)
		}
		thumbURL := ""
		if rawID != "" {
			thumbURL = "https://i.ytimg.com/vi/" + rawID + "/hqdefault.jpg"
		}
		metaStatus := models.MetadataStatusPending
		if rawID == "" {
			metaStatus = models.MetadataStatusUnavailable
		} else if !isRawMissingPlaceholderTitle(title) && chName != "" {
			metaStatus = models.MetadataStatusResolved
		}

		eventID := "takeout_" + effectiveRawID
		eventKey := ""
		if preserveRepeated {
			eventKey = computeTakeoutEventKey(effectiveRawID, watchedAt, origTitle, chName, "", avail)
			eventID = eventKey
		}

		isShort := strings.Contains(strings.ToLower(videoURL), "/shorts/") || strings.Contains(strings.ToLower(title), "#shorts")
		cbErr = emit(models.ImportedWatchHistoryEntry{
			ID:                 eventID,
			EventKey:           eventKey,
			VideoID:            "yt_" + effectiveRawID,
			SourceID:           effectiveRawID,
			Title:              title,
			OriginalTitle:      origTitle,
			VideoURL:           videoURL,
			ThumbnailURL:       thumbURL,
			ChannelName:        chName,
			ChannelURL:         chURL,
			ChannelID:          chID,
			PlaylistID:         playlistID,
			IsShort:            isShort,
			WatchedAt:          watchedAt,
			ImportedAt:         importedAt,
			CreatedAt:          importedAt,
			UpdatedAt:          importedAt,
			Availability:       avail,
			TimestampPrecision: precision,
			MetadataStatus:     metaStatus,
			Source:             "google_takeout",
		})
	}

	readBuf := make([]byte, 256*1024)
	carry := make([]byte, 0, 512*1024)
	for cbErr == nil {
		n, readErr := reader.Read(readBuf)
		if n > 0 {
			carry = append(carry, readBuf[:n]...)
			cursor := 0
			for cursor < len(carry) && cbErr == nil {
				tagStart, bodyStart := findNextContentCell(carry, cursor)
				if tagStart < 0 {
					if readErr == nil && len(carry)-cursor > 512 {
						cursor = len(carry) - 512
					} else if readErr != nil {
						cursor = len(carry)
					}
					break
				}
				if bodyStart < 0 {
					if readErr != nil {
						cursor = len(carry)
					} else {
						cursor = tagStart
					}
					break
				}
				closeIdx := findMatchingDivClose(carry, bodyStart)
				if closeIdx < 0 {
					if readErr != nil {
						processBody(carry[bodyStart:])
						cursor = len(carry)
					} else if len(carry)-tagStart > 2<<20 {
						processBody(carry[bodyStart:])
						cursor = len(carry)
					} else {
						cursor = tagStart
					}
					break
				}
				processBody(carry[bodyStart:closeIdx])
				cursor = closeIdx + 6
			}
			if cursor > 0 {
				remaining := len(carry) - cursor
				copy(carry, carry[cursor:])
				carry = carry[:remaining]
			}
		}
		if readErr != nil {
			break
		}
	}
	return skipped, cbErr
}

func minInt(a, b int) int {
	if a < b {
		return a
	}
	return b
}

func cleanTakeoutTitle(raw string) string {
	t := strings.TrimSpace(raw)
	for _, prefix := range []string{"Watched ", "Viewed ", "watched ", "viewed "} {
		if strings.HasPrefix(t, prefix) {
			t = strings.TrimSpace(strings.TrimPrefix(t, prefix))
			break
		}
	}
	if strings.EqualFold(t, "Watched a video that has been removed") {
		return "Watched a video that has been removed"
	}
	return strings.TrimSpace(t)
}

func parseAnyTakeoutTime(raw string) time.Time {
	s := strings.TrimSpace(raw)
	if s == "" {
		return time.Time{}
	}
	s = strings.ReplaceAll(s, "\u202f", " ")
	s = strings.ReplaceAll(s, "\u00a0", " ")
	s = strings.Join(strings.Fields(s), " ")
	s = takeoutMonthDotRe.ReplaceAllString(s, "$1 ")

	// Unix timestamp string (10-digit seconds or 13-digit ms)
	if takeoutNumericStrRe.MatchString(s) {
		if v, err := strconv.ParseInt(s, 10, 64); err == nil && v > 0 {
			return parseUnixNumericTime(v)
		}
	}

	// ISO 8601 formats
	if takeoutISOPlainRe.MatchString(s) {
		for _, layout := range []string{
			time.RFC3339Nano,
			time.RFC3339,
			"2006-01-02T15:04:05Z07:00",
			"2006-01-02T15:04:05-0700",
			"2006-01-02 15:04:05Z07:00",
			"2006-01-02 15:04:05-0700",
			"2006-01-02T15:04:05",
			"2006-01-02 15:04:05",
		} {
			if t, err := time.Parse(layout, s); err == nil {
				return t.UTC()
			}
		}
	}

	// Numeric slash/dot dates: 2026/12/27 10:47:12 or 27/12/2026, 10:47:12 AM
	if m := takeoutSlashDateRe.FindStringSubmatch(s); m != nil {
		p1, _ := strconv.Atoi(m[1])
		p2, _ := strconv.Atoi(m[2])
		p3, _ := strconv.Atoi(m[3])
		var year, month, day int
		if p1 >= 2005 {
			year, month, day = p1, p2, p3
		} else if p3 >= 2005 {
			year = p3
			if p1 > 12 {
				day, month = p1, p2
			} else if p2 > 12 {
				month, day = p1, p2
			} else {
				day, month = p1, p2
			}
		}
		if year >= 2005 && month >= 1 && month <= 12 && day >= 1 && day <= 31 {
			base := fmt.Sprintf("%04d-%02d-%02d", year, month, day)
			if m[4] != "" {
				tPart := strings.ToUpper(strings.Join(strings.Fields(m[4]), " "))
				tz := normalizeTakeoutTZOffset(m[5])
				if strings.HasSuffix(strings.ToUpper(strings.TrimSpace(m[5])), "IST") {
					tz = "+05:30"
				} else if strings.HasPrefix(strings.ToUpper(tz), "GMT") {
					tz = normalizeTakeoutTZOffset(tz[3:])
				} else if strings.HasPrefix(strings.ToUpper(tz), "UTC") {
					tz = normalizeTakeoutTZOffset(tz[3:])
				}
				if tz == "" || (!strings.HasPrefix(tz, "+") && !strings.HasPrefix(tz, "-")) {
					tz = "+00:00"
				}
				for _, layout := range []string{
					"2006-01-02 3:04:05 PM -07:00",
					"2006-01-02 3:04 PM -07:00",
					"2006-01-02 15:04:05 -07:00",
					"2006-01-02 15:04 -07:00",
				} {
					if t, err := time.Parse(layout, base+" "+tPart+" "+tz); err == nil {
						return t.UTC()
					}
				}
			} else if t, err := time.Parse("2006-01-02", base); err == nil {
				return t.UTC()
			}
		}
	}

	return parseTakeoutHTMLTime(s)
}

func parseTakeoutHTMLTime(s string) time.Time {
	if s == "" {
		return time.Time{}
	}
	cleaned := strings.ReplaceAll(s, "\u202f", " ")
	cleaned = strings.ReplaceAll(cleaned, "\u00a0", " ")
	cleaned = strings.Join(strings.Fields(cleaned), " ")
	cleaned = takeoutAmPmLowerRe.ReplaceAllStringFunc(cleaned, func(m string) string {
		return strings.ToUpper(m)
	})

	for _, layout := range []string{
		"Jan 2, 2006, 3:04:05 PM -0700",
		"Jan 2, 2006, 3:04:05 PM -07:00",
		"Jan 2, 2006, 3:04:05 PM UTC-07:00",
		"Jan 2, 2006, 3:04 PM -07:00",
		"2 Jan 2006, 15:04:05 -07:00",
		"2 Jan 2006, 3:04:05 PM -07:00",
		"2 Jan 2006, 15:04:05 -0700",
		"2 Jan 2006, 3:04:05 PM -0700",
		"Jan 2, 2006 3:04:05 PM -07:00",
		"2 Jan 2006 15:04:05 -07:00",
		"January 2, 2006, 3:04:05 PM -07:00",
		"2 January 2006, 15:04:05 -07:00",
	} {
		if t, err := time.Parse(layout, cleaned); err == nil {
			return t.UTC()
		}
	}

	// Explicit IST timezone from Indian Google Takeout exports (+05:30)
	if strings.HasSuffix(strings.ToUpper(cleaned), " IST") {
		base := strings.TrimSpace(cleaned[:len(cleaned)-4])
		if t, err := parseLocalizedTakeoutDate(base, "+05:30"); err == nil {
			return t.UTC()
		}
	}

	// Localized offsets like "GMT+05:30", "GMT+5:30", "GMT+0530", "GMT+5", "UTC+5:30", "UTC"
	for _, marker := range []string{"GMT", "UTC"} {
		if idx := strings.Index(strings.ToUpper(cleaned), marker); idx > 0 {
			base := strings.TrimSpace(cleaned[:idx])
			tz := strings.TrimSpace(cleaned[idx+len(marker):])
			if t, err := parseLocalizedTakeoutDate(base, tz); err == nil {
				return t.UTC()
			}
		}
	}

	for _, layout := range []string{
		"Jan 2, 2006, 3:04:05 PM MST",
		"Jan 2, 2006, 3:04 PM MST",
		"2 Jan 2006, 15:04:05 MST",
		"2 Jan 2006, 3:04:05 PM MST",
		"2 Jan 2006, 3:04 PM MST",
		"Jan 2, 2006, 3:04:05 PM",
		"Jan 2, 2006, 3:04 PM",
		"2 Jan 2006, 15:04:05",
		"2 Jan 2006, 3:04:05 PM",
		"2 Jan 2006, 3:04 PM",
		"Jan 2, 2006",
		"2 Jan 2006",
	} {
		if t, err := time.Parse(layout, cleaned); err == nil {
			return t.UTC()
		}
	}
	return time.Time{}
}

func normalizeTakeoutTZOffset(offset string) string {
	tz := strings.TrimSpace(offset)
	if tz == "" || tz == "Z" || tz == "z" {
		return "+00:00"
	}
	if strings.HasPrefix(tz, "+") || strings.HasPrefix(tz, "-") {
		sign := tz[:1]
		rest := tz[1:]
		if len(rest) == 4 && rest[1] == ':' {
			return sign + "0" + rest
		}
		if len(rest) == 4 && !strings.Contains(rest, ":") {
			return sign + rest[:2] + ":" + rest[2:]
		}
		if len(rest) == 1 {
			return sign + "0" + rest + ":00"
		}
		if len(rest) == 2 && !strings.Contains(rest, ":") {
			return sign + rest + ":00"
		}
	}
	return tz
}

func parseLocalizedTakeoutDate(base, offset string) (time.Time, error) {
	norm := normalizeTakeoutTZOffset(offset)
	for _, layout := range []string{
		"Jan 2, 2006, 3:04:05 PM -07:00",
		"Jan 2, 2006, 3:04:05 PM -0700",
		"Jan 2, 2006, 3:04 PM -07:00",
		"Jan 2, 2006 3:04:05 PM -07:00",
		"2 Jan 2006, 15:04:05 -07:00",
		"2 Jan 2006, 15:04:05 -0700",
		"2 Jan 2006, 3:04:05 PM -07:00",
		"2 Jan 2006, 3:04:05 PM -0700",
		"2 Jan 2006, 3:04 PM -07:00",
		"2 Jan 2006 15:04:05 -07:00",
	} {
		if t, err := time.Parse(layout, base+" "+norm); err == nil {
			return t, nil
		}
	}
	return time.Time{}, errors.New("unmatched")
}

func extractTakeoutVideoID(rawURL string) string {
	return extractTakeoutVideoIDDepth(rawURL, 0)
}

func extractTakeoutVideoIDDepth(rawURL string, depth int) string {
	if depth > 2 {
		return ""
	}
	trimmed := strings.TrimSpace(rawURL)
	if trimmed == "" {
		return ""
	}
	u, err := url.Parse(trimmed)
	if err != nil {
		return ""
	}
	host := strings.ToLower(u.Host)
	if strings.Contains(host, "google.") && strings.HasPrefix(u.Path, "/url") {
		if target := u.Query().Get("q"); target != "" {
			return extractTakeoutVideoIDDepth(target, depth+1)
		}
		if target := u.Query().Get("url"); target != "" {
			return extractTakeoutVideoIDDepth(target, depth+1)
		}
	}
	isYT := host == "youtube.com" ||
		strings.HasSuffix(host, ".youtube.com") ||
		host == "youtu.be" ||
		strings.HasSuffix(host, ".youtu.be") ||
		host == "youtube-nocookie.com" ||
		strings.HasSuffix(host, ".youtube-nocookie.com")
	if !isYT {
		return ""
	}
	if strings.HasPrefix(u.Path, "/attribution_link") {
		if inner := u.Query().Get("u"); inner != "" {
			return extractTakeoutVideoIDDepth("https://www.youtube.com"+inner, depth+1)
		}
	}
	parts := strings.Split(strings.Trim(u.Path, "/"), "/")
	// Explicitly reject channel / playlist / user / feed / handle URLs
	if len(parts) >= 1 {
		first := strings.ToLower(parts[0])
		if first == "channel" || first == "playlist" || first == "user" || first == "c" || first == "feed" || first == "results" || strings.HasPrefix(first, "@") {
			return ""
		}
	}
	if v := strings.TrimSpace(u.Query().Get("v")); takeoutVideoIDRe.MatchString(v) {
		return v
	}
	if (host == "youtu.be" || strings.HasSuffix(host, ".youtu.be")) && len(parts) >= 1 && takeoutVideoIDRe.MatchString(parts[0]) {
		return parts[0]
	}
	if len(parts) >= 2 && (parts[0] == "shorts" || parts[0] == "live" || parts[0] == "embed" || parts[0] == "v") && takeoutVideoIDRe.MatchString(parts[1]) {
		return parts[1]
	}
	return ""
}

func extractTakeoutPlaylistID(rawURL string) string {
	u, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil {
		return ""
	}
	list := strings.TrimSpace(u.Query().Get("list"))
	if len(list) >= 6 && len(list) <= 64 {
		return list
	}
	return ""
}

func extractTakeoutChannelID(rawURL string) string {
	u, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil {
		return ""
	}
	parts := strings.Split(strings.Trim(u.Path, "/"), "/")
	if len(parts) >= 2 && parts[0] == "channel" && strings.HasPrefix(parts[1], "UC") {
		return "yt_" + parts[1]
	}
	return ""
}
