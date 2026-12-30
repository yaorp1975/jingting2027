package com.jingting.player;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.util.Log;

import org.json.JSONObject;

/**
 * 原生音频引擎（android.media.MediaPlayer）：
 *  - 直接在原生层解码输出，绕开 WebView <audio> + WebAudio 在息屏 / 亮屏 / 页面繁忙时的
 *    爆音、电流声、断流；不再占用 WebView 音频管线与本地 HTTP 音频流
 *  - 正确申请音频焦点（AUDIOFOCUS_GAIN，USAGE_MEDIA / CONTENT_TYPE_MUSIC）：
 *      失去焦点（来电、其他音乐 App 开始播放）→ 自动暂停；短暂失去 → 恢复后自动续播；
 *      可被压低时（导航播报等）→ 压低音量；耳机拔出（becoming noisy）→ 自动暂停
 *  - 状态通过 {@link Listener#onEvent} 推给页面（{ev:'prepared'|'playing'|'paused'|'ended'|'tick'|'pos'|'error'}）
 *  - 所有方法均应在主线程调用（PlaybackService 的 onStartCommand / Listener 线程即主线程）
 */
public class AudioEngine {

    public interface Listener {
        /** 引擎事件（事件对象会被转成 JSON 字符串推给页面） */
        void onEvent(JSONObject event);
        /** 是否需要保持 CPU 唤醒（准备/播放中为 true） */
        void onActiveChanged(boolean active);
    }

    private static final String TAG = "Jingting";
    private static final long TICK_MS = 1000;

    private static final int ST_IDLE = 0;
    private static final int ST_PREPARING = 1;
    private static final int ST_PREPARED = 2;
    private static final int ST_STARTED = 3;
    private static final int ST_PAUSED = 4;
    private static final int ST_COMPLETED = 5;
    private static final int ST_ERROR = 6;

    private final Context ctx;
    private final Listener listener;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final AudioManager am;
    private final AudioAttributes attrs;
    private final AudioFocusRequest focusRequest;       // API 26+
    private final AudioManager.OnAudioFocusChangeListener focusListener;

    private MediaPlayer player;
    private volatile int state = ST_IDLE;
    private String path = "";
    private volatile int durationMs = 0;
    private int pendingSeekMs = -1;
    private boolean pendingPlay = false;
    private volatile boolean hasFocus = false;
    private boolean focusLostTransient = false;   // 短暂失焦期间（请求仍在系统栈里，但当前不应出声）
    private boolean resumeOnFocus = false;
    private boolean ducked = false;
    private volatile float volume = 1f;
    private volatile boolean active = false;
    private boolean released = false;

    private final Runnable ticker = new Runnable() {
        @Override
        public void run() {
            if (released || state != ST_STARTED) return;
            JSONObject o = base("tick");
            put(o, "pos", positionMs());
            put(o, "dur", durationMs);
            listener.onEvent(o);
            ui.postDelayed(this, TICK_MS);
        }
    };

    public AudioEngine(Context context, Listener listener) {
        this.ctx = context.getApplicationContext();
        this.listener = listener;
        this.am = (AudioManager) ctx.getSystemService(Context.AUDIO_SERVICE);
        this.attrs = new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_MEDIA)
                .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                .build();
        this.focusListener = change -> {
            if (Looper.myLooper() == Looper.getMainLooper()) handleFocus(change);
            else ui.post(() -> handleFocus(change));
        };
        if (Build.VERSION.SDK_INT >= 26) {
            this.focusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                    .setAudioAttributes(attrs)
                    .setAcceptsDelayedFocusGain(false)
                    .setWillPauseWhenDucked(true)
                    .setOnAudioFocusChangeListener(focusListener, ui)
                    .build();
        } else {
            this.focusRequest = null;
        }
    }

    /* ============================ 对外控制 ============================ */

    /** 加载曲目（只准备、不自动播放）。路径为本地绝对路径。 */
    public void load(String p) {
        if (released || p == null || p.isEmpty()) return;
        boolean wasPlaying = (state == ST_STARTED) || (state == ST_PREPARING && pendingPlay);
        ui.removeCallbacks(ticker);
        pendingPlay = false;
        pendingSeekMs = -1;
        resumeOnFocus = false;
        ducked = false;
        path = p;
        durationMs = 0;
        try {
            ensurePlayer();
            player.reset();
            player.setAudioAttributes(attrs);
            try { player.setWakeMode(ctx, PowerManager.PARTIAL_WAKE_LOCK); } catch (Exception ignored) { }
            player.setDataSource(p);
            state = ST_PREPARING;
            setActive(false);
            if (!wasPlaying) abandonFocus();
            applyVolumeNow();
            player.prepareAsync();
        } catch (Exception e) {
            Log.w(TAG, "load failed: " + p + " " + e);
            state = ST_ERROR;
            emitError(4);
        }
    }

    /** 卸载当前曲目并回到空闲状态 */
    public void unload() {
        if (released) return;
        ui.removeCallbacks(ticker);
        pendingPlay = false;
        pendingSeekMs = -1;
        resumeOnFocus = false;
        ducked = false;
        path = "";
        durationMs = 0;
        if (player != null) {
            try { player.reset(); } catch (Exception ignored) { }
        }
        state = ST_IDLE;
        abandonFocus();
        setActive(false);
    }

    /** 开始 / 恢复播放（若仍在准备则准备完成后自动开始） */
    public void play() {
        if (released) return;
        if (state == ST_IDLE) return;
        if (state == ST_ERROR) {
            emitPaused("error");
            return;
        }
        pendingPlay = true;
        if (!requestFocus()) {
            pendingPlay = false;
            emitPaused("noFocus");
            return;
        }
        if (state == ST_PREPARING) {
            setActive(true);
            return;
        }
        if (state == ST_STARTED) {
            emitPlaying();
            return;
        }
        startInternal();
    }

    /** 用户暂停（释放音频焦点，不自动恢复） */
    public void pause() {
        if (released) return;
        pendingPlay = false;
        resumeOnFocus = false;
        pauseCore();
        abandonFocus();
        emitPaused("user");
    }

    /** 系统要求暂停：耳机拔出（become noisy） */
    public void onBecomingNoisy() {
        if (released || state != ST_STARTED) return;
        resumeOnFocus = false;
        pendingPlay = false;
        pauseCore();
        abandonFocus();
        emitPaused("noisy");
    }

    public void seek(int ms) {
        if (released || player == null) return;
        if (ms < 0) ms = 0;
        if (state == ST_PREPARING) {
            pendingSeekMs = ms;
            return;
        }
        if (state == ST_PREPARED || state == ST_STARTED || state == ST_PAUSED || state == ST_COMPLETED) {
            if (durationMs > 0 && ms > durationMs) ms = durationMs;
            try {
                if (Build.VERSION.SDK_INT >= 26) player.seekTo(ms, MediaPlayer.SEEK_CLOSEST);
                else player.seekTo(ms);
            } catch (Exception e) {
                Log.w(TAG, "seek failed: " + e);
            }
        }
    }

    public void setVolume(float v) {
        if (v < 0f) v = 0f;
        if (v > 1f) v = 1f;
        volume = v;
        applyVolumeNow();
    }

    public void release() {
        if (released) return;
        released = true;
        ui.removeCallbacks(ticker);
        abandonFocus();
        if (player != null) {
            try { player.release(); } catch (Exception ignored) { }
            player = null;
        }
        state = ST_IDLE;
        setActive(false);
    }

    public boolean isPlaying() {
        return state == ST_STARTED;
    }

    public int positionMs() {
        if (state == ST_COMPLETED) return durationMs;
        if (player == null) return 0;
        if (state != ST_STARTED && state != ST_PAUSED && state != ST_PREPARED) return 0;
        try {
            int p = player.getCurrentPosition();
            if (p < 0) p = 0;
            if (durationMs > 0 && p > durationMs) p = durationMs;
            return p;
        } catch (Exception e) {
            return 0;
        }
    }

    /** 仅调试 / 自动化测试用：模拟系统音频焦点变化或耳机拔出 */
    public void debugSimulate(String what) {
        if (released || what == null) return;
        switch (what) {
            case "focusLoss": handleFocus(AudioManager.AUDIOFOCUS_LOSS); break;
            case "focusTransient": handleFocus(AudioManager.AUDIOFOCUS_LOSS_TRANSIENT); break;
            case "focusDuck": handleFocus(AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK); break;
            case "focusGain": handleFocus(AudioManager.AUDIOFOCUS_GAIN); break;
            case "noisy": onBecomingNoisy(); break;
            default: break;
        }
    }

    public String debugState() {
        JSONObject o = new JSONObject();
        put(o, "running", true);
        put(o, "engine", "native");
        put(o, "state", stateName());
        put(o, "pos", positionMs());
        put(o, "dur", durationMs);
        put(o, "volume", volume);
        put(o, "focus", hasFocus);
        put(o, "active", active);
        put(o, "path", path);
        return o.toString();
    }

    private String stateName() {
        switch (state) {
            case ST_IDLE: return "idle";
            case ST_PREPARING: return "preparing";
            case ST_PREPARED: return "prepared";
            case ST_STARTED: return "started";
            case ST_PAUSED: return "paused";
            case ST_COMPLETED: return "completed";
            case ST_ERROR: return "error";
            default: return "unknown";
        }
    }

    /* ============================ MediaPlayer 事件 ============================ */

    private MediaPlayer ensurePlayer() {
        if (player == null) {
            player = new MediaPlayer();
            player.setAudioAttributes(attrs);
            try { player.setWakeMode(ctx, PowerManager.PARTIAL_WAKE_LOCK); } catch (Exception ignored) { }
            player.setOnPreparedListener(this::onPrepared);
            player.setOnCompletionListener(this::onCompletion);
            player.setOnErrorListener((mp, what, extra) -> {
                onPlayerError(what, extra);
                return true;
            });
            player.setOnSeekCompleteListener(mp -> {
                JSONObject o = base("pos");
                put(o, "pos", positionMs());
                put(o, "dur", durationMs);
                listener.onEvent(o);
            });
        }
        return player;
    }

    private void onPrepared(MediaPlayer mp) {
        if (released) return;
        durationMs = mp.getDuration();
        if (durationMs < 0) durationMs = 0;
        state = ST_PREPARED;
        int startPos = 0;
        if (pendingSeekMs >= 0) {
            int s = pendingSeekMs;
            pendingSeekMs = -1;
            if (s > 0) {
                startPos = (durationMs > 0 && s > durationMs) ? durationMs : s;
                try {
                    if (Build.VERSION.SDK_INT >= 26) mp.seekTo(startPos, MediaPlayer.SEEK_CLOSEST);
                    else mp.seekTo(startPos);
                } catch (Exception ignored) { }
            }
        }
        JSONObject o = base("prepared");
        put(o, "dur", durationMs);
        put(o, "pos", startPos);
        listener.onEvent(o);
        if (pendingPlay) {
            pendingPlay = false;
            startInternal();
        }
    }

    private void onCompletion(MediaPlayer mp) {
        if (released) return;
        ui.removeCallbacks(ticker);
        state = ST_COMPLETED;
        pendingPlay = false;
        setActive(false);
        JSONObject o = base("ended");
        put(o, "pos", durationMs);
        put(o, "dur", durationMs);
        listener.onEvent(o);
    }

    private void onPlayerError(int what, int extra) {
        Log.w(TAG, "MediaPlayer error what=" + what + " extra=" + extra);
        ui.removeCallbacks(ticker);
        pendingPlay = false;
        state = ST_ERROR;
        setActive(false);
        abandonFocus();
        emitError(mapError(what));
    }

    private static int mapError(int what) {
        if (what == MediaPlayer.MEDIA_ERROR_IO) return 2;          // 读取文件失败
        if (what == MediaPlayer.MEDIA_ERROR_TIMED_OUT) return 2;
        if (what == MediaPlayer.MEDIA_ERROR_MALFORMED) return 3;   // 解码失败
        if (what == MediaPlayer.MEDIA_ERROR_UNSUPPORTED) return 4; // 格式不支持
        return 3;
    }

    /* ============================ 内部实现 ============================ */

    private void startInternal() {
        try {
            ensurePlayer();
            applyVolumeNow();
            player.start();
            state = ST_STARTED;
            pendingPlay = false;
            emitPlaying();
            ui.removeCallbacks(ticker);
            ui.postDelayed(ticker, TICK_MS);
            setActive(true);
        } catch (Exception e) {
            Log.w(TAG, "start failed: " + e);
            state = ST_ERROR;
            setActive(false);
            emitError(3);
        }
    }

    /** 只停播放器，不改焦点/事件（调用方决定是否发事件、是否放焦点） */
    private void pauseCore() {
        ui.removeCallbacks(ticker);
        if (state == ST_STARTED) {
            try { player.pause(); } catch (Exception e) { Log.w(TAG, "pause failed: " + e); }
            state = ST_PAUSED;
        }
        setActive(false);
    }

    private void applyVolumeNow() {
        if (player == null) return;
        try {
            float v = volume;
            if (v < 0f) v = 0f;
            if (v > 1f) v = 1f;
            if (ducked) v *= 0.2f;
            player.setVolume(v, v);
        } catch (Exception ignored) { }
    }

    /* ---------------- 音频焦点 ---------------- */

    private boolean requestFocus() {
        if (hasFocus && !focusLostTransient) return true;
        try {
            int r;
            if (Build.VERSION.SDK_INT >= 26) {
                r = am.requestAudioFocus(focusRequest);
            } else {
                r = am.requestAudioFocus(focusListener, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN);
            }
            hasFocus = (r == AudioManager.AUDIOFOCUS_REQUEST_GRANTED);
            if (hasFocus) focusLostTransient = false;
        } catch (Exception e) {
            Log.w(TAG, "requestAudioFocus failed: " + e);
            hasFocus = false;
        }
        return hasFocus;
    }

    private void abandonFocus() {
        boolean had = hasFocus;
        hasFocus = false;
        if (!had) return;
        try {
            if (Build.VERSION.SDK_INT >= 26) am.abandonAudioFocusRequest(focusRequest);
            else am.abandonAudioFocus(focusListener);
        } catch (Exception ignored) { }
    }

    private void handleFocus(int change) {
        if (released) return;
        switch (change) {
            case AudioManager.AUDIOFOCUS_LOSS:
                // 永久失去焦点（其他音乐 App 开始播放 / 来电接听）：暂停且不自动恢复
                resumeOnFocus = false;
                focusLostTransient = false;
                if (state == ST_STARTED) {
                    pauseCore();
                    emitPaused("focusLoss");
                } else if (state == ST_PREPARING && pendingPlay) {
                    pendingPlay = false;
                    setActive(false);
                    emitPaused("focusLoss");
                }
                abandonFocus();
                break;

            case AudioManager.AUDIOFOCUS_LOSS_TRANSIENT:
                // 短暂失去焦点（来电、语音助手）：暂停，焦点回来后自动续播
                if (state == ST_STARTED) {
                    resumeOnFocus = true;
                    focusLostTransient = true;
                    pauseCore();
                    emitPaused("focusTransient");
                } else if (state == ST_PREPARING && pendingPlay) {
                    resumeOnFocus = true;
                    focusLostTransient = true;
                    pendingPlay = false;
                    setActive(false);
                    emitPaused("focusTransient");
                }
                break;

            case AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK:
                // 正常不会走到（setWillPauseWhenDucked(true) 会转成 LOSS_TRANSIENT）；个别 ROM 直接下发时压低音量
                if (state == ST_STARTED) {
                    ducked = true;
                    applyVolumeNow();
                }
                break;

            case AudioManager.AUDIOFOCUS_GAIN:
                hasFocus = true;
                focusLostTransient = false;
                if (ducked) {
                    ducked = false;
                    applyVolumeNow();
                }
                if (resumeOnFocus) {
                    resumeOnFocus = false;
                    if (state == ST_PAUSED || state == ST_PREPARED || state == ST_COMPLETED) {
                        startInternal();
                    }
                }
                break;

            default:
                break;
        }
    }

    /* ---------------- 事件输出 ---------------- */

    private void setActive(boolean a) {
        if (active == a) return;
        active = a;
        listener.onActiveChanged(a);
    }

    private void emitPlaying() {
        JSONObject o = base("playing");
        put(o, "pos", positionMs());
        put(o, "dur", durationMs);
        listener.onEvent(o);
    }

    private void emitPaused(String reason) {
        JSONObject o = base("paused");
        put(o, "pos", positionMs());
        put(o, "dur", durationMs);
        put(o, "reason", reason);
        listener.onEvent(o);
    }

    private void emitError(int code) {
        setActive(false);
        JSONObject o = base("error");
        put(o, "code", code);
        listener.onEvent(o);
    }

    private static JSONObject base(String ev) {
        JSONObject o = new JSONObject();
        put(o, "ev", ev);
        return o;
    }

    private static void put(JSONObject o, String key, Object value) {
        try { o.put(key, value); } catch (Exception ignored) { }
    }
}
