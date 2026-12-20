import http from 'node:http';
import crypto from 'node:crypto';
import { Innertube, Log } from 'youtubei.js';

Log.setLevel(Log.Level.NONE);

const PORT = Number(process.env.INNERTUBE_PORT || 18765);
const HOST = '127.0.0.1';
const MAX_CONT_CACHE = 200;
const CONT_TTL_MS = 15 * 60 * 1000;

let ytClientPromise = null;
const continuations = new Map();

function logEvent(level, event, extra = {}) {
  console.log(
    JSON.stringify({
      ts: new Date().toISOString(),
      service: 'innertube-bridge',
      level,
      event,
      ...extra,
    })
  );
}

async function getYT() {
  if (!ytClientPromise) {
    ytClientPromise = Innertube.create({ retrieve_player: false }).catch((err) => {
      ytClientPromise = null;
      throw err;
    });
  }
  return ytClientPromise;
}

function pruneContinuations() {
  const now = Date.now();
  for (const [key, entry] of continuations.entries()) {
    if (now - entry.createdAt > CONT_TTL_MS) {
      continuations.delete(key);
    }
  }
  while (continuations.size > MAX_CONT_CACHE) {
    const oldestKey = continuations.keys().next().value;
    if (!oldestKey) break;
    continuations.delete(oldestKey);
  }
}

function saveContinuation(feedObj) {
  if (!feedObj || !feedObj.has_continuation) return '';
  pruneContinuations();
  const token = 'it:' + crypto.randomUUID();
  continuations.set(token, { feedObj, createdAt: Date.now() });
  return token;
}

function textOf(v) {
  if (!v) return '';
  if (typeof v === 'string') return v;
  if (typeof v.toString === 'function') {
    const s = v.toString();
    if (s && s !== '[object Object]') return s;
  }
  if (typeof v.text === 'string') return v.text;
  if (Array.isArray(v.runs)) return v.runs.map((r) => r.text || '').join('');
  return '';
}

function parseDurationText(txt) {
  if (!txt || typeof txt !== 'string') return 0;
  const clean = txt.trim();
  if (!/^\d{1,3}(:\d{2}){1,2}$/.test(clean)) return 0;
  const parts = clean.split(':').map(Number);
  if (parts.some(Number.isNaN)) return 0;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return 0;
}

function parseCompactViews(txt) {
  if (!txt || typeof txt !== 'string') return 0;
  const clean = txt.replace(/views?/gi, '').replace(/,/g, '').trim().toUpperCase();
  const m = clean.match(/^([\d.]+)\s*([KMB])?$/);
  if (!m) {
    const digits = clean.replace(/[^\d]/g, '');
    return digits ? Number(digits) || 0 : 0;
  }
  const num = parseFloat(m[1]);
  if (Number.isNaN(num)) return 0;
  const mul = m[2] === 'B' ? 1e9 : m[2] === 'M' ? 1e6 : m[2] === 'K' ? 1e3 : 1;
  return Math.round(num * mul);
}

function pickBestThumb(thumbs) {
  if (!Array.isArray(thumbs) || thumbs.length === 0) return '';
  const sorted = [...thumbs].sort((a, b) => (b.width || 0) - (a.width || 0));
  return sorted[0]?.url || '';
}

function normalizeVideoNode(node, fallbackChannel = null) {
  if (!node || typeof node !== 'object') return null;

  // Handle LockupView (used heavily in YouTube 2025/2026 Channel/Playlist/Next feeds)
  if (node.type === 'LockupView') {
    if (node.content_type && node.content_type !== 'VIDEO') return null;
    const vid = (node.content_id || '').trim();
    if (!/^[a-zA-Z0-9_-]{11}$/.test(vid)) return null;

    const title = textOf(node.metadata?.title);
    const rows = Array.isArray(node.metadata?.metadata?.metadata_rows)
      ? node.metadata.metadata.metadata_rows
      : [];
    const parts = [];
    for (const r of rows) {
      for (const p of r?.metadata_parts || []) {
        const t = textOf(p?.text).trim();
        if (t) parts.push(t);
      }
    }
    let channelName = fallbackChannel?.name || '';
    let viewsCount = 0;
    for (const p of parts) {
      if (/view/i.test(p) || /^\d[\d.,]*[KMB]?$/i.test(p)) {
        const parsed = parseCompactViews(p);
        if (parsed > 0 && viewsCount === 0) viewsCount = parsed;
      } else if (!/ago|streamed|live|watching/i.test(p) && !channelName) {
        channelName = p;
      }
    }

    let durationSeconds = 0;
    const overlays = node.content_image?.overlays || [];
    for (const ov of overlays) {
      for (const b of ov?.badges || []) {
        const d = parseDurationText(textOf(b?.text));
        if (d > 0) durationSeconds = d;
      }
    }
    const thumbs = node.content_image?.image || node.content_image?.primary_thumbnail?.image || [];
    const thumb = pickBestThumb(thumbs) || `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`;
    const hasShortSignal = /#shorts?\b/i.test(title || '');
    const isShort = Boolean(node.is_short) || (hasShortSignal && (durationSeconds === 0 || durationSeconds <= 180));

    return {
      id: `yt_${vid}`,
      sourceType: 'youtube',
      sourceId: vid,
      title: title || 'YouTube Video',
      description: '',
      category: 'Trending',
      thumbnailUrl: thumb,
      sourceUrl: `https://www.youtube.com/watch?v=${vid}`,
      embedUrl: `https://www.youtube.com/embed/${vid}`,
      durationSeconds,
      isShort,
      isPublic: true,
      channelId: fallbackChannel?.id || '',
      channelName: channelName || 'YouTube Creator',
      channelHandle: fallbackChannel?.handle || '',
      channelAvatar: fallbackChannel?.avatar || '',
      viewsCount,
      playbackMethod: 'youtube_iframe',
      availabilityStatus: 'available',
      tags: [],
    };
  }

  // Handle ShortsLockupView / ReelItem
  if (node.type === 'ShortsLockupView' || node.type === 'ReelItem') {
    const vid =
      node.on_tap_endpoint?.payload?.videoId ||
      node.endpoint?.payload?.videoId ||
      node.video_id ||
      node.id ||
      '';
    if (!/^[a-zA-Z0-9_-]{11}$/.test(vid)) return null;
    const title = textOf(node.overlay_metadata?.primary_text) || textOf(node.title) || textOf(node.accessibility_text);
    const viewsText = textOf(node.overlay_metadata?.secondary_text) || textOf(node.views);
    const thumb =
      pickBestThumb(node.thumbnail) ||
      pickBestThumb(node.thumbnails) ||
      `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`;
    return {
      id: `yt_${vid}`,
      sourceType: 'youtube',
      sourceId: vid,
      title: title || 'YouTube Short',
      description: '',
      category: 'Shorts',
      thumbnailUrl: thumb,
      sourceUrl: `https://www.youtube.com/shorts/${vid}`,
      embedUrl: `https://www.youtube.com/embed/${vid}`,
      durationSeconds: 60,
      isShort: true,
      isPublic: true,
      channelId: fallbackChannel?.id || '',
      channelName: fallbackChannel?.name || 'YouTube Creator',
      channelHandle: fallbackChannel?.handle || '',
      channelAvatar: fallbackChannel?.avatar || '',
      viewsCount: parseCompactViews(viewsText),
      playbackMethod: 'youtube_iframe',
      availabilityStatus: 'available',
      tags: ['shorts'],
    };
  }

  // Standard Video / CompactVideo / GridVideo / PlaylistVideo
  const vid = (node.video_id || node.id || '').trim();
  if (!/^[a-zA-Z0-9_-]{11}$/.test(vid)) return null;
  const title = textOf(node.title);
  if (!title) return null;

  const durationSeconds = Number(node.duration?.seconds) || parseDurationText(textOf(node.length_text)) || 0;
  const authorId = node.author?.id ? `yt_${String(node.author.id).replace(/^yt_/, '')}` : fallbackChannel?.id || '';
  const channelName = node.author?.name || fallbackChannel?.name || 'YouTube Creator';
  const channelAvatar = pickBestThumb(node.author?.thumbnails) || fallbackChannel?.avatar || '';
  const thumb = pickBestThumb(node.thumbnails) || `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`;
  const viewsCount = parseCompactViews(textOf(node.view_count) || textOf(node.short_view_count));
  const badges = Array.isArray(node.badges) ? node.badges.map((b) => textOf(b?.label || b?.text).toLowerCase()) : [];
  const isLive = Boolean(node.is_live) || badges.some((b) => b.includes('live')) || (durationSeconds === 0 && /live/i.test(textOf(node.duration?.text)));
  const hasShortTag = /#shorts?\b/i.test(title) || /#shorts?\b/i.test(textOf(node.description_snippet));
  const rawUrl = String(node.endpoint?.metadata?.webCommandMetadata?.url || node.url || '');
  const hasShortsUrl = /\/shorts\//i.test(rawUrl);
  const isShort = !isLive && (Boolean(node.is_short) || hasShortsUrl || (hasShortTag && (durationSeconds === 0 || durationSeconds <= 180)));

  return {
    id: `yt_${vid}`,
    sourceType: 'youtube',
    sourceId: vid,
    title,
    description: textOf(node.description_snippet),
    category: isLive ? 'Live streams' : isShort ? 'Shorts' : 'Trending',
    thumbnailUrl: thumb,
    sourceUrl: `https://www.youtube.com/watch?v=${vid}`,
    embedUrl: `https://www.youtube.com/embed/${vid}`,
    durationSeconds,
    isShort,
    isLive,
    isPublic: true,
    channelId: authorId,
    channelName,
    channelHandle: '',
    channelAvatar,
    viewsCount,
    playbackMethod: 'youtube_iframe',
    availabilityStatus: 'available',
    tags: [],
  };
}

function normalizeChannelNode(node) {
  if (!node || node.type !== 'Channel') return null;
  const cid = (node.id || '').trim();
  if (!cid) return null;
  const name = textOf(node.author?.name) || textOf(node.title);
  if (!name) return null;
  const avatar = pickBestThumb(node.author?.thumbnails) || pickBestThumb(node.thumbnails);
  return {
    id: `yt_${cid}`,
    youtubeChannelId: cid,
    name,
    handle: textOf(node.subscriber_count).startsWith('@') ? textOf(node.subscriber_count) : '',
    description: textOf(node.description_snippet),
    avatarUrl: avatar,
    subscribersCount: parseCompactViews(textOf(node.video_count) || textOf(node.subscriber_count)),
  };
}

function normalizePlaylistNode(node) {
  if (!node) return null;
  if (node.type === 'LockupView' && node.content_type === 'PLAYLIST') {
    const pid = (node.content_id || '').trim();
    if (!pid) return null;
    const title = textOf(node.metadata?.title);
    const rows = node.metadata?.metadata?.metadata_rows || [];
    let itemCount = 0;
    const overlays = node.content_image?.primary_thumbnail?.overlays || node.content_image?.overlays || [];
    for (const ov of overlays) {
      for (const b of ov?.badges || []) {
        const m = textOf(b?.text).match(/(\d+)/);
        if (m) itemCount = Number(m[1]) || 0;
      }
    }
    const thumb = pickBestThumb(node.content_image?.primary_thumbnail?.image || node.content_image?.image || []);
    return {
      id: `ytpl_${pid}`,
      title: title || 'YouTube Playlist',
      description: rows.flatMap((r) => (r.metadata_parts || []).map((p) => textOf(p.text))).filter(Boolean).join(' • '),
      thumbnailUrl: thumb,
      itemCount,
      isPublic: true,
      items: [],
    };
  }
  if (node.type === 'Playlist' && node.id) {
    return {
      id: `ytpl_${node.id}`,
      title: textOf(node.title) || 'YouTube Playlist',
      description: textOf(node.author?.name),
      thumbnailUrl: pickBestThumb(node.thumbnails),
      itemCount: Number(node.video_count) || 0,
      isPublic: true,
      items: [],
    };
  }
  return null;
}

function extractVideosFromList(list, fallbackChannel = null) {
  const out = [];
  const seen = new Set();
  const visit = (item) => {
    if (!item || typeof item !== 'object') return;
    if (item.type === 'RichItem' && item.content) {
      visit(item.content);
      return;
    }
    if (item.type === 'Shelf' || item.type === 'RichShelf' || item.type === 'Grid' || item.type === 'ReelShelf') {
      const nestedList = item.content?.items || item.items || item.contents || [];
      for (const child of nestedList) visit(child);
      return;
    }
    const v = normalizeVideoNode(item, fallbackChannel);
    if (v && !seen.has(v.id)) {
      seen.add(v.id);
      out.push(v);
    }
  };
  for (const item of list || []) {
    visit(item);
  }
  return out;
}

async function handleSearch(body) {
  const yt = await getYT();
  let page;
  if (body.continuationToken && continuations.has(body.continuationToken)) {
    const entry = continuations.get(body.continuationToken);
    continuations.delete(body.continuationToken);
    page = await entry.feedObj.getContinuation();
  } else {
    const query = String(body.query || '').trim();
    if (!query) throw new Error('query is required');
    const opts = {};
    if (body.type && ['video', 'channel', 'playlist', 'all'].includes(body.type)) {
      opts.type = body.type;
    } else {
      opts.type = 'video';
    }
    const sortMap = { relevance: 'relevance', date: 'upload_date', views: 'view_count', viewCount: 'view_count', rating: 'rating' };
    if (body.sort && sortMap[body.sort]) opts.sort_by = sortMap[body.sort];
    if (body.duration && ['short', 'medium', 'long'].includes(body.duration)) opts.duration = body.duration;
    const dateMap = { hour: 'hour', day: 'today', today: 'today', week: 'week', month: 'month', year: 'year' };
    if (body.uploadDate && dateMap[body.uploadDate]) opts.upload_date = dateMap[body.uploadDate];
    page = await yt.search(query, opts);
  }

  const rawItems = [...(page.videos || []), ...(page.results || [])];
  const videos = extractVideosFromList(rawItems);
  const channels = [];
  const seenCh = new Set();
  for (const c of [...(page.channels || []), ...(page.results || [])]) {
    const nc = normalizeChannelNode(c);
    if (nc && !seenCh.has(nc.id)) {
      seenCh.add(nc.id);
      channels.push(nc);
    }
  }
  const playlists = [];
  const seenPl = new Set();
  for (const p of [...(page.playlists || []), ...(page.results || [])]) {
    const np = normalizePlaylistNode(p);
    if (np && !seenPl.has(np.id)) {
      seenPl.add(np.id);
      playlists.push(np);
    }
  }

  return {
    videos,
    channels,
    playlists,
    nextPageToken: saveContinuation(page),
  };
}

function extractPlaylistsFromList(list) {
  const out = [];
  const seen = new Set();
  const visit = (item) => {
    if (!item || typeof item !== 'object') return;
    if (item.type === 'RichItem' && item.content) {
      visit(item.content);
      return;
    }
    if (item.type === 'Shelf' || item.type === 'RichShelf' || item.type === 'Grid') {
      const nested = item.content?.items || item.items || item.contents || [];
      for (const child of nested) visit(child);
      return;
    }
    const np = normalizePlaylistNode(item);
    if (np && !seen.has(np.id)) {
      seen.add(np.id);
      out.push(np);
    }
  };
  for (const item of list || []) {
    visit(item);
  }
  return out;
}

async function handleChannel(body) {
  const yt = await getYT();
  const rawId = String(body.channelId || '').trim().replace(/^yt_/, '');
  const tab = String(body.tab || 'videos').toLowerCase();

  let feed;
  let chInfo = null;
  let activeTab = tab;
  if (body.continuationToken && continuations.has(body.continuationToken)) {
    const entry = continuations.get(body.continuationToken);
    continuations.delete(body.continuationToken);
    feed = await entry.feedObj.getContinuation();
    chInfo = entry.channel || null;
    if (entry.tab) activeTab = entry.tab;
  } else {
    if (!rawId) throw new Error('channelId is required');
    const ch = await yt.getChannel(rawId);
    chInfo = {
      id: `yt_${rawId}`,
      youtubeChannelId: rawId,
      name: ch.metadata?.title || 'YouTube Channel',
      handle: ch.metadata?.vanity_channel_url ? '@' + ch.metadata.vanity_channel_url.split('/@').pop() : '',
      description: ch.metadata?.description || '',
      avatarUrl: pickBestThumb(ch.metadata?.avatar),
      bannerUrl: pickBestThumb(ch.metadata?.banner),
      subscribersCount: parseCompactViews(textOf(ch.header?.subscribers)),
    };
    if (activeTab === 'shorts' && typeof ch.getShorts === 'function') {
      feed = await ch.getShorts();
    } else if ((activeTab === 'live' || activeTab === 'streams') && typeof ch.getLiveStreams === 'function') {
      feed = await ch.getLiveStreams();
    } else if (activeTab === 'playlists' && typeof ch.getPlaylists === 'function') {
      feed = await ch.getPlaylists();
    } else {
      feed = await ch.getVideos();
    }
  }

  const fallbackCh = chInfo
    ? { id: chInfo.id, name: chInfo.name, handle: chInfo.handle, avatar: chInfo.avatarUrl }
    : { id: rawId ? `yt_${rawId}` : '', name: 'Creator', handle: '', avatar: '' };
  const rawContents = feed?.videos || feed?.playlists || feed?.current_tab?.content?.contents || [];
  const videos = activeTab === 'playlists' ? [] : extractVideosFromList(rawContents, fallbackCh);
  const playlists = activeTab === 'playlists' ? extractPlaylistsFromList(feed?.playlists || feed?.current_tab?.content?.contents || []) : [];

  let nextPageToken = '';
  if (feed?.has_continuation) {
    pruneContinuations();
    nextPageToken = 'it:' + crypto.randomUUID();
    continuations.set(nextPageToken, { feedObj: feed, channel: chInfo, tab: activeTab, createdAt: Date.now() });
  }

  return {
    channel: chInfo,
    videos,
    playlists,
    nextPageToken,
  };
}

async function handlePlaylist(body) {
  const yt = await getYT();
  const rawId = String(body.playlistId || '').trim().replace(/^ytpl_/, '');
  let pl;
  if (body.continuationToken && continuations.has(body.continuationToken)) {
    const entry = continuations.get(body.continuationToken);
    continuations.delete(body.continuationToken);
    pl = await entry.feedObj.getContinuation();
  } else {
    if (!rawId) throw new Error('playlistId is required');
    pl = await yt.getPlaylist(rawId);
  }

  const videos = extractVideosFromList(pl.videos || pl.items || []);
  return {
    playlist: {
      id: `ytpl_${rawId}`,
      title: textOf(pl.info?.title) || 'YouTube Playlist',
      description: textOf(pl.info?.description),
      thumbnailUrl: pickBestThumb(pl.info?.thumbnails) || videos[0]?.thumbnailUrl || '',
      itemCount: Number(pl.info?.total_items) || videos.length,
      isPublic: true,
      items: videos,
    },
    videos,
    nextPageToken: saveContinuation(pl),
  };
}

async function handleRelated(body) {
  const yt = await getYT();
  let feed;
  if (body.continuationToken && continuations.has(body.continuationToken)) {
    const entry = continuations.get(body.continuationToken);
    continuations.delete(body.continuationToken);
    feed = await entry.feedObj.getContinuation();
    const videos = extractVideosFromList(feed.watch_next_feed || feed.results || []);
    return { videos, nextPageToken: saveContinuation(feed) };
  }

  const rawId = String(body.videoId || '').trim().replace(/^yt_/, '');
  if (!/^[a-zA-Z0-9_-]{11}$/.test(rawId)) throw new Error('valid videoId required');
  const info = await yt.getInfo(rawId);
  const videos = extractVideosFromList(info.watch_next_feed || []);
  let nextPageToken = '';
  if (typeof info.getWatchNextContinuation === 'function' && info.has_watch_next_continuation) {
    pruneContinuations();
    nextPageToken = 'it:' + crypto.randomUUID();
    continuations.set(nextPageToken, {
      feedObj: {
        has_continuation: true,
        getContinuation: () => info.getWatchNextContinuation(),
      },
      createdAt: Date.now(),
    });
  }
  return { videos, nextPageToken };
}

async function handleSuggestions(body) {
  const yt = await getYT();
  const q = String(body.query || '').trim();
  if (!q) return { items: [] };
  const items = await yt.getSearchSuggestions(q);
  return { items: Array.isArray(items) ? items : [] };
}

async function handleHome(body) {
  const yt = await getYT();
  let feed;
  if (body.continuationToken && continuations.has(body.continuationToken)) {
    const entry = continuations.get(body.continuationToken);
    continuations.delete(body.continuationToken);
    feed = await entry.feedObj.getContinuation();
  } else {
    feed = await yt.getHomeFeed();
    const cat = String(body.category || '').trim();
    if (cat && cat.toLowerCase() !== 'all' && cat.toLowerCase() !== 'for you' && typeof feed.applyFilter === 'function') {
      try {
        feed = await feed.applyFilter(cat);
      } catch {
        // filter unavailable on anonymous home feed; keep unfiltered home feed
      }
    }
  }
  const rawList = [
    ...(feed.videos || []),
    ...(feed.contents?.contents || []),
    ...(feed.contents?.items || []),
  ];
  const videos = extractVideosFromList(rawList);
  return {
    videos,
    nextPageToken: saveContinuation(feed),
  };
}

async function handleShorts(body) {
  const yt = await getYT();
  let feed;
  if (body.continuationToken && continuations.has(body.continuationToken)) {
    const entry = continuations.get(body.continuationToken);
    continuations.delete(body.continuationToken);
    feed = await entry.feedObj.getContinuation();
  } else {
    const tag = String(body.hashtag || 'shorts').replace(/^#/, '').trim() || 'shorts';
    feed = await yt.getHashtag(tag);
  }
  const rawList = [
    ...(feed.videos || []),
    ...(feed.contents?.contents || []),
    ...(feed.contents?.items || []),
  ];
  const videos = extractVideosFromList(rawList).map((v) => ({
    ...v,
    isShort: true,
    category: 'Shorts',
    sourceUrl: `https://www.youtube.com/shorts/${v.sourceId}`,
  }));
  return {
    videos,
    nextPageToken: saveContinuation(feed),
  };
}

async function handleComments(body) {
  const yt = await getYT();
  const rawId = String(body.videoId || '').trim().replace(/^yt_/, '');
  if (!/^[a-zA-Z0-9_-]{11}$/.test(rawId)) throw new Error('valid videoId required');
  let thread;
  if (body.continuationToken && continuations.has(body.continuationToken)) {
    const entry = continuations.get(body.continuationToken);
    continuations.delete(body.continuationToken);
    thread = await entry.feedObj.getContinuation();
  } else {
    const sortBy = body.sort === 'newest' ? 'NEWEST_FIRST' : 'TOP_COMMENTS';
    thread = await yt.getComments(rawId, sortBy);
  }
  const items = [];
  for (const cThread of thread.contents || []) {
    const c = cThread?.comment || cThread;
    if (!c) continue;
    const content = textOf(c.content);
    if (!content) continue;
    items.push({
      id: String(c.comment_id || crypto.randomUUID()),
      videoId: `yt_${rawId}`,
      userId: '',
      authorName: textOf(c.author?.name) || 'YouTube User',
      authorAvatar: pickBestThumb(c.author?.thumbnails),
      content,
      likesCount: parseCompactViews(textOf(c.like_count) || String(c.vote_count || '')),
      createdAt: new Date().toISOString(),
    });
  }
  return {
    items,
    nextPageToken: saveContinuation(thread),
    source: 'youtube',
  };
}

async function readBody(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  if (chunks.length === 0) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

const server = http.createServer(async (req, res) => {
  res.setHeader('Content-Type', 'application/json');
  try {
    if (req.method === 'GET' && req.url === '/health') {
      await getYT();
      res.writeHead(200);
      res.end(JSON.stringify({ ok: true, continuationsCached: continuations.size }));
      return;
    }
    if (req.method !== 'POST') {
      res.writeHead(405);
      res.end(JSON.stringify({ error: 'method not allowed' }));
      return;
    }

    const body = await readBody(req);
    let result;
    switch (req.url) {
      case '/search':
        result = await handleSearch(body);
        break;
      case '/channel':
        result = await handleChannel(body);
        break;
      case '/playlist':
        result = await handlePlaylist(body);
        break;
      case '/related':
        result = await handleRelated(body);
        break;
      case '/suggestions':
        result = await handleSuggestions(body);
        break;
      case '/home':
        result = await handleHome(body);
        break;
      case '/shorts':
        result = await handleShorts(body);
        break;
      case '/comments':
        result = await handleComments(body);
        break;
      default:
        res.writeHead(404);
        res.end(JSON.stringify({ error: 'unknown route' }));
        return;
    }
    res.writeHead(200);
    res.end(JSON.stringify(result));
  } catch (err) {
    logEvent('error', 'request_failed', { path: req.url, error: err?.message || String(err) });
    res.writeHead(502);
    res.end(JSON.stringify({ error: err?.message || 'innertube error' }));
  }
});

server.listen(PORT, HOST, () => {
  logEvent('info', 'listening', { host: HOST, port: PORT });
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    server.close(() => process.exit(0));
  });
}
