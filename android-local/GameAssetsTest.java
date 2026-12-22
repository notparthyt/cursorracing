package io.github.notparthyt.cursorracing;

public final class GameAssetsTest {
    public static void main(String[] args) {
        String origin = GameAssets.ORIGIN;
        for (String route : new String[]{"/", "/play", "/play/", "/play.html", "/play?track=spa_fenryr_2025#start"}) {
            check("play.html".equals(GameAssets.resolve("GET", origin + route, true)), route);
        }
        for (String url : new String[]{"http://cursorracing.invalid/play", origin + ".example/play",
                origin + "@example.org/play", "file:///android_asset/game/play.html", "content://external/play",
                "javascript:void(0)", "intent://play", origin + ":444/play", origin + "/../secret",
                origin + "/%2e%2e/secret", origin + "/cars\\..\\secret", origin + "//secret", origin + "/.env"}) {
            check(GameAssets.resolve("GET", url, false) == null, url);
        }
        check(GameAssets.resolve("POST", origin + "/play", false) == null, "write");
        String script = origin + "/_next/static/chunks/app/page-a.js?v=1";
        check(GameAssets.resolve("GET", script, true) == null, "script navigation");
        check("_next/static/chunks/app/page-a.js".equals(GameAssets.resolve("GET", script, false)), "query");
        check("application/wasm".equals(GameAssets.mime("decoder.wasm")), "Wasm");
        check("text/javascript".equals(GameAssets.mime("worker.js")), "worker");
        System.out.println("Local route, MIME and isolation policy checks passed");
    }

    private static void check(boolean value, String detail) {
        if (!value) throw new AssertionError(detail);
    }
}
