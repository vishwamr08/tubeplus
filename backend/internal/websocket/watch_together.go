package websocket

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"log/slog"
	"math/big"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/gorilla/websocket"
	"github.com/vishwamr08/tubeplus/backend/internal/database"
	"github.com/vishwamr08/tubeplus/backend/internal/middleware"
	"github.com/vishwamr08/tubeplus/backend/internal/models"
)

const roomAlphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"

type Hub struct {
	mu       sync.RWMutex
	rooms    map[string]*Room
	store    database.Store
	logger   *slog.Logger
	upgrader websocket.Upgrader
}

type Room struct {
	mu      sync.RWMutex
	state   models.WatchSyncState
	clients map[*Client]struct{}
}

type Client struct {
	conn        *websocket.Conn
	send        chan []byte
	userID      string
	displayName string
	avatarUrl   string
}

func NewHub(store database.Store, logger *slog.Logger, allowedOrigins []string) *Hub {
	originSet := make(map[string]struct{})
	for _, o := range allowedOrigins {
		originSet[strings.TrimRight(o, "/")] = struct{}{}
	}
	return &Hub{
		rooms:  make(map[string]*Room),
		store:  store,
		logger: logger,
		upgrader: websocket.Upgrader{
			ReadBufferSize:  1024,
			WriteBufferSize: 1024,
			CheckOrigin: func(r *http.Request) bool {
				origin := strings.TrimRight(r.Header.Get("Origin"), "/")
				if origin == "" || len(originSet) == 0 {
					return true
				}
				if _, ok := originSet["*"]; ok {
					return true
				}
				_, ok := originSet[origin]
				return ok
			},
		},
	}
}

func GenerateRoomCode() string {
	b := make([]byte, 6)
	for i := range b {
		n, _ := rand.Int(rand.Reader, big.NewInt(int64(len(roomAlphabet))))
		b[i] = roomAlphabet[n.Int64()]
	}
	return string(b)
}

func (h *Hub) CreateRoom(ctx context.Context, hostUserID, videoID string, sourceType models.SourceType, sourceID, videoTitle string) models.WatchSyncState {
	code := GenerateRoomCode()
	state := models.WatchSyncState{
		RoomCode:     code,
		HostUserID:   hostUserID,
		VideoID:      videoID,
		SourceType:   sourceType,
		SourceID:     sourceID,
		VideoTitle:   videoTitle,
		PositionMs:   0,
		AnchorMs:     time.Now().UnixMilli(),
		IsPlaying:    false,
		PlaybackRate: 1.0,
		Participants: []models.WatchRoomParticipant{},
	}

	h.mu.Lock()
	h.rooms[code] = &Room{
		state:   state,
		clients: make(map[*Client]struct{}),
	}
	h.mu.Unlock()

	_ = h.store.SaveWatchSession(ctx, state)
	return state
}

func (h *Hub) GetRoomState(code string) (models.WatchSyncState, bool) {
	code = strings.ToUpper(strings.TrimSpace(code))
	h.mu.RLock()
	room, ok := h.rooms[code]
	h.mu.RUnlock()
	if !ok {
		if st, err := h.store.GetWatchSession(context.Background(), code); err == nil {
			h.mu.Lock()
			room = &Room{state: *st, clients: make(map[*Client]struct{})}
			h.rooms[code] = room
			h.mu.Unlock()
			return *st, true
		}
		return models.WatchSyncState{}, false
	}
	room.mu.RLock()
	defer room.mu.RUnlock()
	return room.snapshotLocked(), true
}

func (h *Hub) ServeWS(w http.ResponseWriter, r *http.Request) {
	roomCode := strings.ToUpper(strings.TrimSpace(r.URL.Query().Get("room")))
	if len(roomCode) != 6 {
		http.Error(w, "invalid room code", http.StatusBadRequest)
		return
	}

	if _, ok := h.GetRoomState(roomCode); !ok {
		http.Error(w, "room not found", http.StatusNotFound)
		return
	}

	conn, err := h.upgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}

	userID := "guest_" + GenerateRoomCode()
	displayName := "Guest"
	avatarURL := ""
	if claims, ok := middleware.ClaimsFromContext(r.Context()); ok {
		userID = claims.UserID
		displayName = claims.Username
		if u, err := h.store.GetUserByID(r.Context(), userID); err == nil {
			displayName = u.DisplayName
			avatarURL = u.AvatarURL
		}
	}

	client := &Client{
		conn:        conn,
		send:        make(chan []byte, 32),
		userID:      userID,
		displayName: displayName,
		avatarUrl:   avatarURL,
	}

	h.mu.RLock()
	room := h.rooms[roomCode]
	h.mu.RUnlock()
	if room == nil {
		_ = conn.Close()
		return
	}

	room.mu.Lock()
	room.clients[client] = struct{}{}
	stateSnap := room.snapshotLocked()
	room.mu.Unlock()

	h.broadcastState(room, stateSnap)

	go h.writePump(client)
	h.readPump(room, client)
}

func (h *Hub) readPump(room *Room, client *Client) {
	defer func() {
		room.mu.Lock()
		delete(room.clients, client)
		remaining := len(room.clients)
		roomCode := room.state.RoomCode
		snap := room.snapshotLocked()
		room.mu.Unlock()
		close(client.send)
		_ = client.conn.Close()
		h.broadcastState(room, snap)

		if remaining == 0 {
			time.AfterFunc(60*time.Second, func() {
				room.mu.RLock()
				empty := len(room.clients) == 0
				room.mu.RUnlock()
				if empty {
					h.mu.Lock()
					if cur, ok := h.rooms[roomCode]; ok && cur == room {
						delete(h.rooms, roomCode)
					}
					h.mu.Unlock()
				}
			})
		}
	}()

	client.conn.SetReadLimit(16 * 1024)
	_ = client.conn.SetReadDeadline(time.Now().Add(60 * time.Second))
	client.conn.SetPongHandler(func(string) error {
		return client.conn.SetReadDeadline(time.Now().Add(60 * time.Second))
	})

	for {
		_, msgBytes, err := client.conn.ReadMessage()
		if err != nil {
			return
		}
		_ = client.conn.SetReadDeadline(time.Now().Add(60 * time.Second))

		var incoming struct {
			Type         string  `json:"type"`
			ClientMs     int64   `json:"clientMs"`
			Action       string  `json:"action"`
			PositionMs   int64   `json:"positionMs"`
			IsPlaying    bool    `json:"isPlaying"`
			PlaybackRate float64 `json:"playbackRate"`
		}
		if json.Unmarshal(msgBytes, &incoming) != nil {
			continue
		}

		switch incoming.Type {
		case "ping":
			pong, _ := json.Marshal(map[string]any{
				"type":     "pong",
				"clientMs": incoming.ClientMs,
				"serverMs": time.Now().UnixMilli(),
			})
			select {
			case client.send <- pong:
			default:
			}

		case "control":
			room.mu.Lock()
			if room.state.HostUserID != client.userID {
				room.mu.Unlock()
				errMsg, _ := json.Marshal(map[string]any{
					"type":  "error",
					"error": "only the room host can control playback",
				})
				select {
				case client.send <- errMsg:
				default:
				}
				continue
			}

			nowMs := time.Now().UnixMilli()
			if incoming.PositionMs >= 0 {
				room.state.PositionMs = incoming.PositionMs
			}
			room.state.AnchorMs = nowMs
			switch incoming.Action {
			case "play":
				room.state.IsPlaying = true
			case "pause":
				room.state.IsPlaying = false
			case "seek":
				room.state.IsPlaying = incoming.IsPlaying
			}
			if incoming.PlaybackRate > 0 {
				room.state.PlaybackRate = incoming.PlaybackRate
			}
			snap := room.snapshotLocked()
			room.mu.Unlock()

			_ = h.store.SaveWatchSession(context.Background(), snap)
			h.broadcastState(room, snap)
		}
	}
}

func (h *Hub) writePump(client *Client) {
	ticker := time.NewTicker(25 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case msg, ok := <-client.send:
			if !ok {
				_ = client.conn.WriteMessage(websocket.CloseMessage, []byte{})
				return
			}
			_ = client.conn.SetWriteDeadline(time.Now().Add(10 * time.Second))
			if err := client.conn.WriteMessage(websocket.TextMessage, msg); err != nil {
				return
			}
		case <-ticker.C:
			_ = client.conn.SetWriteDeadline(time.Now().Add(10 * time.Second))
			if err := client.conn.WriteMessage(websocket.PingMessage, nil); err != nil {
				return
			}
		}
	}
}

func (h *Hub) broadcastState(room *Room, snap models.WatchSyncState) {
	payload, _ := json.Marshal(map[string]any{
		"type":  "state",
		"state": snap,
	})
	room.mu.RLock()
	defer room.mu.RUnlock()
	for c := range room.clients {
		select {
		case c.send <- payload:
		default:
		}
	}
}

func (r *Room) snapshotLocked() models.WatchSyncState {
	snap := r.state
	participants := make([]models.WatchRoomParticipant, 0, len(r.clients))
	seen := make(map[string]bool)
	for c := range r.clients {
		if seen[c.userID] {
			continue
		}
		seen[c.userID] = true
		participants = append(participants, models.WatchRoomParticipant{
			UserID:      c.userID,
			DisplayName: c.displayName,
			AvatarURL:   c.avatarUrl,
			IsHost:      c.userID == r.state.HostUserID,
		})
	}
	snap.Participants = participants
	return snap
}
