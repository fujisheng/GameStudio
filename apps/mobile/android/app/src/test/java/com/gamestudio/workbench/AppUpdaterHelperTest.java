package com.gamestudio.workbench;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.SocketException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;

public class AppUpdaterHelperTest {
    private ServerSocket serverSocket;
    private Thread acceptThread;
    private volatile boolean running;
    private String baseUrl;

    @Before
    public void setUp() throws Exception {
        serverSocket = new ServerSocket(0, 16, InetAddress.getByName("127.0.0.1"));
        baseUrl = "http://127.0.0.1:" + serverSocket.getLocalPort();
        running = true;
        acceptThread = new Thread(this::acceptLoop, "gs-updater-test-http");
        acceptThread.setDaemon(true);
        acceptThread.start();
    }

    private void acceptLoop() {
        while (running) {
            try {
                Socket socket = serverSocket.accept();
                Thread worker = new Thread(() -> handleClient(socket), "gs-updater-test-conn");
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
    }

    private void handleClient(Socket socket) {
        try (Socket s = socket;
             BufferedReader in = new BufferedReader(new InputStreamReader(s.getInputStream(), StandardCharsets.UTF_8));
             OutputStream out = s.getOutputStream()) {
            String requestLine = in.readLine();
            if (requestLine == null || requestLine.isEmpty()) {
                return;
            }
            String line;
            while ((line = in.readLine()) != null && !line.isEmpty()) {
                // drain headers
            }
            String[] parts = requestLine.split(" ");
            String path = parts.length >= 2 ? parts[1] : "/";

            if ("/releases/latest/download/mobile-manifest.json".equals(path)) {
                writeRedirect(out, baseUrl + "/releases/download/v0.9.3/mobile-manifest.json");
            } else if ("/releases/download/v0.9.3/mobile-manifest.json".equals(path)) {
                writeRedirect(out, baseUrl + "/cdn/mobile-manifest.json");
            } else if ("/cdn/mobile-manifest.json".equals(path)) {
                byte[] body = "{\"schemaVersion\":1,\"ok\":true}".getBytes(StandardCharsets.UTF_8);
                String hdr = "HTTP/1.1 200 OK\r\n"
                    + "Content-Type: application/json\r\n"
                    + "Content-Length: " + body.length + "\r\n"
                    + "Connection: close\r\n\r\n";
                out.write(hdr.getBytes(StandardCharsets.US_ASCII));
                out.write(body);
                out.flush();
            } else if ("/loop".equals(path)) {
                writeRedirect(out, baseUrl + "/loop");
            } else if ("/huge".equals(path)) {
                byte[] chunk = new byte[64 * 1024];
                int totalBytes = chunk.length * 36;
                String hdr = "HTTP/1.1 200 OK\r\n"
                    + "Content-Type: application/json\r\n"
                    + "Content-Length: " + totalBytes + "\r\n"
                    + "Connection: close\r\n\r\n";
                out.write(hdr.getBytes(StandardCharsets.US_ASCII));
                for (int i = 0; i < 36; i++) {
                    out.write(chunk);
                }
                out.flush();
            } else {
                String hdr = "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
                out.write(hdr.getBytes(StandardCharsets.US_ASCII));
                out.flush();
            }
        } catch (IOException ignored) {
            // client closed early (e.g. oversized manifest cap test)
        }
    }

    private static void writeRedirect(OutputStream out, String location) throws IOException {
        String hdr = "HTTP/1.1 302 Found\r\n"
            + "Location: " + location + "\r\n"
            + "Content-Length: 0\r\n"
            + "Connection: close\r\n\r\n";
        out.write(hdr.getBytes(StandardCharsets.US_ASCII));
        out.flush();
    }

    @After
    public void tearDown() throws Exception {
        running = false;
        if (serverSocket != null && !serverSocket.isClosed()) {
            serverSocket.close();
        }
        if (acceptThread != null) {
            acceptThread.join(1_000);
        }
    }

    @Test
    public void followsTwoHopRedirectAndReturnsManifestBody() throws Exception {
        AppUpdaterHelper.ManifestFetchResult res = AppUpdaterHelper.fetchManifestText(
            baseUrl + "/releases/latest/download/mobile-manifest.json",
            "GameStudio-Android/0.9.3",
            5_000
        );
        assertEquals(200, res.status);
        assertEquals("{\"schemaVersion\":1,\"ok\":true}", res.body);
        assertEquals(baseUrl + "/cdn/mobile-manifest.json", res.finalUrl);
    }

    @Test
    public void blocksHttpsToHttpDowngrade() throws Exception {
        URL current = new URL("https://github.com/fujisheng/GameStudio/releases/latest/download/app.apk");
        try {
            AppUpdaterHelper.validateRedirectUrl(current, "http://insecure.example.com/app.apk", true);
            fail("Expected IOException for HTTPS to HTTP downgrade");
        } catch (IOException err) {
            assertTrue(err.getMessage().contains("HTTPS"));
        }
    }

    @Test
    public void rejectsRedirectLoopWithClearError() {
        try {
            AppUpdaterHelper.fetchManifestText(baseUrl + "/loop", "GameStudio-Android/0.9.3", 5_000);
            fail("Expected IOException for redirect loop");
        } catch (IOException err) {
            assertTrue(err.getMessage().contains("重定向"));
        }
    }

    @Test
    public void rejectsOversizedManifest() {
        try {
            AppUpdaterHelper.fetchManifestText(baseUrl + "/huge", "GameStudio-Android/0.9.3", 5_000);
            fail("Expected IOException for oversized manifest");
        } catch (IOException err) {
            assertTrue(err.getMessage().contains("2 MB"));
        }
    }

    @Test
    public void validatesSha256AndSanitizesVersionLabels() {
        assertTrue(AppUpdaterHelper.isValidSha256Hex("0123456789abcdef".repeat(4)));
        assertFalse(AppUpdaterHelper.isValidSha256Hex("not-a-sha"));
        assertFalse(AppUpdaterHelper.sanitizeVersionLabel("../../evil/0.9.3").contains(".."));
        assertFalse(AppUpdaterHelper.sanitizeVersionLabel("../../evil/0.9.3").contains("/"));
    }
}
