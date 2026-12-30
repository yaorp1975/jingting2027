package com.jingting.player;

import java.io.File;
import java.io.FileInputStream;
import java.io.RandomAccessFile;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.Charset;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;

/**
 * 纯 Java 的 ID3 标签读取（不依赖任何 Android API，可直接在桌面 JDK 上单测）。
 *
 * 用途：老平板 / 老 ROM 上的 MediaMetadataRetriever 对 GBK 等非标准编码的 ID3 标签
 * 会返回 "?????" 或乱码（例如老 MP3 的 GBK 歌名），Library 在系统标签不可用时回退到这里，
 * 按帧声明的编码逐字节解码：ISO-8859-1 / GBK / UTF-8 / UTF-16，再不行读文件尾的 ID3v1。
 */
final class Id3Tags {

    static final class Tag {
        String title;
        String artist;
        String album;
    }

    private static final int MAX_TAG_BYTES = 4 * 1024 * 1024;
    private static final Charset GBK = gbk();

    private Id3Tags() { }

    private static Charset gbk() {
        try { return Charset.forName("GBK"); } catch (Throwable t) { return null; }
    }

    /* ============================== 对外入口 ============================== */

    /** 读 ID3v2（优先）→ 缺字段时用 ID3v1 补齐；都没有返回 null。 */
    static Tag read(File f) {
        Tag t = new Tag();
        try { readV2(f, t); } catch (Throwable ignored) { }
        if (t.title == null || t.artist == null || t.album == null) {
            try { readV1(f, t); } catch (Throwable ignored) { }
        }
        t.title = usable(t.title);
        t.artist = usable(t.artist);
        t.album = usable(t.album);
        if (t.title == null && t.artist == null && t.album == null) return null;
        return t;
    }

    /**
     * 过滤不可用的标签文本：
     *  - 含替换符 U+FFFD / 全由 "?" 之类占位符组成 → 视为缺失（返回 null，交给文件名兜底）；
     *  - 不含中文且全是 Latin-1 字符（≈ 0x80-0xFF）时，尝试按 UTF-8 / GBK 还原被误解码的字节。
     */
    static String usable(String s) {
        if (s == null) return null;
        String t = s.replace("\uFFFD", "").replace("\uFEFF", "").trim();
        if (t.isEmpty()) return null;
        boolean placeholder = true;
        String marks = "?？*_-.\u3000 \t";
        for (int i = 0; i < t.length(); i++) {
            if (marks.indexOf(t.charAt(i)) < 0) { placeholder = false; break; }
        }
        if (placeholder) return null;
        if (hasCjk(t)) return t;

        boolean latin1Only = true;
        boolean high = false;
        for (int i = 0; i < t.length(); i++) {
            char c = t.charAt(i);
            if (c > 0xFF) { latin1Only = false; break; }
            if (c >= 0x80) high = true;
        }
        if (latin1Only && high) {
            String fixed = recover(t.getBytes(StandardCharsets.ISO_8859_1));
            if (fixed != null) return fixed;
        }
        return t;
    }

    /** 把一段“被当成 Latin-1 显示过”的字节还原为中文（UTF-8 优先，其次 GBK）；不像乱码时返回 null。 */
    static String recover(byte[] b) {
        if (b == null || b.length == 0) return null;
        String u = strictDecode(b, 0, b.length, StandardCharsets.UTF_8);
        if (u != null && plausibleChinese(u)) return clean(u);
        if (GBK != null) {
            String g = strictDecode(b, 0, b.length, GBK);
            if (g != null && plausibleChinese(g)) return clean(g);
        }
        return null;
    }

    /* ============================== ID3v2 ============================== */

    private static void readV2(File f, Tag t) {
        long fileLen = f.length();
        if (fileLen < 10) return;
        byte[] head = new byte[10];
        long read;
        try (FileInputStream in = new FileInputStream(f)) {
            read = in.read(head);
            if (read < 10) return;
            if ((head[0] & 0xFF) != 'I' || (head[1] & 0xFF) != 'D' || (head[2] & 0xFF) != '3') return;
            int major = head[3] & 0xFF;
            if (major < 2 || major > 4) return;
            int flags = head[5] & 0xFF;
            int size = syncsafe(head, 6);
            if (size <= 0 || size > MAX_TAG_BYTES) return;

            byte[] data = new byte[size];
            int got = 0;
            while (got < size) {
                int n = in.read(data, got, size - got);
                if (n <= 0) break;
                got += n;
            }
            if (got < 16) return;
            if (got < size) size = got;
            if ((flags & 0x80) != 0) {
                data = deUnsync(data, size);
                size = data.length;
            }
            parseFrames(data, size, major, flags, t);
        } catch (Throwable ignored) { }
    }

    private static void parseFrames(byte[] d, int len, int major, int headerFlags, Tag t) {
        int pos = 0;
        /* 扩展头 */
        if ((headerFlags & 0x40) != 0) {
            if (major == 4 && pos + 4 <= len) {
                pos += syncsafe(d, pos);          // v2.4：大小含自身 4 字节
            } else if (major == 3 && pos + 4 <= len) {
                pos += 4 + be32(d, pos);          // v2.3：大小不含自身 4 字节
            }
            if (pos < 0 || pos >= len) return;
        }
        int hdr = major == 2 ? 6 : 10;
        while (pos + hdr <= len) {
            if (d[pos] == 0) break;               // 进入填充区
            String id;
            int size;
            int f2 = 0;
            if (major == 2) {
                id = asciiId(d, pos, 3);
                size = ((d[pos + 3] & 0xFF) << 16) | ((d[pos + 4] & 0xFF) << 8) | (d[pos + 5] & 0xFF);
            } else {
                id = asciiId(d, pos, 4);
                size = major == 4 ? syncsafe(d, pos + 4) : be32(d, pos + 4);
                f2 = ((d[pos + 8] & 0xFF) << 8) | (d[pos + 9] & 0xFF);
            }
            if (id == null || size <= 0 || pos + hdr + size > len) break;
            int body = pos + hdr;
            int bodyLen = size;

            /* 帧级附加字段 */
            if (major == 4) {
                if ((f2 & 0x0001) != 0 && bodyLen >= 4) { body += 4; bodyLen -= 4; }   // 数据长度指示
                if ((f2 & 0x0002) != 0) { pos += hdr + size; continue; }               // 帧级去同步（罕见，跳过）
                if ((f2 & 0x0040) != 0) { pos += hdr + size; continue; }               // 分组标识 1 字节
            } else if (major == 3) {
                if ((f2 & 0x00C0) != 0) { pos += hdr + size; continue; }               // 压缩/加密帧跳过
                if ((f2 & 0x0020) != 0 && bodyLen > 1) { body += 1; bodyLen -= 1; }    // 分组标识 1 字节
            }

            String val = decodeText(d, body, bodyLen);
            if (val != null && !val.isEmpty()) {
                if (("TIT2".equals(id) || "TT2".equals(id)) && t.title == null) t.title = val;
                else if (("TPE1".equals(id) || "TP1".equals(id)) && t.artist == null) t.artist = val;
                else if (("TALB".equals(id) || "TAL".equals(id)) && t.album == null) t.album = val;
            }
            pos += hdr + size;
        }
    }

    /* ============================== ID3v1 ============================== */

    private static void readV1(File f, Tag t) throws Exception {
        long len = f.length();
        if (len < 128) return;
        try (RandomAccessFile raf = new RandomAccessFile(f, "r")) {
            raf.seek(len - 128);
            byte[] b = new byte[128];
            raf.readFully(b);
            if ((b[0] & 0xFF) != 'T' || (b[1] & 0xFF) != 'A' || (b[2] & 0xFF) != 'G') return;
            if (t.title == null) t.title = decodeV1Field(b, 3, 30);
            if (t.artist == null) t.artist = decodeV1Field(b, 33, 30);
            if (t.album == null) t.album = decodeV1Field(b, 63, 30);
        }
    }

    /** ID3v1 字段没有编码声明：纯 ASCII 直出；含高位字节时按 GBK → UTF-8 → Latin-1 顺序取第一个像中文的结果。 */
    private static String decodeV1Field(byte[] b, int off, int max) {
        int n = max;
        while (n > 0 && (b[off + n - 1] == 0 || b[off + n - 1] == ' ')) n--;
        if (n <= 0) return null;
        return decodeBytes(b, off, n);
    }

    /* ============================== 文本解码 ============================== */

    private static String decodeText(byte[] d, int off, int len) {
        if (len <= 0) return null;
        int enc = d[off] & 0xFF;
        int s = off + 1;
        int n = len - 1;
        while (n > 0 && d[s + n - 1] == 0) n--;   // 去尾部 0 填充
        if (n <= 0) return null;

        switch (enc) {
            case 1: {                              // UTF-16 + BOM
                if (n >= 2) {
                    int b0 = d[s] & 0xFF, b1 = d[s + 1] & 0xFF;
                    if (b0 == 0xFF && b1 == 0xFE) return clean(utf16(d, s + 2, n - 2, false));
                    if (b0 == 0xFE && b1 == 0xFF) return clean(utf16(d, s + 2, n - 2, true));
                }
                return clean(utf16(d, s, n, false));
            }
            case 2:                                // UTF-16BE 无 BOM
                return clean(utf16(d, s, n, true));
            case 3:                                // UTF-8
                return clean(new String(d, s, n, StandardCharsets.UTF_8));
            case 0:
            default:
                return decodeBytes(d, s, n);
        }
    }

    /** 无编码声明的字节（ID3 编码 0 = ISO-8859-1，但中文 MP3 常塞 GBK / UTF-8）。 */
    private static String decodeBytes(byte[] d, int off, int len) {
        boolean ascii = true;
        for (int i = 0; i < len; i++) {
            if ((d[off + i] & 0xFF) >= 0x80) { ascii = false; break; }
        }
        if (ascii) return clean(new String(d, off, len, StandardCharsets.ISO_8859_1));

        String u = strictDecode(d, off, len, StandardCharsets.UTF_8);
        if (u != null && plausibleChinese(u)) return clean(u);
        if (GBK != null) {
            String g = strictDecode(d, off, len, GBK);
            if (g != null && plausibleChinese(g)) return clean(g);
        }
        if (u != null) return clean(u);
        return clean(new String(d, off, len, StandardCharsets.ISO_8859_1));
    }

    private static String utf16(byte[] d, int off, int len, boolean bigEndian) {
        int n = len - (len & 1);
        if (n <= 0) return "";
        Charset cs = bigEndian ? StandardCharsets.UTF_16BE : StandardCharsets.UTF_16LE;
        return new String(d, off, n, cs);
    }

    private static String strictDecode(byte[] d, int off, int len, Charset cs) {
        if (cs == null || len <= 0) return null;
        try {
            return cs.newDecoder()
                    .onMalformedInput(CodingErrorAction.REPORT)
                    .onUnmappableCharacter(CodingErrorAction.REPORT)
                    .decode(ByteBuffer.wrap(d, off, len))
                    .toString();
        } catch (CharacterCodingException e) {
            return null;
        } catch (Throwable t) {
            return null;
        }
    }

    /**
     * 判断解码结果“像中文”而不是拉丁字母名字被凑巧按 GBK 配对：
     * 不能残留 0x80-0xFF 字符；至少出现中文；只有 1 个中文时必须整串就是这一个字。
     */
    static boolean plausibleChinese(String s) {
        if (s == null || s.isEmpty()) return false;
        int cjk = 0;
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c >= 0x4E00 && c <= 0x9FFF) cjk++;
            else if (c >= 0x80 && c <= 0xFF) return false;
            else if (Character.isWhitespace(c)) { /* 允许 */ }
        }
        if (cjk == 0) return false;
        if (cjk >= 2) return true;
        return s.length() == 1;
    }

    /* ============================== 小工具 ============================== */

    private static boolean hasCjk(String s) {
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c >= 0x4E00 && c <= 0x9FFF) return true;
        }
        return false;
    }

    /** 截到第一个 NUL，并去掉首尾空白。 */
    private static String clean(String s) {
        if (s == null) return null;
        int z = s.indexOf('\u0000');
        if (z >= 0) s = s.substring(0, z);
        s = s.trim();
        return s.isEmpty() ? null : s;
    }

    private static int syncsafe(byte[] d, int off) {
        return ((d[off] & 0x7F) << 21) | ((d[off + 1] & 0x7F) << 14)
                | ((d[off + 2] & 0x7F) << 7) | (d[off + 3] & 0x7F);
    }

    private static int be32(byte[] d, int off) {
        return ((d[off] & 0xFF) << 24) | ((d[off + 1] & 0xFF) << 16)
                | ((d[off + 2] & 0xFF) << 8) | (d[off + 3] & 0xFF);
    }

    private static String asciiId(byte[] d, int off, int n) {
        StringBuilder sb = new StringBuilder(n);
        for (int i = 0; i < n; i++) {
            int c = d[off + i] & 0xFF;
            boolean ok = (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9');
            if (!ok) return null;
            sb.append((char) c);
        }
        return sb.toString();
    }

    private static byte[] deUnsync(byte[] d, int len) {
        byte[] out = new byte[len];
        int o = 0;
        for (int i = 0; i < len; i++) {
            out[o++] = d[i];
            if ((d[i] & 0xFF) == 0xFF && i + 1 < len && d[i + 1] == 0x00) i++;
        }
        if (o == len) return out;
        byte[] cut = new byte[o];
        System.arraycopy(out, 0, cut, 0, o);
        return cut;
    }
}
