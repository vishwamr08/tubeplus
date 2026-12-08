package com.tubeplus.app;

import android.app.AlertDialog;
import android.app.PictureInPictureParams;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.Rational;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageButton;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;

import androidx.annotation.NonNull;
import androidx.annotation.OptIn;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.Format;
import androidx.media3.common.MediaItem;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.TrackGroup;
import androidx.media3.common.TrackSelectionOverride;
import androidx.media3.common.Tracks;
import androidx.media3.common.VideoSize;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.trackselection.DefaultTrackSelector;
import androidx.media3.ui.PlayerView;

import java.util.ArrayList;
import java.util.List;

@OptIn(markerClass = UnstableApi.class)
public class NativeMediaActivity extends AppCompatActivity {
    public static final String EXTRA_URL = "url";
    public static final String EXTRA_TITLE = "title";
    public static final String EXTRA_POSITION_SEC = "positionSeconds";
    public static final String EXTRA_AUTO_PIP = "enterPip";

    private ExoPlayer player;
    private DefaultTrackSelector trackSelector;
    private PlayerView playerView;
    private ProgressBar loadingIndicator;
    private LinearLayout errorContainer;
    private TextView errorView;
    private View controlsBar;
    private boolean pipSupported = false;
    private int videoAspectW = 16;
    private int videoAspectH = 9;
    private float currentSpeed = 1.0f;
    private boolean hadPlaybackError = false;
    private boolean isLandscapeLocked = false;
    private ConnectivityManager connectivityManager;
    private ConnectivityManager.NetworkCallback networkCallback;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        pipSupported = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            && getPackageManager().hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE);

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(0xFF000000);

        playerView = new PlayerView(this);
        playerView.setLayoutParams(new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT,
            FrameLayout.LayoutParams.MATCH_PARENT
        ));
        playerView.setShowNextButton(false);
        playerView.setShowPreviousButton(false);
        root.addView(playerView);

        loadingIndicator = new ProgressBar(this);
        FrameLayout.LayoutParams loadParams = new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.WRAP_CONTENT,
            FrameLayout.LayoutParams.WRAP_CONTENT
        );
        loadParams.gravity = Gravity.CENTER;
        root.addView(loadingIndicator, loadParams);

        errorContainer = new LinearLayout(this);
        errorContainer.setOrientation(LinearLayout.VERTICAL);
        errorContainer.setGravity(Gravity.CENTER);
        errorContainer.setPadding(48, 48, 48, 48);
        errorContainer.setBackgroundColor(0xCC000000);
        errorContainer.setVisibility(View.GONE);

        errorView = new TextView(this);
        errorView.setTextColor(0xFFFFFFFF);
        errorView.setGravity(Gravity.CENTER);
        errorView.setTextSize(14);
        errorContainer.addView(errorView);

        Button retryBtn = new Button(this);
        retryBtn.setText("Retry Playback");
        retryBtn.setOnClickListener(v -> retryPlayback());
        LinearLayout.LayoutParams retryParams = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        );
        retryParams.topMargin = 24;
        errorContainer.addView(retryBtn, retryParams);

        FrameLayout.LayoutParams errParams = new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT,
            FrameLayout.LayoutParams.MATCH_PARENT
        );
        root.addView(errorContainer, errParams);

        LinearLayout topBar = new LinearLayout(this);
        topBar.setOrientation(LinearLayout.HORIZONTAL);
        topBar.setPadding(24, 36, 24, 24);
        topBar.setBackgroundColor(0x88000000);
        topBar.setGravity(Gravity.CENTER_VERTICAL);

        ImageButton closeBtn = new ImageButton(this);
        closeBtn.setImageResource(android.R.drawable.ic_menu_close_clear_cancel);
        closeBtn.setBackgroundColor(0x00000000);
        closeBtn.setColorFilter(0xFFFFFFFF);
        closeBtn.setContentDescription("Close player");
        closeBtn.setOnClickListener(v -> finish());
        topBar.addView(closeBtn);

        TextView titleView = new TextView(this);
        String title = getIntent().getStringExtra(EXTRA_TITLE);
        titleView.setText(title != null && !title.isEmpty() ? title : "TubePlus Player");
        titleView.setTextColor(0xFFFFFFFF);
        titleView.setTextSize(15);
        titleView.setSingleLine(true);
        titleView.setPadding(24, 0, 16, 0);
        LinearLayout.LayoutParams titleParams = new LinearLayout.LayoutParams(
            0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f
        );
        topBar.addView(titleView, titleParams);

        Button speedBtn = makeTopChip("1.0x");
        speedBtn.setOnClickListener(v -> showSpeedDialog(speedBtn));
        topBar.addView(speedBtn);

        Button tracksBtn = makeTopChip("Tracks");
        tracksBtn.setOnClickListener(v -> showTracksDialog());
        topBar.addView(tracksBtn);

        Button rotateBtn = makeTopChip("Rotate");
        rotateBtn.setOnClickListener(v -> toggleOrientation());
        topBar.addView(rotateBtn);

        if (pipSupported) {
            ImageButton pipBtn = new ImageButton(this);
            pipBtn.setImageResource(android.R.drawable.ic_menu_crop);
            pipBtn.setBackgroundColor(0x00000000);
            pipBtn.setColorFilter(0xFFFFFFFF);
            pipBtn.setContentDescription("Enter Picture-in-Picture");
            pipBtn.setOnClickListener(v -> triggerPip());
            topBar.addView(pipBtn);
        }

        controlsBar = topBar;
        FrameLayout.LayoutParams barParams = new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT,
            FrameLayout.LayoutParams.WRAP_CONTENT
        );
        barParams.gravity = Gravity.TOP;
        root.addView(topBar, barParams);

        setContentView(root);
        registerNetworkRecovery();
        initPlayer(getIntent());

        if (getIntent().getBooleanExtra(EXTRA_AUTO_PIP, false) && pipSupported) {
            root.postDelayed(this::triggerPip, 250);
        }
    }

    private Button makeTopChip(String label) {
        Button btn = new Button(this);
        btn.setText(label);
        btn.setTextColor(0xFFFFFFFF);
        btn.setTextSize(12);
        btn.setAllCaps(false);
        btn.setBackgroundColor(0x44FFFFFF);
        btn.setPadding(20, 8, 20, 8);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        );
        lp.leftMargin = 10;
        btn.setLayoutParams(lp);
        return btn;
    }

    private void initPlayer(Intent intent) {
        String url = intent.getStringExtra(EXTRA_URL);
        if (url == null || url.trim().isEmpty()) {
            loadingIndicator.setVisibility(View.GONE);
            errorView.setText("No authorized media URL provided.");
            errorContainer.setVisibility(View.VISIBLE);
            return;
        }
        long startPosMs = Math.max(0L, (long) (intent.getDoubleExtra(EXTRA_POSITION_SEC, 0.0) * 1000.0));

        if (player != null) {
            player.release();
        }
        trackSelector = new DefaultTrackSelector(this);
        trackSelector.setParameters(
            trackSelector.buildUponParameters()
                .setAllowVideoMixedMimeTypeAdaptiveness(true)
                .setAllowAudioMixedMimeTypeAdaptiveness(true)
        );

        AudioAttributes audioAttributes = new AudioAttributes.Builder()
            .setUsage(C.USAGE_MEDIA)
            .setContentType(C.AUDIO_CONTENT_TYPE_MOVIE)
            .build();

        player = new ExoPlayer.Builder(this)
            .setTrackSelector(trackSelector)
            .build();
        player.setAudioAttributes(audioAttributes, true);
        playerView.setPlayer(player);
        hadPlaybackError = false;
        errorContainer.setVisibility(View.GONE);

        player.addListener(new Player.Listener() {
            @Override
            public void onPlaybackStateChanged(int playbackState) {
                loadingIndicator.setVisibility(playbackState == Player.STATE_BUFFERING ? View.VISIBLE : View.GONE);
                if (playbackState == Player.STATE_READY) {
                    hadPlaybackError = false;
                    errorContainer.setVisibility(View.GONE);
                }
            }

            @Override
            public void onVideoSizeChanged(@NonNull VideoSize videoSize) {
                if (videoSize.width > 0 && videoSize.height > 0) {
                    double ratio = (double) videoSize.width / (double) videoSize.height;
                    if (ratio < 0.45) {
                        videoAspectW = 9;
                        videoAspectH = 19;
                    } else if (ratio > 2.35) {
                        videoAspectW = 21;
                        videoAspectH = 9;
                    } else {
                        videoAspectW = videoSize.width;
                        videoAspectH = videoSize.height;
                    }
                }
            }

            @Override
            public void onPlayerError(@NonNull PlaybackException error) {
                hadPlaybackError = true;
                loadingIndicator.setVisibility(View.GONE);
                errorView.setText(classifyMedia3Error(error));
                errorContainer.setVisibility(View.VISIBLE);
            }
        });

        MediaItem mediaItem = MediaItem.fromUri(Uri.parse(url));
        player.setMediaItem(mediaItem);
        if (startPosMs > 0) {
            player.seekTo(startPosMs);
        }
        player.setPlayWhenReady(true);
        player.prepare();
    }

    private String classifyMedia3Error(PlaybackException error) {
        int code = error.errorCode;
        if (code >= PlaybackException.ERROR_CODE_IO_UNSPECIFIED && code <= PlaybackException.ERROR_CODE_IO_READ_POSITION_OUT_OF_RANGE) {
            return "Temporary network failure while loading media (" + error.getErrorCodeName() + "). Playback will retry automatically on reconnect.";
        }
        if (code >= PlaybackException.ERROR_CODE_DRM_UNSPECIFIED && code <= PlaybackException.ERROR_CODE_DRM_LICENSE_EXPIRED) {
            return "DRM or protected stream cannot be played (" + error.getErrorCodeName() + ").";
        }
        if (code >= PlaybackException.ERROR_CODE_DECODER_INIT_FAILED && code <= PlaybackException.ERROR_CODE_DECODING_FORMAT_UNSUPPORTED) {
            return "Unsupported video/audio format on this device (" + error.getErrorCodeName() + ").";
        }
        return "Playback error (" + error.getErrorCodeName() + "): " + (error.getMessage() != null ? error.getMessage() : "Unable to play media");
    }

    private void retryPlayback() {
        if (player == null) {
            initPlayer(getIntent());
            return;
        }
        hadPlaybackError = false;
        errorContainer.setVisibility(View.GONE);
        loadingIndicator.setVisibility(View.VISIBLE);
        player.prepare();
        player.setPlayWhenReady(true);
    }

    private void showSpeedDialog(Button speedBtn) {
        if (player == null) return;
        final float[] speeds = new float[]{0.5f, 0.75f, 1.0f, 1.25f, 1.5f, 2.0f};
        final String[] labels = new String[]{"0.5x", "0.75x", "1.0x (Normal)", "1.25x", "1.5x", "2.0x"};
        int checked = 2;
        for (int i = 0; i < speeds.length; i++) {
            if (Math.abs(speeds[i] - currentSpeed) < 0.05f) {
                checked = i;
                break;
            }
        }
        new AlertDialog.Builder(this)
            .setTitle("Playback Speed")
            .setSingleChoiceItems(labels, checked, (dialog, which) -> {
                currentSpeed = speeds[which];
                player.setPlaybackSpeed(currentSpeed);
                speedBtn.setText(currentSpeed + "x");
                dialog.dismiss();
            })
            .setNegativeButton("Cancel", null)
            .show();
    }

    private void showTracksDialog() {
        if (player == null || trackSelector == null) return;
        final String[] categories = new String[]{"Video Quality", "Audio Track", "Subtitles / Captions"};
        new AlertDialog.Builder(this)
            .setTitle("Track Selection")
            .setItems(categories, (dialog, which) -> {
                if (which == 0) pickTrackForType(C.TRACK_TYPE_VIDEO, "Video Quality");
                else if (which == 1) pickTrackForType(C.TRACK_TYPE_AUDIO, "Audio Track");
                else pickTrackForType(C.TRACK_TYPE_TEXT, "Subtitles / Captions");
            })
            .setNegativeButton("Close", null)
            .show();
    }

    private void pickTrackForType(int trackType, String title) {
        if (player == null || trackSelector == null) return;
        Tracks tracks = player.getCurrentTracks();
        List<String> labels = new ArrayList<>();
        List<TrackSelectionOverride> overrides = new ArrayList<>();

        labels.add(trackType == C.TRACK_TYPE_TEXT ? "Off / Auto" : "Auto (Adaptive)");
        overrides.add(null);

        for (Tracks.Group group : tracks.getGroups()) {
            if (group.getType() != trackType) continue;
            TrackGroup mediaGroup = group.getMediaTrackGroup();
            for (int i = 0; i < group.length; i++) {
                if (!group.isTrackSupported(i)) continue;
                Format fmt = group.getTrackFormat(i);
                String label;
                if (trackType == C.TRACK_TYPE_VIDEO) {
                    label = (fmt.height > 0 ? fmt.height + "p" : "Video") +
                        (fmt.bitrate > 0 ? " (" + (fmt.bitrate / 1000) + " kbps)" : "");
                } else if (trackType == C.TRACK_TYPE_AUDIO) {
                    label = (fmt.language != null ? fmt.language.toUpperCase() : "Audio") +
                        (fmt.label != null ? " • " + fmt.label : "");
                } else {
                    label = (fmt.label != null ? fmt.label : (fmt.language != null ? fmt.language.toUpperCase() : "Subtitles"));
                }
                if (group.isTrackSelected(i)) {
                    label = "✓ " + label;
                }
                labels.add(label);
                overrides.add(new TrackSelectionOverride(mediaGroup, i));
            }
        }

        new AlertDialog.Builder(this)
            .setTitle(title)
            .setItems(labels.toArray(new String[0]), (d, idx) -> {
                DefaultTrackSelector.Parameters.Builder builder = trackSelector.buildUponParameters();
                builder.clearOverridesOfType(trackType);
                if (idx == 0 && trackType == C.TRACK_TYPE_TEXT) {
                    builder.setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true);
                } else if (overrides.get(idx) != null) {
                    builder.setTrackTypeDisabled(trackType, false);
                    builder.addOverride(overrides.get(idx));
                }
                trackSelector.setParameters(builder);
                d.dismiss();
            })
            .setNegativeButton("Cancel", null)
            .show();
    }

    private void toggleOrientation() {
        isLandscapeLocked = !isLandscapeLocked;
        setRequestedOrientation(isLandscapeLocked
            ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
            : ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
        WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        if (controller != null) {
            if (isLandscapeLocked) {
                controller.hide(WindowInsetsCompat.Type.systemBars());
            } else {
                controller.show(WindowInsetsCompat.Type.systemBars());
            }
        }
    }

    private void registerNetworkRecovery() {
        try {
            connectivityManager = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
            if (connectivityManager == null) return;
            networkCallback = new ConnectivityManager.NetworkCallback() {
                @Override
                public void onAvailable(@NonNull Network network) {
                    runOnUiThread(() -> {
                        if (hadPlaybackError && player != null && !isFinishing() && !isDestroyed()) {
                            retryPlayback();
                        }
                    });
                }
            };
            NetworkRequest req = new NetworkRequest.Builder()
                .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                .build();
            connectivityManager.registerNetworkCallback(req, networkCallback);
        } catch (Exception ignored) {
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        initPlayer(intent);
    }

    private void triggerPip() {
        if (!pipSupported || isFinishing() || isDestroyed()) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            try {
                PictureInPictureParams params = new PictureInPictureParams.Builder()
                    .setAspectRatio(new Rational(videoAspectW > 0 ? videoAspectW : 16, videoAspectH > 0 ? videoAspectH : 9))
                    .build();
                enterPictureInPictureMode(params);
            } catch (Exception ignored) {
            }
        }
    }

    @Override
    public void onUserLeaveHint() {
        super.onUserLeaveHint();
        if (TubePlusNativePlugin.isPipEnabled() && player != null && player.isPlaying()) {
            triggerPip();
        }
    }

    @Override
    public void onPictureInPictureModeChanged(boolean isInPictureInPictureMode, Configuration newConfig) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig);
        if (controlsBar != null) {
            controlsBar.setVisibility(isInPictureInPictureMode ? View.GONE : View.VISIBLE);
        }
        if (playerView != null) {
            playerView.setUseController(!isInPictureInPictureMode);
        }
    }

    @Override
    protected void onStop() {
        super.onStop();
        if (player != null && !isInPictureInPictureMode()) {
            player.pause();
        }
    }

    @Override
    protected void onDestroy() {
        if (connectivityManager != null && networkCallback != null) {
            try {
                connectivityManager.unregisterNetworkCallback(networkCallback);
            } catch (Exception ignored) {
            }
            networkCallback = null;
        }
        if (player != null) {
            player.release();
            player = null;
        }
        super.onDestroy();
    }
}
