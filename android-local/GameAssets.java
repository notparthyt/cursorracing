package io.github.notparthyt.cursorracing;

import java.net.URI;
import java.util.regex.Pattern;

/** Shared by the navigation delegate and the asset interceptor. No path decoding or filesystem access. */
final class GameAssets {
    static final String ORIGIN = "https://cursorracing.invalid";
    private static final Pattern PATH = Pattern.compile("/[A-Za-z0-9_./-]+");

    static String resolve(String method, String url, boolean navigation) {
        if (!"GET".equals(method) || !url.startsWith(ORIGIN + "/")) return null;
        final String path;
        try {
            path = URI.create(url).getRawPath();
        } catch (IllegalArgumentException invalid) {
            return null;
        }
        if ("/".equals(path) || "/play".equals(path) || "/play/".equals(path) || "/play.html".equals(path)) {
            return "play.html";
        }
        if (navigation || path == null || !PATH.matcher(path).matches()
                || path.contains("/.") || path.contains("//")) return null;
        return path.substring(1);
    }

    static String mime(String path) {
        switch (path.substring(path.lastIndexOf('.') + 1)) {
            case "html": return "text/html";
            case "css": return "text/css";
            case "js": return "text/javascript";
            case "json": return "application/json";
            case "webmanifest": return "application/manifest+json";
            case "wasm": return "application/wasm";
            case "woff2": return "font/woff2";
            case "glb": return "model/gltf-binary";
            case "webp": return "image/webp";
            case "jpg": return "image/jpeg";
            case "svg": return "image/svg+xml";
            case "png": return "image/png";
            case "ico": return "image/x-icon";
            case "wav": return "audio/wav";
            case "txt": return "text/plain";
            default: return "application/octet-stream";
        }
    }
}
