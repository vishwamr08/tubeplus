export type CompatibilityCategory =
  | 'played'
  | 'requires_auth'
  | 'requires_youtube_player'
  | 'region_restricted'
  | 'drm_protected'
  | 'unavailable_or_deleted'
  | 'unsupported_format'
  | 'network_failure';

export function classifyPlaybackStatus(
  availabilityStatus?: string,
  ytErrorCode?: number,
  message?: string
): CompatibilityCategory {
  if (ytErrorCode === 101 || ytErrorCode === 150 || ytErrorCode === 153 || availabilityStatus === 'embed_disabled') {
    return 'requires_youtube_player';
  }
  if (availabilityStatus === 'age_restricted' || availabilityStatus === 'private') {
    return 'requires_auth';
  }
  if (availabilityStatus === 'region_restricted') {
    return 'region_restricted';
  }
  if (ytErrorCode === 100 || ytErrorCode === 2) {
    return 'unavailable_or_deleted';
  }
  if (ytErrorCode === 5) {
    return 'network_failure';
  }

  const lower = (message || '').toLowerCase();
  if (lower.includes('drm') || lower.includes('encrypted') || lower.includes('widevine')) {
    return 'drm_protected';
  }
  if (lower.includes('region') || lower.includes('country') || lower.includes('geo')) {
    return 'region_restricted';
  }
  if (lower.includes('age') || lower.includes('sign in') || lower.includes('private') || lower.includes('auth')) {
    return 'requires_auth';
  }
  if (lower.includes('embed') || lower.includes('owner') || lower.includes('watch on youtube')) {
    return 'requires_youtube_player';
  }
  if (lower.includes('network') || lower.includes('timeout') || lower.includes('offline') || lower.includes('connection')) {
    return 'network_failure';
  }
  if (lower.includes('codec') || lower.includes('format') || lower.includes('source not supported') || lower.includes('demuxer')) {
    return 'unsupported_format';
  }
  if (lower.includes('unavailable') || lower.includes('not found') || lower.includes('deleted') || lower.includes('removed')) {
    return 'unavailable_or_deleted';
  }
  return 'unavailable_or_deleted';
}

export function compatibilityCategoryLabel(cat: CompatibilityCategory): string {
  switch (cat) {
    case 'played':
      return '1. Successfully played';
    case 'requires_auth':
      return '2. Requires authentication';
    case 'requires_youtube_player':
      return '3. Requires official YouTube player';
    case 'region_restricted':
      return '4. Region restricted';
    case 'drm_protected':
      return '5. DRM or other protection';
    case 'unavailable_or_deleted':
      return '6. Unavailable or deleted';
    case 'unsupported_format':
      return '7. Unsupported format';
    case 'network_failure':
      return '8. Temporary network failure';
  }
}
