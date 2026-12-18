package com.tubeplus.app;

import android.app.Activity;
import android.app.PictureInPictureParams;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.StatFs;
import android.provider.MediaStore;
import android.util.Rational;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

@CapacitorPlugin(name = "TubePlusNative")
public class TubePlusNativePlugin extends Plugin {
    private static volatile boolean pipEnabled = true;
    private static volatile boolean playbackActive = false;
    private static volatile int aspectW = 16;
    private static volatile int aspectH = 9;
    private static TubePlusNativePlugin activeInstance;

    private final ExecutorService downloadExecutor = Executors.newFixedThreadPool(2);
    private final Map<String, AtomicBoolean> pausedFlags = new ConcurrentHashMap<>();
    private final Map<String, AtomicBoolean> cancelledFlags = new ConcurrentHashMap<>();

    @Override
    public void load() {
        activeInstance = this;
    }

    public static boolean isPipEnabled() {
        return pipEnabled;
    }

    public static boolean shouldAutoEnterPip() {
        return pipEnabled && playbackActive;
    }

    public static boolean tryEnterPip(Activity activity) {
        if (activity == null || activity.isFinishing() || activity.isDestroyed()) {
            return false;
        }
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            return false;
        }
        if (!activity.getPackageManager().hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE)) {
            return false;
        }
        try {
            int w = aspectW > 0 ? aspectW : 16;
            int h = aspectH > 0 ? aspectH : 9;
            // Clamp rational to Android's allowed range [1/2.39, 2.39/1]
            double ratio = (double) w / (double) h;
            if (ratio < 0.45) { w = 9; h = 16; }
            if (ratio > 2.35) { w = 21; h = 9; }
            PictureInPictureParams params = new PictureInPictureParams.Builder()
                .setAspectRatio(new Rational(w, h))
                .build();
            return activity.enterPictureInPictureMode(params);
        } catch (Exception e) {
            return false;
        }
    }

    public static void notifyPipChanged(boolean inPip) {
        if (activeInstance != null) {
            JSObject data = new JSObject();
            data.put("active", inPip);
            activeInstance.notifyListeners("pipModeChanged", data);
        }
    }

    @PluginMethod
    public void setPipState(PluginCall call) {
        pipEnabled = call.getBoolean("enabled", true);
        playbackActive = call.getBoolean("playing", false);
        aspectW = call.getInt("aspectWidth", 16);
        aspectH = call.getInt("aspectHeight", 9);
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void isPipSupported(PluginCall call) {
        Activity act = getActivity();
        boolean supported = act != null
            && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            && act.getPackageManager().hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE);
        JSObject ret = new JSObject();
        ret.put("supported", supported);
        call.resolve(ret);
    }

    @PluginMethod
    public void enterPip(PluginCall call) {
        if (!pipEnabled) {
            call.reject("Picture-in-Picture is disabled in TubePlus Settings.");
            return;
        }
        aspectW = call.getInt("aspectWidth", 16);
        aspectH = call.getInt("aspectHeight", 9);
        Activity act = getActivity();
        if (act == null) {
            call.reject("Activity unavailable");
            return;
        }
        act.runOnUiThread(() -> {
            boolean entered = tryEnterPip(act);
            JSObject ret = new JSObject();
            ret.put("entered", entered);
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void openMedia3Player(PluginCall call) {
        String url = call.getString("url", "");
        String title = call.getString("title", "TubePlus Player");
        double posSec = call.getDouble("positionSeconds", 0.0);
        boolean enterPip = call.getBoolean("enterPip", false);
        if (url == null || url.trim().isEmpty()) {
            call.reject("url is required");
            return;
        }
        Activity act = getActivity();
        if (act == null) {
            call.reject("Activity unavailable");
            return;
        }
        Intent intent = new Intent(act, NativeMediaActivity.class);
        intent.putExtra(NativeMediaActivity.EXTRA_URL, url);
        intent.putExtra(NativeMediaActivity.EXTRA_TITLE, title);
        intent.putExtra(NativeMediaActivity.EXTRA_POSITION_SEC, posSec);
        intent.putExtra(NativeMediaActivity.EXTRA_AUTO_PIP, enterPip);
        act.startActivity(intent);
        call.resolve();
    }

    private File getDownloadsDir() {
        File base = getContext().getExternalFilesDir(Environment.DIRECTORY_MOVIES);
        if (base == null) {
            base = getContext().getFilesDir();
        }
        File dir = new File(base, "tubeplus_downloads");
        if (!dir.exists()) {
            dir.mkdirs();
        }
        return dir;
    }

    @PluginMethod
    public void startDownload(PluginCall call) {
        String videoId = call.getString("videoId", "");
        String urlStr = call.getString("url", "");
        String quality = call.getString("quality", "original");
        String authToken = call.getString("authToken", "");
        if (videoId.isEmpty() || urlStr.isEmpty()) {
            call.reject("videoId and url are required");
            return;
        }
        String safeId = videoId.replaceAll("[^a-zA-Z0-9_-]", "_");
        File target = new File(getDownloadsDir(), safeId + ".mp4");
        File partFile = new File(getDownloadsDir(), safeId + ".mp4.part");

        AtomicBoolean paused = new AtomicBoolean(false);
        AtomicBoolean cancelled = new AtomicBoolean(false);
        pausedFlags.put(safeId, paused);
        cancelledFlags.put(safeId, cancelled);

        JSObject started = new JSObject();
        started.put("started", true);
        started.put("filePath", target.getAbsolutePath());
        call.resolve(started);

        downloadExecutor.execute(() -> {
            HttpURLConnection conn = null;
            try {
                long existingBytes = partFile.exists() ? partFile.length() : 0L;
                StatFs stat = new StatFs(getDownloadsDir().getAbsolutePath());
                long availBytes = stat.getAvailableBytes();
                if (availBytes < 20L * 1024L * 1024L) {
                    emitDownloadEvent(videoId, "failed", 0, existingBytes, 0, 0L, quality, "", "Insufficient device storage space.");
                    return;
                }

                URL url = new URL(urlStr);
                conn = (HttpURLConnection) url.openConnection();
                conn.setInstanceFollowRedirects(true);
                conn.setConnectTimeout(15000);
                conn.setReadTimeout(30000);
                if (authToken != null && !authToken.isEmpty()) {
                    conn.setRequestProperty("Authorization", "Bearer " + authToken);
                }
                if (existingBytes > 0) {
                    conn.setRequestProperty("Range", "bytes=" + existingBytes + "-");
                }
                int code = conn.getResponseCode();
                if (code == 416) {
                    // Range not satisfiable; restart fresh
                    partFile.delete();
                    existingBytes = 0L;
                    conn.disconnect();
                    conn = (HttpURLConnection) url.openConnection();
                    conn.setInstanceFollowRedirects(true);
                    conn.setConnectTimeout(15000);
                    conn.setReadTimeout(30000);
                    if (authToken != null && !authToken.isEmpty()) {
                        conn.setRequestProperty("Authorization", "Bearer " + authToken);
                    }
                    code = conn.getResponseCode();
                }
                if (code >= 400) {
                    emitDownloadEvent(videoId, "failed", 0, existingBytes, 0, 0L, quality, "", "Server returned HTTP " + code);
                    return;
                }
                String contentType = conn.getContentType();
                if (contentType != null) {
                    String lowerCt = contentType.toLowerCase();
                    if (lowerCt.contains("text/html") || lowerCt.contains("application/json") || lowerCt.contains("text/plain")) {
                        emitDownloadEvent(videoId, "failed", 0, existingBytes, 0, 0L, quality, "", "Server returned an error page instead of a media stream.");
                        return;
                    }
                }

                boolean append = (code == HttpURLConnection.HTTP_PARTIAL && existingBytes > 0);
                long contentLen = conn.getContentLengthLong();
                long totalBytes = contentLen > 0 ? (append ? existingBytes + contentLen : contentLen) : 0L;
                if (totalBytes > 0 && availBytes < (totalBytes - existingBytes) + (10L * 1024L * 1024L)) {
                    emitDownloadEvent(videoId, "failed", 0, existingBytes, totalBytes, 0L, quality, "", "Insufficient storage for this video.");
                    return;
                }

                long downloaded = append ? existingBytes : 0L;
                try (InputStream in = conn.getInputStream();
                     FileOutputStream out = new FileOutputStream(partFile, append)) {
                    byte[] buf = new byte[16384];
                    int n;
                    long lastEmit = System.currentTimeMillis();
                    long bytesSinceLastEmit = 0L;
                    while ((n = in.read(buf)) != -1) {
                        if (cancelled.get()) {
                            partFile.delete();
                            emitDownloadEvent(videoId, "cancelled", 0, 0, totalBytes, 0L, quality, "", "Download cancelled");
                            return;
                        }
                        if (paused.get()) {
                            int pct = totalBytes > 0 ? (int) Math.min(99, (downloaded * 100L) / totalBytes) : 0;
                            emitDownloadEvent(videoId, "paused", pct, downloaded, totalBytes, 0L, quality, "", "");
                            return;
                        }
                        out.write(buf, 0, n);
                        downloaded += n;
                        bytesSinceLastEmit += n;
                        long now = System.currentTimeMillis();
                        long elapsed = now - lastEmit;
                        if (elapsed >= 300) {
                            long speedBps = (bytesSinceLastEmit * 1000L) / Math.max(1L, elapsed);
                            lastEmit = now;
                            bytesSinceLastEmit = 0L;
                            int pct = totalBytes > 0 ? (int) Math.min(99, (downloaded * 100L) / totalBytes) : 0;
                            emitDownloadEvent(videoId, "downloading", pct, downloaded, totalBytes, speedBps, quality, "", "");
                        }
                    }
                    out.flush();
                }

                if (downloaded <= 0L) {
                    if (partFile.exists()) partFile.delete();
                    emitDownloadEvent(videoId, "failed", 0, 0L, totalBytes, 0L, quality, "", "Downloaded file was empty.");
                    return;
                }
                if (target.exists()) {
                    target.delete();
                }
                if (!partFile.renameTo(target)) {
                    emitDownloadEvent(videoId, "failed", 0, downloaded, totalBytes, 0L, quality, "", "Failed finalizing downloaded file");
                    return;
                }
                String fileUri = "file://" + target.getAbsolutePath();
                emitDownloadEvent(videoId, "completed", 100, downloaded, downloaded, 0L, quality, fileUri, "");
            } catch (Exception ex) {
                emitDownloadEvent(videoId, "failed", 0, 0, 0, 0L, quality, "", ex.getMessage() != null ? ex.getMessage() : "Network interruption");
            } finally {
                if (conn != null) conn.disconnect();
            }
        });
    }

    private void emitDownloadEvent(String videoId, String status, int progress, long bytes, long total, long speedBytesPerSec, String quality, String fileUri, String error) {
        JSObject ev = new JSObject();
        ev.put("videoId", videoId);
        ev.put("status", status);
        ev.put("progress", progress);
        ev.put("bytesDownloaded", bytes);
        ev.put("totalBytes", total);
        ev.put("speedBytesPerSec", speedBytesPerSec);
        ev.put("quality", quality);
        ev.put("fileUri", fileUri);
        ev.put("error", error);
        notifyListeners("downloadProgress", ev);
    }

    @PluginMethod
    public void pauseDownload(PluginCall call) {
        String safeId = call.getString("videoId", "").replaceAll("[^a-zA-Z0-9_-]", "_");
        AtomicBoolean flag = pausedFlags.get(safeId);
        if (flag != null) {
            flag.set(true);
        }
        call.resolve();
    }

    @PluginMethod
    public void cancelDownload(PluginCall call) {
        String videoId = call.getString("videoId", "");
        String safeId = videoId.replaceAll("[^a-zA-Z0-9_-]", "_");
        AtomicBoolean cFlag = cancelledFlags.get(safeId);
        if (cFlag != null) {
            cFlag.set(true);
        }
        File target = new File(getDownloadsDir(), safeId + ".mp4");
        File part = new File(getDownloadsDir(), safeId + ".mp4.part");
        if (target.exists()) target.delete();
        if (part.exists()) part.delete();
        emitDownloadEvent(videoId, "cancelled", 0, 0, 0, 0L, "", "", "");
        call.resolve();
    }

    @PluginMethod
    public void exportDownload(PluginCall call) {
        String videoId = call.getString("videoId", "");
        String filename = call.getString("filename", "");
        if (videoId.isEmpty()) {
            call.reject("videoId is required");
            return;
        }
        String safeId = videoId.replaceAll("[^a-zA-Z0-9_-]", "_");
        File src = new File(getDownloadsDir(), safeId + ".mp4");
        if (!src.exists() || src.length() == 0L) {
            call.reject("Offline video file not found on device");
            return;
        }
        String cleanName = (filename == null || filename.trim().isEmpty())
                ? safeId + ".mp4"
                : filename.replaceAll("[<>:\"/\\\\|?*\\x00-\\x1f]", " ").trim();
        if (!cleanName.toLowerCase().endsWith(".mp4") && !cleanName.toLowerCase().endsWith(".webm") && !cleanName.toLowerCase().endsWith(".mkv")) {
            cleanName = cleanName + ".mp4";
        }
        final String targetName = cleanName;
        String lowerExportName = targetName.toLowerCase();
        final String mimeType = lowerExportName.endsWith(".webm")
                ? "video/webm"
                : lowerExportName.endsWith(".mkv")
                ? "video/x-matroska"
                : "video/mp4";
        downloadExecutor.execute(() -> {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ContentResolver resolver = getContext().getContentResolver();
                    ContentValues values = new ContentValues();
                    values.put(MediaStore.Downloads.DISPLAY_NAME, targetName);
                    values.put(MediaStore.Downloads.MIME_TYPE, mimeType);
                    values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/TubePlus");
                    values.put(MediaStore.Downloads.IS_PENDING, 1);
                    Uri itemUri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                    if (itemUri == null) {
                        call.reject("Could not create entry in Downloads folder");
                        return;
                    }
                    try (InputStream in = new FileInputStream(src);
                         OutputStream out = resolver.openOutputStream(itemUri)) {
                        if (out == null) {
                            call.reject("Could not open Downloads output stream");
                            return;
                        }
                        byte[] buf = new byte[16384];
                        int n;
                        while ((n = in.read(buf)) != -1) {
                            out.write(buf, 0, n);
                        }
                        out.flush();
                    }
                    values.clear();
                    values.put(MediaStore.Downloads.IS_PENDING, 0);
                    resolver.update(itemUri, values, null, null);
                    JSObject ret = new JSObject();
                    ret.put("exported", true);
                    ret.put("uri", itemUri.toString());
                    call.resolve(ret);
                    return;
                }
                if (Build.VERSION.SDK_INT <= Build.VERSION_CODES.P &&
                        getContext().checkSelfPermission(android.Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED) {
                    call.reject("Storage write permission is required to save downloads on Android 9 and below.");
                    return;
                }
                File pubDir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "TubePlus");
                if (!pubDir.exists()) pubDir.mkdirs();
                File dst = new File(pubDir, targetName);
                try (InputStream in = new FileInputStream(src);
                     OutputStream out = new FileOutputStream(dst)) {
                    byte[] buf = new byte[16384];
                    int n;
                    while ((n = in.read(buf)) != -1) {
                        out.write(buf, 0, n);
                    }
                    out.flush();
                }
                JSObject ret = new JSObject();
                ret.put("exported", true);
                ret.put("uri", "file://" + dst.getAbsolutePath());
                call.resolve(ret);
            } catch (Exception ex) {
                call.reject(ex.getMessage() != null ? ex.getMessage() : "Export failed");
            }
        });
    }

    @PluginMethod
    public void deleteDownload(PluginCall call) {
        String safeId = call.getString("videoId", "").replaceAll("[^a-zA-Z0-9_-]", "_");
        AtomicBoolean cFlag = cancelledFlags.get(safeId);
        if (cFlag != null) cFlag.set(true);
        File target = new File(getDownloadsDir(), safeId + ".mp4");
        File part = new File(getDownloadsDir(), safeId + ".mp4.part");
        boolean deleted = (!target.exists() || target.delete()) && (!part.exists() || part.delete());
        JSObject ret = new JSObject();
        ret.put("deleted", deleted);
        call.resolve(ret);
    }

    @PluginMethod
    public void getStorageStats(PluginCall call) {
        File dir = getDownloadsDir();
        long used = 0L;
        int count = 0;
        File[] files = dir.listFiles();
        if (files != null) {
            for (File f : files) {
                if (f.isFile() && f.getName().endsWith(".mp4")) {
                    used += f.length();
                    count++;
                }
            }
        }
        StatFs stat = new StatFs(dir.getAbsolutePath());
        JSObject ret = new JSObject();
        ret.put("usedBytes", used);
        ret.put("availableBytes", stat.getAvailableBytes());
        ret.put("fileCount", count);
        call.resolve(ret);
    }
}
