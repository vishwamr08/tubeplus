# TubePlus Android Build & Deployment Guide

This guide explains how the TubePlus Android application (`com.tubeplus.app`, version `1.0.0`) is structured using **Capacitor** (`@capacitor/core@^9.1.0`, `@capacitor/android@^9.1.0`, `@capacitor/cli@^9.1.0`), how to build debug and signed release APKs, and how to connect the native mobile app to a live HTTPS TubePlus backend.

---

## 1. Project Configuration Summary

| Setting | Value | Source |
|---|---|---|
| Package ID / `applicationId` | `com.tubeplus.app` | `frontend/capacitor.config.ts`, `frontend/android/app/build.gradle` |
| App Name | `TubePlus` | `frontend/capacitor.config.ts`, `frontend/android/app/src/main/res/values/strings.xml` |
| Version Code / Name | `1` / `1.0.0` | `frontend/android/app/build.gradle` |
| Web Asset Bundle | `frontend/dist` | `frontend/capacitor.config.ts` (`webDir: 'dist'`) |
| Android WebView Scheme | `https` (`https://localhost`) | `frontend/capacitor.config.ts` (`androidScheme: 'https'`) |
| Cleartext Traffic | Disabled (`android:usesCleartextTraffic="false"`) | `frontend/android/app/src/main/AndroidManifest.xml` |
| Min / Compile / Target SDK | `26` / `37` / `37` | `frontend/android/variables.gradle` |
| Permissions | `INTERNET`, `ACCESS_NETWORK_STATE` | `frontend/android/app/src/main/AndroidManifest.xml` |
| OAuth Deep Link Callback | `com.tubeplus.app://app` | `frontend/android/app/src/main/AndroidManifest.xml` & `frontend/src/native/capacitor.ts` |

Included Capacitor plugins (synced in `frontend/android`):
- `@capacitor/app@^9.0.2` (hardware back-button fullscreen handling + OAuth deep-link callback listener)
- `@capacitor/browser@^9.0.2` (external YouTube & Google OAuth launch in system Custom Tabs)
- `@capacitor/network@^9.0.2` (live online/offline connectivity listener)
- `@capacitor/splash-screen@^9.0.2` (dark `#0f0f0f` splash screen transition)
- `@capacitor/status-bar@^9.0.2` (dark `#0f0f0f` status bar overlay configuration)

---

## 2. Prerequisites

1. **Node.js 24+ & npm** (for building Vite React bundle and running `npx cap sync android`; `@capacitor/cli@^9.1.0` requires NodeJS `>=24.0.0`)
2. **Java Development Kit (JDK) 21** (required for Gradle `9.8.2` and Android Gradle Plugin `9.4.1`)
3. **Android SDK** (`ANDROID_HOME` set, e.g., `%LOCALAPPDATA%\Android\Sdk` on Windows or `/usr/local/lib/android/sdk` on Linux) with Android SDK Platform `37` and Build-Tools `36.0.0`+

---

## 3. Production HTTPS Backend Setup (Required for Standalone APK)

Because a Capacitor Android APK serves the bundled static React UI locally from `https://localhost`, it **cannot** reach a developer laptop's `127.0.0.1:8080` backend unless configured with a deployed **HTTPS** backend URL.

### Option A — Bake HTTPS backend URL into the APK at build time (Recommended)
Create `frontend/.env` (untracked by Git) or pass env vars during build:

```bash
VITE_API_BASE_URL=https://your-tubeplus-backend.onrender.com
VITE_WS_BASE_URL=wss://your-tubeplus-backend.onrender.com
```

### Option B — Configure HTTPS backend URL at runtime inside the app
On unauthenticated **Profile & Settings** (`ProfilePage.tsx`, visible inside the native Capacitor app), enter an `https://...` backend URL in **Android Backend Server (HTTPS)** and tap **Save Backend URL** (`setCustomBackendUrl` rejects plain `http://` URLs).

### Backend Environment Checklist
1. **Database & Media Storage**: Configure PostgreSQL (`DATABASE_URL`) and R2/S3 credentials in production (`ENV=production` disables in-memory fallback).
2. **CORS**: `backend/internal/config/config.go` automatically permits `https://localhost` and `capacitor://localhost` alongside `FRONTEND_ORIGINS`.
3. **Google OAuth & YouTube Connect**:
   - In Google Cloud Console, add your backend's public HTTPS callback URLs (e.g. `https://your-tubeplus-backend.onrender.com/api/auth/google/callback` and `https://your-tubeplus-backend.onrender.com/api/youtube/connect/callback`).
   - `backend/internal/handlers/google_platform.go` permits `redirectOrigin=com.tubeplus.app://app` so Google OAuth returns tokens safely back into the installed Android app via Android Custom Tabs -> deep link (`com.tubeplus.app://app/auth/callback?token=...`).
   - Keep `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `YOUTUBE_API_KEY`, `JWT_SECRET`, and `MEDIA_SIGNING_SECRET` strictly backend-only.

---

## 4. Building Debug & Release APKs

### Step 1 — Build the Frontend & Sync Capacitor Assets
```bash
cd frontend
npm ci
npm run build
npx cap sync android
```

### Step 2 — Build Debug APK (Testable Sideload APK)
On Linux / macOS:
```bash
cd frontend/android
./gradlew assembleDebug --no-daemon
```
On Windows PowerShell (with JDK 21 & Android SDK paths set):
```powershell
cd frontend\android
$env:JAVA_HOME = "$env:LOCALAPPDATA\Programs\jdk-21\jdk-21.0.13.1+2"
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
.\gradlew.bat assembleDebug --no-daemon
```

Output path:
- `frontend/android/app/build/outputs/apk/debug/app-debug.apk` (observed local build: `5,008,970` bytes)

### Step 3 — Build Unsigned Release APK (R8 / ProGuard Minified)
```bash
cd frontend/android
./gradlew assembleRelease --no-daemon
```
Output path:
- `frontend/android/app/build/outputs/apk/release/app-release-unsigned.apk` (observed local build: `1,308,935` bytes)

> Note: Unsigned release APKs cannot be installed on Android devices without signing. Follow Section 5 below to sign for distribution.

---

## 5. Signing a Release APK / App Bundle (Never Commit Keystores!)

### Generate a Release Keystore (keep outside Git / keep `*.keystore`, `*.jks`, `keystore.properties` gitignored)
```bash
keytool -genkey -v -keystore tubeplus-release.jks -keyalg RSA -keysize 2048 -validity 10000 -alias tubeplus
```

### Build a Signed Release APK using Environment Variables
`frontend/android/app/build.gradle` automatically reads optional signing settings from environment variables or Gradle properties without hardcoding secrets:

```bash
export TUBEPLUS_KEYSTORE_PATH=/secure/path/to/tubeplus-release.jks
export TUBEPLUS_KEYSTORE_PASSWORD=...
export TUBEPLUS_KEY_ALIAS=tubeplus
export TUBEPLUS_KEY_PASSWORD=...

cd frontend/android
./gradlew assembleRelease --no-daemon
```

When all four variables are set, Gradle outputs a signed `frontend/android/app/build/outputs/apk/release/app-release.apk`.

---

## 6. Installing via ADB & Automated CI Builds

### Install Debug APK onto a USB/Emulator Device
```bash
adb devices
adb install -r frontend/android/app/build/outputs/apk/debug/app-debug.apk
```

### GitHub Actions CI APK Build
`.github/workflows/ci.yml` includes an `android` workflow job alongside `backend` and `frontend` jobs that builds `frontend/android/app/build/outputs/apk/debug/app-debug.apk` on `ubuntu-latest` and uploads it as the `tubeplus-debug-apk` CI workflow artifact.
