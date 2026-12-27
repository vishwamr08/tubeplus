package migrations

import _ "embed"

//go:embed 001_history_and_downloads.sql
var HistoryAndDownloadsSQL string

//go:embed 002_takeout_permanent_storage.sql
var TakeoutPermanentStorageSQL string
