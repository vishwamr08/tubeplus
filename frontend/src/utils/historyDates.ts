export type TimestampPrecision = 'exact' | 'date' | 'section' | 'unknown';

export interface ParsedHistoryDate {
  iso: string | null;
  ms: number | null;
  precision: TimestampPrecision;
  label: string;
}

const MONTH_MAP: Record<string, number> = {
  jan: 0, january: 0,
  feb: 1, february: 1,
  mar: 2, march: 2,
  apr: 3, april: 3,
  may: 4,
  jun: 5, june: 5,
  jul: 6, july: 6,
  aug: 7, august: 7,
  sep: 8, sept: 8, september: 8,
  oct: 9, october: 9,
  nov: 10, november: 10,
  dec: 11, december: 11,
};

const WEEKDAY_MAP: Record<string, number> = {
  sunday: 0, sun: 0,
  monday: 1, mon: 1,
  tuesday: 2, tue: 2, tues: 2,
  wednesday: 3, wed: 3,
  thursday: 4, thu: 4, thur: 4, thurs: 4,
  friday: 5, fri: 5,
  saturday: 6, sat: 6,
};

const YOUTUBE_LAUNCH_MS = Date.UTC(2005, 0, 1);

function cleanDateText(raw: string): string {
  return raw
    .replace(/\u202f/g, ' ')
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildValidatedLocalDate(year: number, monthIdx: number, day: number): Date | null {
  if (monthIdx < 0 || monthIdx > 11 || day < 1 || day > 31) return null;
  const d = new Date(year, monthIdx, day, 0, 0, 0, 0);
  if (d.getFullYear() !== year || d.getMonth() !== monthIdx || d.getDate() !== day) {
    return null;
  }
  return d;
}

function normalizeTimezoneText(raw: string): string {
  return raw
    .replace(/\b(am|pm)\b/gi, (m) => m.toUpperCase())
    .replace(/\bIST$/i, 'GMT+05:30')
    .replace(/\b(GMT|UTC)([+-])(\d):(\d{2})\b/i, '$1$20$3:$4')
    .replace(/\b(GMT|UTC)([+-])(\d{1,2})$/i, (_, tz: string, sign: string, hr: string) => `${tz}${sign}${hr.padStart(2, '0')}:00`);
}

function isReasonableYouTubeMs(ms: number, refMs: number): boolean {
  if (!Number.isFinite(ms)) return false;
  // YouTube launched in 2005; reject bogus V8 year-2001 defaults & far-future timestamps
  return ms >= YOUTUBE_LAUNCH_MS && ms <= refMs + 2 * 86_400_000;
}

/**
 * Parses YouTube DOM date headings, Google Takeout timestamps, ISO 8601 strings, and Unix timestamps
 * safely without V8's year-2001 default bug and without ever substituting the import date.
 */
export function parseYouTubeDate(
  rawInput: string | number | null | undefined,
  dateLabel?: string | null,
  referenceDate: Date = new Date(),
): ParsedHistoryDate {
  const refMs = referenceDate.getTime();
  const refStartOfToday = new Date(
    referenceDate.getFullYear(),
    referenceDate.getMonth(),
    referenceDate.getDate(),
  );
  const label = cleanDateText(typeof dateLabel === 'string' ? dateLabel : '');

  // 1. Numeric Unix timestamps (seconds or milliseconds)
  if (typeof rawInput === 'number' && Number.isFinite(rawInput) && rawInput > 0) {
    const ms = rawInput > 1_000_000_000_000 ? rawInput : rawInput * 1000;
    if (isReasonableYouTubeMs(ms, refMs)) {
      return { iso: new Date(ms).toISOString(), ms, precision: 'exact', label };
    }
  }

  const raw = typeof rawInput === 'string' ? cleanDateText(rawInput) : '';

  // Try raw first; if raw is bogus (e.g. V8 2001 date) or empty, fall back to dateLabel
  const candidates = [raw, label].filter(Boolean);
  for (let i = 0; i < candidates.length; i++) {
    const text = candidates[i];
    const effectiveLabel = label || text;
    const lower = text.toLowerCase();

    // 2. Unix timestamp string (10-digit seconds or 13-digit ms)
    if (/^\d{10,13}$/.test(text)) {
      const n = Number(text);
      const ms = n > 1_000_000_000_000 ? n : n * 1000;
      if (isReasonableYouTubeMs(ms, refMs)) {
        return { iso: new Date(ms).toISOString(), ms, precision: 'exact', label: effectiveLabel };
      }
      continue;
    }

    // 3. Relative exact day labels
    if (lower === 'today') {
      return {
        iso: refStartOfToday.toISOString(),
        ms: refStartOfToday.getTime(),
        precision: 'date',
        label: effectiveLabel,
      };
    }
    if (lower === 'yesterday') {
      const d = new Date(refStartOfToday.getTime() - 86_400_000);
      return { iso: d.toISOString(), ms: d.getTime(), precision: 'date', label: effectiveLabel };
    }

    // 4. Relative weekday heading (e.g. "Monday", "Thu")
    if (lower in WEEKDAY_MAP) {
      const targetDay = WEEKDAY_MAP[lower];
      const curDay = refStartOfToday.getDay();
      let diff = (curDay - targetDay + 7) % 7;
      if (diff === 0) diff = 7; // YouTube uses "Today" for current day
      const d = new Date(refStartOfToday.getTime() - diff * 86_400_000);
      return { iso: d.toISOString(), ms: d.getTime(), precision: 'date', label: effectiveLabel };
    }

    // 5. Coarse non-specific section headings — preserve label honestly without fabricating a date
    if (
      /^(earlier this week|this week|last week|earlier this month|this month|last month|earlier this year|this year|older|unknown)$/i.test(text)
    ) {
      return { iso: null, ms: null, precision: 'section', label: effectiveLabel };
    }

    // 6. ISO 8601 date-only ("2026-12-16")
    const isoDateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
    if (isoDateOnly) {
      const y = Number(isoDateOnly[1]);
      const m = Number(isoDateOnly[2]) - 1;
      const day = Number(isoDateOnly[3]);
      const d = buildValidatedLocalDate(y, m, day);
      if (d && isReasonableYouTubeMs(d.getTime(), refMs)) {
        return { iso: d.toISOString(), ms: d.getTime(), precision: 'date', label: effectiveLabel };
      }
      continue;
    }

    // 7. Full timestamp with explicit 4-digit year AND time component
    const hasYear = /\b(19|20)\d{2}\b/.test(text);
    const hasTime = /\b\d{1,2}:\d{2}(?::\d{2})?\b/.test(text);
    if (hasYear && hasTime) {
      const norm = normalizeTimezoneText(text);
      const parsedMs = Date.parse(norm);
      if (isReasonableYouTubeMs(parsedMs, refMs)) {
        return { iso: new Date(parsedMs).toISOString(), ms: parsedMs, precision: 'exact', label: effectiveLabel };
      }
      continue;
    }

    // 8. Explicit full date with 4-digit year (no time): "Dec 16, 2026" or "16 Dec 2026"
    if (hasYear) {
      const monDayYr = /^([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})$/.exec(text);
      if (monDayYr && monDayYr[1].toLowerCase() in MONTH_MAP) {
        const d = buildValidatedLocalDate(Number(monDayYr[3]), MONTH_MAP[monDayYr[1].toLowerCase()], Number(monDayYr[2]));
        if (d && isReasonableYouTubeMs(d.getTime(), refMs)) {
          return { iso: d.toISOString(), ms: d.getTime(), precision: 'date', label: effectiveLabel };
        }
      }
      const dayMonYr = /^(\d{1,2})\s+([A-Za-z]+),?\s+(\d{4})$/.exec(text);
      if (dayMonYr && dayMonYr[2].toLowerCase() in MONTH_MAP) {
        const d = buildValidatedLocalDate(Number(dayMonYr[3]), MONTH_MAP[dayMonYr[2].toLowerCase()], Number(dayMonYr[1]));
        if (d && isReasonableYouTubeMs(d.getTime(), refMs)) {
          return { iso: d.toISOString(), ms: d.getTime(), precision: 'date', label: effectiveLabel };
        }
      }
      const slashYr = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
      if (slashYr) {
        const a = Number(slashYr[1]);
        const b = Number(slashYr[2]);
        const y = Number(slashYr[3]);
        // Disambiguate DD/MM vs MM/DD: if a > 12 it's DD/MM; else if b > 12 it's MM/DD; default DD/MM
        const day = a > 12 ? a : b > 12 ? b : a;
        const mon = a > 12 ? b - 1 : b > 12 ? a - 1 : b - 1;
        const d = buildValidatedLocalDate(y, mon, day);
        if (d && isReasonableYouTubeMs(d.getTime(), refMs)) {
          return { iso: d.toISOString(), ms: d.getTime(), precision: 'date', label: effectiveLabel };
        }
      }
      const parsedMs = Date.parse(normalizeTimezoneText(text));
      if (isReasonableYouTubeMs(parsedMs, refMs)) {
        return { iso: new Date(parsedMs).toISOString(), ms: parsedMs, precision: 'date', label: effectiveLabel };
      }
      continue;
    }

    // 9. Month + Day WITHOUT year (e.g. "Nov 10", "Dec 11", "10 Nov", "11 Dec")
    // NEVER call Date.parse() here — V8 defaults missing year to 2001!
    const monDay = /^([A-Za-z]+)\.?\s+(\d{1,2})$/.exec(text);
    if (monDay && monDay[1].toLowerCase() in MONTH_MAP) {
      const monthIdx = MONTH_MAP[monDay[1].toLowerCase()];
      const day = Number(monDay[2]);
      let year = referenceDate.getFullYear();
      let d = buildValidatedLocalDate(year, monthIdx, day);
      if (d && d.getTime() > refStartOfToday.getTime() + 86_400_000) {
        year -= 1;
        d = buildValidatedLocalDate(year, monthIdx, day);
      }
      if (d && isReasonableYouTubeMs(d.getTime(), refMs)) {
        return { iso: d.toISOString(), ms: d.getTime(), precision: 'date', label: effectiveLabel };
      }
      continue;
    }
    const dayMon = /^(\d{1,2})\s+([A-Za-z]+)\.?$/.exec(text);
    if (dayMon && dayMon[2].toLowerCase() in MONTH_MAP) {
      const monthIdx = MONTH_MAP[dayMon[2].toLowerCase()];
      const day = Number(dayMon[1]);
      let year = referenceDate.getFullYear();
      let d = buildValidatedLocalDate(year, monthIdx, day);
      if (d && d.getTime() > refStartOfToday.getTime() + 86_400_000) {
        year -= 1;
        d = buildValidatedLocalDate(year, monthIdx, day);
      }
      if (d && isReasonableYouTubeMs(d.getTime(), refMs)) {
        return { iso: d.toISOString(), ms: d.getTime(), precision: 'date', label: effectiveLabel };
      }
      continue;
    }
  }

  if (label) {
    return { iso: null, ms: null, precision: 'section', label };
  }
  return { iso: null, ms: null, precision: 'unknown', label: '' };
}

/**
 * Formats a chronological group heading strictly from verified source dates or labels.
 * Never invents fake dates.
 */
export function getHistoryDateGroupLabel(
  watchedAt: string | null | undefined,
  dateLabel: string | null | undefined,
  precision: string | null | undefined,
  referenceDate: Date = new Date(),
): string {
  const repaired = parseYouTubeDate(watchedAt, dateLabel, referenceDate);
  if (repaired.precision === 'unknown' || (!repaired.ms && !repaired.label)) {
    return 'Date unknown';
  }
  if (repaired.precision === 'section' || !repaired.ms) {
    return repaired.label || 'Date unknown';
  }
  if (precision === 'section' && dateLabel) {
    return dateLabel;
  }

  const startToday = new Date(
    referenceDate.getFullYear(),
    referenceDate.getMonth(),
    referenceDate.getDate(),
  ).getTime();
  const startYesterday = startToday - 86_400_000;
  const startWeek = startToday - 7 * 86_400_000;
  const d = new Date(repaired.ms);
  const entryDayStart = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

  if (entryDayStart >= startToday) return 'Today';
  if (entryDayStart >= startYesterday) return 'Yesterday';
  if (entryDayStart >= startWeek) {
    return d.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });
  }
  if (d.getFullYear() === referenceDate.getFullYear()) {
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export function formatHistoryEventTimeLabel(
  watchedAt: string | null | undefined,
  dateLabel: string | null | undefined,
  precision: string | null | undefined,
  referenceDate: Date = new Date(),
): string {
  const parsed = parseYouTubeDate(watchedAt, dateLabel, referenceDate);
  if (parsed.precision === 'unknown') return 'Date unknown';
  if (parsed.precision === 'section' || !parsed.ms) return parsed.label || 'Date unknown';
  const d = new Date(parsed.ms);
  const effectivePrecision = precision === 'exact' && parsed.precision === 'exact' ? 'exact' : 'date';
  if (effectivePrecision === 'exact') {
    return d.toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      year: d.getFullYear() === referenceDate.getFullYear() ? undefined : 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  }
  return d.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: d.getFullYear() === referenceDate.getFullYear() ? undefined : 'numeric',
  });
}

export function formatDurationBadge(seconds?: number | null, durationText?: string | null): string {
  if (durationText && /^\d{1,2}:\d{2}(?::\d{2})?$/.test(durationText.trim())) {
    return durationText.trim();
  }
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) {
    return '';
  }
  const s = Math.floor(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  }
  return `${m}:${String(rem).padStart(2, '0')}`;
}

export function parseDurationTextToSeconds(text?: string | null): number {
  if (!text) return 0;
  const cleaned = text.trim();
  if (!/^\d{1,2}:\d{2}(?::\d{2})?$/.test(cleaned)) return 0;
  const parts = cleaned.split(':').map(Number);
  if (parts.some((p) => !Number.isFinite(p))) return 0;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return 0;
}
