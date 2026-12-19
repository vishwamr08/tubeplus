package config

// EnableYouTubeHistoryImport gates all YouTube watch-history API probing,
// synchronization, and Google Takeout upload/import/parsing execution.
// Keep false while the feature is deferred; stored user records stay untouched.
var EnableYouTubeHistoryImport = false
