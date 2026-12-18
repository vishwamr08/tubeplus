package state

import (
	"bytes"
	"encoding/json"
	"errors"
	"html"
	"net/url"
	"regexp"
	"sort"
	"strings"
	"time"

	"github.com/vishwamr08/tubeplus/backend/internal/models"
)

const maxImportedHistoryEntries = 5000

var (
	takeoutBlockRe = regexp.MustCompile(`(?is)<div[^>]*class="[^"]*content-cell[^"]*"[^>]*>(.*?)</div>`)
	takeoutLinkRe  = regexp.MustCompile(`(?is)<a[^>]*href="([^"]+)"[^>]*>(.*?)</a>`)
	takeoutTagRe   = regexp.MustCompile(`(?s)<[^>]+>`)
)

type rawTakeoutJSONEntry struct {
	Header    string `json:"header"`
	Title     string `json:"title"`
	TitleURL  string `json:"titleUrl"`
	Time      string `json:"time"`
	Subtitles []struct {
		Name string `json:"name"`
		URL  string `json:"url"`
	} `json:"subtitles"`
}

// ParseGoogleTakeoutHistory parses official Google Takeout YouTube watch-history JSON or HTML exports.
func ParseGoogleTakeoutHistory(raw []byte, filename string) ([]models.ImportedWatchHistoryEntry, error) {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 {
		return nil, errors.New("takeout file is empty")
	}
	now := time.Now().UTC()
	lowerName := strings.ToLower(strings.TrimSpace(filename))

	var entries []models.ImportedWatchHistoryEntry
	var parseErr error
	if trimmed[0] == '[' || strings.HasSuffix(lowerName, ".json") {
		entries, parseErr = parseTakeoutJSON(trimmed, now)
	} else {
		entries, parseErr = parseTakeoutHTML(string(trimmed), now)
	}
	if parseErr != nil {
		return nil, parseErr
	}
	if len(entries) == 0 {
		return nil, errors.New("no YouTube watch history entries found in file")
	}

	sort.SliceStable(entries, func(i, j int) bool {
		return entries[i].WatchedAt.After(entries[j].WatchedAt)
	})
	deduped := make([]models.ImportedWatchHistoryEntry, 0, len(entries))
	seen := make(map[string]bool, len(entries))
	for _, e := range entries {
		if e.VideoID == "" {
			continue
		}
		if seen[e.VideoID] {
			continue
		}
		seen[e.VideoID] = true
		deduped = append(deduped, e)
		if len(deduped) >= maxImportedHistoryEntries {
			break
		}
	}
	if len(deduped) == 0 {
		return nil, errors.New("no valid YouTube video URLs found in takeout export")
	}
	return deduped, nil
}

func parseTakeoutJSON(raw []byte, importedAt time.Time) ([]models.ImportedWatchHistoryEntry, error) {
	var rows []rawTakeoutJSONEntry
	if err := json.Unmarshal(raw, &rows); err != nil {
		return nil, errors.New("invalid Google Takeout JSON format; expected array from watch-history.json")
	}
	out := make([]models.ImportedWatchHistoryEntry, 0, len(rows))
	for _, row := range rows {
		if row.Header != "" && !strings.Contains(strings.ToLower(row.Header), "youtube") {
			continue
		}
		rawID := extractTakeoutVideoID(row.TitleURL)
		if rawID == "" {
			continue
		}
		title := cleanTakeoutTitle(row.Title)
		if title == "" {
			continue
		}
		chName := ""
		chURL := ""
		chID := ""
		if len(row.Subtitles) > 0 {
			chName = strings.TrimSpace(row.Subtitles[0].Name)
			chURL = strings.TrimSpace(row.Subtitles[0].URL)
			chID = extractTakeoutChannelID(chURL)
		}
		watchedAt := parseTakeoutTime(row.Time, importedAt)
		out = append(out, models.ImportedWatchHistoryEntry{
			ID:          "takeout_" + rawID,
			VideoID:     "yt_" + rawID,
			SourceID:    rawID,
			Title:       title,
			VideoURL:    strings.TrimSpace(row.TitleURL),
			ChannelName: chName,
			ChannelURL:  chURL,
			ChannelID:   chID,
			WatchedAt:   watchedAt,
			ImportedAt:  importedAt,
			Source:      "google_takeout",
		})
	}
	return out, nil
}

func parseTakeoutHTML(doc string, importedAt time.Time) ([]models.ImportedWatchHistoryEntry, error) {
	matches := takeoutBlockRe.FindAllStringSubmatch(doc, -1)
	out := make([]models.ImportedWatchHistoryEntry, 0, len(matches))
	for _, m := range matches {
		if len(m) < 2 {
			continue
		}
		block := m[1]
		links := takeoutLinkRe.FindAllStringSubmatch(block, -1)
		if len(links) == 0 {
			continue
		}
		videoURL := html.UnescapeString(strings.TrimSpace(links[0][1]))
		rawID := extractTakeoutVideoID(videoURL)
		if rawID == "" {
			continue
		}
		title := cleanTakeoutTitle(html.UnescapeString(takeoutTagRe.ReplaceAllString(links[0][2], "")))
		if title == "" {
			continue
		}
		var chName, chURL, chID string
		if len(links) > 1 {
			chURL = html.UnescapeString(strings.TrimSpace(links[1][1]))
			chName = strings.TrimSpace(html.UnescapeString(takeoutTagRe.ReplaceAllString(links[1][2], "")))
			chID = extractTakeoutChannelID(chURL)
		}
		plainText := html.UnescapeString(takeoutTagRe.ReplaceAllString(strings.ReplaceAll(block, "<br>", "\n"), " "))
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
	return out, nil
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
		"Jan 2, 2006, 3:04:05 PM MST",
		"Jan 2, 2006, 3:04:05 PM -0700",
		"2 Jan 2006, 15:04:05 MST",
		"Jan 2, 2006, 3:04 PM MST",
	} {
		if t, err := time.Parse(layout, cleaned); err == nil {
			return t.UTC()
		}
	}
	return time.Time{}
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
