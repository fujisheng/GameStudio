package com.gamestudio.workbench;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Locale;

/**
 * Pure Java networking & validation helper for Android auto-updates.
 * Kept free of Android framework dependencies so JVM JUnit tests can verify
 * redirect chains, downgrade protection, size caps, and filename sanitization.
 */
final class AppUpdaterHelper {
    static final int MAX_REDIRECTS = 10;
    static final int MAX_MANIFEST_BYTES = 2 * 1024 * 1024;
    static final int CONNECT_TIMEOUT_MS = 15_000;
    static final int MANIFEST_READ_TIMEOUT_MS = 20_000;
    static final int APK_READ_TIMEOUT_MS = 45_000;

    static final class ManifestFetchResult {
        final int status;
        final String body;
        final String finalUrl;

        ManifestFetchResult(int status, String body, String finalUrl) {
            this.status = status;
            this.body = body;
            this.finalUrl = finalUrl;
        }
    }

    static final class RedirectConnectionResult {
        final HttpURLConnection connection;
        final int status;
        final String finalUrl;

        RedirectConnectionResult(HttpURLConnection connection, int status, String finalUrl) {
            this.connection = connection;
            this.status = status;
            this.finalUrl = finalUrl;
        }
    }

    private AppUpdaterHelper() {}

    static boolean isRedirectStatus(int status) {
        return status == HttpURLConnection.HTTP_MOVED_PERM
            || status == HttpURLConnection.HTTP_MOVED_TEMP
            || status == HttpURLConnection.HTTP_SEE_OTHER
            || status == 307
            || status == 308;
    }

    static URL validateInitialUrl(String rawUrl) throws IOException {
        if (rawUrl == null || rawUrl.trim().isEmpty()) {
            throw new IOException("更新地址不能为空");
        }
        URL url = new URL(rawUrl.trim());
        String proto = url.getProtocol();
        if (!"https".equalsIgnoreCase(proto) && !"http".equalsIgnoreCase(proto)) {
            throw new IOException("不支持的更新协议: " + proto);
        }
        if (url.getUserInfo() != null && !url.getUserInfo().isEmpty()) {
            throw new IOException("更新地址不允许内嵌认证凭据");
        }
        return url;
    }

    static URL validateRedirectUrl(URL currentUrl, String location, boolean initialWasHttps)
        throws IOException {
        if (location == null || location.trim().isEmpty()) {
            throw new IOException("更新重定向缺少 Location 地址");
        }
        URL nextUrl = new URL(currentUrl, location.trim());
        String nextProto = nextUrl.getProtocol();
        if (!"https".equalsIgnoreCase(nextProto) && !"http".equalsIgnoreCase(nextProto)) {
            throw new IOException("更新重定向协议非法: " + nextProto);
        }
        if (initialWasHttps && !"https".equalsIgnoreCase(nextProto)) {
            throw new IOException("已阻止 HTTPS 更新源降级重定向到明文 HTTP: " + nextUrl.getHost());
        }
        if (nextUrl.getUserInfo() != null && !nextUrl.getUserInfo().isEmpty()) {
            throw new IOException("更新重定向地址不允许内嵌认证凭据");
        }
        return nextUrl;
    }

    static RedirectConnectionResult openFollowingRedirects(
        String rawUrl,
        String acceptHeader,
        String userAgent,
        int connectTimeoutMs,
        int readTimeoutMs
    ) throws IOException {
        URL currentUrl = validateInitialUrl(rawUrl);
        boolean initialWasHttps = "https".equalsIgnoreCase(currentUrl.getProtocol());
        HttpURLConnection conn = null;

        for (int hop = 0; hop <= MAX_REDIRECTS; hop++) {
            conn = (HttpURLConnection) currentUrl.openConnection();
            conn.setConnectTimeout(connectTimeoutMs);
            conn.setReadTimeout(readTimeoutMs);
            conn.setInstanceFollowRedirects(false);
            conn.setRequestMethod("GET");
            conn.setRequestProperty("Cache-Control", "no-cache");
            conn.setRequestProperty("Accept", acceptHeader);
            conn.setRequestProperty("User-Agent", userAgent);

            int status = conn.getResponseCode();
            if (isRedirectStatus(status)) {
                String location = conn.getHeaderField("Location");
                conn.disconnect();
                conn = null;
                currentUrl = validateRedirectUrl(currentUrl, location, initialWasHttps);
                continue;
            }
            return new RedirectConnectionResult(conn, status, currentUrl.toString());
        }

        throw new IOException("更新重定向次数超过上限（" + MAX_REDIRECTS + " 次）");
    }

    static ManifestFetchResult fetchManifestText(String rawUrl, String userAgent, int timeoutMs)
        throws IOException {
        int effectiveTimeout = timeoutMs > 0 ? timeoutMs : MANIFEST_READ_TIMEOUT_MS;
        RedirectConnectionResult result = openFollowingRedirects(
            rawUrl,
            "application/json",
            userAgent,
            Math.min(CONNECT_TIMEOUT_MS, effectiveTimeout),
            effectiveTimeout
        );
        HttpURLConnection conn = result.connection;
        try {
            InputStream stream = result.status >= 200 && result.status < 300
                ? conn.getInputStream()
                : conn.getErrorStream();
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            if (stream != null) {
                try (InputStream in = stream) {
                    byte[] buf = new byte[8 * 1024];
                    int total = 0;
                    int n;
                    while ((n = in.read(buf)) != -1) {
                        total += n;
                        if (total > MAX_MANIFEST_BYTES) {
                            throw new IOException("更新清单体积超过 2 MB 上限");
                        }
                        out.write(buf, 0, n);
                    }
                }
            }
            String body = new String(out.toByteArray(), StandardCharsets.UTF_8);
            return new ManifestFetchResult(result.status, body, result.finalUrl);
        } finally {
            conn.disconnect();
        }
    }

    static boolean isValidSha256Hex(String sha256) {
        return sha256 != null && sha256.trim().toLowerCase(Locale.ROOT).matches("^[a-f0-9]{64}$");
    }

    static String sanitizeVersionLabel(String versionLabel) {
        if (versionLabel == null || versionLabel.trim().isEmpty()) {
            return "latest";
        }
        String sanitized = versionLabel.trim().replaceAll("[^A-Za-z0-9._-]", "_");
        while (sanitized.contains("..")) {
            sanitized = sanitized.replace("..", "_");
        }
        return sanitized.isEmpty() ? "latest" : sanitized;
    }

    static String toHex(byte[] bytes) {
        StringBuilder sb = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) {
            sb.append(String.format(Locale.ROOT, "%02x", b));
        }
        return sb.toString();
    }
}
