package com.gamestudio.workbench;

import android.app.Activity;
import android.content.ClipData;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSArray;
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

        JSArray abis = new JSArray();
        if (Build.SUPPORTED_ABIS != null) {
            for (String abi : Build.SUPPORTED_ABIS) {
                if (abi != null && !abi.isEmpty()) {
                    abis.put(abi);
                }
            }
        }
        result.put("packageName", packageName);
        result.put("versionName", versionName);
        result.put("versionCode", versionCode);
        result.put("sdkInt", Build.VERSION.SDK_INT);
        result.put("supportedAbis", abis);
        result.put("canRequestPackageInstalls", canInstall);
        result.put("isDirectFlavor", BuildConfig.IS_DIRECT_DISTRIBUTION);
        call.resolve(result);
    }

    /**
     * 原生层拉取更新清单，彻底绕过 Android WebView 对 GitHub 302 -> release-assets 的 CORS 拦截。
     */
    @PluginMethod
    public void fetchManifest(PluginCall call) {
        String rawUrl = call.getString("url", "").trim();
        Integer timeoutOpt = call.getInt("timeoutMs", AppUpdaterHelper.MANIFEST_READ_TIMEOUT_MS);
        int timeoutMs = timeoutOpt != null ? timeoutOpt : AppUpdaterHelper.MANIFEST_READ_TIMEOUT_MS;

        if (rawUrl.isEmpty() || (!rawUrl.startsWith("http://") && !rawUrl.startsWith("https://"))) {
            call.reject("无效的更新清单地址", "INVALID_MANIFEST_URL");
            return;
        }

        String userAgent = "GameStudio-Android/" + BuildConfig.VERSION_NAME;
        Thread worker = new Thread(() -> {
            try {
                AppUpdaterHelper.ManifestFetchResult fetched = AppUpdaterHelper.fetchManifestText(
                    rawUrl,
                    userAgent,
                    timeoutMs
                );
                JSObject res = new JSObject();
                res.put("status", fetched.status);
                res.put("body", fetched.body);
                res.put("finalUrl", fetched.finalUrl);
                call.resolve(res);
            } catch (Exception err) {
                String msg = err.getMessage() != null ? err.getMessage() : "清单拉取失败";
                String code = msg.contains("2 MB")
                    ? "MANIFEST_TOO_LARGE"
                    : msg.contains("重定向")
                        ? "MANIFEST_REDIRECT_ERROR"
                        : "MANIFEST_FETCH_FAILED";
                call.reject(msg, code);
            }
        }, "gs-manifest-fetcher");
        worker.start();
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

        String safeVer = AppUpdaterHelper.sanitizeVersionLabel(versionLabel);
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
            String userAgent = "GameStudio-Android/" + BuildConfig.VERSION_NAME;
            AppUpdaterHelper.RedirectConnectionResult opened = AppUpdaterHelper.openFollowingRedirects(
                rawUrl,
                "*/*",
                userAgent,
                AppUpdaterHelper.CONNECT_TIMEOUT_MS,
                AppUpdaterHelper.APK_READ_TIMEOUT_MS
            );
            conn = opened.connection;
            int status = opened.status;
            if (status < 200 || status >= 300) {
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
            String actualSha256 = AppUpdaterHelper.toHex(digest.digest());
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
            installIntent.setClipData(ClipData.newRawUri("apk", apkUri));
            installIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            Activity activity = getActivity();
            if (activity != null && !activity.isFinishing()) {
                activity.runOnUiThread(() -> {
                    try {
                        activity.startActivity(installIntent);
                    } catch (Exception fallbackErr) {
                        Intent retry = new Intent(installIntent);
                        retry.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        ctx.startActivity(retry);
                    }
                });
            } else {
                installIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(installIntent);
            }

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
}
