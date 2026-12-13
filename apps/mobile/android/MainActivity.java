package org.zhongshengxiang.mobile.beta;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Bundle;
import android.view.WindowInsets;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.Arrays;

/** Offline host for the existing four-tab read-only app. No network or storage permissions. */
public final class MainActivity extends Activity {
    private static final int PICK_DOCUMENT = 1;
    private ValueCallback<Uri[]> pending;
    private WebView web;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().setDecorFitsSystemWindows(false);
        FrameLayout frame = new FrameLayout(this);
        frame.setOnApplyWindowInsetsListener((view, insets) -> {
            Insets bars = insets.getInsets(WindowInsets.Type.systemBars() |
                WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
            return WindowInsets.CONSUMED;
        });
        web = new WebView(this);
        frame.addView(web);
        setContentView(frame);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setBlockNetworkLoads(true);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback,
                                                       FileChooserParams params) {
                if (pending != null || params.getMode() != FileChooserParams.MODE_OPEN) return false;
                boolean image = Arrays.asList(params.getAcceptTypes()).contains("image/*");
                // Android document providers do not agree on the MIME type for .zsx.json.
                Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                    .setType(image ? "image/*" : "*/*").putExtra(Intent.EXTRA_LOCAL_ONLY, true);
                try {
                    startActivityForResult(intent, PICK_DOCUMENT);
                    pending = callback;
                    return true;
                } catch (ActivityNotFoundException unavailable) {
                    return false;
                }
            }
        });
        try (InputStream input = getAssets().open("index.html")) {
            ByteArrayOutputStream html = new ByteArrayOutputStream();
            byte[] buffer = new byte[8192];
            int n;
            while ((n = input.read(buffer)) != -1) html.write(buffer, 0, n);
            web.loadDataWithBaseURL("https://appassets.androidplatform.net/", html.toString("UTF-8"),
                "text/html", "UTF-8", null);
        } catch (IOException e) {
            throw new IllegalStateException("Missing mobile application", e);
        }
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request != PICK_DOCUMENT || pending == null) return;
        ValueCallback<Uri[]> callback = pending;
        pending = null;
        Uri uri = result == RESULT_OK && data != null ? data.getData() : null;
        callback.onReceiveValue(uri != null && "content".equals(uri.getScheme())
            && checkCallingOrSelfUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
                == android.content.pm.PackageManager.PERMISSION_GRANTED ? new Uri[]{uri} : null);
    }

    @Override protected void onDestroy() {
        if (pending != null) pending.onReceiveValue(null);
        web.destroy();
        super.onDestroy();
    }
}
