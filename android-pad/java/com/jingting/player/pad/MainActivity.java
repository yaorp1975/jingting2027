package com.jingting.player.pad;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.util.Log;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.ViewGroup;
import android.webkit.ConsoleMessage;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

/**
 * 静听2027 PAD 壳（平板 / 旧设备优化版，包名 com.jingting.player.pad，可与手机版并存）：
 *  - 全屏 WebView 加载本地 HTTP 服务提供的界面（assets/www，含 pad.css 与 pad-bridge.js）
 *  - 边到边显示并处理系统栏 Insets
 *  - 通过 Bridge 暴露扫描/歌词/权限能力（与手机版共用同一套 Java 实现）
 *  - 针对低内存老平板：WebView 渲染进程被系统回收时自动重建页面（播放列表存在 localStorage，会自动恢复）
 */
public class MainActivity extends Activity {

    private static final String TAG = "JingtingPad";
    private static final int REQ_LEGACY_STORAGE = 101;
    private static final int REQ_NOTIF = 102;

    /** 供 PlaybackService / AudioEngine 在后台推送 JS 调用（其生命周期与 Activity 绑定，销毁时置空） */
    static volatile WebView activeWebView;

    private static final Handler MAIN = new Handler(Looper.getMainLooper());

    /** 在主线程把一段 JS 交给页面执行（页面隐藏/息屏时依然有效） */
    static void evalJs(final String js) {
        if (js == null) return;
        MAIN.post(() -> {
            WebView wv = activeWebView;
            if (wv == null) return;
            try { wv.evaluateJavascript(js, null); } catch (Exception ignored) { }
        });
    }

    private WebView webView;
    private MediaServer server;
    private Bridge bridge;
    private boolean restarting = false;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        WebView.setWebContentsDebuggingEnabled(true);

        if (Build.VERSION.SDK_INT >= 30) {
            try { getWindow().setDecorFitsSystemWindows(false); } catch (Throwable ignored) { }
        }

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.parseColor("#081f3d"));
        if (Build.VERSION.SDK_INT >= 30) {
            try {
                root.setOnApplyWindowInsetsListener((v, insets) -> {
                    android.graphics.Insets b = insets.getInsets(
                            WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                    v.setPadding(b.left, b.top, b.right, b.bottom);
                    return WindowInsets.CONSUMED;
                });
            } catch (Throwable ignored) { }
        }

        webView = new WebView(this);
        activeWebView = webView;
        webView.setBackgroundColor(Color.parseColor("#081f3d"));
        root.addView(webView, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        setContentView(root);

        if (Build.VERSION.SDK_INT >= 30) {
            // 必须在 setContentView 之后调用：此时 DecorView 才存在，getInsetsController 不会为 null
            try {
                getWindow().setStatusBarColor(Color.TRANSPARENT);
                getWindow().setNavigationBarColor(Color.TRANSPARENT);
                WindowInsetsController c = getWindow().getDecorView().getWindowInsetsController();
                if (c != null) {
                    c.setSystemBarsAppearance(0,
                            WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                                    | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS);
                }
                root.requestApplyInsets();
            } catch (Throwable ignored) { }
        }

        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        s.setTextZoom(100);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);
        s.setCacheMode(WebSettings.LOAD_NO_CACHE);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        if (Build.VERSION.SDK_INT >= 26) s.setSafeBrowsingEnabled(false);

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri u = request.getUrl();
                return u == null || !"127.0.0.1".equals(u.getHost());
            }

            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                boolean crashed = detail != null && detail.didCrash();
                Log.w(TAG, "WebView render process gone, didCrash=" + crashed);
                if (activeWebView == view) activeWebView = null;
                // 老平板内存紧张时系统可能回收 WebView 渲染进程；清理旧 WebView 后重建页面
                try {
                    if (view != null) {
                        if (view.getParent() instanceof ViewGroup) {
                            ((ViewGroup) view.getParent()).removeView(view);
                        }
                        view.destroy();
                    }
                } catch (Exception ignored) { }
                if (!restarting) {
                    restarting = true;
                    MAIN.postDelayed(() -> {
                        try { recreate(); } catch (Exception ignored) { }
                    }, 150);
                }
                return true;
            }
        });
        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onConsoleMessage(ConsoleMessage cm) {
                Log.d(TAG, "console: " + cm.message() + " @" + cm.lineNumber());
                return true;
            }
        });
        webView.setOnLongClickListener(v -> true);
        webView.setHapticFeedbackEnabled(false);

        try {
            server = new MediaServer(this);
            server.start();
        } catch (Exception e) {
            Log.e(TAG, "media server start failed", e);
        }
        bridge = new Bridge(this, server);
        webView.addJavascriptInterface(bridge, "AndroidApp");

        if (server != null && server.getPort() > 0) {
            webView.loadUrl(server.origin() + "/index.html");
        } else {
            webView.loadData("<h3 style='color:#fff;padding:24px'>本地播放服务启动失败</h3>", "text/html; charset=utf-8", "utf-8");
        }
    }

    boolean hasStoragePermission() {
        try {
            if (Build.VERSION.SDK_INT >= 30) return Environment.isExternalStorageManager();
        } catch (Throwable ignored) {
            /* 个别魔改 ROM 把版本号报成 Android 11+ 但缺少该方法：退回旧权限判断 */
        }
        try {
            return checkSelfPermission(Manifest.permission.READ_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED;
        } catch (Throwable ignored) {
            return false;
        }
    }

    void openAllFilesSettings() {
        boolean opened = false;
        if (Build.VERSION.SDK_INT >= 30) {
            try {
                Intent i = new Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION);
                i.setData(Uri.parse("package:" + getPackageName()));
                startActivity(i);
                opened = true;
            } catch (Throwable e) {
                try {
                    startActivity(new Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION));
                    opened = true;
                } catch (Throwable ignored) { }
            }
        } else {
            try {
                requestPermissions(new String[]{ Manifest.permission.READ_EXTERNAL_STORAGE }, REQ_LEGACY_STORAGE);
                opened = true;
            } catch (Throwable ignored) { }
        }
        if (!opened) {
            /* 兜底：跳到本应用详情页，让用户手动开启存储权限 */
            try {
                Intent i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                i.setData(Uri.parse("package:" + getPackageName()));
                startActivity(i);
            } catch (Throwable ignored) { }
        }
    }

    void requestNotificationPermission() {
        if (Build.VERSION.SDK_INT >= 33
                && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{ Manifest.permission.POST_NOTIFICATIONS }, REQ_NOTIF);
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_NOTIF && webView != null) {
            // 通知权限结果回来后，让页面重新上报一次播放状态以刷新通知
            try {
                webView.evaluateJavascript("window.__androidRefreshPlayback && window.__androidRefreshPlayback()", null);
            } catch (Exception ignored) { }
        }
        notifyResume();
    }

    private void notifyResume() {
        evalJs("window.__androidOnResume && window.__androidOnResume()");
    }

    @Override
    protected void onResume() {
        super.onResume();
        restarting = false;
        notifyResume();
    }

    @Override
    public void onBackPressed() {
        if (bridge != null && bridge.isSheetOpen() && webView != null) {
            try {
                webView.evaluateJavascript("window.__androidHandleBack && window.__androidHandleBack()", null);
            } catch (Exception ignored) { }
            return;
        }
        super.onBackPressed();
    }

    @Override
    protected void onDestroy() {
        // 页面销毁即音频播放结束：停掉前台播放服务，避免残留通知与唤醒锁
        try { stopService(new Intent(this, PlaybackService.class)); } catch (Exception ignored) { }
        if (activeWebView == webView) activeWebView = null;
        if (server != null) server.stop();
        if (webView != null) {
            try { webView.destroy(); } catch (Exception ignored) { }
        }
        super.onDestroy();
    }
}
