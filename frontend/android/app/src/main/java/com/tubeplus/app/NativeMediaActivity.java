package com.tubeplus.app;

import android.app.PictureInPictureParams;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.StatFs;
import android.util.Rational;

import androidx.annotation.OptIn;
import androidx.media3.common.MediaItem;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.VideoSize;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.ui.PlayerView;

import android.os.Bundle;
import android.view.View;
import android.widget.ImageButton;
import android.widget.ProgressBar;
import android.widget.TextView;

import androidx.appcompat.app.AppCompatActivity;

public class NativeMediaActivity extends AppCompatActivity {
    public static final String EXTRA_URL = "url";
    public static final String EXTRA_TITLE = "title";
    public static final String EXTRA_POSITION_SEC = "positionSeconds";
    public static final String EXTRA_AUTO_PIP = "enterPip";

    private ExoPlayer player;
    private PlayerView playerView;
    private ProgressBar loadingIndicator;
    private TextView errorView;
    private View controlsBar;
    private boolean pipSupported = false;
    private int videoAspectW = 16;
    private int videoAspectH = 9;

    @OptIn(markerClass = UnstableApi.class)
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        pipSupported = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            && getPackageManager().hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE);

        android.widget.FrameLayout root = new android.widget.FrameLayout(this);
        root.setBackgroundColor(0xFF000000);

        playerView = new PlayerView(this);
        playerView.setLayoutParams(new android.widget.FrameLayout.LayoutParams(
            android.widget.FrameLayout.LayoutParams.MATCH_PARENT,
            android.widget.FrameLayout.LayoutParams.MATCH_PARENT
        ));
        playerView.setShowNextButton(false);
        playerView.setShowPreviousButton(false);
        root.addView(playerView);

        loadingIndicator = new ProgressBar(this);
        android.widget.FrameLayout.LayoutParams loadParams = new android.widget.FrameLayout.LayoutParams(
            android.widget.FrameLayout.LayoutParams.WRAP_CONTENT,
            android.widget.FrameLayout.LayoutParams.WRAP_CONTENT
        );
        loadParams.gravity = android.view.Gravity.CENTER;
        root.addView(loadingIndicator, loadParams);

        errorView = new TextView(this);
        errorView.setTextColor(0xFFFFFFFF);
        errorView.setPadding(48, 48, 48, 48);
        errorView.setVisibility(View.GONE);
        android.widget.FrameLayout.LayoutParams errParams = new android.widget.FrameLayout.LayoutParams(
            android.widget.FrameLayout.LayoutParams.WRAP_CONTENT,
            android.widget.FrameLayout.LayoutParams.WRAP_CONTENT
        );
        errParams.gravity = android.view.Gravity.CENTER;
        root.addView(errorView, errParams);

        android.widget.LinearLayout topBar = new android.widget.LinearLayout(this);
        topBar.setOrientation(android.widget.LinearLayout.HORIZONTAL);
        topBar.setPadding(24, 36, 24, 24);
        topBar.setBackgroundColor(0x66000000);
        topBar.setGravity(android.view.Gravity.CENTER_VERTICAL);

        ImageButton closeBtn = new ImageButton(this);
        closeBtn.setImageResource(android.R.drawable.ic_menu_close_clear_cancel);
        closeBtn.setBackgroundColor(0x00000000);
        closeBtn.setColorFilter(0xFFFFFFFF);
        closeBtn.setContentDescription("Close player");
        closeBtn.setOnClickListener(v -> finish());
        topBar.addView(closeBtn);

        TextView titleView = new TextView(this);
        titleView.setText(getIntent().getStringExtra(EXTRA_TITLE) != null ? getIntent().getStringExtra(EXTRA_TITLE) : "TubePlus Player");
        titleView.setTextColor(0xFFFFFFFF);
        titleView.setTextSize(15);
        titleView.setPadding(24, 0, 24, 0);
        android.widget.LinearLayout.LayoutParams titleParams = new android.widget.LinearLayout.LayoutParams(
            0, android.widget.LinearLayout.LayoutParams.WRAP_CONTENT, 1f
        );
        topBar.addView(titleView, titleParams);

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
        android.widget.FrameLayout.LayoutParams barParams = new android.widget.FrameLayout.LayoutParams(
            android.widget.FrameLayout.LayoutParams.MATCH_PARENT,
            android.widget.FrameLayout.LayoutParams.WRAP_CONTENT
        );
        barParams.gravity = android.view.Gravity.TOP;
        root.addView(topBar, barParams);

        setContentView(root);

        initPlayer(getIntent());

        if (getIntent().getBooleanExtra(EXTRA_AUTO_PIP, false) && pipSupported) {
            root.postDelayed(this::triggerPip, 250);
        }
    }

    private void initPlayer(Intent intent) {
        String url = intent.getStringExtra(EXTRA_URL);
        if (url == null || url.trim().isEmpty()) {
            loadingIndicator.setVisibility(View.GONE);
            errorView.setText("No authorized media URL provided.");
            errorView.setVisibility(View.VISIBLE);
            return;
        }
        long startPosMs = Math.max(0L, (long) (intent.getDoubleExtra(EXTRA_POSITION_SEC, 0.0) * 1000.0));

        if (player != null) {
            player.release();
        }
        player = new ExoPlayer.Builder(this).build();
        playerView.setPlayer(player);
        player.addListener(new Player.Listener() {
            @Override
            public void onPlaybackStateChanged(int playbackState) {
                loadingIndicator.setVisibility(playbackState == Player.STATE_BUFFERING ? View.VISIBLE : View.GONE);
            }

            @Override
            public void onVideoSizeChanged(VideoSize videoSize) {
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
            public void onPlayerError(PlaybackException error) {
                loadingIndicator.setVisibility(View.GONE);
                errorView.setText("Playback error: " + (error.getMessage() != null ? error.getMessage() : "Unable to play media"));
                errorView.setVisibility(View.VISIBLE);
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
    public void onPictureInPictureModeChanged(boolean isInPictureInPictureMode, android.content.res.Configuration newConfig) {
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
        if (player != null) {
            player.release();
            player = null;
        }
        super.onDestroy();
    }
}
