package com.twentyfiveai.studio;

import android.app.Activity;
import android.os.Bundle;
import android.provider.Settings;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;

public class MainActivity extends Activity {
    private WebView web;

    public class DeviceBridge {
        @JavascriptInterface
        public String getDeviceHash() {
            try {
                String androidId = Settings.Secure.getString(
                    getContentResolver(),
                    Settings.Secure.ANDROID_ID
                );

                if (androidId == null || androidId.isEmpty()) return "";

                MessageDigest digest = MessageDigest.getInstance("SHA-256");
                byte[] bytes = digest.digest(
                    ("25AI_DEVICE_V1:" + androidId)
                    .getBytes(StandardCharsets.UTF_8)
                );

                StringBuilder result = new StringBuilder();
                for (byte b : bytes) {
                    result.append(String.format("%02x", b & 0xff));
                }
                return result.toString();
            } catch (Exception e) {
                return "";
            }
        }
    }

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        web = new WebView(this);
        web.setBackgroundColor(0xFF07110D);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.addJavascriptInterface(new DeviceBridge(), "AndroidDevice");

        web.setWebViewClient(new WebViewClient());
        web.setWebChromeClient(new WebChromeClient());

        setContentView(web);
        web.loadUrl("file:///android_asset/index.html");
    }

    @Override
    public void onBackPressed() {
        if (web != null && web.canGoBack()) {
            web.goBack();
        } else {
            super.onBackPressed();
        }
    }
}
