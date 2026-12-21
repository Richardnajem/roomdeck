package com.richardnajem.roomdeck;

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

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/**
 * Updates the APK from a GitHub release asset.
 * info() returns the installed version; install({ url }) downloads the APK and opens Android's installer.
 */
@CapacitorPlugin(name = "AppUpdate")
public class AppUpdatePlugin extends Plugin {

    @PluginMethod
    public void info(PluginCall call) {
        try {
            Context ctx = getContext();
            PackageInfo pi = ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0);
            JSObject result = new JSObject();
            result.put("versionName", pi.versionName == null ? "" : pi.versionName);
            long code = Build.VERSION.SDK_INT >= 28 ? pi.getLongVersionCode() : pi.versionCode;
            result.put("versionCode", code);
            result.put("canInstall", ctx.getPackageManager().canRequestPackageInstalls());
            call.resolve(result);
        } catch (Exception err) {
            call.reject(err.getMessage() == null ? "Could not read the app version." : err.getMessage());
        }
    }

    /** Ask GitHub for the latest release tag and APK download link (native HTTP, no browser CORS/CSP limits). */
    @PluginMethod
    public void latest(PluginCall call) {
        new Thread(() -> {
            HttpURLConnection conn = null;
            try {
                conn = (HttpURLConnection) new URL("https://api.github.com/repos/Richardnajem/roomdeck/releases/latest").openConnection();
                conn.setConnectTimeout(15000);
                conn.setReadTimeout(15000);
                conn.setRequestProperty("Accept", "application/vnd.github+json");
                conn.setRequestProperty("User-Agent", "RoomDeck-Android-Update");
                int status = conn.getResponseCode();
                if (status != HttpURLConnection.HTTP_OK) {
                    call.reject("GitHub update check failed (HTTP " + status + ").");
                    return;
                }
                ByteArrayOutputStream buffer = new ByteArrayOutputStream();
                try (InputStream in = conn.getInputStream()) {
                    byte[] chunk = new byte[8192];
                    int read;
                    while ((read = in.read(chunk)) != -1) buffer.write(chunk, 0, read);
                }
                JSONObject release = new JSONObject(new String(buffer.toByteArray(), StandardCharsets.UTF_8));
                String tag = release.optString("tag_name", "");
                String apkUrl = "";
                String apkName = "";
                JSONArray assets = release.optJSONArray("assets");
                for (int i = 0; assets != null && i < assets.length(); i += 1) {
                    JSONObject asset = assets.optJSONObject(i);
                    if (asset == null) continue;
                    String name = asset.optString("name", "");
                    if (name.toLowerCase().endsWith(".apk") && !name.toLowerCase().contains("debug")) {
                        apkUrl = asset.optString("browser_download_url", "");
                        apkName = name;
                        break;
                    }
                }
                JSObject result = new JSObject();
                result.put("tag", tag);
                result.put("apkUrl", apkUrl);
                result.put("apkName", apkName);
                call.resolve(result);
            } catch (Exception err) {
                call.reject("Could not check GitHub for updates. Check the phone internet connection.");
            } finally {
                if (conn != null) conn.disconnect();
            }
        }).start();
    }

    @PluginMethod
    public void install(PluginCall call) {
        final String url = call.getString("url");
        if (url == null || !url.startsWith("https://")) {
            call.reject("Invalid update link.");
            return;
        }
        final Context ctx = getContext().getApplicationContext();
        if (!ctx.getPackageManager().canRequestPackageInstalls()) {
            try {
                Intent allow = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + ctx.getPackageName()));
                allow.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(allow);
            } catch (Exception ignored) { /* settings screen missing: the user can allow it by hand */ }
            call.reject("Allow RoomDeck to install apps, then tap Update app again.");
            return;
        }
        new Thread(() -> {
            HttpURLConnection conn = null;
            try {
                File dir = new File(ctx.getCacheDir(), "updates");
                if (!dir.exists() && !dir.mkdirs()) throw new Exception("Could not create the update folder.");
                File apk = new File(dir, "roomdeck-update.apk");
                if (apk.exists() && !apk.delete()) throw new Exception("Could not replace the old update file.");

                conn = (HttpURLConnection) new URL(url).openConnection();
                conn.setInstanceFollowRedirects(true);
                conn.setConnectTimeout(20000);
                conn.setReadTimeout(180000);
                conn.setRequestProperty("User-Agent", "RoomDeck-Android-Update");
                int status = conn.getResponseCode();
                if (status != HttpURLConnection.HTTP_OK) {
                    call.reject("Download failed (HTTP " + status + "). Check the phone internet and try again.");
                    return;
                }
                try (InputStream in = conn.getInputStream(); FileOutputStream out = new FileOutputStream(apk)) {
                    byte[] buffer = new byte[16384];
                    int read;
                    while ((read = in.read(buffer)) != -1) out.write(buffer, 0, read);
                }
                if (apk.length() < 100000) {
                    call.reject("The downloaded update file is too small. Try again.");
                    return;
                }
                Uri uri = FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".fileprovider", apk);
                Intent installer = new Intent(Intent.ACTION_VIEW);
                installer.setDataAndType(uri, "application/vnd.android.package-archive");
                installer.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(installer);
                JSObject result = new JSObject();
                result.put("ok", true);
                call.resolve(result);
            } catch (Exception err) {
                call.reject("Update download failed: " + (err.getMessage() == null ? "unknown error" : err.getMessage()));
            } finally {
                if (conn != null) conn.disconnect();
            }
        }).start();
    }
}
