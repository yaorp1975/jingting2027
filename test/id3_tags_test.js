#!/usr/bin/env node
'use strict';
/* 静听2027 · ID3 标签兜底解析测试（纯 Java 单测，不需要安卓设备）
 *
 * 背景：老平板（TT800Q / Android 14 / WebView Chrome 62）上 MediaMetadataRetriever 对 GBK 编码的
 * 老 MP3 标签会返回 "?????"，歌名显示成问号。Library.buildTrack 改为：系统标签不可用（全 ? / 替换符 /
 * 乱码）时回退到 Id3Tags（纯 Java 解析 ID3v2.2/2.3/2.4 + ID3v1，按帧编码正确解码 GBK / UTF-8 / UTF-16）。
 *
 * 本测试用桌面 JDK 编译 Id3Tags.java + 探针，构造各种编码的假 MP3 文件逐项验证。
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const JAVA_SRC = path.join(ROOT, 'android', 'java', 'com', 'jingting', 'player', 'Id3Tags.java');
const LIB_SRC = path.join(ROOT, 'android', 'java', 'com', 'jingting', 'player', 'Library.java');
const JAVA_HOME = process.env.JAVA_HOME || '';
const JAVAC = path.join(JAVA_HOME, 'bin', process.platform === 'win32' ? 'javac.exe' : 'javac');
const JAVA = path.join(JAVA_HOME, 'bin', process.platform === 'win32' ? 'java.exe' : 'java');

let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) pass++; else fail++;
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined && detail !== '' ? ' — ' + detail : ''));
}

/* ---------- 0. 前置：源码静态检查 ---------- */
const id3Src = fs.readFileSync(JAVA_SRC, 'utf8');
const libSrc = fs.readFileSync(LIB_SRC, 'utf8');
check('Id3Tags.java 纯 Java（不 import android.*）', !/^\s*import\s+android\./m.test(id3Src));
check('Id3Tags.java 支持 ID3v2.2/2.3/2.4 帧名', ['TIT2', 'TPE1', 'TALB', 'TT2', 'TP1', 'TAL'].every((s) => id3Src.includes('"' + s + '"')));
check('Id3Tags.java 支持 ID3v1（TAG 128 字节）', id3Src.includes("'T'") && id3Src.includes("'A'") && id3Src.includes("'G'") && id3Src.includes('len - 128'));
check('Id3Tags.java 编码支持 GBK / UTF-8 / UTF-16', id3Src.includes('Charset.forName("GBK")') && id3Src.includes('StandardCharsets.UTF_8') && id3Src.includes('UTF_16LE') && id3Src.includes('UTF_16BE'));
check('Library.buildTrack 用 Id3Tags.usable 过滤系统标签（"?????"→缺失）', libSrc.includes('Id3Tags.usable(clean(mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_TITLE)))') && libSrc.includes('Id3Tags.usable(clean(mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ARTIST)))'));
check('Library.buildTrack 系统标签缺失时回退 Id3Tags.read(f)', libSrc.includes('Id3Tags.Tag tag = Id3Tags.read(f);') && libSrc.includes('if (title == null) title = tag.title;'));
check('Library.buildTrack 回退后仍走文件名规则（标题为空 → base）', libSrc.includes('if (title == null || title.isEmpty())') && libSrc.includes('title = base;'));
for (const bs of ['android/build.sh', 'android-pad/build.sh']) {
  const s = fs.readFileSync(path.join(ROOT, bs), 'utf8');
  check(bs + ' 已纳入 Id3Tags（编译所需）', bs.startsWith('android-pad') ? s.includes('AudioEngine Bridge Id3Tags Library MediaServer PlaybackService') : (s.includes('java/com/jingting/player/"*.java') || s.includes('Id3Tags')));
}

/* ---------- 1. 编译 Id3Tags + 探针 ---------- */
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jt-id3-'));
const pkgDir = path.join(tmp, 'src', 'com', 'jingting', 'player');
fs.mkdirSync(pkgDir, { recursive: true });
fs.mkdirSync(path.join(tmp, 'classes'), { recursive: true });
fs.copyFileSync(JAVA_SRC, path.join(pkgDir, 'Id3Tags.java'));

/* 探针：read 模式输出每文件 title/artist/album 的 UTF-8 hex（"-" 表示 null）；
 *       usable 模式逐行读入 UTF-8 hex，输出 usable() 结果的 UTF-8 hex（"NULL" 表示 null）。 */
const PROBE_SRC = `package com.jingting.player;

import java.io.File;
import java.io.FileOutputStream;
import java.io.PrintStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.List;

public class Probe {
    static String hex(String s) {
        if (s == null) return "-";
        StringBuilder sb = new StringBuilder();
        for (byte b : s.getBytes(StandardCharsets.UTF_8)) sb.append(String.format("%02x", b & 0xFF));
        return sb.toString();
    }

    static String unhex(String h) {
        byte[] out = new byte[h.length() / 2];
        for (int i = 0; i < out.length; i++) out[i] = (byte) Integer.parseInt(h.substring(i * 2, i * 2 + 2), 16);
        return new String(out, StandardCharsets.UTF_8);
    }

    public static void main(String[] args) throws Exception {
        PrintStream out = new PrintStream(new FileOutputStream(args[1]), true, "UTF-8");
        List<String> lines = Files.readAllLines(Paths.get(args[2]), StandardCharsets.UTF_8);
        if ("read".equals(args[0])) {
            for (String p : lines) {
                if (p.trim().isEmpty()) continue;
                String line;
                try {
                    Id3Tags.Tag t = Id3Tags.read(new File(p));
                    line = (t == null) ? "NULL" : ("OK\\t" + hex(t.title) + "\\t" + hex(t.artist) + "\\t" + hex(t.album));
                } catch (Throwable e) {
                    line = "THROW\\t" + e.getClass().getSimpleName();
                }
                out.println(line);
            }
        } else if ("usable".equals(args[0])) {
            for (String h : lines) {
                String r;
                try {
                    String u = Id3Tags.usable(unhex(h.trim()));
                    r = (u == null) ? "NULL" : hex(u);
                } catch (Throwable e) {
                    r = "THROW";
                }
                out.println(r);
            }
        }
        out.close();
    }
}
`;
fs.writeFileSync(path.join(pkgDir, 'Probe.java'), PROBE_SRC, 'utf8');

let compiled = true, compileErr = '';
try {
  execFileSync(JAVAC, ['-encoding', 'UTF-8', '-nowarn', '-d', path.join(tmp, 'classes'),
    path.join(pkgDir, 'Id3Tags.java'), path.join(pkgDir, 'Probe.java')], { stdio: 'pipe' });
} catch (e) {
  compiled = false;
  compileErr = (e.stdout ? e.stdout.toString() : '') + (e.stderr ? e.stderr.toString() : '');
}
check('桌面 JDK 编译 Id3Tags.java 通过', compiled, compiled ? '' : compileErr.slice(0, 400));
if (!compiled) { console.log(`\n合计 ${pass} 通过 / ${fail} 失败`); process.exit(1); }

function runProbe(mode, inputs) {
  const inFile = path.join(tmp, mode + '_in.txt');
  const outFile = path.join(tmp, mode + '_out.txt');
  fs.writeFileSync(inFile, inputs.join('\n') + '\n', 'utf8');
  execFileSync(JAVA, ['-cp', path.join(tmp, 'classes'), 'com.jingting.player.Probe', mode, outFile, inFile], { stdio: 'pipe', timeout: 30000 });
  return fs.readFileSync(outFile, 'utf8').split(/\r?\n/).map((s) => s.trim()).filter((s) => s.length > 0);
}
const hex = (s) => Buffer.from(s, 'utf8').toString('hex').toUpperCase();

/* ---------- 2. 造 ID3 样本 ---------- */
const GBK = {
  '丢了自己': 'b6aac1cbd7d4bcba',
  '江南Style': 'bdadc4cf5374796c65',
  '未知歌手': 'ceb4d6aab8e8cad6',
  '老歌': 'c0cfb8e8',
  '歌手': 'b8e8cad6',
  '中文': 'd6d0cec4',
};
const gbk = (s) => Buffer.from(GBK[s], 'hex');

function syncsafe(n) {
  return Buffer.from([(n >> 21) & 0x7f, (n >> 14) & 0x7f, (n >> 7) & 0x7f, n & 0x7f]);
}
function be32(n) { const b = Buffer.alloc(4); b.writeUInt32BE(n >>> 0, 0); return b; }
function payload(enc, buf) { return Buffer.concat([Buffer.from([enc]), buf]); }
function frame(major, id, data, flags) {
  if (major === 2) {
    const h = Buffer.alloc(6);
    h.write(id, 0, 'ascii');
    h[3] = (data.length >> 16) & 0xff; h[4] = (data.length >> 8) & 0xff; h[5] = data.length & 0xff;
    return Buffer.concat([h, data]);
  }
  const h = Buffer.alloc(10);
  h.write(id, 0, 'ascii');
  if (major === 4) syncsafe(data.length).copy(h, 4); else be32(data.length).copy(h, 4);
  if (flags) h.writeUInt16BE(flags, 8);
  return Buffer.concat([h, data]);
}
function tag(major, frames, flags) {
  const body = Buffer.concat(frames);
  const head = Buffer.concat([Buffer.from('ID3', 'ascii'), Buffer.from([major, 0, flags || 0]), syncsafe(body.length)]);
  return Buffer.concat([head, body]);
}
const AUDIO = Buffer.alloc(64, 0x55); // 模拟音频帧数据（Id3Tags 不解析音频）

const files = {};
function put(name, buf) { const p = path.join(tmp, name + '.mp3'); fs.writeFileSync(p, buf); files[name] = p; }

/* v2.3 · 编码 0（声明 ISO-8859-1）但字节是 GBK —— 老中文 MP3 的典型写法 */
put('v23_gbk', Buffer.concat([tag(3, [
  frame(3, 'TIT2', payload(0, gbk('江南Style'))),
  frame(3, 'TPE1', payload(0, Buffer.from('Psy', 'ascii'))),
]), AUDIO]));

/* v2.3 · 编码 0 GBK 歌名 + 歌手，带尾部 0 填充 */
put('v23_gbk_pad', Buffer.concat([tag(3, [
  frame(3, 'TIT2', payload(0, Buffer.concat([gbk('丢了自己'), Buffer.alloc(6)]))),
  frame(3, 'TPE1', payload(0, Buffer.concat([gbk('未知歌手'), Buffer.from([0, 0])]))),
  frame(3, 'TALB', payload(0, gbk('中文'))),
]), AUDIO]));

/* v2.3 · 编码 1 UTF-16LE + BOM */
put('v23_utf16le', Buffer.concat([tag(3, [
  frame(3, 'TIT2', payload(1, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('夜航船', 'utf16le'), Buffer.from([0, 0])]))),
  frame(3, 'TPE1', payload(1, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('未知歌手', 'utf16le')]))),
]), AUDIO]));

/* v2.3 · 编码 2 UTF-16BE 无 BOM */
put('v23_utf16be', Buffer.concat([tag(3, [
  frame(3, 'TIT2', payload(2, Buffer.from('丢了自己', 'utf16le').swap16())),
]), AUDIO]));

/* v2.4 · 编码 3 UTF-8 + ID3v1 补歌手 */
{
  const v1 = Buffer.alloc(128, 0);
  v1.write('TAG', 0, 'ascii');
  gbk('老歌').copy(v1, 3);
  gbk('歌手').copy(v1, 33);
  put('v24_utf8_plus_v1', Buffer.concat([tag(4, [
    frame(4, 'TIT2', payload(3, Buffer.from('丢了自己', 'utf8'))),
  ]), AUDIO, v1]));
}

/* v2.2 · TT2/TP1，GBK */
put('v22_gbk', Buffer.concat([tag(2, [
  frame(2, 'TT2', payload(0, gbk('老歌'))),
  frame(2, 'TP1', payload(0, gbk('歌手'))),
]), AUDIO]));

/* v2.3 · 带扩展头（flags 0x40，扩展头大小不含自身 4 字节） */
{
  const ext = Buffer.concat([be32(6), Buffer.alloc(6)]);
  const body = Buffer.concat([ext, frame(3, 'TIT2', payload(0, gbk('丢了自己')))]);
  const head = Buffer.concat([Buffer.from('ID3', 'ascii'), Buffer.from([3, 0, 0x40]), syncsafe(body.length)]);
  put('v23_extheader', Buffer.concat([head, body, AUDIO]));
}

/* 仅 ID3v1 */
{
  const v1 = Buffer.alloc(128, 0);
  v1.write('TAG', 0, 'ascii');
  gbk('老歌').copy(v1, 3);
  gbk('歌手').copy(v1, 33);
  put('v1_only', Buffer.concat([AUDIO, v1]));
}

/* 编码 0 但是真正的 Latin-1 名字：不能被 GBK 误配成乱码 */
put('latin1_name', Buffer.concat([tag(3, [
  frame(3, 'TIT2', payload(0, Buffer.from([0x42, 0x6a, 0xf6, 0x72, 0x6b]))), // Björk
  frame(3, 'TPE1', payload(0, Buffer.from('All Good Things', 'ascii'))),
]), AUDIO]));

/* 标签里就是问号（源文件标签本身损坏）→ 三个字段都应为 null，交给文件名兜底 */
put('literal_q', Buffer.concat([tag(3, [
  frame(3, 'TIT2', payload(0, Buffer.from('?????', 'ascii'))),
  frame(3, 'TPE1', payload(0, Buffer.from('????', 'ascii'))),
]), AUDIO]));

/* 无标签 / 损坏 / 截断 / 伪 ID3 头 */
put('no_tag', AUDIO);
put('tiny', Buffer.from('ID3', 'ascii'));
{
  const bad = Buffer.alloc(40, 0);
  bad.write('ID3', 0, 'ascii'); bad[3] = 3; bad[4] = 0; bad[5] = 0; bad[6] = 0x7f; bad[7] = 0x7f; bad[8] = 0x7f; bad[9] = 0x7f; // 声明 256MB 标签但文件只有 40 字节
  put('huge_header', bad);
}
{
  /* 帧长度越界 */
  const body = Buffer.concat([Buffer.from('TIT2', 'ascii'), be32(999999), Buffer.from([0, 0]), Buffer.from([0]), Buffer.from('abc', 'ascii')]);
  const head = Buffer.concat([Buffer.from('ID3', 'ascii'), Buffer.from([3, 0, 0]), syncsafe(body.length)]);
  put('frame_overflow', Buffer.concat([head, body, AUDIO]));
}
{
  /* 随机垃圾字节 */
  put('random', Buffer.concat([Buffer.from([0x49, 0x44, 0x33, 4, 0, 0x80, 0, 0, 1, 0]), Buffer.from('not a real tag at all', 'ascii')]));
}
/* 真实测试音频（若存在） */
const realMp3 = path.join(__dirname, 'media', '01 夏日晚风.mp3');
if (fs.existsSync(realMp3)) files.real = realMp3;

const order = Object.keys(files);
const readLines = runProbe('read', order.map((k) => files[k]));
const res = {};
order.forEach((k, i) => {
  const parts = (readLines[i] || '').split('\t');
  if (parts[0] === 'NULL') res[k] = null;
  else if (parts[0] === 'OK') {
    const dec = (h) => (h === '-' ? null : Buffer.from(h, 'hex').toString('utf8'));
    res[k] = { title: dec(parts[1]), artist: dec(parts[2]), album: dec(parts[3]) };
  } else res[k] = { error: readLines[i] };
});
const T = (k) => res[k] || {};

/* ---------- 3. 逐项断言 ---------- */
check('v2.3 · enc0 GBK：「江南Style」不再乱码（标题）', T('v23_gbk').title === '江南Style', JSON.stringify(res.v23_gbk));
check('v2.3 · enc0 GBK：ASCII 歌手 Psy 正常', T('v23_gbk').artist === 'Psy');
check('v2.3 · enc0 GBK + 尾部 0 填充：标题=丢了自己', T('v23_gbk_pad').title === '丢了自己', JSON.stringify(res.v23_gbk_pad));
check('v2.3 · enc0 GBK + 尾部 0 填充：歌手=未知歌手', T('v23_gbk_pad').artist === '未知歌手');
check('v2.3 · enc0 GBK：专辑=中文', T('v23_gbk_pad').album === '中文');
check('v2.3 · enc1 UTF-16LE+BOM：标题=夜航船', T('v23_utf16le').title === '夜航船', JSON.stringify(res.v23_utf16le));
check('v2.3 · enc1 UTF-16LE+BOM：歌手=未知歌手', T('v23_utf16le').artist === '未知歌手');
check('v2.3 · enc2 UTF-16BE：标题=丢了自己', T('v23_utf16be').title === '丢了自己', JSON.stringify(res.v23_utf16be));
check('v2.4 · enc3 UTF-8：标题=丢了自己', T('v24_utf8_plus_v1').title === '丢了自己');
check('v2.4 缺歌手 → ID3v1 补齐：歌手=歌手', T('v24_utf8_plus_v1').artist === '歌手', JSON.stringify(res.v24_utf8_plus_v1));
check('v2.2 · TT2/TP1 GBK：标题=老歌 / 歌手=歌手', T('v22_gbk').title === '老歌' && T('v22_gbk').artist === '歌手', JSON.stringify(res.v22_gbk));
check('v2.3 · 扩展头标志 0x40 正确跳过：标题=丢了自己', T('v23_extheader').title === '丢了自己', JSON.stringify(res.v23_extheader));
check('仅 ID3v1：标题=老歌 / 歌手=歌手', T('v1_only').title === '老歌' && T('v1_only').artist === '歌手', JSON.stringify(res.v1_only));
check('enc0 真 Latin-1 名字 Björk 不被 GBK 误配', T('latin1_name').title === 'Björk' && T('latin1_name').artist === 'All Good Things', JSON.stringify(res.latin1_name));
check('标签本身是 "?????" → 整条标签视为缺失（title/artist 均 null，交给文件名）', res.literal_q === null, JSON.stringify(res.literal_q));
check('无标签文件 → null', res.no_tag === null);
check('3 字节 "ID3" 截断文件 → null 且不抛异常', res.tiny === null);
check('ID3 头声明 256MB 但文件很短 → 不 OOM/不抛异常 → null', res.huge_header === null);
check('帧长度越界 → 不越界读取、不抛异常', res.frame_overflow === null || T('frame_overflow').error === undefined, JSON.stringify(res.frame_overflow));
check('随机垃圾 / 伪标签 → 不抛异常', !res.random || !res.random.error, JSON.stringify(res.random));
if (files.real) check('真实 MP3（test/media/01 夏日晚风.mp3）解析不抛异常', !T('real').error, JSON.stringify(res.real));

/* ---------- 4. usable() 行为 ---------- */
const usableIn = [
  '?????', '？？？', '??? - ???', '*_*', '   ', '',
  '江南Style', '丢了自己', 'All Good Things', 'Björk', 'Café', 'さくら',
  Buffer.from('中文', 'utf8').toString('latin1'),            // UTF-8 被当 Latin-1：ä¸­æ–‡
  Buffer.from('d6d0cec4', 'hex').toString('latin1'),           // GBK 被当 Latin-1：ÖÐÎÄ
  Buffer.from('丢了自己', 'utf8').toString('latin1'),
  '江南Style\uFFFD',                                          // 尾部替换符
];
const usableOut = runProbe('usable', usableIn.map((s) => hex(s)));
const U = (i) => (usableOut[i] === 'NULL' || usableOut[i] === undefined ? null : Buffer.from(usableOut[i], 'hex').toString('utf8'));
check('usable("?????") → null', U(0) === null, String(U(0)));
check('usable("？？？") → null', U(1) === null, String(U(1)));
check('usable("??? - ???") → null（全是占位符）', U(2) === null, String(U(2)));
check('usable("*_*") → null', U(3) === null, String(U(3)));
check('usable 空白串 → null', U(4) === null && U(5) === null);
check('usable 正常中文/英文/日文原样保留', U(6) === '江南Style' && U(7) === '丢了自己' && U(8) === 'All Good Things' && U(9) === 'Björk' && U(10) === 'Café' && U(11) === 'さくら', [U(6), U(9), U(10), U(11)].join(','));
check('usable 修复 UTF-8→Latin-1 乱码：ä¸­æ–‡ → 中文', U(12) === '中文', String(U(12)));
check('usable 修复 GBK→Latin-1 乱码：ÖÐÎÄ → 中文', U(13) === '中文', String(U(13)));
check('usable 修复 UTF-8→Latin-1 乱码：丢了自己', U(14) === '丢了自己', String(U(14)));
check('usable 去替换符 U+FFFD', U(15) === '江南Style', String(U(15)));

/* ---------- 收尾 ---------- */
try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* 临时目录，可留 */ }
console.log(`\n合计 ${pass + fail} 项：${pass} 通过 / ${fail} 失败`);
const logPath = path.join(__dirname, 'shots', 'id3_tags_test.log');
try {
  fs.mkdirSync(path.dirname(logPath), { recursive: true });
  fs.writeFileSync(logPath, `id3_tags_test: ${pass}/${pass + fail} pass, ${fail} fail\n`, 'utf8');
} catch (e) { /* ignore */ }
process.exit(fail ? 1 : 0);
