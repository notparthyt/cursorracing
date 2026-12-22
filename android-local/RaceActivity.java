package io.github.notparthyt.cursorracing;

import android.app.Activity;
import android.content.res.AssetManager;
import android.os.Bundle;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.HashMap;
import java.util.Map;

public final class RaceActivity extends Activity {
    private WebView game;

    private static final class OfflineClient extends WebViewClient {
        private final AssetManager assets;

        OfflineClient(AssetManager assets) {
            this.assets = assets;
        }

        @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            return !request.isForMainFrame() ||
                GameAssets.resolve(request.getMethod(), request.getUrl().toString(), true) == null;
        }

        @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            String path = GameAssets.resolve(request.getMethod(), request.getUrl().toString(), request.isForMainFrame());
            if (path != null) {
                try {
                    InputStream data = assets.open("game/" + path, AssetManager.ACCESS_STREAMING);
                    Map<String, String> headers = new HashMap<>();
                    headers.put("X-Content-Type-Options", "nosniff");
                    headers.put("Content-Security-Policy", "default-src 'self'; connect-src 'self' blob: data:; "
                        + "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; worker-src 'self' blob:; "
                        + "style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob: data:; "
                        + "frame-src 'none'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'none'");
                    String mime = GameAssets.mime(path);
                    return new WebResourceResponse(mime, mime.startsWith("text/") ? "UTF-8" : null,
                        200, "OK", headers, data);
                } catch (IOException missing) {
                    // An unavailable asset must never fall through to a network request.
                }
            }
            return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found", null,
                new ByteArrayInputStream(new byte[0]));
        }
    }

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        game = new WebView(this);
        WebSettings settings = game.getSettings();
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setBlockNetworkLoads(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        game.setWebViewClient(new OfflineClient(getAssets()));
        setContentView(game);
        game.loadUrl(GameAssets.ORIGIN + "/play");
    }

    @Override protected void onPause() {
        game.onPause();
        game.pauseTimers();
        super.onPause();
    }

    @Override protected void onResume() {
        super.onResume();
        game.resumeTimers();
        game.onResume();
    }

    @Override protected void onDestroy() {
        ((android.view.ViewGroup) game.getParent()).removeView(game);
        game.destroy();
        super.onDestroy();
    }
}
