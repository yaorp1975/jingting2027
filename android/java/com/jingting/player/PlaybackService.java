package com.jingting.player;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.ServiceInfo;
import android.media.AudioManager;
import android.media.MediaMetadata;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.util.Log;

import org.json.JSONObject;

/**
 * 后台播放服务：
 *  - 前台服务（mediaPlayback）：息屏 / 切后台后进程不被降级、回收
 *  - 持有原生音频引擎 {@link AudioEngine}（MediaPlayer）：真正出声的是原生层，
 *    页面 WebView 只做界面；音频焦点、耳机拔出、唤醒锁都由这里统一管理
 *  - MediaSession + 通知栏：锁屏 / 通知栏 / 蓝牙耳机 上一首、播放暂停、下一首
 *  - 播放中持有 PARTIAL_WAKE_LOCK（由引擎的 active 状态驱动，暂停即释放）
 */
public class PlaybackService extends Service {

    private static final String TAG = "Jingting";
    public static final String ACTION_STATE = "com.jingting.player.STATE";
    public static final String ACTION_CTRL = "com.jingting.player.CTRL";
    public static final String EXTRA_PLAYING = "playing";
    public static final String EXTRA_TITLE = "title";
    public static final String EXTRA_ARTIST = "artist";
    public static final String EXTRA_CMD = "cmd";

    /* 原生引擎控制指令（由 Bridge 发 Intent，保证按调用顺序在主线程执行） */
    public static final String ACTION_NP_LOAD = "com.jingting.player.NP_LOAD";
    public static final String ACTION_NP_PLAY = "com.jingting.player.NP_PLAY";
    public static final String ACTION_NP_PAUSE = "com.jingting.player.NP_PAUSE";
    public static final String ACTION_NP_SEEK = "com.jingting.player.NP_SEEK";
    public static final String ACTION_NP_VOLUME = "com.jingting.player.NP_VOLUME";
    public static final String ACTION_NP_UNLOAD = "com.jingting.player.NP_UNLOAD";
    public static final String EXTRA_PATH = "path";
    public static final String EXTRA_MS = "ms";
    public static final String EXTRA_VOL = "vol";

    private static final String CHANNEL_ID = "playback";
    private static final int NOTIF_ID = 2027;
    private static final long SESSION_TICK_MS = 1000;

    private static volatile PlaybackService instance;

    private final Handler ui = new Handler(Looper.getMainLooper());
    private PowerManager.WakeLock wakeLock;
    private MediaSession session;
    private NotificationManager nm;
    private AudioEngine engine;
    private BroadcastReceiver noisyReceiver;

    private boolean playing = false;   // 页面（JS）上报的播放状态，用于通知与 MediaSession
    private String title = "";
    private String artist = "";
    private boolean sessionTicking = false;

    /** 只更新 MediaSession 的播放进度（锁屏/通知栏进度条），不打扰页面 */
    private final Runnable sessionTicker = new Runnable() {
        @Override
        public void run() {
            if (!sessionTicking) return;
            if (engine != null && engine.isPlaying()) {
                applySessionState(true, engine.positionMs());
                ui.postDelayed(this, SESSION_TICK_MS);
            } else {
                sessionTicking = false;
            }
        }
    };

    /* ============================ 供 Bridge 调用的静态入口 ============================ */

    /** 由 Bridge 调用（任意线程）：同步页面播放状态（标题/歌手/playing），或停止服务。 */
    public static void update(Context ctx, boolean playing, String title, String artist) {
        String t = title == null ? "" : title.trim();
        String a = artist == null ? "" : artist.trim();
        if (t.isEmpty()) {
            try { ctx.stopService(new Intent(ctx, PlaybackService.class)); } catch (Exception ignored) { }
            return;
        }
        Intent i = new Intent(ctx, PlaybackService.class)
                .setAction(ACTION_STATE)
                .putExtra(EXTRA_PLAYING, playing)
                .putExtra(EXTRA_TITLE, t)
                .putExtra(EXTRA_ARTIST, a);
        start(ctx, i);
    }

    public static void npLoad(Context ctx, String path) {
        start(ctx, npIntent(ctx, ACTION_NP_LOAD).putExtra(EXTRA_PATH, path == null ? "" : path));
    }

    public static void npPlay(Context ctx) { start(ctx, npIntent(ctx, ACTION_NP_PLAY)); }

    public static void npPause(Context ctx) { start(ctx, npIntent(ctx, ACTION_NP_PAUSE)); }

    public static void npSeek(Context ctx, long ms) { start(ctx, npIntent(ctx, ACTION_NP_SEEK).putExtra(EXTRA_MS, ms)); }

    public static void npVolume(Context ctx, float v) { start(ctx, npIntent(ctx, ACTION_NP_VOLUME).putExtra(EXTRA_VOL, v)); }

    public static void npUnload(Context ctx) { start(ctx, npIntent(ctx, ACTION_NP_UNLOAD)); }

    private static Intent npIntent(Context ctx, String action) {
        return new Intent(ctx, PlaybackService.class).setAction(action);
    }

    private static void start(Context ctx, Intent i) {
        try {
            if (Build.VERSION.SDK_INT >= 26) ctx.startForegroundService(i);
            else ctx.startService(i);
        } catch (Exception e) {
            Log.w(TAG, "start playback service failed: " + e);
        }
    }

    private static String nz(String s) { return s == null ? "" : s; }

    /** 诊断用：原生引擎当前状态（JSON 字符串） */
    public static String engineInfo() {
        PlaybackService s = instance;
        if (s == null || s.engine == null) return "{\"running\":false,\"engine\":\"native\"}";
        return s.engine.debugState();
    }

    /** 仅调试 / 自动化测试用：模拟音频焦点变化（focusLoss / focusTransient / focusDuck / focusGain）或耳机拔出（noisy） */
    public static void debugAudio(Context ctx, String what) {
        PlaybackService s = instance;
        if (s == null || s.engine == null) return;
        s.ui.post(() -> { if (s.engine != null) s.engine.debugSimulate(what); });
    }

    private static void sendCmd(String cmd) {
        MainActivity.evalJs("window.__androidMedia&&window.__androidMedia('" + cmd + "')");
    }

    /* ============================ 生命周期 ============================ */

    @Override
    public void onCreate() {
        super.onCreate();
        instance = this;
        nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
        wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "jingting:playback");
        wakeLock.setReferenceCounted(false);

        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel ch = new NotificationChannel(CHANNEL_ID, "播放控制", NotificationManager.IMPORTANCE_LOW);
            ch.setDescription("正在播放的歌曲与播放控制按钮");
            ch.setShowBadge(false);
            ch.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
            ch.enableVibration(false);
            ch.setSound(null, null);
            nm.createNotificationChannel(ch);
        }

        engine = new AudioEngine(this, new AudioEngine.Listener() {
            @Override
            public void onEvent(JSONObject o) {
                MainActivity.evalJs("window.__androidPlayerEvent&&window.__androidPlayerEvent(" + o.toString() + ")");
            }

            @Override
            public void onActiveChanged(boolean active) {
                if (active) {
                    if (!wakeLock.isHeld()) wakeLock.acquire();
                } else if (wakeLock.isHeld()) {
                    wakeLock.release();
                }
            }
        });

        noisyReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                if (engine != null) engine.onBecomingNoisy();
            }
        };
        IntentFilter noisy = new IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY);
        if (Build.VERSION.SDK_INT >= 33) registerReceiver(noisyReceiver, noisy, Context.RECEIVER_NOT_EXPORTED);
        else registerReceiver(noisyReceiver, noisy);

        session = new MediaSession(this, "Jingting2027");
        session.setFlags(MediaSession.FLAG_HANDLES_MEDIA_BUTTONS | MediaSession.FLAG_HANDLES_TRANSPORT_CONTROLS);
        session.setCallback(new MediaSession.Callback() {
            @Override public void onPlay() { sendCmd("play"); }
            @Override public void onPause() { sendCmd("pause"); }
            @Override public void onStop() { sendCmd("stop"); }
            @Override public void onSkipToNext() { sendCmd("next"); }
            @Override public void onSkipToPrevious() { sendCmd("prev"); }
        });
        Intent open = new Intent(this, MainActivity.class);
        open.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        session.setSessionActivity(PendingIntent.getActivity(this, 0, open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
        session.setActive(true);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        // 先满足 startForegroundService 的 5 秒要求（并顺带刷新通知）
        goForeground();
        if (intent != null) {
            String act = intent.getAction();
            if (ACTION_STATE.equals(act)) {
                title = nz(intent.getStringExtra(EXTRA_TITLE));
                artist = nz(intent.getStringExtra(EXTRA_ARTIST));
                applyPlaying(intent.getBooleanExtra(EXTRA_PLAYING, false));
                goForeground();
            } else if (ACTION_CTRL.equals(act)) {
                String cmd = intent.getStringExtra(EXTRA_CMD);
                if (cmd != null) sendCmd(cmd);
            } else if (ACTION_NP_LOAD.equals(act)) {
                engine.load(nz(intent.getStringExtra(EXTRA_PATH)));
            } else if (ACTION_NP_PLAY.equals(act)) {
                engine.play();
            } else if (ACTION_NP_PAUSE.equals(act)) {
                engine.pause();
            } else if (ACTION_NP_SEEK.equals(act)) {
                engine.seek((int) intent.getLongExtra(EXTRA_MS, 0));
            } else if (ACTION_NP_VOLUME.equals(act)) {
                engine.setVolume(intent.getFloatExtra(EXTRA_VOL, 1f));
            } else if (ACTION_NP_UNLOAD.equals(act)) {
                engine.unload();
            }
        }
        return START_NOT_STICKY;
    }

    @Override
    public void onDestroy() {
        sessionTicking = false;
        playing = false;
        ui.removeCallbacks(sessionTicker);
        if (instance == this) instance = null;
        if (engine != null) engine.release();
        if (noisyReceiver != null) {
            try { unregisterReceiver(noisyReceiver); } catch (Exception ignored) { }
            noisyReceiver = null;
        }
        if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        if (session != null) {
            session.setActive(false);
            session.release();
            session = null;
        }
        if (Build.VERSION.SDK_INT >= 24) stopForeground(STOP_FOREGROUND_REMOVE);
        else stopForeground(true);
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    /* ============================ 通知 / MediaSession ============================ */

    private void applyPlaying(boolean p) {
        playing = p;
        applyMetadata();
        applySessionState(p, engine != null ? engine.positionMs() : 0);
        if (p) {
            if (!sessionTicking) {
                sessionTicking = true;
                ui.postDelayed(sessionTicker, SESSION_TICK_MS);
            }
        } else {
            sessionTicking = false;
        }
    }

    private void applyMetadata() {
        if (session == null) return;
        MediaMetadata md = new MediaMetadata.Builder()
                .putString(MediaMetadata.METADATA_KEY_TITLE, title.isEmpty() ? "静听2027" : title)
                .putString(MediaMetadata.METADATA_KEY_ARTIST, artist)
                .putString(MediaMetadata.METADATA_KEY_ALBUM, "静听2027")
                .build();
        session.setMetadata(md);
    }

    private void applySessionState(boolean p, int posMs) {
        if (session == null) return;
        long actions = PlaybackState.ACTION_PLAY | PlaybackState.ACTION_PAUSE
                | PlaybackState.ACTION_PLAY_PAUSE | PlaybackState.ACTION_STOP
                | PlaybackState.ACTION_SKIP_TO_NEXT | PlaybackState.ACTION_SKIP_TO_PREVIOUS;
        PlaybackState st = new PlaybackState.Builder()
                .setActions(actions)
                .setState(p ? PlaybackState.STATE_PLAYING : PlaybackState.STATE_PAUSED,
                        Math.max(0, posMs), p ? 1.0f : 0.0f)
                .build();
        session.setPlaybackState(st);
    }

    private PendingIntent ctrlIntent(String cmd, int req) {
        Intent i = new Intent(this, PlaybackService.class)
                .setAction(ACTION_CTRL)
                .putExtra(EXTRA_CMD, cmd);
        return PendingIntent.getService(this, req, i,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private Notification buildNotification() {
        Notification.Builder b = Build.VERSION.SDK_INT >= 26
                ? new Notification.Builder(this, CHANNEL_ID)
                : new Notification.Builder(this);
        Intent open = new Intent(this, MainActivity.class);
        open.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pi = PendingIntent.getActivity(this, 0, open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        boolean hasTrack = !title.isEmpty();
        String sub = artist.isEmpty() ? (playing ? "正在播放" : "已暂停") : artist;
        b.setSmallIcon(R.drawable.ic_stat_music)
                .setContentTitle(hasTrack ? title : "静听2027")
                .setContentText(hasTrack ? sub : "静听2027")
                .setContentIntent(pi)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setShowWhen(false)
                .setVisibility(Notification.VISIBILITY_PUBLIC)
                .setCategory(Notification.CATEGORY_TRANSPORT);
        if (hasTrack) {
            b.addAction(new Notification.Action.Builder(android.R.drawable.ic_media_previous, "上一首", ctrlIntent("prev", 1)).build());
            if (playing) {
                b.addAction(new Notification.Action.Builder(android.R.drawable.ic_media_pause, "暂停", ctrlIntent("pause", 2)).build());
            } else {
                b.addAction(new Notification.Action.Builder(android.R.drawable.ic_media_play, "播放", ctrlIntent("play", 2)).build());
            }
            b.addAction(new Notification.Action.Builder(android.R.drawable.ic_media_next, "下一首", ctrlIntent("next", 3)).build());
            Notification.MediaStyle style = new Notification.MediaStyle()
                    .setMediaSession(session.getSessionToken())
                    .setShowActionsInCompactView(0, 1, 2);
            b.setStyle(style);
        }
        return b.build();
    }

    private void goForeground() {
        Notification n = buildNotification();
        if (Build.VERSION.SDK_INT >= 29) {
            startForeground(NOTIF_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
        } else {
            startForeground(NOTIF_ID, n);
        }
    }
}
