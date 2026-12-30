package com.jingting.player;

import android.os.Build;
import android.webkit.JavascriptInterface;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * 暴露给 WebView 的 JS 桥（window.AndroidApp）。
 * 约定：全部返回 JSON 字符串或基本类型，前端 android-bridge.js 负责 Promise 化。
 * 这些方法运行在 WebView 的 JavaBridge 线程，不阻塞 UI 线程。
 */
public class Bridge {

    private final MainActivity activity;
    private final MediaServer server;
    private volatile boolean sheetOpen = false;

    public Bridge(MainActivity activity, MediaServer server) {
        this.activity = activity;
        this.server = server;
    }

    @JavascriptInterface
    public boolean hasPermission() {
        try { return activity.hasStoragePermission(); } catch (Throwable t) { return false; }
    }

    @JavascriptInterface
    public String getInfo() {
        JSONObject o = new JSONObject();
        /* 逐字段容错：老 ROM / 魔改版本号设备上单个调用抛 Error 也不影响其余字段 */
        try { o.put("sdk", Build.VERSION.SDK_INT); } catch (Throwable ignored) { }
        try { o.put("hasPermission", hasPermission()); } catch (Throwable ignored) { }
        try { o.put("roots", Library.rootsJson(activity)); } catch (Throwable ignored) { }
        try { o.put("quick", Library.quickDirsJson(activity)); } catch (Throwable ignored) { }
        try { o.put("version", "1.0.0"); } catch (Throwable ignored) { }
        return o.toString();
    }

    @JavascriptInterface
    public String listDir(String path) {
        try {
            return Library.listDir(activity, path == null ? "" : path).toString();
        } catch (Throwable t) {
            return "{\"error\":\"exception\"}";
        }
    }

    @JavascriptInterface
    public String scanPaths(String pathsJson) {
        try {
            JSONArray arr = new JSONArray(pathsJson);
            return Library.scanPaths(activity, server, arr).toString();
        } catch (Throwable e) {
            return "{\"tracks\":[],\"lyrics\":[]}";
        }
    }

    @JavascriptInterface
    public String lyricFor(String audioPath) {
        try {
            JSONObject o = Library.lyricFor(activity, audioPath);
            return o == null ? "null" : o.toString();
        } catch (Throwable t) {
            return "null";
        }
    }

    @JavascriptInterface
    public String readLyric(String lrcPath) {
        try {
            JSONObject o = Library.readLyric(activity, lrcPath);
            return o == null ? "null" : o.toString();
        } catch (Throwable t) {
            return "null";
        }
    }

    @JavascriptInterface
    public void requestPermission() {
        activity.runOnUiThread(activity::openAllFilesSettings);
    }

    @JavascriptInterface
    public void setSheetOpen(boolean open) {
        this.sheetOpen = open;
    }

    /* ---------------- 后台播放 ---------------- */

    /** 页面播放状态变化时上报（播放中/暂停、当前曲名与歌手），驱动前台服务与通知 */
    @JavascriptInterface
    public void setPlaybackState(final boolean playing, final String title, final String artist) {
        activity.runOnUiThread(() -> PlaybackService.update(activity, playing, title, artist));
    }

    @JavascriptInterface
    public boolean hasNotificationPermission() {
        if (Build.VERSION.SDK_INT < 33) return true;
        return activity.checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)
                == android.content.pm.PackageManager.PERMISSION_GRANTED;
    }

    @JavascriptInterface
    public void requestNotificationPermission() {
        activity.runOnUiThread(activity::requestNotificationPermission);
    }

    /* ---------------- 原生音频引擎（MediaPlayer） ---------------- */

    @JavascriptInterface
    public void npLoad(final String path) {
        activity.runOnUiThread(() -> PlaybackService.npLoad(activity, path));
    }

    @JavascriptInterface
    public void npPlay() {
        activity.runOnUiThread(() -> PlaybackService.npPlay(activity));
    }

    @JavascriptInterface
    public void npPause() {
        activity.runOnUiThread(() -> PlaybackService.npPause(activity));
    }

    @JavascriptInterface
    public void npSeek(final double ms) {
        activity.runOnUiThread(() -> PlaybackService.npSeek(activity, (long) ms));
    }

    @JavascriptInterface
    public void npSetVolume(final double v) {
        activity.runOnUiThread(() -> PlaybackService.npVolume(activity, (float) v));
    }

    @JavascriptInterface
    public void npUnload() {
        activity.runOnUiThread(() -> PlaybackService.npUnload(activity));
    }

    /** 诊断用：原生引擎状态（JSON） */
    @JavascriptInterface
    public String getEngineInfo() {
        return PlaybackService.engineInfo();
    }

    /** 仅调试 / 自动化测试用：模拟音频焦点变化或耳机拔出 */
    @JavascriptInterface
    public void debugAudio(final String what) {
        PlaybackService.debugAudio(activity, what);
    }

    public boolean isSheetOpen() {
        return sheetOpen;
    }
}
