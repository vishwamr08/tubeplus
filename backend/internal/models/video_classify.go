package models

import (
	"regexp"
	"strings"
)

var shortHashtagRe = regexp.MustCompile(`(?i)#shorts?\b`)

// HasShortsMetadata returns true when a video has explicit Shorts URL, category, tag, or hashtag signals.
// It deliberately does NOT classify every short-duration video as a Short on duration alone.
func HasShortsMetadata(v Video) bool {
	if v.IsLive {
		return false
	}
	if strings.EqualFold(strings.TrimSpace(v.Category), "Shorts") {
		return true
	}
	if v.SourceURL != "" && strings.Contains(strings.ToLower(v.SourceURL), "/shorts/") {
		return true
	}
	for _, t := range v.Tags {
		clean := strings.TrimPrefix(strings.ToLower(strings.TrimSpace(t)), "#")
		if clean == "shorts" || clean == "short" || clean == "youtubeshorts" {
			return true
		}
	}
	if shortHashtagRe.MatchString(v.Title) || shortHashtagRe.MatchString(v.Description) {
		return true
	}
	return false
}

// IsShortVideo determines reliably whether a video belongs in the dedicated Shorts pipeline.
// Live streams are never Shorts. Short-duration normal videos (trailers, teasers, clips) without
// explicit Shorts source/content-type/URL/hashtag signals are kept as normal videos.
func IsShortVideo(v Video) bool {
	if v.IsLive {
		return false
	}
	if v.IsShort {
		return true
	}
	if strings.EqualFold(strings.TrimSpace(v.Category), "Shorts") {
		return true
	}
	if v.SourceURL != "" && strings.Contains(strings.ToLower(v.SourceURL), "/shorts/") {
		return true
	}
	if HasShortsMetadata(v) && (v.DurationSeconds == 0 || v.DurationSeconds <= 180) {
		return true
	}
	return false
}

// IsValidPlayableVideo ensures a recommendation candidate has valid playable metadata and a usable thumbnail.
func IsValidPlayableVideo(v Video) bool {
	if strings.TrimSpace(v.ID) == "" {
		return false
	}
	title := strings.TrimSpace(v.Title)
	if title == "" || strings.EqualFold(title, "Deleted video") || strings.EqualFold(title, "Private video") {
		return false
	}
	switch strings.ToLower(strings.TrimSpace(v.AvailabilityStatus)) {
	case "private", "deleted", "unavailable", "blocked":
		return false
	}
	thumb := strings.TrimSpace(v.ThumbnailURL)
	if thumb == "" {
		return false
	}
	if !strings.HasPrefix(thumb, "http://") && !strings.HasPrefix(thumb, "https://") && !strings.HasPrefix(thumb, "/") {
		return false
	}
	return true
}

// FilterNonShorts returns only valid normal (non-Short) videos preserving order.
func FilterNonShorts(items []Video) []Video {
	if len(items) == 0 {
		return []Video{}
	}
	out := make([]Video, 0, len(items))
	for _, v := range items {
		if IsShortVideo(v) {
			continue
		}
		out = append(out, v)
	}
	return out
}

// FilterShortsOnly returns only valid Shorts videos preserving order and ensuring IsShort=true.
func FilterShortsOnly(items []Video) []Video {
	if len(items) == 0 {
		return []Video{}
	}
	out := make([]Video, 0, len(items))
	for _, v := range items {
		if !IsShortVideo(v) {
			continue
		}
		v.IsShort = true
		out = append(out, v)
	}
	return out
}
