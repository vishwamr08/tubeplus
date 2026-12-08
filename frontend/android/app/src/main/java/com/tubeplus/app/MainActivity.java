package com.tubeplus.app;

import android.content.res.Configuration;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.view.Window;
import android.webkit.CookieManager;
import android.webkit.WebSettings;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(TubePlusNativePlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        styleSystemBars();
        configureWebViewForMedia();
    }

    private void styleSystemBars() {
        Window window = getWindow();
        if (window == null) return;
        int darkBg = Color.parseColor("#0F0F0F");
        if (Build.VERSION.SDK_INT < 35) {
            window.setStatusBarColor(darkBg);
            window.setNavigationBarColor(darkBg);
        }
        WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(window, window.getDecorView());
        if (controller != null) {
            controller.setAppearanceLightStatusBars(false);
            controller.setAppearanceLightNavigationBars(false);
        }
    }

    private void configureWebViewForMedia() {
        if (bridge == null || bridge.getWebView() == null) return;
        WebView webView = bridge.getWebView();
        WebSettings settings = webView.getSettings();
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(true);
        settings.setDomStorageEnabled(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true);
    }

    @Override
    public void onUserLeaveHint() {
        super.onUserLeaveHint();
        if (TubePlusNativePlugin.shouldAutoEnterPip()) {
            TubePlusNativePlugin.tryEnterPip(this);
        }
    }

    @Override
    public void onPictureInPictureModeChanged(boolean isInPictureInPictureMode, Configuration newConfig) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig);
        TubePlusNativePlugin.notifyPipChanged(isInPictureInPictureMode);
        if (bridge != null && bridge.getWebView() != null) {
            final String js = "window.dispatchEvent(new CustomEvent('tubeplus-pip-change',{detail:{active:" + isInPictureInPictureMode + "}}));";
            bridge.getWebView().post(() -> bridge.getWebView().evaluateJavascript(js, null));
        }
    }
}
