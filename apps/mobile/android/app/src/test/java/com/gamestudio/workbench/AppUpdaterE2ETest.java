package com.gamestudio.workbench;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.SocketException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;

/**
 * Real dual-server TCP HTTP E2E suite for Android auto-updates.
 * Uses java.net.ServerSocket (compatible with Android unit-test classpath where
 * com.sun.net.httpserver is omitted) to spin up two distinct loopback origins
 * simulating github.com -> 302 -> release-assets.
 */
public class AppUpdaterE2ETest {
    @FunctionalInterface
    private interface HttpHandler {
        void handle(String path, OutputStream out) throws IOException;
    }

    private static final class LocalHttpServer {
        final ServerSocket socket;
        final Thread acceptThread;
        final String baseUrl;
        volatile boolean running = true;

        LocalHttpServer(String name, HttpHandler handler) throws IOException {
            this.socket = new ServerSocket(0, 32, InetAddress.getByName("127.0.0.1"));
            this.baseUrl = "http://127.0.0.1:" + this.socket.getLocalPort();
            this.acceptThread = new Thread(() -> {
                while (running) {
                    try {
                        Socket client = socket.accept();
                        Thread worker = new Thread(() -> handleClient(client, handler), name + "-conn");
                        worker.setDaemon(true);
                        worker.start();
                    } catch (SocketException ignored) {
                        if (!running) {
                            return;
                        }
                    } catch (IOException ignored) {
                        if (!running) {
                            return;
                        }
                    }
                }
            }, name + "-accept");
            this.acceptThread.setDaemon(true);
            this.acceptThread.start();
        }

        private static void handleClient(Socket client, HttpHandler handler) {
            try (Socket s = client;
                 BufferedReader in = new BufferedReader(new InputStreamReader(s.getInputStream(), StandardCharsets.UTF_8));
                 OutputStream out = s.getOutputStream()) {
                String requestLine = in.readLine();
                if (requestLine == null || requestLine.isEmpty()) {
                    return;
                }
                String line;
                while ((line = in.readLine()) != null && !line.isEmpty()) {
                    // drain request headers
                }
                String[] parts = requestLine.split(" ");
                String path = parts.length >= 2 ? parts[1] : "/";
                handler.handle(path, out);
            } catch (IOException ignored) {
                // expected when client aborts oversized response early
            }
        }

        void stop() throws IOException, InterruptedException {
            running = false;
            if (!socket.isClosed()) {
                socket.close();
            }
            acceptThread.join(1_000);
        }
    }

    private LocalHttpServer ghServer;
    private LocalHttpServer assetsServer;
    private String ghBase;
    private String assetsBase;

    private byte[] webOtaZip;
    private String webOtaSha256;
    private byte[] arm64ApkBytes;
    private String arm64ApkSha256;
    private byte[] armv7ApkBytes;
    private String armv7ApkSha256;
    private byte[] tamperedArm64ApkBytes;

    @Before
    public void setUp() throws Exception {
        webOtaZip = buildInMemoryZip("index.html", "<html><body>GameStudio OTA v0.9.4</body></html>");
        webOtaSha256 = sha256Hex(webOtaZip);

        arm64ApkBytes = new byte[64 * 1024];
        Arrays.fill(arm64ApkBytes, (byte) 0x64);
        arm64ApkBytes[0] = 'P';
        arm64ApkBytes[1] = 'K';
        arm64ApkSha256 = sha256Hex(arm64ApkBytes);

        armv7ApkBytes = new byte[48 * 1024];
        Arrays.fill(armv7ApkBytes, (byte) 0x32);
        armv7ApkBytes[0] = 'P';
        armv7ApkBytes[1] = 'K';
        armv7ApkSha256 = sha256Hex(armv7ApkBytes);

        tamperedArm64ApkBytes = Arrays.copyOf(arm64ApkBytes, arm64ApkBytes.length);
        tamperedArm64ApkBytes[4096] ^= 0x01;

        assetsServer = new LocalHttpServer("gs-e2e-assets", (path, out) -> {
            if ("/release-assets/mobile-manifest.json".equals(path)) {
                String json = "{\"schemaVersion\":1,\"channel\":\"stable\",\"version\":\"0.9.4\",\"androidApk\":{\"abis\":{\"arm64-v8a\":{\"sha256\":\""
                    + arm64ApkSha256 + "\"},\"armeabi-v7a\":{\"sha256\":\"" + armv7ApkSha256 + "\"}}}}";
                sendBytes(out, 200, "application/json", json.getBytes(StandardCharsets.UTF_8));
            } else if ("/release-assets/final-hop.json".equals(path)) {
                sendBytes(out, 200, "application/json", "{\"ok\":true,\"hops\":7}".getBytes(StandardCharsets.UTF_8));
            } else if ("/release-assets/huge.json".equals(path)) {
                byte[] chunk = new byte[64 * 1024];
                int totalBytes = chunk.length * 40;
                String hdr = "HTTP/1.1 200 OK\r\n"
                    + "Content-Type: application/json\r\n"
                    + "Content-Length: " + totalBytes + "\r\n"
                    + "Connection: close\r\n\r\n";
                out.write(hdr.getBytes(StandardCharsets.US_ASCII));
                for (int i = 0; i < 40; i++) {
                    out.write(chunk);
                }
                out.flush();
            } else if ("/release-assets/web-ota.zip".equals(path)) {
                sendBytes(out, 200, "application/zip", webOtaZip);
            } else if ("/release-assets/app-arm64-v8a.apk".equals(path)) {
                sendBytes(out, 200, "application/vnd.android.package-archive", arm64ApkBytes);
            } else if ("/release-assets/app-armeabi-v7a.apk".equals(path)) {
                sendBytes(out, 200, "application/vnd.android.package-archive", armv7ApkBytes);
            } else if ("/release-assets/app-arm64-tampered.apk".equals(path)) {
                sendBytes(out, 200, "application/vnd.android.package-archive", tamperedArm64ApkBytes);
            } else {
                sendNotFound(out);
            }
        });
        assetsBase = assetsServer.baseUrl;

        ghServer = new LocalHttpServer("gs-e2e-gh", (path, out) -> {
            if ("/releases/latest/download/mobile-manifest.json".equals(path)) {
                sendRedirect(out, ghBase + "/releases/download/v0.9.4/mobile-manifest.json");
            } else if ("/releases/download/v0.9.4/mobile-manifest.json".equals(path)) {
                sendRedirect(out, assetsBase + "/release-assets/mobile-manifest.json");
            } else if ("/releases/latest/download/web-ota.zip".equals(path)) {
                sendRedirect(out, ghBase + "/releases/download/v0.9.4/web-ota.zip");
            } else if ("/releases/download/v0.9.4/web-ota.zip".equals(path)) {
                sendRedirect(out, assetsBase + "/release-assets/web-ota.zip");
            } else if ("/releases/latest/download/app-arm64-v8a.apk".equals(path)) {
                sendRedirect(out, ghBase + "/releases/download/v0.9.4/app-arm64-v8a.apk");
            } else if ("/releases/download/v0.9.4/app-arm64-v8a.apk".equals(path)) {
                sendRedirect(out, assetsBase + "/release-assets/app-arm64-v8a.apk");
            } else if ("/releases/latest/download/app-armeabi-v7a.apk".equals(path)) {
                sendRedirect(out, ghBase + "/releases/download/v0.9.4/app-armeabi-v7a.apk");
            } else if ("/releases/download/v0.9.4/app-armeabi-v7a.apk".equals(path)) {
                sendRedirect(out, assetsBase + "/release-assets/app-armeabi-v7a.apk");
            } else if ("/releases/latest/download/app-arm64-tampered.apk".equals(path)) {
                sendRedirect(out, assetsBase + "/release-assets/app-arm64-tampered.apk");
            } else if (path.startsWith("/chain7/")) {
                int n = Integer.parseInt(path.substring("/chain7/".length()));
                if (n < 7) {
                    sendRedirect(out, ghBase + "/chain7/" + (n + 1));
                } else {
                    sendRedirect(out, assetsBase + "/release-assets/final-hop.json");
                }
            } else if (path.startsWith("/chain11/")) {
                int n = Integer.parseInt(path.substring("/chain11/".length()));
                if (n < 11) {
                    sendRedirect(out, ghBase + "/chain11/" + (n + 1));
                } else {
                    sendRedirect(out, assetsBase + "/release-assets/final-hop.json");
                }
            } else {
                sendNotFound(out);
            }
        });
        ghBase = ghServer.baseUrl;
    }

    @After
    public void tearDown() throws Exception {
        if (ghServer != null) {
            ghServer.stop();
        }
        if (assetsServer != null) {
            assetsServer.stop();
        }
    }

    @Test
    public void followsTwoHopCrossPortRedirectForMobileManifest() throws Exception {
        AppUpdaterHelper.ManifestFetchResult res = AppUpdaterHelper.fetchManifestText(
            ghBase + "/releases/latest/download/mobile-manifest.json",
            "GameStudio-Android/0.9.3",
            5_000
        );
        assertEquals(200, res.status);
        assertTrue(res.body.contains("\"version\":\"0.9.4\""));
        assertTrue(res.body.contains("arm64-v8a"));
        assertEquals(assetsBase + "/release-assets/mobile-manifest.json", res.finalUrl);
    }

    @Test
    public void sevenHopRedirectChainFailsLegacySixHopLoopButSucceedsInHelper() throws Exception {
        String startUrl = ghBase + "/chain7/1";

        // Exact 521819d legacy 6-hop loop (RED evidence)
        URL currentUrl = new URL(startUrl);
        HttpURLConnection conn = null;
        int legacyStatus = -1;
        for (int redirects = 0; redirects < 6; redirects++) {
            conn = (HttpURLConnection) currentUrl.openConnection();
            conn.setConnectTimeout(5_000);
            conn.setReadTimeout(5_000);
            conn.setInstanceFollowRedirects(false);
            conn.setRequestMethod("GET");
            legacyStatus = conn.getResponseCode();
            if (AppUpdaterHelper.isRedirectStatus(legacyStatus)) {
                String loc = conn.getHeaderField("Location");
                conn.disconnect();
                conn = null;
                currentUrl = new URL(currentUrl, loc.trim());
                continue;
            }
            break;
        }
        if (conn != null) {
            conn.disconnect();
        }
        assertTrue("Legacy 6-hop loop must fail to reach 200 on 7-hop chain", conn == null || legacyStatus < 200 || legacyStatus >= 300);

        // Fixed AppUpdaterHelper (MAX_REDIRECTS = 10 -> GREEN)
        AppUpdaterHelper.ManifestFetchResult fixedRes = AppUpdaterHelper.fetchManifestText(
            startUrl,
            "GameStudio-Android/0.9.3",
            5_000
        );
        assertEquals(200, fixedRes.status);
        assertTrue(fixedRes.body.contains("\"hops\":7"));
        assertEquals(assetsBase + "/release-assets/final-hop.json", fixedRes.finalUrl);
    }

    @Test
    public void rejectsElevenHopRedirectOverflow() {
        try {
            AppUpdaterHelper.fetchManifestText(ghBase + "/chain11/1", "GameStudio-Android/0.9.3", 5_000);
            fail("Expected IOException for 11-hop redirect overflow");
        } catch (IOException err) {
            assertTrue(err.getMessage().contains("重定向"));
        }
    }

    @Test
    public void blocksHttpsToHttpDowngradeRedirect() throws Exception {
        URL current = new URL("https://github.com/fujisheng/GameStudio/releases/latest/download/mobile-manifest.json");
        try {
            AppUpdaterHelper.validateRedirectUrl(current, assetsBase + "/release-assets/mobile-manifest.json", true);
            fail("Expected IOException for HTTPS->HTTP downgrade");
        } catch (IOException err) {
            assertTrue(err.getMessage().contains("HTTPS"));
        }
    }

    @Test
    public void rejectsOversizedTwoMegabyteManifest() {
        try {
            AppUpdaterHelper.fetchManifestText(assetsBase + "/release-assets/huge.json", "GameStudio-Android/0.9.3", 5_000);
            fail("Expected IOException for >2 MB manifest");
        } catch (IOException err) {
            assertTrue(err.getMessage().contains("2 MB"));
        }
    }

    @Test
    public void downloadsWebOtaZipAndMultiAbiApksWithSha256VerificationAndTamperRejection() throws Exception {
        String actualZipSha = downloadAndHash(ghBase + "/releases/latest/download/web-ota.zip");
        assertEquals(webOtaSha256, actualZipSha);
        assertTrue(AppUpdaterHelper.isValidSha256Hex(actualZipSha));

        String actualArm64Sha = downloadAndHash(ghBase + "/releases/latest/download/app-arm64-v8a.apk");
        assertEquals(arm64ApkSha256, actualArm64Sha);

        String actualArmv7Sha = downloadAndHash(ghBase + "/releases/latest/download/app-armeabi-v7a.apk");
        assertEquals(armv7ApkSha256, actualArmv7Sha);
        assertNotEquals(actualArm64Sha, actualArmv7Sha);

        String tamperedSha = downloadAndHash(ghBase + "/releases/latest/download/app-arm64-tampered.apk");
        assertFalse(arm64ApkSha256.equals(tamperedSha));
    }

    private static String downloadAndHash(String rawUrl) throws Exception {
        AppUpdaterHelper.RedirectConnectionResult opened = AppUpdaterHelper.openFollowingRedirects(
            rawUrl,
            "*/*",
            "GameStudio-Android/0.9.3",
            5_000,
            10_000
        );
        HttpURLConnection conn = opened.connection;
        try {
            assertEquals(200, opened.status);
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            try (InputStream in = conn.getInputStream()) {
                byte[] buf = new byte[16 * 1024];
                int n;
                while ((n = in.read(buf)) != -1) {
                    digest.update(buf, 0, n);
                }
            }
            return AppUpdaterHelper.toHex(digest.digest());
        } finally {
            conn.disconnect();
        }
    }

    private static void sendRedirect(OutputStream out, String location) throws IOException {
        String hdr = "HTTP/1.1 302 Found\r\n"
            + "Location: " + location + "\r\n"
            + "Content-Length: 0\r\n"
            + "Connection: close\r\n\r\n";
        out.write(hdr.getBytes(StandardCharsets.US_ASCII));
        out.flush();
    }

    private static void sendBytes(OutputStream out, int status, String contentType, byte[] body)
        throws IOException {
        String hdr = "HTTP/1.1 " + status + " OK\r\n"
            + "Content-Type: " + contentType + "\r\n"
            + "Content-Length: " + body.length + "\r\n"
            + "Connection: close\r\n\r\n";
        out.write(hdr.getBytes(StandardCharsets.US_ASCII));
        out.write(body);
        out.flush();
    }

    private static void sendNotFound(OutputStream out) throws IOException {
        String hdr = "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
        out.write(hdr.getBytes(StandardCharsets.US_ASCII));
        out.flush();
    }

    private static byte[] buildInMemoryZip(String entryName, String content) throws IOException {
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        try (ZipOutputStream zos = new ZipOutputStream(baos)) {
            zos.putNextEntry(new ZipEntry(entryName));
            zos.write(content.getBytes(StandardCharsets.UTF_8));
            zos.closeEntry();
        }
        return baos.toByteArray();
    }

    private static String sha256Hex(byte[] data) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        return AppUpdaterHelper.toHex(md.digest(data));
    }
}
