package com.richardnajem.roomdeck;

import android.net.Uri;
import android.net.http.SslError;
import android.os.Bundle;
import android.webkit.SslErrorHandler;
import android.webkit.WebView;
import android.widget.Toast;

import androidx.activity.OnBackPressedCallback;

import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;

public class MainActivity extends BridgeActivity {
    private long lastBackPress = 0;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(BridgeDiscoveryPlugin.class);
        registerPlugin(WakeOnLanPlugin.class);
        registerPlugin(QrScanPlugin.class);
        registerPlugin(AppUpdatePlugin.class);
        super.onCreate(savedInstanceState);
        // The bridge uses a local certificate. Accept it for private LAN addresses even when
        // the phone has not installed the RoomDeck certificate yet. Other hosts stay strict.
        this.bridge.getWebView().setWebViewClient(new BridgeWebViewClient(this.bridge) {
            @Override
            public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
                if (error != null && isLocalUrl(error.getUrl())) handler.proceed();
                else super.onReceivedSslError(view, handler, error);
            }
        });
        // Android 15+ ignores onBackPressed(). Use the back dispatcher so Back always
        // closes an open menu first, and only a second Back within 2 seconds exits the app.
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                WebView webView = bridge != null ? bridge.getWebView() : null;
                if (webView == null) {
                    exitOnSecondBack();
                    return;
                }
                webView.evaluateJavascript(
                    "(function(){try{return window.roomdeckBack ? String(window.roomdeckBack()) : 'false';}catch(e){return 'false';}})()",
                    value -> {
                        if (!"true".equals(value)) exitOnSecondBack();
                    }
                );
            }
        });
    }

    private void exitOnSecondBack() {
        long now = System.currentTimeMillis();
        if (now - lastBackPress < 2000) {
            lastBackPress = 0;
            finish();
        } else {
            lastBackPress = now;
            Toast.makeText(this, "Press Back again to exit", Toast.LENGTH_SHORT).show();
        }
    }

    private static boolean isLocalUrl(String url) {
        if (url == null) return false;
        String host = Uri.parse(url).getHost();
        if (host == null) return false;
        if (host.equals("localhost") || host.endsWith(".local")) return true;
        if (host.matches("(10|127)\\.\\d+\\.\\d+\\.\\d+")) return true;
        if (host.matches("192\\.168\\.\\d+\\.\\d+")) return true;
        return host.matches("172\\.(1[6-9]|2\\d|3[01])\\.\\d+\\.\\d+");
    }
}
