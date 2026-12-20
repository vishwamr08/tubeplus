package state

import (
	"archive/zip"
	"bufio"
	"bytes"
	"encoding/json"
	"errors"
	"html"
	"io"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"

	"github.com/vishwamr08/tubeplus/backend/internal/models"
)

const maxImportedHistoryEntries = 250000

var (
	takeoutLinkRe = regexp.MustCompile(`(?is)<a[^>]*href="([^"]+)"[^>]*>(.*?)</a>`)
	takeoutTagRe  = regexp.MustCompile(`(?s)<[^>]+>`)
)

type rawTakeoutJSONEntry struct {
	// Official Google Takeout array fields
	Header    string `json:"header"`
	Title     string `json:"title"`
	TitleURL  string `json:"titleUrl"`
	Time      string `json:"time"`
	Subtitles []struct {
		Name string `json:"name"`
		URL  string `json:"url"`
	} `json:"subtitles"`
	// TubePlus pre-converted Takeout JSON object fields ({"items":[{videoId,title,channel,watchedAt,url}]})
	VideoID     string `json:"videoId"`
	Channel     string `json:"channel"`
	ChannelName string `json:"channelName"`
	ChannelURL  string `json:"channelUrl"`
	ChannelID   string `json:"channelId"`
	WatchedAt   string `json:"watchedAt"`
	URL         string `json:"url"`
	VideoURL    string `json:"videoUrl"`
}

// ParseGoogleTakeoutHistory parses official Google Takeout YouTube watch-history JSON, HTML, or ZIP bytes.
func ParseGoogleTakeoutHistory(raw []byte, filename string) ([]models.ImportedWatchHistoryEntry, error) {
	entries, _, err := ParseGoogleTakeoutStream(bytes.NewReader(raw), int64(len(raw)), filename)
	return entries, err
}

// ParseGoogleTakeoutFile parses a disk-staged Google Takeout JSON, HTML, or ZIP export and returns
// the deduplicated newest-first entries alongside the total number of raw entries parsed.
func ParseGoogleTakeoutFile(filePath, filename string) ([]models.ImportedWatchHistoryEntry, int, error) {
	f, err := os.Open(filePath)
	if err != nil {
		return nil, 0, err
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		return nil, 0, err
	}
	return ParseGoogleTakeoutStream(f, st.Size(), filename)
}

// ParseGoogleTakeoutStream streams JSON, HTML, or ZIP Google Takeout history exports cleanly without
// buffering multi-hundred-megabyte HTML files in heap memory.
func ParseGoogleTakeoutStream(rs io.ReadSeeker, size int64, filename string) ([]models.ImportedWatchHistoryEntry, int, error) {
	if size == 0 {
		return nil, 0, errors.New("takeout file is empty")
	}
	var head [64]byte
	n, _ := rs.Read(head[:])
	if _, err := rs.Seek(0, io.SeekStart); err != nil {
		return nil, 0, err
	}
	lowerName := strings.ToLower(strings.TrimSpace(filename))
	isZip := strings.HasSuffix(lowerName, ".zip") || (n >= 4 && head[0] == 'P' && head[1] == 'K' && head[2] == 0x03 && head[3] == 0x04)
	if isZip {
		return parseTakeoutZIP(rs, size)
	}

	trimmedHead := bytes.TrimSpace(head[:n])
	now := time.Now().UTC()
	var entries []models.ImportedWatchHistoryEntry
	var parseErr error

	if (len(trimmedHead) > 0 && (trimmedHead[0] == '[' || trimmedHead[0] == '{')) || strings.HasSuffix(lowerName, ".json") {
		entries, parseErr = parseTakeoutJSONStream(rs, now)
	} else {
		entries, parseErr = parseTakeoutHTMLStream(rs, now)
	}
	if parseErr != nil {
		return nil, 0, parseErr
	}
	if len(entries) == 0 {
		return nil, 0, errors.New("no YouTube watch history entries found in file")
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
		if _, exists := seen[e.VideoID]; exists {
			continue
		}
		seen[e.VideoID] = struct{}{}
		deduped = append(deduped, e)
		if len(deduped) >= maxImportedHistoryEntries {
			break
		}
	}
	if len(deduped) == 0 {
		return nil, 0, errors.New("no valid YouTube video URLs found in takeout export")
	}
	return deduped, totalParsed, nil
}

func parseTakeoutZIP(rs io.ReadSeeker, size int64) ([]models.ImportedWatchHistoryEntry, int, error) {
	ra, ok := rs.(io.ReaderAt)
	if !ok {
		return nil, 0, errors.New("zip stream does not support random reads")
	}
	zr, err := zip.NewReader(ra, size)
	if err != nil {
		return nil, 0, errors.New("invalid zip archive")
	}
	scoreEntry := func(name string) int {
		l := strings.ToLower(filepath.ToSlash(name))
		if strings.HasSuffix(l, "/tubeplus-watch-history.json") || l == "tubeplus-watch-history.json" {
			return 100
		}
		if strings.HasSuffix(l, "/watch-history.json") || l == "watch-history.json" {
			return 95
		}
		if strings.HasSuffix(l, "/watch-history.html") || l == "watch-history.html" {
			return 90
		}
		if strings.Contains(l, "watch-history") && (strings.HasSuffix(l, ".json") || strings.HasSuffix(l, ".html") || strings.HasSuffix(l, ".htm")) {
			return 75
		}
		return 0
	}
	var best *zip.File
	bestScore := 0
	for _, f := range zr.File {
		if f.FileInfo().IsDir() {
			continue
		}
		if sc := scoreEntry(f.Name); sc > bestScore {
			bestScore = sc
			best = f
		}
	}
	if best == nil {
		return nil, 0, errors.New("zip archive does not contain watch-history.json, tubeplus-watch-history.json, or watch-history.html")
	}
	rc, err := best.Open()
	if err != nil {
		return nil, 0, err
	}
	defer rc.Close()

	// Stream into a temporary file when reading HTML/JSON via ReadSeeker safely
	tmp, err := os.CreateTemp("", "tubeplus-zip-entry-*")
	if err != nil {
		return nil, 0, err
	}
	tmpPath := tmp.Name()
	defer func() {
		_ = tmp.Close()
		_ = os.Remove(tmpPath)
	}()
	written, err := io.Copy(tmp, rc)
	if err != nil {
		return nil, 0, err
	}
	if _, err := tmp.Seek(0, io.SeekStart); err != nil {
		return nil, 0, err
	}
	return ParseGoogleTakeoutStream(tmp, written, best.Name)
}

func convertRawTakeoutRow(row rawTakeoutJSONEntry, importedAt time.Time) (models.ImportedWatchHistoryEntry, bool) {
	if row.Header != "" && !strings.Contains(strings.ToLower(row.Header), "youtube") {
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
	if len(row.Subtitles) > 0 {
		if chName == "" {
			chName = strings.TrimSpace(row.Subtitles[0].Name)
		}
		if chURL == "" {
			chURL = strings.TrimSpace(row.Subtitles[0].URL)
		}
	}
	if chID == "" && chURL != "" {
		chID = extractTakeoutChannelID(chURL)
	}
	rawTime := strings.TrimSpace(row.Time)
	if rawTime == "" {
		rawTime = strings.TrimSpace(row.WatchedAt)
	}
	watchedAt := parseTakeoutTime(rawTime, importedAt)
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

func parseTakeoutJSONStream(r io.Reader, importedAt time.Time) ([]models.ImportedWatchHistoryEntry, error) {
	dec := json.NewDecoder(bufio.NewReaderSize(r, 64*1024))
	tok, err := dec.Token()
	if err != nil {
		return nil, errors.New("invalid Google Takeout JSON format")
	}
	delim, ok := tok.(json.Delim)
	if !ok {
		return nil, errors.New("invalid Google Takeout JSON format; expected array or {items: [...]}")
	}

	out := make([]models.ImportedWatchHistoryEntry, 0, 1024)
	decodeArrayElements := func() error {
		for dec.More() {
			var row rawTakeoutJSONEntry
			if err := dec.Decode(&row); err != nil {
				return errors.New("invalid entry in Google Takeout JSON")
			}
			if entry, keep := convertRawTakeoutRow(row, importedAt); keep {
				out = append(out, entry)
			}
		}
		// consume closing ']'
		_, _ = dec.Token()
		return nil
	}

	if delim == '[' {
		if err := decodeArrayElements(); err != nil {
			return nil, err
		}
		return out, nil
	}

	if delim == '{' {
		for dec.More() {
			keyTok, err := dec.Token()
			if err != nil {
				return nil, errors.New("invalid Google Takeout JSON object")
			}
			key, _ := keyTok.(string)
			if key == "items" {
				arrTok, err := dec.Token()
				if err != nil {
					return nil, errors.New("invalid 'items' array in watch history JSON")
				}
				if d, ok := arrTok.(json.Delim); !ok || d != '[' {
					return nil, errors.New("expected array for 'items' field in watch history JSON")
				}
				if err := decodeArrayElements(); err != nil {
					return nil, err
				}
			} else {
				var skip json.RawMessage
				if err := dec.Decode(&skip); err != nil {
					return nil, errors.New("invalid field in watch history JSON")
				}
			}
		}
		return out, nil
	}

	return nil, errors.New("invalid Google Takeout JSON format; expected array or {items: [...]}")
}

func parseTakeoutHTMLStream(r io.Reader, importedAt time.Time) ([]models.ImportedWatchHistoryEntry, error) {
	reader := bufio.NewReaderSize(r, 256*1024)
	const marker = `<div class="content-cell`
	out := make([]models.ImportedWatchHistoryEntry, 0, 1024)
	var carry string

	processChunk := func(block string) {
		endIdx := strings.Index(block, "</div>")
		if endIdx < 0 {
			return
		}
		body := block[:endIdx]
		links := takeoutLinkRe.FindAllStringSubmatch(body, -1)
		if len(links) == 0 {
			return
		}
		videoURL := html.UnescapeString(strings.TrimSpace(links[0][1]))
		rawID := extractTakeoutVideoID(videoURL)
		if rawID == "" {
			return
		}
		title := cleanTakeoutTitle(html.UnescapeString(takeoutTagRe.ReplaceAllString(links[0][2], "")))
		if title == "" {
			return
		}
		var chName, chURL, chID string
		if len(links) > 1 {
			chURL = html.UnescapeString(strings.TrimSpace(links[1][1]))
			chName = strings.TrimSpace(html.UnescapeString(takeoutTagRe.ReplaceAllString(links[1][2], "")))
			chID = extractTakeoutChannelID(chURL)
		}
		plainText := html.UnescapeString(takeoutTagRe.ReplaceAllString(strings.ReplaceAll(strings.ReplaceAll(body, "<br>", "\n"), "<br/>", "\n"), " "))
		watchedAt := importedAt
		for _, line := range strings.Split(plainText, "\n") {
			if parsed := parseTakeoutHTMLTime(strings.TrimSpace(line)); !parsed.IsZero() {
				watchedAt = parsed
				break
			}
		}
		out = append(out, models.ImportedWatchHistoryEntry{
			ID:          "takeout_" + rawID,
			VideoID:     "yt_" + rawID,
			SourceID:    rawID,
			Title:       title,
			VideoURL:    videoURL,
			ChannelName: chName,
			ChannelURL:  chURL,
			ChannelID:   chID,
			WatchedAt:   watchedAt,
			ImportedAt:  importedAt,
			Source:      "google_takeout",
		})
	}

	buf := make([]byte, 128*1024)
	for {
		n, err := reader.Read(buf)
		if n > 0 {
			carry += string(buf[:n])
			for {
				idx := strings.Index(carry, marker)
				if idx < 0 {
					// Keep only a short tail so marker split across read boundaries isn't missed
					if len(carry) > len(marker) {
						carry = carry[len(carry)-len(marker):]
					}
					break
				}
				afterStart := carry[idx:]
				endDiv := strings.Index(afterStart, "</div>")
				if endDiv < 0 {
					carry = afterStart
					break
				}
				gtIdx := strings.IndexByte(afterStart[:endDiv], '>')
				if gtIdx >= 0 && gtIdx+1 < endDiv {
					processChunk(afterStart[gtIdx+1 : endDiv+6])
				}
				carry = afterStart[endDiv+6:]
			}
		}
		if err != nil {
			break
		}
	}
	return out, nil
}

func minInt(a, b int) int {
	if a < b {
		return a
	}
	return b
}

func cleanTakeoutTitle(raw string) string {
	t := strings.TrimSpace(raw)
	t = strings.TrimPrefix(t, "Watched ")
	t = strings.TrimPrefix(t, "Watched a video that has been removed")
	return strings.TrimSpace(t)
}

func parseTakeoutTime(raw string, fallback time.Time) time.Time {
	s := strings.TrimSpace(raw)
	if s == "" {
		return fallback
	}
	for _, layout := range []string{time.RFC3339Nano, time.RFC3339, "2006-01-02T15:04:05Z07:00"} {
		if t, err := time.Parse(layout, s); err == nil {
			return t.UTC()
		}
	}
	return fallback
}

func parseTakeoutHTMLTime(s string) time.Time {
	if s == "" {
		return time.Time{}
	}
	cleaned := strings.ReplaceAll(s, "\u202f", " ")
	for _, layout := range []string{
		"Jan 2, 2006, 3:04:05 PM -0700",
		"Jan 2, 2006, 3:04:05 PM -07:00",
		"Jan 2, 2006, 3:04:05 PM UTC-07:00",
		"Jan 2, 2006, 3:04 PM -07:00",
		"2 Jan 2006, 15:04:05 -07:00",
	} {
		if t, err := time.Parse(layout, cleaned); err == nil {
			return t.UTC()
		}
	}
	// Handle explicit IST timezone from Indian Google Takeout exports (+05:30)
	if strings.HasSuffix(cleaned, " IST") {
		base := strings.TrimSpace(strings.TrimSuffix(cleaned, " IST"))
		if t, err := parseLocalizedTakeoutDate(base, "+05:30"); err == nil {
			return t.UTC()
		}
	}
	// Google Takeout HTML often renders localized timezones like "GMT+05:30", "GMT+5:30", or "UTC+5:30"
	for _, marker := range []string{"GMT", "UTC"} {
		if idx := strings.Index(cleaned, marker); idx > 0 {
			base := strings.TrimSpace(cleaned[:idx])
			tz := strings.TrimPrefix(strings.TrimSpace(cleaned[idx:]), marker)
			if t, err := parseLocalizedTakeoutDate(base, tz); err == nil {
				return t.UTC()
			}
		}
	}
	for _, layout := range []string{
		"Jan 2, 2006, 3:04:05 PM MST",
		"2 Jan 2006, 15:04:05 MST",
		"Jan 2, 2006, 3:04 PM MST",
	} {
		if t, err := time.Parse(layout, cleaned); err == nil {
			return t.UTC()
		}
	}
	return time.Time{}
}

func normalizeTakeoutTZOffset(offset string) string {
	tz := strings.TrimSpace(offset)
	if tz == "" || tz == "Z" {
		return "+00:00"
	}
	// Pad single-digit hour offsets like "+5:30" -> "+05:30"
	if (strings.HasPrefix(tz, "+") || strings.HasPrefix(tz, "-")) && len(tz) == 5 && tz[2] == ':' {
		return tz[:1] + "0" + tz[1:]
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
	} {
		if t, err := time.Parse(layout, base+" "+norm); err == nil {
			return t, nil
		}
	}
	return time.Time{}, errors.New("unmatched")
}

func extractTakeoutVideoID(rawURL string) string {
	u, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil {
		return ""
	}
	host := strings.ToLower(u.Host)
	if !strings.Contains(host, "youtube.com") && !strings.Contains(host, "youtu.be") {
		return ""
	}
	if v := strings.TrimSpace(u.Query().Get("v")); len(v) >= 6 && len(v) <= 20 {
		return v
	}
	parts := strings.Split(strings.Trim(u.Path, "/"), "/")
	if strings.Contains(host, "youtu.be") && len(parts) >= 1 && len(parts[0]) >= 6 {
		return parts[0]
	}
	if len(parts) >= 2 && (parts[0] == "shorts" || parts[0] == "live" || parts[0] == "embed") && len(parts[1]) >= 6 {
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
