package com.tubeplus.app;

import android.content.res.Configuration;
import android.os.Bundle;
import android.webkit.CookieManager;
import android.webkit.WebSettings;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(TubePlusNativePlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        configureWebViewForMedia();
    }

    private void configureWebViewForMedia() {
        if (bridge == null || bridge.getWebView() == null) return;
        WebView webView = bridge.getWebView();
        WebSettings settings = webView.getSettings();
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(true);
        settings.setDomStorageEnabled(true);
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
