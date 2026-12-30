package com.jingting.player;

import android.content.Context;
import android.content.res.AssetManager;

import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * 仅监听 127.0.0.1 的迷你 HTTP 服务：
 *  - 静态资源来自 assets/www（界面本体）
 *  - /media?p=<绝对路径> 以支持 Range 的方式流式输出音频，供 WebView 的 <audio> 播放与拖动
 * 之所以不用 file:// 直接喂给 WebView：Android 11+ 的 file URL 访问受作用域存储限制，
 * 且同源 HTTP 让 WebAudio 频谱分析器可以正常读取音频样本。
 */
public class MediaServer {

    private final Context appCtx;
    private ServerSocket serverSocket;
    private ExecutorService pool;
    private volatile boolean running = false;
    private int port = 0;

    public MediaServer(Context ctx) {
        this.appCtx = ctx.getApplicationContext();
    }

    public int getPort() {
        return port;
    }

    public String origin() {
        return "http://127.0.0.1:" + port;
    }

    public String mediaUrl(File f) {
        try {
            return origin() + "/media?p=" + URLEncoder.encode(f.getAbsolutePath(), "UTF-8");
        } catch (Exception e) {
            return "";
        }
    }

    /** 固定首选端口：WebView 的 localStorage 按 origin（含端口）隔离，端口固定才能让
     *  音量/模式/列表等播放偏好跨启动保留。被占用时顺延，最后回退随机端口。 */
    private static final int PREFERRED_PORT_START = 47821;
    private static final int PREFERRED_PORT_END = 47830;

    public synchronized void start() throws IOException {
        if (running) return;
        InetAddress loopback = InetAddress.getByName("127.0.0.1");
        ServerSocket ss = null;
        for (int p = PREFERRED_PORT_START; p <= PREFERRED_PORT_END && ss == null; p++) {
            try {
                ss = new ServerSocket(p, 64, loopback);
            } catch (IOException ignored) { }
        }
        if (ss == null) ss = new ServerSocket(0, 64, loopback);
        serverSocket = ss;
        port = serverSocket.getLocalPort();
        running = true;
        pool = Executors.newCachedThreadPool(r -> {
            Thread t = new Thread(r, "jingting-http");
            t.setDaemon(true);
            return t;
        });
        Thread accept = new Thread(() -> {
            while (running) {
                try {
                    final Socket sock = serverSocket.accept();
                    pool.execute(() -> handle(sock));
                } catch (IOException e) {
                    if (!running) break;
                } catch (Exception ignored) { }
            }
        }, "jingting-accept");
        accept.setDaemon(true);
        accept.start();
    }

    public synchronized void stop() {
        running = false;
        try {
            if (serverSocket != null) serverSocket.close();
        } catch (IOException ignored) { }
        if (pool != null) pool.shutdownNow();
    }

    /* ----------------------------- 连接处理 ----------------------------- */

    private void handle(Socket sock) {
        try (Socket s = sock) {
            s.setSoTimeout(20000);
            InputStream in = new BufferedInputStream(s.getInputStream());
            OutputStream out = new BufferedOutputStream(s.getOutputStream(), 64 * 1024);

            String requestLine = readLine(in);
            if (requestLine == null || requestLine.isEmpty()) return;
            String[] parts = requestLine.split(" ");
            if (parts.length < 2) return;
            String method = parts[0];
            String target = parts[1];
            String rangeHeader = null;

            String line;
            while ((line = readLine(in)) != null && !line.isEmpty()) {
                int idx = line.indexOf(':');
                if (idx > 0) {
                    String name = line.substring(0, idx).trim().toLowerCase(Locale.ROOT);
                    if (name.equals("range")) rangeHeader = line.substring(idx + 1).trim();
                }
            }

            String path = target;
            String query = "";
            int q = target.indexOf('?');
            if (q >= 0) {
                path = target.substring(0, q);
                query = target.substring(q + 1);
            }
            boolean head = method.equalsIgnoreCase("HEAD");

            if (path.equals("/media")) {
                serveMedia(out, query, rangeHeader, head);
            } else {
                serveAsset(out, path.equals("/") ? "/index.html" : path, head);
            }
            out.flush();
        } catch (Exception ignored) {
            // 客户端主动断开（切歌、销毁 WebView 等）非常常见，静默处理
        }
    }

    private static String readLine(InputStream in) throws IOException {
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        int c;
        boolean any = false;
        while ((c = in.read()) != -1) {
            any = true;
            if (c == '\n') break;
            if (c != '\r') bos.write(c);
            if (bos.size() > 8192) break;
        }
        if (!any) return null;
        return new String(bos.toByteArray(), StandardCharsets.ISO_8859_1);
    }

    /* ----------------------------- 静态资源 ----------------------------- */

    private void serveAsset(OutputStream out, String path, boolean head) throws IOException {
        String clean = path;
        if (clean.contains("..")) {
            sendStatus(out, 404, "Not Found");
            return;
        }
        if (clean.startsWith("/")) clean = clean.substring(1);
        if (clean.isEmpty()) clean = "index.html";

        AssetManager am = appCtx.getAssets();
        byte[] data;
        try (InputStream is = am.open("www/" + clean)) {
            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            byte[] buf = new byte[16 * 1024];
            int n;
            while ((n = is.read(buf)) > 0) bos.write(buf, 0, n);
            data = bos.toByteArray();
        } catch (IOException e) {
            sendStatus(out, 404, "Not Found");
            return;
        }
        String mime = mimeOf(clean);
        StringBuilder h = new StringBuilder();
        h.append("HTTP/1.1 200 OK\r\n");
        h.append("Content-Type: ").append(mime).append("\r\n");
        h.append("Content-Length: ").append(data.length).append("\r\n");
        h.append("Cache-Control: no-store\r\n");
        h.append("Connection: close\r\n\r\n");
        out.write(h.toString().getBytes(StandardCharsets.ISO_8859_1));
        if (!head) out.write(data);
    }

    private static void sendStatus(OutputStream out, int code, String reason) throws IOException {
        String h = "HTTP/1.1 " + code + " " + reason + "\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
        out.write(h.getBytes(StandardCharsets.ISO_8859_1));
    }

    /* ----------------------------- 音频流 ----------------------------- */

    private void serveMedia(OutputStream out, String query, String rangeHeader, boolean head) throws IOException {
        String p = null;
        for (String kv : query.split("&")) {
            int i = kv.indexOf('=');
            if (i > 0 && kv.substring(0, i).equals("p")) {
                try {
                    p = URLDecoder.decode(kv.substring(i + 1), "UTF-8");
                } catch (Exception ignored) { }
            }
        }
        if (p == null || p.isEmpty()) {
            sendStatus(out, 400, "Bad Request");
            return;
        }
        File f = new File(p);
        if (!f.isFile() || !Library.isPathAllowed(appCtx, f)) {
            sendStatus(out, 404, "Not Found");
            return;
        }
        long len = f.length();
        if (len <= 0) {
            sendStatus(out, 404, "Not Found");
            return;
        }

        long start = 0;
        long end = len - 1;
        boolean partial = false;
        if (rangeHeader != null && rangeHeader.toLowerCase(Locale.ROOT).startsWith("bytes=")) {
            String spec = rangeHeader.substring(6).trim();
            int dash = spec.indexOf('-');
            if (dash >= 0) {
                String a = spec.substring(0, dash).trim();
                String b = spec.substring(dash + 1).trim();
                // 多段 Range 只取第一段
                int comma = b.indexOf(',');
                if (comma >= 0) b = b.substring(0, comma).trim();
                int commaA = a.indexOf(',');
                if (commaA >= 0) a = a.substring(0, commaA).trim();
                try {
                    if (a.isEmpty()) {
                        long suffix = Long.parseLong(b);
                        start = Math.max(0, len - suffix);
                    } else {
                        start = Long.parseLong(a);
                        if (!b.isEmpty()) end = Long.parseLong(b);
                    }
                    end = Math.min(end, len - 1);
                    if (start < 0 || start >= len || start > end) {
                        String h = "HTTP/1.1 416 Range Not Satisfiable\r\nContent-Range: bytes */" + len
                                + "\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
                        out.write(h.getBytes(StandardCharsets.ISO_8859_1));
                        return;
                    }
                    partial = true;
                } catch (NumberFormatException ignored) {
                    start = 0;
                    end = len - 1;
                    partial = false;
                }
            }
        }

        long length = end - start + 1;
        StringBuilder h = new StringBuilder();
        h.append(partial ? "HTTP/1.1 206 Partial Content\r\n" : "HTTP/1.1 200 OK\r\n");
        h.append("Content-Type: ").append(mimeOf(f.getName())).append("\r\n");
        h.append("Accept-Ranges: bytes\r\n");
        h.append("Content-Length: ").append(length).append("\r\n");
        if (partial) {
            h.append("Content-Range: bytes ").append(start).append("-").append(end).append("/").append(len).append("\r\n");
        }
        h.append("Cache-Control: no-store\r\n");
        h.append("Connection: close\r\n\r\n");
        out.write(h.toString().getBytes(StandardCharsets.ISO_8859_1));
        if (head) return;

        try (RandomAccessFile raf = new RandomAccessFile(f, "r")) {
            raf.seek(start);
            byte[] buf = new byte[64 * 1024];
            long remain = length;
            while (remain > 0) {
                int n = raf.read(buf, 0, (int) Math.min(buf.length, remain));
                if (n <= 0) break;
                out.write(buf, 0, n);
                remain -= n;
            }
        }
    }

    /* ----------------------------- MIME ----------------------------- */

    static String mimeOf(String name) {
        String lower = name.toLowerCase(Locale.ROOT);
        if (lower.endsWith(".mp3")) return "audio/mpeg";
        if (lower.endsWith(".wav")) return "audio/wav";
        if (lower.endsWith(".flac")) return "audio/flac";
        if (lower.endsWith(".ogg")) return "audio/ogg";
        if (lower.endsWith(".m4a")) return "audio/mp4";
        if (lower.endsWith(".aac")) return "audio/aac";
        if (lower.endsWith(".lrc") || lower.endsWith(".txt")) return "text/plain; charset=utf-8";
        if (lower.endsWith(".html") || lower.endsWith(".htm")) return "text/html; charset=utf-8";
        if (lower.endsWith(".css")) return "text/css; charset=utf-8";
        if (lower.endsWith(".js")) return "application/javascript; charset=utf-8";
        if (lower.endsWith(".json")) return "application/json; charset=utf-8";
        if (lower.endsWith(".png")) return "image/png";
        if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
        if (lower.endsWith(".svg")) return "image/svg+xml";
        if (lower.endsWith(".ico")) return "image/x-icon";
        return "application/octet-stream";
    }
}
