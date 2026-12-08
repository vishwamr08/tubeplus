package innertube

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/vishwamr08/tubeplus/backend/internal/cache"
)

func TestInnerTubeClientSearchChannelPlaylistRelated(t *testing.T) {
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/search":
			var req SearchRequest
			_ = json.NewDecoder(r.Body).Decode(&req)
			tok := "it:page2"
			title := "Result Page 1"
			if req.ContinuationToken == "it:page2" {
				tok = ""
				title = "Result Page 2"
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"videos": []map[string]any{
					{"id": "yt_dQw4w9WgXcQ", "sourceId": "dQw4w9WgXcQ", "title": title, "durationSeconds": 214},
				},
				"channels":      []any{},
				"playlists":     []any{},
				"nextPageToken": tok,
			})
		case "/channel":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"channel": map[string]any{"id": "yt_UC123", "name": "Test Channel"},
				"videos": []map[string]any{
					{"id": "yt_jNQXAC9IVRw", "sourceId": "jNQXAC9IVRw", "title": "Me at the zoo", "durationSeconds": 19},
				},
				"nextPageToken": "it:ch2",
			})
		case "/playlist":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"playlist": map[string]any{
					"id":        "ytpl_PL123",
					"title":     "Full Course",
					"itemCount": 1,
					"items":     []map[string]any{{"id": "yt_M7lc1UVf-VE", "sourceId": "M7lc1UVf-VE", "title": "Intro"}},
				},
				"videos":        []map[string]any{{"id": "yt_M7lc1UVf-VE", "sourceId": "M7lc1UVf-VE", "title": "Intro"}},
				"nextPageToken": "it:pl2",
			})
		case "/related":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"videos":        []map[string]any{{"id": "yt_aqz-KE-bpKQ", "sourceId": "aqz-KE-bpKQ", "title": "Related Video"}},
				"nextPageToken": "it:rel2",
			})
		case "/suggestions":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"items": []string{"golang tutorial", "golang concurrency"},
			})
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer ts.Close()

	c := NewClientWithBaseURL(ts.URL, cache.New(time.Minute), nil)
	defer c.Close()

	s1, err := c.Search(context.Background(), SearchRequest{Query: "golang", Type: "video"})
	if err != nil || len(s1.Videos) != 1 || s1.NextPageToken != "it:page2" {
		t.Fatalf("unexpected page 1 search: res=%+v err=%v", s1, err)
	}
	s2, err := c.Search(context.Background(), SearchRequest{ContinuationToken: "it:page2"})
	if err != nil || len(s2.Videos) != 1 || s2.Videos[0].Title != "Result Page 2" || s2.NextPageToken != "" {
		t.Fatalf("unexpected page 2 search: res=%+v err=%v", s2, err)
	}

	ch, err := c.GetChannel(context.Background(), "yt_UC123", "videos", "")
	if err != nil || ch.Channel == nil || ch.NextPageToken != "it:ch2" || len(ch.Channel.Videos) != 1 {
		t.Fatalf("unexpected channel response: %+v err=%v", ch, err)
	}

	pl, err := c.GetPlaylist(context.Background(), "ytpl_PL123", "")
	if err != nil || pl.Playlist == nil || pl.Playlist.NextPageToken != "it:pl2" || len(pl.Playlist.Items) != 1 {
		t.Fatalf("unexpected playlist response: %+v err=%v", pl, err)
	}

	rel, err := c.GetRelated(context.Background(), "yt_dQw4w9WgXcQ", "")
	if err != nil || rel.NextPageToken != "it:rel2" || len(rel.Videos) != 1 {
		t.Fatalf("unexpected related response: %+v err=%v", rel, err)
	}

	sug, err := c.Suggestions(context.Background(), "golang")
	if err != nil || len(sug) != 2 {
		t.Fatalf("unexpected suggestions response: %+v err=%v", sug, err)
	}
}
