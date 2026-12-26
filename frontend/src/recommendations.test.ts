import { describe, it, expect, beforeEach } from 'vitest';
import {
  DEFAULT_RECOMMENDATION_WEIGHTS,
  buildHomeFeedSections,
  buildShortsInterestProfile,
  buildUserInterestProfile,
  clearShownVideos,
  getShownVideoIds,
  isShortVideo,
  isValidPlayableVideo,
  normalizeWeights,
  rankAndDiversifyHomeFeed,
  recordShownVideos,
  recordSkippedShortTopic,
  recordSkippedTopic,
  scoreCandidateWithBreakdown,
} from './utils/recommendations';
import { localStore } from './utils/localStore';
import { resetLocalFirstMemoryCache } from './utils/indexedDb';
import type { VideoItem } from './types';

function makeVideo(overrides: Partial<VideoItem> & { id: string; title: string }): VideoItem {
  return {
    sourceType: 'youtube',
    sourceId: overrides.id.replace(/^yt_/, ''),
    description: overrides.title,
    channelId: 'ch_default',
    channelName: 'Default Channel',
    channelAvatar: '',
    category: 'Technology',
    thumbnailUrl: `https://i.ytimg.com/vi/${overrides.id}/hqdefault.jpg`,
    durationSeconds: 600,
    viewsCount: 10000,
    likesCount: 500,
    publishedAt: new Date().toISOString(),
    playbackMethod: 'youtube_iframe',
    isShort: false,
    downloadable: false,
    status: 'ready',
    availabilityStatus: 'available',
    ...overrides,
  };
}

describe('Personalized Recommendation Engine & Shorts Separation', () => {
  beforeEach(() => {
    localStorage.clear();
    resetLocalFirstMemoryCache();
  });

  it('normalizes configurable weights cleanly when signals are missing', () => {
    const sum =
      DEFAULT_RECOMMENDATION_WEIGHTS.likedSimilarity +
      DEFAULT_RECOMMENDATION_WEIGHTS.historySimilarity +
      DEFAULT_RECOMMENDATION_WEIGHTS.preferredChannels +
      DEFAULT_RECOMMENDATION_WEIGHTS.topicCategory +
      DEFAULT_RECOMMENDATION_WEIGHTS.recentBehavior +
      DEFAULT_RECOMMENDATION_WEIGHTS.freshness;
    expect(sum).toBeCloseTo(1, 5);

    const onlyHistory = normalizeWeights(DEFAULT_RECOMMENDATION_WEIGHTS, {
      hasLiked: false,
      hasHistory: true,
      hasChannels: false,
      hasTopics: false,
      hasRecent: false,
    });
    expect(onlyHistory.likedSimilarity).toBe(0);
    expect(onlyHistory.historySimilarity + onlyHistory.freshness).toBeCloseTo(1, 5);
  });

  it('ranks programming videos above unrelated viral videos when user watches programming', () => {
    localStore.recordWatchHistory(
      makeVideo({
        id: 'yt_hist_go',
        title: 'Golang Concurrency Complete Course',
        category: 'Programming',
        channelId: 'ch_gopher',
        channelName: 'Gopher Academy',
        durationSeconds: 1800,
      }),
      1700,
      true,
      'user-a',
      { watchedDurationSeconds: 1700, durationSeconds: 1800 }
    );

    const profile = buildUserInterestProfile('user-a');
    const ranked = rankAndDiversifyHomeFeed(
      [
        makeVideo({ id: 'yt_viral_cook', title: 'Pasta Recipe Viral Dinner', category: 'Cooking', viewsCount: 8_000_000 }),
        makeVideo({ id: 'yt_prog_api', title: 'Building REST APIs in Go Tutorial', category: 'Programming', channelId: 'ch_gopher', channelName: 'Gopher Academy' }),
      ],
      profile
    );
    expect(ranked[0].id).toBe('yt_prog_api');
  });

  it('prioritizes educational videos when user likes educational content', () => {
    localStore.toggleLikedVideo(
      makeVideo({
        id: 'yt_like_edu',
        title: 'Quantum Physics University Lecture',
        category: 'Education',
        channelId: 'ch_edu',
        channelName: 'Edu Hub',
      }),
      'user-edu'
    );

    const profile = buildUserInterestProfile('user-edu');
    const ranked = rankAndDiversifyHomeFeed(
      [
        makeVideo({ id: 'yt_game', title: 'Random Gaming Clips', category: 'Gaming', viewsCount: 5_000_000 }),
        makeVideo({ id: 'yt_phys', title: 'Physics Explained Science Course', category: 'Education', channelId: 'ch_edu' }),
      ],
      profile
    );
    expect(ranked[0].id).toBe('yt_phys');
  });

  it('reduces recommendation score when a topic is repeatedly skipped', () => {
    const cookLike = makeVideo({ id: 'yt_lcook', title: 'Easy Pasta Recipe', category: 'Cooking', channelId: 'ch_c' });
    localStore.toggleLikedVideo(cookLike, 'user-skip');
    const candidate = makeVideo({ id: 'yt_pasta_new', title: 'Creamy Pasta Dinner Recipe', category: 'Cooking' });

    const before = scoreCandidateWithBreakdown(candidate, buildUserInterestProfile('user-skip')).total;
    recordSkippedTopic('pasta recipe cooking', 'user-skip');
    recordSkippedTopic('pasta recipe cooking', 'user-skip');
    const after = scoreCandidateWithBreakdown(candidate, buildUserInterestProfile('user-skip')).total;
    expect(after).toBeLessThan(before);
  });

  it('strictly classifies Shorts without misclassifying short-duration trailers', () => {
    expect(
      isShortVideo(
        makeVideo({
          id: 'yt_trailer',
          title: 'Official Movie Trailer 2026',
          category: 'Movies and trailers',
          durationSeconds: 50,
          isShort: false,
        })
      )
    ).toBe(false);

    expect(
      isShortVideo(
        makeVideo({
          id: 'yt_short_hash',
          title: 'Fast Coding Tip #shorts',
          durationSeconds: 40,
          isShort: false,
        })
      )
    ).toBe(true);

    expect(
      isShortVideo(
        makeVideo({
          id: 'yt_short_url',
          title: 'Quick Clip',
          sourceUrl: 'https://www.youtube.com/shorts/abc12345678',
          durationSeconds: 30,
          isShort: false,
        })
      )
    ).toBe(true);
  });

  it('excludes Shorts, missing thumbnails, and unavailable videos from normal feed', () => {
    const profile = buildUserInterestProfile('user-clean');
    const out = rankAndDiversifyHomeFeed(
      [
        makeVideo({ id: 'yt_ok', title: 'Valid Normal Video', isShort: false }),
        makeVideo({ id: 'yt_sh', title: 'Short Video #shorts', isShort: true, durationSeconds: 30 }),
        makeVideo({ id: 'yt_nothumb', title: 'No Thumbnail Video', thumbnailUrl: '' }),
        makeVideo({ id: 'yt_priv', title: 'Private Video', availabilityStatus: 'private' }),
      ],
      profile
    );
    expect(out.map((v) => v.id)).toEqual(['yt_ok']);
  });

  it('isolates accounts and keeps normal/Shorts shown trackers independent', () => {
    recordShownVideos('alice', ['yt_a1', 'yt_a2'], 'normal');
    recordShownVideos('alice', ['yt_s1'], 'shorts');

    expect(getShownVideoIds('alice', 'normal')).toEqual(['yt_a1', 'yt_a2']);
    expect(getShownVideoIds('alice', 'shorts')).toEqual(['yt_s1']);
    expect(getShownVideoIds('bob', 'normal')).toEqual([]);

    clearShownVideos('alice', 'normal');
    expect(getShownVideoIds('alice', 'normal')).toEqual([]);
    expect(getShownVideoIds('alice', 'shorts')).toEqual(['yt_s1']);

    // Independent Shorts interest profile ignores normal videos
    localStore.toggleLikedVideo(makeVideo({ id: 'yt_norm_like', title: 'Long Course', category: 'Education', isShort: false }), 'alice');
    expect(buildShortsInterestProfile('alice').hasLiked).toBe(false);
  });

  it('builds YouTube-style sections including Continue Watching for unfinished videos', () => {
    localStore.recordWatchHistory(
      makeVideo({
        id: 'yt_unfinished',
        title: 'Distributed Systems Deep Dive',
        category: 'Programming',
        channelId: 'ch_sys',
        channelName: 'Sys Lab',
        durationSeconds: 1000,
      }),
      400,
      false,
      'user-sec',
      { watchedDurationSeconds: 400, durationSeconds: 1000 }
    );
    const profile = buildUserInterestProfile('user-sec');
    const sections = buildHomeFeedSections(
      [
        makeVideo({ id: 'yt_rec1', title: 'Systems Design 101', channelId: 'ch_sys', personalizedReason: 'From channels you watch' }),
        makeVideo({ id: 'yt_rec2', title: 'Microservices Patterns', channelId: 'ch_sys', personalizedReason: 'From channels you watch' }),
        makeVideo({ id: 'yt_rec3', title: 'General Tech Talk', channelId: 'ch_other' }),
      ],
      profile
    );
    expect(sections.continueWatching.map((v) => v.id)).toEqual(['yt_unfinished']);
    expect(sections.fromChannels.map((v) => v.id)).toEqual(['yt_rec1', 'yt_rec2']);
    expect(sections.recommended.map((v) => v.id)).toEqual(['yt_rec3']);
    expect(isValidPlayableVideo(sections.continueWatching[0])).toBe(true);
  });

  it('uses video descriptions and excludes disliked items from rankings', () => {
    localStore.toggleLikedVideo(
      makeVideo({
        id: 'yt_like_desc',
        title: 'Deep Dive Episode 12',
        description: 'Distributed consensus algorithms with Raft and Kubernetes controllers',
        category: 'Technology',
        channelId: 'ch_dist',
        channelName: 'Systems Weekly',
      }),
      'user-desc'
    );
    const profile = buildUserInterestProfile('user-desc');
    const ranked = rankAndDiversifyHomeFeed(
      [
        makeVideo({ id: 'yt_disliked', title: 'Kubernetesraft Deep Dive', description: 'Kubernetes consensus', category: 'Technology', dislikedByMe: true }),
        makeVideo({ id: 'yt_unrelated', title: 'Morning Yoga Routine', description: 'Stretching flow for beginners', category: 'Fitness', viewsCount: 2_000_000 }),
        makeVideo({ id: 'yt_desc_match', title: 'Building Reliable Clusters', description: 'Practical Kubernetes and distributed consensus guide', category: 'Technology' }),
      ],
      profile
    );
    expect(ranked.some((v) => v.id === 'yt_disliked')).toBe(false);
    expect(ranked[0].id).toBe('yt_desc_match');
  });

  it('isolates skipped Shorts topics from normal Home feed profile', () => {
    recordSkippedShortTopic('Kubernetes Docker Tutorial', 'user-skip-iso');
    const normalProfile = buildUserInterestProfile('user-skip-iso');
    const shortsProfile = buildShortsInterestProfile('user-skip-iso');
    expect(normalProfile.skippedTopicPenalties.get('kubernetes') || 0).toBe(0);
    expect(shortsProfile.skippedTopicPenalties.get('kubernetes') || 0).toBeGreaterThan(0);
  });
});
