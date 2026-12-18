package com.gamestudio.workbench;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Locale;

/**
 * GameStudio Android L2 原生壳更新插件：
 * - 仅在原生壳版本低于 webBundle.minNativeVersion 或存在新版 Release APK 时触发；
 * - 下载至受控应用私有目录 files/updates/，流式校验 SHA-256 后通过 FileProvider 唤起系统一键覆盖安装；
 * - 校验失败或下载中断自动清理半成品文件，绝不破坏当前已安装版本与本地配对数据。
 */
@CapacitorPlugin(name = "AppUpdater")
public class AppUpdaterPlugin extends Plugin {
    private static final String UPDATES_SUBDIR = "updates";
    private static final String APK_MIME = "application/vnd.android.package-archive";
    private static final int CONNECT_TIMEOUT_MS = 15_000;
    private static final int READ_TIMEOUT_MS = 45_000;

    @PluginMethod
    public void getInstalledAppInfo(PluginCall call) {
        Context ctx = getContext();
        JSObject result = new JSObject();
        String versionName = "0.1.0";
        long versionCode = 1L;
        String packageName = ctx != null ? ctx.getPackageName() : "com.gamestudio.workbench";
        boolean canInstall = true;

        try {
            if (ctx != null) {
                PackageInfo info = ctx.getPackageManager().getPackageInfo(packageName, 0);
                if (info != null) {
                    if (info.versionName != null && !info.versionName.isEmpty()) {
                        versionName = info.versionName;
                    }
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                        versionCode = info.getLongVersionCode();
                    } else {
                        @SuppressWarnings("deprecation")
                        int legacyCode = info.versionCode;
                        versionCode = legacyCode;
                    }
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    canInstall = ctx.getPackageManager().canRequestPackageInstalls();
                }
            }
        } catch (Exception ignored) {
            // 保留默认值
        }

        result.put("packageName", packageName);
        result.put("versionName", versionName);
        result.put("versionCode", versionCode);
        result.put("sdkInt", Build.VERSION.SDK_INT);
        result.put("canRequestPackageInstalls", canInstall);
        result.put("isDirectFlavor", BuildConfig.IS_DIRECT_DISTRIBUTION);
        call.resolve(result);
    }

    @PluginMethod
    public void openUnknownSourcesSettings(PluginCall call) {
        Context ctx = getContext();
        if (ctx == null) {
            call.reject("Context unavailable");
            return;
        }
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                Intent intent = new Intent(
                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + ctx.getPackageName())
                );
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(intent);
            }
            JSObject ok = new JSObject();
            ok.put("opened", true);
            call.resolve(ok);
        } catch (Exception err) {
            call.reject("无法打开安装未知应用设置页: " + err.getMessage());
        }
    }

    @PluginMethod
    public void downloadAndInstallApk(PluginCall call) {
        if (!BuildConfig.IS_DIRECT_DISTRIBUTION) {
            call.reject("当前为商店版（play flavor），不支持应用内 APK 安装", "STORE_FLAVOR_UNSUPPORTED");
            return;
        }
        String rawUrl = call.getString("url", "").trim();
        String expectedSha256 = call.getString("sha256", "").trim().toLowerCase(Locale.ROOT);
        String versionLabel = call.getString("version", "latest").trim();

        if (rawUrl.isEmpty() || (!rawUrl.startsWith("http://") && !rawUrl.startsWith("https://"))) {
            call.reject("无效的 APK 下载地址", "INVALID_APK_URL");
            return;
        }
        if (!expectedSha256.matches("^[a-f0-9]{64}$")) {
            call.reject("缺少合法的 64 位 SHA-256 摘要，已拒绝无校验安装", "MISSING_SHA256");
            return;
        }

        Context ctx = getContext();
        if (ctx == null) {
            call.reject("Android Context 不可用", "NO_CONTEXT");
            return;
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            && !ctx.getPackageManager().canRequestPackageInstalls()) {
            call.reject(
                "尚未授予「安装未知应用」权限，请先授权后再试",
                "INSTALL_PERMISSION_REQUIRED"
            );
            return;
        }

        Thread worker = new Thread(
            () -> runDownloadAndInstall(ctx, call, rawUrl, expectedSha256, versionLabel),
            "gs-apk-updater"
        );
        worker.start();
    }

    private void runDownloadAndInstall(
        Context ctx,
        PluginCall call,
        String rawUrl,
        String expectedSha256,
        String versionLabel
    ) {
        File updatesDir = new File(ctx.getFilesDir(), UPDATES_SUBDIR);
        if (!updatesDir.exists() && !updatesDir.mkdirs()) {
            call.reject("无法创建受控更新目录", "STORAGE_ERROR");
            return;
        }

        String safeVer = versionLabel.replaceAll("[^A-Za-z0-9._-]", "_");
        File partFile = new File(updatesDir, "gamestudio-" + safeVer + ".apk.part");
        File finalApk = new File(updatesDir, "gamestudio-" + safeVer + ".apk");

        // 清理同目录旧 APK 缓存，防止长期堆积占用手机空间
        File[] existingFiles = updatesDir.listFiles();
        if (existingFiles != null) {
            for (File f : existingFiles) {
                if (f.isFile() && !f.getName().equals(partFile.getName())) {
                    //noinspection ResultOfMethodCallIgnored
                    f.delete();
                }
            }
        }
        if (partFile.exists()) {
            //noinspection ResultOfMethodCallIgnored
            partFile.delete();
        }

        HttpURLConnection conn = null;
        try {
            emitProgress("downloading", 0L, -1L, 0);
            URL currentUrl = new URL(rawUrl);
            int status = -1;
            for (int redirects = 0; redirects < 6; redirects++) {
                conn = (HttpURLConnection) currentUrl.openConnection();
                conn.setConnectTimeout(CONNECT_TIMEOUT_MS);
                conn.setReadTimeout(READ_TIMEOUT_MS);
                conn.setInstanceFollowRedirects(false);
                conn.setRequestMethod("GET");
                conn.setRequestProperty("Cache-Control", "no-cache");

                status = conn.getResponseCode();
                if (status == HttpURLConnection.HTTP_MOVED_PERM
                    || status == HttpURLConnection.HTTP_MOVED_TEMP
                    || status == HttpURLConnection.HTTP_SEE_OTHER
                    || status == 307
                    || status == 308) {
                    String location = conn.getHeaderField("Location");
                    conn.disconnect();
                    conn = null;
                    if (location == null || location.trim().isEmpty()) {
                        call.reject("APK 下载重定向缺少目标地址", "DOWNLOAD_REDIRECT_ERROR");
                        return;
                    }
                    URL nextUrl = new URL(currentUrl, location.trim());
                    String nextProto = nextUrl.getProtocol();
                    if (!"https".equalsIgnoreCase(nextProto) && !"http".equalsIgnoreCase(nextProto)) {
                        call.reject("APK 重定向协议非法: " + nextProto, "INVALID_APK_URL");
                        return;
                    }
                    currentUrl = nextUrl;
                    continue;
                }
                break;
            }
            if (conn == null || status < 200 || status >= 300) {
                call.reject("APK 下载失败，HTTP 状态码: " + status, "DOWNLOAD_HTTP_ERROR");
                return;
            }

            long totalBytes = conn.getContentLengthLong();
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            long downloadedBytes = 0L;
            long lastEmitAt = 0L;

            try (
                InputStream in = new BufferedInputStream(conn.getInputStream());
                FileOutputStream out = new FileOutputStream(partFile)
            ) {
                byte[] buf = new byte[16 * 1024];
                int n;
                while ((n = in.read(buf)) != -1) {
                    out.write(buf, 0, n);
                    digest.update(buf, 0, n);
                    downloadedBytes += n;
                    long now = System.currentTimeMillis();
                    if (now - lastEmitAt >= 180) {
                        lastEmitAt = now;
                        int pct = totalBytes > 0
                            ? (int) Math.min(100L, (downloadedBytes * 100L) / totalBytes)
                            : 0;
                        emitProgress("downloading", downloadedBytes, totalBytes, pct);
                    }
                }
                out.flush();
            }

            emitProgress("verifying", downloadedBytes, totalBytes, 100);
            String actualSha256 = toHex(digest.digest());
            if (!expectedSha256.equals(actualSha256)) {
                //noinspection ResultOfMethodCallIgnored
                partFile.delete();
                call.reject(
                    "APK SHA-256 校验不匹配（已自动丢弃下载文件，当前版本未受损）",
                    "SHA256_MISMATCH"
                );
                return;
            }

            if (finalApk.exists()) {
                //noinspection ResultOfMethodCallIgnored
                finalApk.delete();
            }
            if (!partFile.renameTo(finalApk)) {
                //noinspection ResultOfMethodCallIgnored
                partFile.delete();
                call.reject("无法提交已校验的 APK 文件", "STORAGE_RENAME_ERROR");
                return;
            }

            emitProgress("installing", downloadedBytes, totalBytes, 100);
            Uri apkUri = FileProvider.getUriForFile(
                ctx,
                ctx.getPackageName() + ".fileprovider",
                finalApk
            );
            Intent installIntent = new Intent(Intent.ACTION_VIEW);
            installIntent.setDataAndType(apkUri, APK_MIME);
            installIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            installIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(installIntent);

            JSObject res = new JSObject();
            res.put("started", true);
            res.put("sha256", actualSha256);
            res.put("sizeBytes", downloadedBytes);
            res.put("filePath", finalApk.getAbsolutePath());
            call.resolve(res);
        } catch (Exception err) {
            if (partFile.exists()) {
                //noinspection ResultOfMethodCallIgnored
                partFile.delete();
            }
            call.reject("APK 下载或拉起安装失败: " + err.getMessage(), "DOWNLOAD_OR_INSTALL_FAILED");
        } finally {
            if (conn != null) {
                conn.disconnect();
            }
        }
    }

    private void emitProgress(String phase, long downloadedBytes, long totalBytes, int percent) {
        JSObject payload = new JSObject();
        payload.put("phase", phase);
        payload.put("downloadedBytes", downloadedBytes);
        payload.put("totalBytes", totalBytes);
        payload.put("percent", percent);
        notifyListeners("apkDownloadProgress", payload);
    }

    private static String toHex(byte[] bytes) {
        StringBuilder sb = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) {
            sb.append(String.format(Locale.ROOT, "%02x", b));
        }
        return sb.toString();
    }
}
