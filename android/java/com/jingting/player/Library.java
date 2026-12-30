package com.jingting.player;

import android.content.Context;
import android.media.MediaMetadataRetriever;
import android.os.Environment;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.Charset;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 本地音乐库：目录枚举、标签/时长读取、LRC 歌词查找与编码识别。
 * 与桌面版 src/metadata.js 的行为保持一致（标签来自系统 MediaMetadataRetriever，
 * 失败时回退到 "歌手 - 歌名" 文件名规则）。
 */
public final class Library {

    public static final Set<String> AUDIO_EXTS = new HashSet<>(Arrays.asList(
            ".mp3", ".wav", ".flac", ".ogg", ".m4a", ".aac"));

    private static final int MAX_FILES = 600;
    private static final int MAX_DEPTH = 8;
    private static final long MAX_LYRIC_BYTES = 2L * 1024 * 1024;
    private static final Pattern ARTIST_TITLE = Pattern.compile("^(.+?)\\s*[-\\u2013\\u2014]\\s*(.+)$");

    private Library() { }

    /* ----------------------------- 存储根目录 ----------------------------- */

    public static List<File> storageRoots(Context ctx) {
        Map<String, File> map = new LinkedHashMap<>();
        File primary = Environment.getExternalStorageDirectory();
        if (primary != null) map.put(primary.getAbsolutePath(), primary);
        try {
            File[] ext = ctx.getExternalFilesDirs(null);
            if (ext != null) {
                for (File d : ext) {
                    if (d == null) continue;
                    String p = d.getAbsolutePath();
                    int i = p.indexOf("/Android/");
                    if (i > 0) p = p.substring(0, i);
                    if (p.startsWith("/storage/") && !map.containsKey(p)) map.put(p, new File(p));
                }
            }
        } catch (Exception ignored) { }
        List<File> out = new ArrayList<>();
        for (File f : map.values()) {
            try {
                if (f.isDirectory() && f.canRead()) out.add(f);
            } catch (Exception ignored) { }
        }
        return out;
    }

    public static JSONArray rootsJson(Context ctx) {
        JSONArray arr = new JSONArray();
        List<File> roots = storageRoots(ctx);
        for (int i = 0; i < roots.size(); i++) {
            File r = roots.get(i);
            try {
                JSONObject o = new JSONObject();
                String name = r.getName();
                boolean primary = i == 0;
                o.put("name", primary ? "内部存储" : "存储卡 " + name);
                o.put("path", r.getAbsolutePath());
                o.put("primary", primary);
                arr.put(o);
            } catch (Exception ignored) { }
        }
        return arr;
    }

    public static JSONArray quickDirsJson(Context ctx) {
        String[] rels = { "Music", "音乐", "Download", "Downloads", "netease/cloudmusic/Music", "kgmusic/download", "Documents", "Recordings" };
        JSONArray arr = new JSONArray();
        Set<String> seen = new HashSet<>();
        List<File> roots = storageRoots(ctx);
        for (int ri = 0; ri < roots.size(); ri++) {
            File root = roots.get(ri);
            for (String rel : rels) {
                File d = new File(root, rel);
                try {
                    if (!d.isDirectory() || !d.canRead()) continue;
                    File[] kids = d.listFiles();
                    if (kids == null || kids.length == 0) continue;
                    String path = d.getAbsolutePath();
                    if (!seen.add(path)) continue;
                    JSONObject o = new JSONObject();
                    String label = rel.contains("/") ? rel.substring(rel.lastIndexOf('/') + 1) : rel;
                    o.put("name", ri == 0 ? label : label + " · " + root.getName());
                    o.put("path", path);
                    arr.put(o);
                    if (arr.length() >= 6) return arr;
                } catch (Exception ignored) { }
            }
        }
        return arr;
    }

    public static boolean isPathAllowed(Context ctx, File f) {
        try {
            String path = f.getCanonicalPath();
            for (File root : storageRoots(ctx)) {
                String rp = root.getCanonicalPath();
                if (path.equals(rp) || path.startsWith(rp + File.separator)) return true;
            }
        } catch (Exception ignored) { }
        return false;
    }

    /* ----------------------------- 目录浏览 ----------------------------- */

    public static JSONObject listDir(Context ctx, String path) {
        JSONObject res = new JSONObject();
        try {
            File dir;
            List<File> roots = storageRoots(ctx);
            if (path == null || path.isEmpty()) {
                if (roots.isEmpty()) {
                    res.put("error", "no_storage");
                    return res;
                }
                dir = roots.get(0);
            } else {
                dir = new File(path);
            }
            if (!dir.exists() || !dir.isDirectory()) {
                res.put("error", "not_found");
                return res;
            }
            if (!isPathAllowed(ctx, dir)) {
                res.put("error", "denied");
                return res;
            }
            res.put("path", dir.getAbsolutePath());
            String name = dir.getName();
            res.put("name", name.isEmpty() ? dir.getAbsolutePath() : name);
            String parent = dir.getParent();
            if (parent != null && isPathAllowed(ctx, new File(parent))) res.put("parent", parent);
            else res.put("parent", JSONObject.NULL);

            File[] files = dir.listFiles();
            List<File> list = new ArrayList<>();
            if (files != null) {
                for (File f : files) {
                    if (f == null) continue;
                    String n = f.getName();
                    if (n.startsWith(".")) continue;
                    if (f.isDirectory()) list.add(f);
                    else if (AUDIO_EXTS.contains(extLower(n))) list.add(f);
                }
            }
            Collections.sort(list, (a, b) -> {
                boolean da = a.isDirectory(), db = b.isDirectory();
                if (da != db) return da ? -1 : 1;
                return a.getName().compareToIgnoreCase(b.getName());
            });

            JSONArray entries = new JSONArray();
            for (File f : list) {
                JSONObject o = new JSONObject();
                o.put("name", f.getName());
                o.put("path", f.getAbsolutePath());
                if (f.isDirectory()) {
                    o.put("type", "dir");
                } else {
                    String ext = extLower(f.getName());
                    o.put("type", "audio");
                    o.put("format", ext.substring(1).toUpperCase(Locale.ROOT));
                    o.put("size", f.length());
                }
                entries.put(o);
            }
            res.put("entries", entries);
            return res;
        } catch (Exception e) {
            try { res.put("error", "exception"); } catch (Exception ignored) { }
            return res;
        }
    }

    /* ----------------------------- 扫描 ----------------------------- */

    public static JSONObject scanPaths(Context ctx, MediaServer server, JSONArray paths) {
        JSONObject res = new JSONObject();
        JSONArray tracks = new JSONArray();
        JSONArray lyrics = new JSONArray();
        try {
            Map<String, File> audioFiles = new LinkedHashMap<>();
            for (int i = 0; i < paths.length(); i++) {
                String p = paths.optString(i, "");
                if (p.isEmpty()) continue;
                File f = new File(p);
                if (!f.exists() || !isPathAllowed(ctx, f)) continue;
                if (f.isDirectory()) {
                    collectAudio(ctx, f, audioFiles, 0);
                } else {
                    String ext = extLower(f.getName());
                    if (ext.equals(".lrc")) {
                        if (!lyricsContains(lyrics, f.getAbsolutePath())) lyrics.put(f.getAbsolutePath());
                    } else if (AUDIO_EXTS.contains(ext)) {
                        audioFiles.put(f.getAbsolutePath(), f);
                    }
                }
            }
            for (File f : audioFiles.values()) {
                if (tracks.length() >= MAX_FILES) break;
                try {
                    tracks.put(buildTrack(ctx, server, f));
                } catch (Exception ignored) { }
            }
            res.put("tracks", tracks);
            res.put("lyrics", lyrics);
        } catch (Exception e) {
            try {
                res.put("tracks", tracks);
                res.put("lyrics", lyrics);
            } catch (Exception ignored) { }
        }
        return res;
    }

    private static boolean lyricsContains(JSONArray arr, String path) {
        for (int i = 0; i < arr.length(); i++) {
            if (path.equals(arr.optString(i, ""))) return true;
        }
        return false;
    }

    private static void collectAudio(Context ctx, File dir, Map<String, File> out, int depth) {
        if (depth > MAX_DEPTH || out.size() >= MAX_FILES) return;
        File[] entries;
        try {
            entries = dir.listFiles();
        } catch (Exception e) {
            return;
        }
        if (entries == null) return;
        List<File> list = new ArrayList<>();
        for (File f : entries) {
            if (f == null) continue;
            String n = f.getName();
            if (n.startsWith(".")) continue;
            list.add(f);
        }
        Collections.sort(list, (a, b) -> a.getName().compareToIgnoreCase(b.getName()));
        for (File f : list) {
            if (out.size() >= MAX_FILES) return;
            try {
                if (f.isDirectory()) {
                    collectAudio(ctx, f, out, depth + 1);
                } else if (f.isFile()) {
                    String ext = extLower(f.getName());
                    if (AUDIO_EXTS.contains(ext) && isPathAllowed(ctx, f)) {
                        out.put(f.getAbsolutePath(), f);
                    }
                }
            } catch (Exception ignored) { }
        }
    }

    /* ----------------------------- 单曲信息 ----------------------------- */

    private static JSONObject buildTrack(Context ctx, MediaServer server, File f) throws Exception {
        String fileName = f.getName();
        int dot = fileName.lastIndexOf('.');
        String base = dot > 0 ? fileName.substring(0, dot) : fileName;
        String ext = extLower(fileName);

        String title = null, artist = null, album = null;
        double duration = 0;
        MediaMetadataRetriever mmr = new MediaMetadataRetriever();
        try {
            mmr.setDataSource(f.getAbsolutePath());
            title = Id3Tags.usable(clean(mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_TITLE)));
            artist = Id3Tags.usable(clean(mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ARTIST)));
            album = Id3Tags.usable(clean(mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ALBUM)));
            String d = clean(mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION));
            if (d != null) {
                long ms = Long.parseLong(d);
                if (ms > 0) duration = ms / 1000.0;
            }
        } catch (Throwable ignored) {
        } finally {
            try { mmr.release(); } catch (Throwable ignored) { }
        }

        /* 系统标签缺失或不可用（老设备上 GBK 标签会被读成 "?????"）：自行解析 ID3v2 / ID3v1 兜底 */
        if (title == null || artist == null || album == null) {
            try {
                Id3Tags.Tag tag = Id3Tags.read(f);
                if (tag != null) {
                    if (title == null) title = tag.title;
                    if (artist == null) artist = tag.artist;
                    if (album == null) album = tag.album;
                }
            } catch (Throwable ignored) { }
        }

        if (title == null || title.isEmpty()) {
            Matcher m = ARTIST_TITLE.matcher(base);
            if (m.matches()) {
                if (artist == null || artist.isEmpty()) artist = m.group(1).trim();
                title = m.group(2).trim();
            } else {
                title = base;
            }
        }

        JSONObject t = new JSONObject();
        t.put("path", f.getAbsolutePath());
        t.put("url", server.mediaUrl(f));
        t.put("dir", f.getParent());
        t.put("name", base);
        t.put("ext", ext);
        t.put("format", ext.substring(1).toUpperCase(Locale.ROOT));
        t.put("size", f.length());
        t.put("title", title);
        t.put("artist", artist == null ? "" : artist);
        t.put("album", album == null ? "" : album);
        if (duration > 0) t.put("duration", duration);
        else t.put("duration", JSONObject.NULL);
        return t;
    }

    /* ----------------------------- 歌词 ----------------------------- */

    public static JSONObject lyricFor(Context ctx, String audioPath) {
        try {
            if (audioPath == null) return null;
            File audio = new File(audioPath);
            File dir = audio.getParentFile();
            if (dir == null) return null;
            String base = audio.getName();
            int dot = base.lastIndexOf('.');
            if (dot > 0) base = base.substring(0, dot);
            String want = (base + ".lrc").toLowerCase(Locale.ROOT);
            File[] files = dir.listFiles();
            if (files == null) return null;
            for (File f : files) {
                if (f == null || !f.isFile()) continue;
                if (f.getName().toLowerCase(Locale.ROOT).equals(want)) {
                    return readLyric(ctx, f.getAbsolutePath());
                }
            }
        } catch (Exception ignored) { }
        return null;
    }

    public static JSONObject readLyric(Context ctx, String lrcPath) {
        try {
            if (lrcPath == null) return null;
            File f = new File(lrcPath);
            if (!f.isFile() || f.length() <= 0 || f.length() > MAX_LYRIC_BYTES) return null;
            if (!isPathAllowed(ctx, f)) return null;
            byte[] data = readAll(f);
            if (data == null || data.length == 0) return null;
            JSONObject o = new JSONObject();
            o.put("path", f.getAbsolutePath());
            o.put("text", decodeText(data));
            return o;
        } catch (Exception e) {
            return null;
        }
    }

    private static byte[] readAll(File f) {
        try (FileInputStream in = new FileInputStream(f)) {
            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            byte[] buf = new byte[16 * 1024];
            int n;
            while ((n = in.read(buf)) > 0) {
                bos.write(buf, 0, n);
                if (bos.size() > MAX_LYRIC_BYTES) return null;
            }
            return bos.toByteArray();
        } catch (IOException e) {
            return null;
        }
    }

    /** UTF-8 / UTF-16 BOM 优先，其次严格 UTF-8，失败回退 GBK。 */
    static String decodeText(byte[] b) {
        int off = 0;
        if (b.length >= 3 && (b[0] & 0xFF) == 0xEF && (b[1] & 0xFF) == 0xBB && (b[2] & 0xFF) == 0xBF) {
            return new String(b, 3, b.length - 3, StandardCharsets.UTF_8);
        }
        if (b.length >= 2 && (b[0] & 0xFF) == 0xFF && (b[1] & 0xFF) == 0xFE) {
            return new String(b, 2, b.length - 2, StandardCharsets.UTF_16LE);
        }
        if (b.length >= 2 && (b[0] & 0xFF) == 0xFE && (b[1] & 0xFF) == 0xFF) {
            return new String(b, 2, b.length - 2, StandardCharsets.UTF_16BE);
        }
        try {
            Charset utf8 = StandardCharsets.UTF_8;
            return utf8.newDecoder()
                    .onMalformedInput(CodingErrorAction.REPORT)
                    .onUnmappableCharacter(CodingErrorAction.REPORT)
                    .decode(ByteBuffer.wrap(b, off, b.length - off))
                    .toString();
        } catch (CharacterCodingException e) {
            try {
                return Charset.forName("GBK").decode(ByteBuffer.wrap(b)).toString();
            } catch (Exception e2) {
                return new String(b, StandardCharsets.UTF_8);
            }
        }
    }

    /* ----------------------------- 工具 ----------------------------- */

    static String extLower(String name) {
        int dot = name.lastIndexOf('.');
        if (dot < 0) return "";
        return name.substring(dot).toLowerCase(Locale.ROOT);
    }

    private static String clean(String s) {
        if (s == null) return null;
        String t = s.replace("\u0000", "").trim();
        return t.isEmpty() ? null : t;
    }
}
