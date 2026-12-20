import { describe, expect, it, beforeEach } from 'vitest';
import {
  formatDurationBadge,
  formatHistoryEventTimeLabel,
  getHistoryDateGroupLabel,
  parseDurationTextToSeconds,
  parseYouTubeDate,
} from './utils/historyDates';
import {
  clearAllLocalHistory,
  deleteLocalHistoryEvent,
  deleteLocalHistoryEventsBulk,
  exportLocalHistoryBackup,
  getLocalHistoryReport,
  queryLocalHistory,
  resetMemoryHistoryDbForTests,
  restoreLocalHistoryBackup,
  updateVideoMetadataInHistory,
  upsertWatchEventsBatch,
} from './utils/historyDb';

describe('historyDates (fixes V8 year-2001 bug)', () => {
  const ref = new Date(2026, 11, 20, 12, 0, 0); // Dec 20, 2026 local

  it('never parses yearless "Nov 10" or "Dec 11" as year 2001', () => {
    const nov = parseYouTubeDate('Nov 10', 'Nov 10', ref);
    expect(nov.precision).toBe('date');
    expect(nov.iso).not.toBeNull();
    expect(new Date(nov.iso!).getFullYear()).toBe(2026);
    expect(new Date(nov.iso!).getMonth()).toBe(10);
    expect(new Date(nov.iso!).getDate()).toBe(10);

    const dec = parseYouTubeDate('11 Dec', '11 Dec', ref);
    expect(dec.precision).toBe('date');
    expect(new Date(dec.iso!).getFullYear()).toBe(2026);
    expect(new Date(dec.iso!).getMonth()).toBe(11);
    expect(new Date(dec.iso!).getDate()).toBe(11);

    // Date ahead of ref rolls back to previous year (Dec 28 when today is Dec 20, 2026 -> 2025)
    const ahead = parseYouTubeDate('Dec 28', 'Dec 28', ref);
    expect(new Date(ahead.iso!).getFullYear()).toBe(2025);
  });

  it('repairs bogus stored year-2001 ISO timestamps using original dateLabel', () => {
    const repaired = parseYouTubeDate('2001-11-10T00:00:00.000Z', 'Nov 10', ref);
    expect(repaired.precision).toBe('date');
    expect(new Date(repaired.iso!).getFullYear()).toBe(2026);
  });

  it('handles Today, Yesterday, weekdays, section headings, unknown, IST, GMT, and Unix', () => {
    const today = parseYouTubeDate('Today', 'Today', ref);
    expect(today.precision).toBe('date');
    expect(getHistoryDateGroupLabel(today.iso, 'Today', today.precision, ref)).toBe('Today');

    const yest = parseYouTubeDate('Yesterday', 'Yesterday', ref);
    expect(yest.precision).toBe('date');
    expect(getHistoryDateGroupLabel(yest.iso, 'Yesterday', yest.precision, ref)).toBe('Yesterday');

    const sec = parseYouTubeDate('', 'Earlier this year', ref);
    expect(sec.iso).toBeNull();
    expect(sec.precision).toBe('section');
    expect(formatHistoryEventTimeLabel(sec.iso, sec.label, sec.precision, ref)).toBe('Earlier this year');

    const unk = parseYouTubeDate('', '', ref);
    expect(unk.iso).toBeNull();
    expect(unk.precision).toBe('unknown');
    expect(formatHistoryEventTimeLabel(unk.iso, unk.label, unk.precision, ref)).toBe('Date unknown');

    const ist = parseYouTubeDate('Dec 16, 2026, 6:48:15\u202fpm IST', '', ref);
    expect(ist.precision).toBe('exact');
    expect(ist.iso).toBe('2026-12-16T13:18:15.000Z');

    const unix = parseYouTubeDate(1765891095, '', ref);
    expect(unix.precision).toBe('exact');
    expect(unix.iso).toBe('2025-12-16T13:18:15.000Z');
  });

  it('formats and parses video durations cleanly', () => {
    expect(parseDurationTextToSeconds('12:34')).toBe(754);
    expect(parseDurationTextToSeconds('1:02:03')).toBe(3723);
    expect(formatDurationBadge(754)).toBe('12:34');
    expect(formatDurationBadge(3723)).toBe('1:02:03');
    expect(formatDurationBadge(0)).toBe('');
  });
});

describe('historyDb local IndexedDB storage engine', () => {
  beforeEach(() => {
    resetMemoryHistoryDbForTests();
  });

  it('preserves repeated views, deduplicates identical event IDs, classifies availability, and computes honest report', async () => {
    const events = [
      {
        eventKey: 'Today::s0::i0::vidRepeat01',
        videoId: 'vidRepeat01',
        title: 'Distributed Systems Lecture',
        channelName: 'MIT OCW',
        channelId: 'yt_UC111',
        durationText: '45:10',
        watchedAt: 'Today',
        dateLabel: 'Today',
        source: 'chrome_extension',
      },
      {
        eventKey: 'Nov 10::s1::i0::vidRepeat01',
        videoId: 'vidRepeat01',
        title: 'Distributed Systems Lecture',
        channelName: 'MIT OCW',
        channelId: 'yt_UC111',
        watchedAt: '2001-11-10T00:00:00.000Z', // legacy V8 bug must auto-repair!
        dateLabel: 'Nov 10',
        source: 'chrome_extension',
      },
      {
        eventKey: 'Older::s2::i0::deleted',
        title: '[Deleted video]',
        dateLabel: 'Earlier this year',
        source: 'chrome_extension',
      },
      {
        eventKey: 'Older::s2::i1::private',
        videoId: 'privVid0001',
        title: '[Private video]',
        dateLabel: 'Earlier this year',
        source: 'chrome_extension',
      },
    ];

    const first = await upsertWatchEventsBatch(events, { source: 'chrome_extension', filename: 'ext.json' });
    expect(first.added).toBe(4);
    expect(first.duplicatesSkipped).toBe(0);

    // Re-importing identical source events must skip duplicates without losing repeated views
    const second = await upsertWatchEventsBatch(events, { source: 'chrome_extension' });
    expect(second.added).toBe(0);
    expect(second.duplicatesSkipped).toBe(4);

    const queried = await queryLocalHistory({ limit: 10 });
    expect(queried.totalEvents).toBe(4);
    expect(queried.items.filter((e) => e.sourceId === 'vidRepeat01')).toHaveLength(2);
    // Verify 2001 timestamp was repaired
    const novEvent = queried.items.find((e) => e.dateLabel === 'Nov 10');
    expect(novEvent?.watchedAt?.startsWith('2001-')).toBe(false);

    const rep = await getLocalHistoryReport();
    expect(rep.totalEvents).toBe(4);
    expect(rep.uniqueVideos).toBe(3);
    expect(rep.repeatedViews).toBe(1);
    expect(rep.deletedCount).toBe(1);
    expect(rep.privateCount).toBe(1);
    expect(rep.sectionTimestamps).toBe(2);
    expect(rep.duplicatesSkipped).toBe(4);

    // Search, filter & sort
    const searchRes = await queryLocalHistory({ q: 'distributed', availability: 'available' });
    expect(searchRes.totalMatched).toBe(2);
    const delRes = await queryLocalHistory({ availability: 'deleted' });
    expect(delRes.totalMatched).toBe(1);

    // Metadata enrichment updates video without overwriting historical events
    await updateVideoMetadataInHistory('yt_vidRepeat01', {
      durationSeconds: 2710,
      durationText: '45:10',
      channelAvatar: 'https://yt3.ggpht.com/avatar.jpg',
    });
    const afterMeta = await queryLocalHistory({ q: 'distributed' });
    expect(afterMeta.items[0].channelAvatar).toBe('https://yt3.ggpht.com/avatar.jpg');
    expect(afterMeta.items).toHaveLength(2);

    // Delete single repeated event -> leaves the other intact
    await deleteLocalHistoryEvent(afterMeta.items[0].eventId);
    const afterSingleDel = await queryLocalHistory({ q: 'distributed' });
    expect(afterSingleDel.totalMatched).toBe(1);

    // Bulk delete & backup/restore
    const backup = await exportLocalHistoryBackup();
    expect(backup.events).toHaveLength(3);
    await deleteLocalHistoryEventsBulk(backup.events.slice(0, 2).map((e) => e.eventId));
    expect((await queryLocalHistory()).totalEvents).toBe(1);
    await clearAllLocalHistory();
    expect((await queryLocalHistory()).totalEvents).toBe(0);

    const restored = await restoreLocalHistoryBackup(backup);
    expect(restored.added).toBe(3);
    expect((await queryLocalHistory()).totalEvents).toBe(3);
  });

  it('handles 2,500 recovered events with fast pagination and zero dropped repeated views', async () => {
    const bulk = Array.from({ length: 2500 }, (_, i) => ({
      eventKey: `bulk_${i}`,
      videoId: `ytBulk${String(i % 1500).padStart(5, '0')}`,
      title: `Recovered Video ${i}`,
      channelName: `Channel ${i % 50}`,
      watchedAt: new Date(Date.UTC(2026, 11, 1) + i * 60_000).toISOString(),
      source: 'google_takeout',
    }));
    const res = await upsertWatchEventsBatch(bulk, { source: 'google_takeout', chunkSize: 500 });
    expect(res.added).toBe(2500);

    const page1 = await queryLocalHistory({ offset: 0, limit: 40, sort: 'newest' });
    const page2 = await queryLocalHistory({ offset: 40, limit: 40, sort: 'newest' });
    expect(page1.items).toHaveLength(40);
    expect(page2.items).toHaveLength(40);
    expect(page1.hasMore).toBe(true);
    expect(page1.items[0].eventId).not.toBe(page2.items[0].eventId);

    const rep = await getLocalHistoryReport();
    expect(rep.totalEvents).toBe(2500);
    expect(rep.uniqueVideos).toBe(1500);
    expect(rep.repeatedViews).toBe(1000);
  });
});
