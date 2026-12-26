package state

import (
	"archive/zip"
	"bufio"
	"bytes"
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
)

var (
	utf8BOM             = []byte{0xEF, 0xBB, 0xBF}
	takeoutLinkRe       = regexp.MustCompile(`(?is)<a\b[^>]*\bhref\s*=\s*(?:"([^"]+)"|'([^']+)')[^>]*>(.*?)</a>`)
	takeoutTagRe        = regexp.MustCompile(`(?s)<[^>]+>`)
	takeoutBrRe         = regexp.MustCompile(`(?is)<br\s*/?>`)
	takeoutAmPmLowerRe  = regexp.MustCompile(`(?i)\b(am|pm)\b`)
	takeoutISOPlainRe   = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?$`)
	takeoutNumericStrRe = regexp.MustCompile(`^\d{10,13}$`)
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

type rawTakeoutJSONEntry struct {
	// Official Google Takeout array fields
	Header    string          `json:"header"`
	Title     string          `json:"title"`
	TitleURL  string          `json:"titleUrl"`
	Time      json.RawMessage `json:"time"`
	Timestamp json.RawMessage `json:"timestamp"`
	Subtitles json.RawMessage `json:"subtitles"`
	// TubePlus pre-converted / alternate JSON object fields
	VideoID     string          `json:"videoId"`
	Channel     string          `json:"channel"`
	ChannelName string          `json:"channelName"`
	ChannelURL  string          `json:"channelUrl"`
	ChannelID   string          `json:"channelId"`
	WatchedAt   json.RawMessage `json:"watchedAt"`
	WatchedAtSn json.RawMessage `json:"watched_at"`
	URL         string          `json:"url"`
	VideoURL    string          `json:"videoUrl"`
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

func parseTakeoutStreamWithDepth(rs io.ReadSeeker, size int64, filename string, depth int, preserveRepeated bool) (*TakeoutParseResult, error) {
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
		res, err := parseTakeoutZIP(rs, size, depth, preserveRepeated)
		if err != nil {
			return nil, err
		}
		res.IsZIP = true
		return res, nil
	}

	// Strip optional UTF-8 BOM before sniffing and parsing
	headSlice := head[:n]
	var startOffset int64
	if bytes.HasPrefix(headSlice, utf8BOM) {
		startOffset = int64(len(utf8BOM))
		headSlice = headSlice[len(utf8BOM):]
		if _, err := rs.Seek(startOffset, io.SeekStart); err != nil {
			return nil, err
		}
	}

	trimmedHead := bytes.TrimSpace(headSlice)
	now := time.Now().UTC()
	var entries []models.ImportedWatchHistoryEntry
	var skipped int
	var format string
	var parseErr error

	looksLikeJSON := len(trimmedHead) > 0 && (trimmedHead[0] == '[' || trimmedHead[0] == '{')
	looksLikeHTML := len(trimmedHead) > 0 && trimmedHead[0] == '<'
	if looksLikeJSON || (!looksLikeHTML && strings.HasSuffix(lowerName, ".json")) {
		format = "json"
		entries, skipped, parseErr = parseTakeoutJSONStream(rs, now)
	} else {
		format = "html"
		entries, skipped, parseErr = parseTakeoutHTMLStream(rs, now)
	}
	if parseErr != nil {
		return nil, parseErr
	}
	if len(entries) == 0 {
		if skipped > 0 {
			return nil, fmt.Errorf("no valid YouTube watch history entries found (%d records skipped)", skipped)
		}
		return nil, errors.New("no YouTube watch history entries found in file")
	}

	totalParsed := len(entries)
	sort.SliceStable(entries, func(i, j int) bool {
		return entries[i].WatchedAt.After(entries[j].WatchedAt)
	})
	deduped := make([]models.ImportedWatchHistoryEntry, 0, minInt(len(entries), maxImportedHistoryEntries))
	seen := make(map[string]struct{}, minInt(len(entries), maxImportedHistoryEntries))
	for _, e := range entries {
		if e.VideoID == "" {
			continue
		}
		dedupeKey := e.VideoID
		if preserveRepeated {
			tsKey := ""
			if !e.WatchedAt.IsZero() {
				tsKey = e.WatchedAt.UTC().Format(time.RFC3339)
			}
			dedupeKey = e.VideoID + "|" + tsKey + "|" + strings.ToLower(strings.TrimSpace(e.Title))
			if e.EventKey == "" {
				e.EventKey = computeRecoveryEventKey("google_data_portability", e.VideoID, tsKey, e.DateLabel, e.Availability, "")
			}
		}
		if _, exists := seen[dedupeKey]; exists {
			continue
		}
		seen[dedupeKey] = struct{}{}
		deduped = append(deduped, e)
		if len(deduped) >= maxImportedHistoryEntries {
			break
		}
	}
	if len(deduped) == 0 {
		return nil, errors.New("no valid YouTube video URLs found in takeout export")
	}
	return &TakeoutParseResult{
		Entries:      deduped,
		TotalParsed:  totalParsed,
		SkippedCount: skipped,
		SourceEntry:  normalizeZIPEntryPath(filename),
		Format:       format,
	}, nil
}

func normalizeZIPEntryPath(raw string) string {
	s := strings.ReplaceAll(strings.TrimSpace(raw), "\\", "/")
	for strings.HasPrefix(s, "./") {
		s = strings.TrimPrefix(s, "./")
	}
	return strings.TrimLeft(s, "/")
}

func isIgnoredZIPMetadata(normLower string) bool {
	if strings.HasPrefix(normLower, "__macosx/") || strings.Contains(normLower, "/__macosx/") {
		return true
	}
	base := path.Base(normLower)
	return strings.HasPrefix(base, "._") || base == ".ds_store"
}

func scoreTakeoutZIPEntry(rawName string) int {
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
	// Exclude known non-watch-history YouTube exports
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

func parseTakeoutZIP(rs io.ReadSeeker, size int64, depth int, preserveRepeated bool) (*TakeoutParseResult, error) {
	ra, ok := rs.(io.ReaderAt)
	if !ok {
		return nil, errors.New("zip stream does not support random reads")
	}
	zr, err := zip.NewReader(ra, size)
	if err != nil {
		return nil, errors.New("invalid or corrupted zip archive")
	}
	type candidate struct {
		file  *zip.File
		score int
	}
	candidates := make([]candidate, 0, 4)
	nestedZIPs := make([]*zip.File, 0, 2)
	for _, f := range zr.File {
		if f.FileInfo().IsDir() {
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

	if len(candidates) > 0 {
		var lastErr error
		for _, cand := range candidates {
			f := cand.file
			if f.Flags&0x1 != 0 {
				lastErr = errors.New("zip archive entry is password-protected or encrypted")
				continue
			}
			rc, err := f.Open()
			if err != nil {
				if errors.Is(err, zip.ErrAlgorithm) {
					lastErr = fmt.Errorf("unsupported ZIP compression method (%d) in %s", f.Method, path.Base(normalizeZIPEntryPath(f.Name)))
				} else {
					lastErr = fmt.Errorf("failed opening %s inside zip archive", path.Base(normalizeZIPEntryPath(f.Name)))
				}
				continue
			}
			tmp, err := os.CreateTemp("", "tubeplus-zip-entry-*")
			if err != nil {
				_ = rc.Close()
				return nil, err
			}
			tmpPath := tmp.Name()
			written, copyErr := io.Copy(tmp, io.LimitReader(rc, maxTakeoutExtractedBytes+1))
			_ = rc.Close()
			if copyErr != nil {
				_ = tmp.Close()
				_ = os.Remove(tmpPath)
				lastErr = fmt.Errorf("corrupted data while extracting %s from zip archive", path.Base(normalizeZIPEntryPath(f.Name)))
				continue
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
			res, pErr := parseTakeoutStreamWithDepth(tmp, written, f.Name, depth+1, preserveRepeated)
			_ = tmp.Close()
			_ = os.Remove(tmpPath)
			if pErr == nil {
				return res, nil
			}
			lastErr = pErr
		}
		if lastErr != nil {
			return nil, lastErr
		}
	}

	// Support Takeout bundles wrapping an inner .zip archive
	if depth < maxTakeoutZIPNesting && len(nestedZIPs) > 0 {
		var lastErr error
		for _, nf := range nestedZIPs {
			if nf.Flags&0x1 != 0 {
				lastErr = errors.New("nested zip archive is password-protected or encrypted")
				continue
			}
			rc, err := nf.Open()
			if err != nil {
				lastErr = errors.New("failed opening nested zip archive")
				continue
			}
			tmp, err := os.CreateTemp("", "tubeplus-nested-zip-*")
			if err != nil {
				_ = rc.Close()
				return nil, err
			}
			tmpPath := tmp.Name()
			written, copyErr := io.Copy(tmp, io.LimitReader(rc, maxTakeoutExtractedBytes+1))
			_ = rc.Close()
			if copyErr != nil || written > maxTakeoutExtractedBytes {
				_ = tmp.Close()
				_ = os.Remove(tmpPath)
				lastErr = errors.New("failed reading nested zip archive")
				continue
			}
			if _, err := tmp.Seek(0, io.SeekStart); err != nil {
				_ = tmp.Close()
				_ = os.Remove(tmpPath)
				return nil, err
			}
			res, pErr := parseTakeoutStreamWithDepth(tmp, written, nf.Name, depth+1, preserveRepeated)
			_ = tmp.Close()
			_ = os.Remove(tmpPath)
			if pErr == nil {
				return res, nil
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
			if t := parseAnyTakeoutTime(s); !t.IsZero() {
				return t, true
			}
		}
		return time.Time{}, false
	}
	// Numeric Unix timestamp (seconds or milliseconds)
	var f float64
	if err := json.Unmarshal(trimmed, &f); err == nil && f > 0 {
		return parseUnixNumericTime(int64(f)), true
	}
	return time.Time{}, false
}

func parseUnixNumericTime(v int64) time.Time {
	if v > 1_000_000_000_000 {
		// Milliseconds
		return time.UnixMilli(v).UTC()
	}
	return time.Unix(v, 0).UTC()
}

func convertRawTakeoutRow(row rawTakeoutJSONEntry, importedAt time.Time) (models.ImportedWatchHistoryEntry, bool) {
	if !isYouTubeTakeoutHeader(row.Header) {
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
	if rawID == "" {
		rawID = extractTakeoutVideoID(vURL)
	}
	if len(rawID) < 6 {
		return models.ImportedWatchHistoryEntry{}, false
	}
	if vURL == "" {
		vURL = "https://www.youtube.com/watch?v=" + rawID
	}
	title := cleanTakeoutTitle(row.Title)
	if title == "" {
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
	watchedAt := importedAt
	for _, candidate := range []json.RawMessage{row.Time, row.WatchedAt, row.WatchedAtSn, row.Timestamp} {
		if t, ok := parseRawJSONTime(candidate); ok {
			watchedAt = t
			break
		}
	}
	return models.ImportedWatchHistoryEntry{
		ID:          "takeout_" + rawID,
		VideoID:     "yt_" + rawID,
		SourceID:    rawID,
		Title:       title,
		VideoURL:    vURL,
		ChannelName: chName,
		ChannelURL:  chURL,
		ChannelID:   chID,
		WatchedAt:   watchedAt,
		ImportedAt:  importedAt,
		Source:      "google_takeout",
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

func parseTakeoutJSONStream(r io.Reader, importedAt time.Time) ([]models.ImportedWatchHistoryEntry, int, error) {
	dec := json.NewDecoder(bufio.NewReaderSize(r, 64*1024))
	tok, err := dec.Token()
	if err != nil {
		return nil, 0, errors.New("invalid Google Takeout JSON format")
	}
	delim, ok := tok.(json.Delim)
	if !ok {
		return nil, 0, errors.New("invalid Google Takeout JSON format; expected array or object containing watch history items")
	}

	out := make([]models.ImportedWatchHistoryEntry, 0, 1024)
	skipped := 0
	decodeArrayElements := func() error {
		for dec.More() {
			var rawElem json.RawMessage
			if err := dec.Decode(&rawElem); err != nil {
				return errors.New("malformed JSON array in Google Takeout watch history")
			}
			var row rawTakeoutJSONEntry
			if err := json.Unmarshal(rawElem, &row); err != nil {
				skipped++
				continue
			}
			if entry, keep := convertRawTakeoutRow(row, importedAt); keep {
				out = append(out, entry)
			} else {
				skipped++
			}
		}
		_, _ = dec.Token()
		return nil
	}

	if delim == '[' {
		if err := decodeArrayElements(); err != nil {
			return nil, skipped, err
		}
		return out, skipped, nil
	}

	if delim == '{' {
		for dec.More() {
			keyTok, err := dec.Token()
			if err != nil {
				return nil, skipped, errors.New("invalid Google Takeout JSON object")
			}
			key, _ := keyTok.(string)
			if isTakeoutWrapperArrayKey(key) {
				var arrRaw json.RawMessage
				if err := dec.Decode(&arrRaw); err != nil {
					return nil, skipped, errors.New("invalid history array in watch history JSON")
				}
				arrTrimmed := bytes.TrimSpace(arrRaw)
				if len(arrTrimmed) > 0 && arrTrimmed[0] == '[' {
					arrDec := json.NewDecoder(bytes.NewReader(arrTrimmed))
					_, _ = arrDec.Token()
					for arrDec.More() {
						var rawElem json.RawMessage
						if err := arrDec.Decode(&rawElem); err != nil {
							skipped++
							break
						}
						var row rawTakeoutJSONEntry
						if err := json.Unmarshal(rawElem, &row); err != nil {
							skipped++
							continue
						}
						if entry, keep := convertRawTakeoutRow(row, importedAt); keep {
							out = append(out, entry)
						} else {
							skipped++
						}
					}
				}
			} else {
				var skip json.RawMessage
				if err := dec.Decode(&skip); err != nil {
					return nil, skipped, errors.New("invalid field in watch history JSON")
				}
			}
		}
		return out, skipped, nil
	}

	return nil, skipped, errors.New("invalid Google Takeout JSON format; expected array or object containing watch history items")
}

func asciiLower(b byte) byte {
	if b >= 'A' && b <= 'Z' {
		return b + ('a' - 'A')
	}
	return b
}

// indexASCIIFold finds the first index of lowerNeedle (which must already be lowercase ASCII) in haystack.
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
		// Require tag boundary after "<div"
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
			// Incomplete tag at end of buffer; wait for more bytes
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

func parseTakeoutHTMLStream(r io.Reader, importedAt time.Time) ([]models.ImportedWatchHistoryEntry, int, error) {
	reader := bufio.NewReaderSize(r, 512*1024)
	out := make([]models.ImportedWatchHistoryEntry, 0, 2048)
	skipped := 0

	processBody := func(bodyBytes []byte) {
		body := string(bodyBytes)
		var links [][]string
		if indexASCIIFold(bodyBytes, "<a") >= 0 {
			links = takeoutLinkRe.FindAllStringSubmatch(body, -1)
		}
		videoIdx := -1
		var videoURL, rawID, title string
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
			t := cleanTakeoutTitle(rawLinkText)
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
		if videoIdx < 0 {
			// Check for removed/deleted/private placeholder text without a valid link
			plainCheck := html.UnescapeString(takeoutTagRe.ReplaceAllString(body, " "))
			avail := DetectVideoAvailability("", plainCheck, "")
			if avail == "available" {
				skipped++
				return
			}
			rawID = "missing_" + strconv.Itoa(len(out))
			title = "[Unavailable video]"
			if avail == "deleted" {
				title = "[Deleted video]"
			} else if avail == "private" {
				title = "[Private video]"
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
				if candName != "" || candURL != "" {
					chURL = candURL
					chName = candName
					chID = extractTakeoutChannelID(chURL)
					break
				}
			}
		}
		plainText := html.UnescapeString(takeoutTagRe.ReplaceAllString(takeoutBrRe.ReplaceAllString(body, "\n"), " "))
		watchedAt := time.Time{}
		precision := "unknown"
		for _, line := range strings.Split(plainText, "\n") {
			if parsed := parseAnyTakeoutTime(strings.TrimSpace(line)); !parsed.IsZero() {
				watchedAt = parsed
				precision = "exact"
				break
			}
		}
		if watchedAt.IsZero() {
			watchedAt = importedAt
		}
		avail := DetectVideoAvailability(rawID, title, "")
		if strings.HasPrefix(rawID, "missing_") {
			if avail == "available" {
				avail = "unavailable"
			}
			videoURL = ""
		}
		out = append(out, models.ImportedWatchHistoryEntry{
			ID:                 "takeout_" + rawID,
			VideoID:            "yt_" + rawID,
			SourceID:           rawID,
			Title:              title,
			VideoURL:           videoURL,
			ChannelName:        chName,
			ChannelURL:         chURL,
			ChannelID:          chID,
			WatchedAt:          watchedAt,
			ImportedAt:         importedAt,
			Availability:       avail,
			TimestampPrecision: precision,
			Source:             "google_takeout",
		})
	}

	readBuf := make([]byte, 256*1024)
	carry := make([]byte, 0, 512*1024)
	for {
		n, readErr := reader.Read(readBuf)
		if n > 0 {
			carry = append(carry, readBuf[:n]...)
			cursor := 0
			for cursor < len(carry) {
				tagStart, bodyStart := findNextContentCell(carry, cursor)
				if tagStart < 0 {
					// Keep only small tail so a "<div" split across chunk boundary is never lost
					if readErr == nil && len(carry)-cursor > 512 {
						cursor = len(carry) - 512
					} else if readErr != nil {
						cursor = len(carry)
					}
					break
				}
				if bodyStart < 0 {
					// Opening tag spans chunk boundary
					if readErr != nil {
						cursor = len(carry)
					} else {
						cursor = tagStart
					}
					break
				}
				endRel := indexASCIIFold(carry[bodyStart:], "</div>")
				if endRel < 0 {
					if readErr != nil {
						processBody(carry[bodyStart:])
						cursor = len(carry)
					} else {
						// Safety cap so a malformed unclosed div cannot balloon memory endlessly
						if len(carry)-tagStart > 2<<20 {
							processBody(carry[bodyStart:])
							cursor = len(carry)
						} else {
							cursor = tagStart
						}
					}
					break
				}
				processBody(carry[bodyStart : bodyStart+endRel])
				cursor = bodyStart + endRel + 6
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
	return out, skipped, nil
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
	t = strings.TrimPrefix(t, "Watched a video that has been removed")
	return strings.TrimSpace(t)
}

func parseAnyTakeoutTime(raw string) time.Time {
	s := strings.TrimSpace(raw)
	if s == "" {
		return time.Time{}
	}
	// Replace narrow NBSP (\u202f) and regular NBSP (\u00a0) with ASCII space
	s = strings.ReplaceAll(s, "\u202f", " ")
	s = strings.ReplaceAll(s, "\u00a0", " ")
	s = strings.Join(strings.Fields(s), " ")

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

	return parseTakeoutHTMLTime(s)
}

func parseTakeoutHTMLTime(s string) time.Time {
	if s == "" {
		return time.Time{}
	}
	cleaned := strings.ReplaceAll(s, "\u202f", " ")
	cleaned = strings.ReplaceAll(cleaned, "\u00a0", " ")
	cleaned = strings.Join(strings.Fields(cleaned), " ")
	// Normalize lowercase "am"/"pm" to uppercase "AM"/"PM" for Go time.Parse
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

	// Localized offsets like "GMT+05:30", "GMT+5:30", "GMT+5", "UTC+5:30", "UTC"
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
		"2 Jan 2006, 15:04:05",
		"2 Jan 2006, 3:04:05 PM",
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
		// "+5:30" -> "+05:30"
		if len(rest) == 4 && rest[1] == ':' {
			return sign + "0" + rest
		}
		// "+5" -> "+05:00"
		if len(rest) == 1 {
			return sign + "0" + rest + ":00"
		}
		// "+05" -> "+05:00"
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
		"2 Jan 2006, 15:04:05 -07:00",
		"2 Jan 2006, 15:04:05 -0700",
		"2 Jan 2006, 3:04:05 PM -07:00",
		"2 Jan 2006, 3:04:05 PM -0700",
		"2 Jan 2006, 3:04 PM -07:00",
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
	u, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil {
		return ""
	}
	host := strings.ToLower(u.Host)
	// Unwrap Google redirect URLs (e.g. https://www.google.com/url?q=https://www.youtube.com/watch?v=...)
	if strings.Contains(host, "google.") && strings.HasPrefix(u.Path, "/url") {
		if target := u.Query().Get("q"); target != "" {
			return extractTakeoutVideoIDDepth(target, depth+1)
		}
		if target := u.Query().Get("url"); target != "" {
			return extractTakeoutVideoIDDepth(target, depth+1)
		}
	}
	if !strings.Contains(host, "youtube.com") && !strings.Contains(host, "youtu.be") {
		return ""
	}
	// Unwrap YouTube attribution links
	if strings.HasPrefix(u.Path, "/attribution_link") {
		if inner := u.Query().Get("u"); inner != "" {
			return extractTakeoutVideoIDDepth("https://www.youtube.com"+inner, depth+1)
		}
	}
	if v := strings.TrimSpace(u.Query().Get("v")); len(v) >= 6 && len(v) <= 20 {
		return v
	}
	parts := strings.Split(strings.Trim(u.Path, "/"), "/")
	if strings.Contains(host, "youtu.be") && len(parts) >= 1 && len(parts[0]) >= 6 && len(parts[0]) <= 20 {
		return parts[0]
	}
	if len(parts) >= 2 && (parts[0] == "shorts" || parts[0] == "live" || parts[0] == "embed" || parts[0] == "v") && len(parts[1]) >= 6 && len(parts[1]) <= 20 {
		return parts[1]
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
