/* 静听2027 鸿蒙版 — 文件库
 *  - 根目录：应用沙箱 filesDir（页面显示为「静听2027」），首次启动自动建 Music 子目录
 *  - getInfo：根目录与含音乐的快捷子文件夹（最多 6 个）
 *  - listDir：目录浏览（子文件夹 + 音频）
 *  - scanPaths：递归扫描音频与 .lrc（深度 ≤ 8，最多 600 首），AVMetadataExtractor 读标签/时长，文件名兜底
 *  - lyricFor / readLyric：同名 .lrc 匹配与编码识别（BOM / UTF-8 / GBK(GB18030)）
 *  - importFiles：DocumentViewPicker 从「文件管理」选歌/歌词，复制到根目录（重名自动加序号）
 */
import { fileIo as fs, picker } from '@kit.CoreFileKit';
import { media } from '@kit.MediaKit';
import { util } from '@kit.ArkTS';
import { common } from '@kit.AbilityKit';
import { deviceInfo, BusinessError } from '@kit.BasicServicesKit';
import {
  DirEntry, ImportResult, InfoResult, ListDirResult, LyricResult, QuickInfo, RootInfo, ScanResult, TrackInfo
} from './Types';

interface RawMeta {
  title: string;
  artist: string;
  album: string;
  durationMs: number;
}

interface ScanState {
  audio: string[];
  lrc: string[];
  seen: Set<string>;
  lrcSeen: Set<string>;
}

export class Library {
  static readonly audioExts: string[] = ['mp3', 'wav', 'flac', 'ogg', 'm4a', 'aac'];
  static readonly maxFiles: number = 600;
  static readonly maxDepth: number = 8;
  static readonly maxLyricBytes: number = 2 * 1024 * 1024;

  private context: common.UIAbilityContext | undefined = undefined;
  private root: string = '';

  init(context: common.UIAbilityContext): void {
    this.context = context;
    this.root = context.filesDir;
    this.ensureRoot();
  }

  // MARK: - 路径工具

  private join(a: string, b: string): string {
    if (a.endsWith('/')) return a + b;
    return a + '/' + b;
  }

  private baseName(p: string): string {
    let i = p.lastIndexOf('/');
    return i >= 0 ? p.substring(i + 1) : p;
  }

  private dirName(p: string): string {
    let i = p.lastIndexOf('/');
    return i > 0 ? p.substring(0, i) : '';
  }

  /** 返回小写扩展名（不含点）；没有扩展名返回空串 */
  private extOf(name: string): string {
    let i = name.lastIndexOf('.');
    if (i <= 0 || i === name.length - 1) return '';
    return name.substring(i + 1).toLowerCase();
  }

  private stripExt(name: string): string {
    let i = name.lastIndexOf('.');
    return i > 0 ? name.substring(0, i) : name;
  }

  private isAudioExt(ext: string): boolean {
    return Library.audioExts.indexOf(ext) >= 0;
  }

  private isAllowed(p: string): boolean {
    let r = this.root;
    if (r.length === 0) return false;
    return p === r || p.indexOf(r + '/') === 0;
  }

  private pathExists(p: string): boolean {
    try {
      fs.statSync(p);
      return true;
    } catch (e) {
      return false;
    }
  }

  private fileSize(p: string): number {
    try {
      return fs.statSync(p).size;
    } catch (e) {
      return 0;
    }
  }

  private ensureRoot(): void {
    if (this.root.length === 0) return;
    if (!this.pathExists(this.root)) {
      try { fs.mkdirSync(this.root); } catch (e) { /* ignore */ }
    }
    // 首次启动给一个 Music 子目录，用户可直接放入歌曲
    let music = this.join(this.root, 'Music');
    if (!this.pathExists(music)) {
      try { fs.mkdirSync(music); } catch (e) { /* ignore */ }
    }
  }

  private relativeName(p: string): string {
    if (p === this.root) return '静听2027';
    let r = this.root + '/';
    if (p.indexOf(r) === 0) return p.substring(r.length);
    return p;
  }

  private listNames(dir: string): string[] {
    try {
      return fs.listFileSync(dir);
    } catch (e) {
      return [];
    }
  }

  private sortNames(names: string[]): string[] {
    let out = names.slice();
    out.sort((a: string, b: string): number => {
      let x = a.toLowerCase();
      let y = b.toLowerCase();
      if (x < y) return -1;
      if (x > y) return 1;
      return 0;
    });
    return out;
  }

  // MARK: - getInfo

  getInfo(): InfoResult {
    this.ensureRoot();
    let roots: RootInfo[] = [{ name: '静听2027', path: this.root, primary: true }];
    let quick: QuickInfo[] = [];
    let names = this.sortNames(this.listNames(this.root));
    for (let i = 0; i < names.length && quick.length < 6; i++) {
      let n = names[i];
      if (n.startsWith('.')) continue;
      let full = this.join(this.root, n);
      if (!this.isDirPath(full)) continue;
      if (this.containsAudio(full, 1, 64)) {
        quick.push({ name: this.relativeName(full), path: full });
      }
    }
    let osName = deviceInfo.osFullName;
    if (typeof osName !== 'string' || osName.length === 0) osName = 'HarmonyOS';
    return {
      hasPermission: true,
      platform: 'harmony',
      sdk: 'HarmonyOS ' + osName,
      version: '1.0.0',
      roots: roots,
      quick: quick
    };
  }

  private isDirPath(p: string): boolean {
    try {
      return fs.statSync(p).isDirectory();
    } catch (e) {
      return false;
    }
  }

  private containsAudio(dir: string, depth: number, budget: number): boolean {
    if (depth > 3 || budget <= 0) return false;
    let names = this.sortNames(this.listNames(dir));
    let left = budget;
    for (let i = 0; i < names.length; i++) {
      let n = names[i];
      if (n.startsWith('.')) continue;
      let full = this.join(dir, n);
      if (this.isDirPath(full)) {
        left -= 1;
        if (left <= 0) break;
        if (this.containsAudio(full, depth + 1, left)) return true;
      } else if (this.isAudioExt(this.extOf(n))) {
        return true;
      }
    }
    return false;
  }

  // MARK: - listDir

  listDir(path: string): ListDirResult {
    this.ensureRoot();
    let target = path.length > 0 ? path : this.root;
    if (!this.isAllowed(target)) return { error: 'denied' };
    if (!this.pathExists(target)) return { error: 'not_found' };
    let st: fs.Stat;
    try {
      st = fs.statSync(target);
    } catch (e) {
      return { error: 'not_found' };
    }
    if (!st.isDirectory()) return { error: 'not_found' };

    let dirs: string[] = [];
    let files: string[] = [];
    let names = this.listNames(target);
    for (let i = 0; i < names.length; i++) {
      let n = names[i];
      if (n.startsWith('.')) continue;
      let full = this.join(target, n);
      if (this.isDirPath(full)) dirs.push(n);
      else if (this.isAudioExt(this.extOf(n))) files.push(n);
    }
    dirs = this.sortNames(dirs);
    files = this.sortNames(files);

    let entries: DirEntry[] = [];
    for (let i = 0; i < dirs.length; i++) {
      let full = this.join(target, dirs[i]);
      entries.push({ name: dirs[i], path: full, type: 'dir' });
    }
    for (let i = 0; i < files.length; i++) {
      let full = this.join(target, files[i]);
      entries.push({
        name: files[i],
        path: full,
        type: 'audio',
        format: this.extOf(files[i]).toUpperCase(),
        size: this.fileSize(full)
      });
    }
    let res: ListDirResult = {
      path: target,
      name: target === this.root ? '静听2027' : this.baseName(target),
      entries: entries,
      parent: target === this.root ? null : this.dirName(target)
    };
    return res;
  }

  // MARK: - scanPaths

  async scanPaths(paths: string[]): Promise<ScanResult> {
    this.ensureRoot();
    let state: ScanState = { audio: [], lrc: [], seen: new Set<string>(), lrcSeen: new Set<string>() };
    for (let i = 0; i < paths.length; i++) {
      let p = paths[i];
      if (typeof p !== 'string' || p.length === 0) continue;
      if (this.isAllowed(p)) this.collect(p, 0, state);
    }
    let tracks: TrackInfo[] = [];
    for (let i = 0; i < state.audio.length; i++) {
      tracks.push(await this.buildTrack(state.audio[i]));
    }
    return { tracks: tracks, lyrics: state.lrc };
  }

  private collect(p: string, depth: number, state: ScanState): void {
    if (state.audio.length >= Library.maxFiles) return;
    if (depth > Library.maxDepth) return;
    if (!this.pathExists(p)) return;
    if (!this.isDirPath(p)) {
      this.visitFile(p, state);
      return;
    }
    let dirs: string[] = [];
    let files: string[] = [];
    let names = this.listNames(p);
    for (let i = 0; i < names.length; i++) {
      let n = names[i];
      if (n.startsWith('.')) continue;
      let full = this.join(p, n);
      if (this.isDirPath(full)) dirs.push(n);
      else files.push(n);
    }
    dirs = this.sortNames(dirs);
    files = this.sortNames(files);
    // 先子目录后文件，保证扫描顺序稳定可预期
    for (let i = 0; i < dirs.length && state.audio.length < Library.maxFiles; i++) {
      this.collect(this.join(p, dirs[i]), depth + 1, state);
    }
    for (let i = 0; i < files.length; i++) {
      if (state.audio.length >= Library.maxFiles) break;
      this.visitFile(this.join(p, files[i]), state);
    }
  }

  private visitFile(p: string, state: ScanState): void {
    let ext = this.extOf(p);
    if (ext === 'lrc') {
      if (!state.lrcSeen.has(p)) {
        state.lrcSeen.add(p);
        state.lrc.push(p);
      }
    } else if (this.isAudioExt(ext)) {
      if (!state.seen.has(p) && state.audio.length < Library.maxFiles) {
        state.seen.add(p);
        state.audio.push(p);
      }
    }
  }

  private async buildTrack(p: string): Promise<TrackInfo> {
    let fileName = this.baseName(p);
    let base = this.stripExt(fileName);
    let ext = this.extOf(fileName);
    let size = this.fileSize(p);

    let meta: RawMeta = { title: '', artist: '', album: '', durationMs: 0 };
    try {
      meta = await this.readMetadata(p);
    } catch (e) { /* 读不到标签：走文件名兜底 */ }
    let title = meta.title;
    let artist = meta.artist;
    let album = meta.album;

    // 文件名兜底：先匹配「歌手 - 歌名」，否则整个文件名作标题
    if (title.length === 0) {
      let m = base.match(/^(.+?)\s*[-–—]\s*(.+)$/);
      if (m !== null && m.length >= 3) {
        let a = m[1].trim();
        let t = m[2].trim();
        if (artist.length === 0 && a.length > 0) artist = a;
        if (t.length > 0) title = t;
      }
      if (title.length === 0) title = base;
    }

    let duration: number | null = null;
    if (meta.durationMs > 0) {
      duration = Math.round(meta.durationMs) / 1000;
    }
    let track: TrackInfo = {
      path: p,
      url: 'jingting-audio://track?p=' + encodeURIComponent(p),
      dir: this.dirName(p),
      name: base,
      ext: ext.length > 0 ? '.' + ext : '',
      format: ext.length > 0 ? ext.toUpperCase() : '',
      size: size,
      title: title,
      artist: artist,
      album: album,
      duration: duration
    };
    return track;
  }

  private cleanMeta(v: string | undefined): string {
    if (typeof v !== 'string') return '';
    let s = v.replace(/\u0000/g, '').trim();
    return s;
  }

  private async readMetadata(path: string): Promise<RawMeta> {
    let out: RawMeta = { title: '', artist: '', album: '', durationMs: 0 };
    let file: fs.File | undefined = undefined;
    let extractor: media.AVMetadataExtractor | undefined = undefined;
    try {
      file = fs.openSync(path, fs.OpenMode.READ_ONLY);
      let size = 0;
      try { size = fs.statSync(path).size; } catch (e) { size = 0; }
      extractor = await media.createAVMetadataExtractor();
      extractor.fdSrc = { fd: file.fd, offset: 0, length: size };
      let m: media.AVMetadata = await extractor.fetchMetadata();
      out.title = this.cleanMeta(m.title);
      out.artist = this.cleanMeta(m.artist);
      out.album = this.cleanMeta(m.album);
      // duration 官方为 number(ms)，个别版本返回字符串，统一 Number() 解析
      let d = Number(m.duration);
      if (isFinite(d) && d > 0) out.durationMs = Math.round(d);
    } catch (e) {
      // 标签读取失败（格式不支持/文件损坏）由调用方回退文件名
    } finally {
      if (extractor !== undefined) {
        try { await extractor.release(); } catch (e) { /* ignore */ }
      }
      if (file !== undefined) {
        try { fs.closeSync(file); } catch (e) { /* ignore */ }
      }
    }
    return out;
  }

  // MARK: - 歌词

  lyricFor(audioPath: string): LyricResult | null {
    if (audioPath.length === 0) return null;
    let dir = this.dirName(audioPath);
    if (dir.length === 0) return null;
    let want = this.stripExt(this.baseName(audioPath)).toLowerCase() + '.lrc';
    let names = this.listNames(dir);
    for (let i = 0; i < names.length; i++) {
      let n = names[i];
      if (n.toLowerCase() === want) {
        let r = this.readLyric(this.join(dir, n));
        if (r !== null) return r;
      }
    }
    return null;
  }

  readLyric(lrcPath: string): LyricResult | null {
    if (lrcPath.length === 0) return null;
    if (!this.isAllowed(lrcPath)) return null;
    if (!this.pathExists(lrcPath) || this.isDirPath(lrcPath)) return null;
    let size = this.fileSize(lrcPath);
    if (size <= 0 || size > Library.maxLyricBytes) return null;
    let file: fs.File | undefined = undefined;
    try {
      file = fs.openSync(lrcPath, fs.OpenMode.READ_ONLY);
      let buf = new ArrayBuffer(size);
      let n = fs.readSync(file.fd, buf);
      if (n <= 0) return null;
      let bytes = new Uint8Array(buf, 0, n);
      return { path: lrcPath, text: this.decodeText(bytes) };
    } catch (e) {
      return null;
    } finally {
      if (file !== undefined) {
        try { fs.closeSync(file); } catch (e) { /* ignore */ }
      }
    }
  }

  /** BOM 优先（UTF-8 / UTF-16LE / UTF-16BE）→ UTF-8（含替换符则尝试 GBK / GB18030） */
  private decodeText(bytes: Uint8Array): string {
    if (bytes.length >= 3 && bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF) {
      return this.decodeWith('utf-8', bytes.subarray(3));
    }
    if (bytes.length >= 2 && bytes[0] === 0xFF && bytes[1] === 0xFE) {
      return this.decodeWith('utf-16le', bytes.subarray(2));
    }
    if (bytes.length >= 2 && bytes[0] === 0xFE && bytes[1] === 0xFF) {
      return this.decodeWith('utf-16be', bytes.subarray(2));
    }
    let u = this.decodeWith('utf-8', bytes);
    if (u.indexOf('\uFFFD') >= 0) {
      let g = this.decodeWith('gbk', bytes);
      if (g.length > 0 && g.indexOf('\uFFFD') < 0) return g;
      let g2 = this.decodeWith('gb18030', bytes);
      if (g2.length > 0 && g2.indexOf('\uFFFD') < 0) return g2;
    }
    return u;
  }

  private decodeWith(encoding: string, bytes: Uint8Array): string {
    try {
      let decoder = util.TextDecoder.create(encoding, { ignoreBOM: true });
      return decoder.decodeToString(bytes);
    } catch (e) {
      return '';
    }
  }

  // MARK: - 从「文件管理」导入（DocumentViewPicker）

  async importFiles(): Promise<ImportResult> {
    let out: ImportResult = { imported: [], rejected: 0, cancelled: false };
    let ctx = this.context;
    if (ctx === undefined) {
      out.cancelled = true;
      return out;
    }
    this.ensureRoot();
    let uris: string[] = [];
    try {
      let documentPicker = new picker.DocumentViewPicker(ctx);
      let options = new picker.DocumentSelectOptions();
      options.maxSelectNumber = 50;
      options.fileSuffixFilters = ['.mp3', '.wav', '.flac', '.ogg', '.m4a', '.aac', '.lrc'];
      uris = await documentPicker.select(options);
    } catch (e) {
      // 用户取消或选择器异常：按取消处理，不弹错误提示
      out.cancelled = true;
      return out;
    }
    if (uris === undefined || uris.length === 0) {
      out.cancelled = true;
      return out;
    }
    for (let i = 0; i < uris.length; i++) {
      let uri = uris[i];
      let name = this.fileNameFromUri(uri);
      if (name.length === 0) {
        out.rejected += 1;
        continue;
      }
      let ext = this.extOf(name);
      if (!this.isAudioExt(ext) && ext !== 'lrc') {
        out.rejected += 1;
        continue;
      }
      let dest = this.uniqueDestination(this.root, name);
      if (this.copyUriToFile(uri, dest)) {
        out.imported.push(dest);
      } else {
        out.rejected += 1;
      }
    }
    return out;
  }

  private fileNameFromUri(uri: string): string {
    let s = uri;
    let q = s.indexOf('?');
    if (q >= 0) s = s.substring(0, q);
    let i = s.lastIndexOf('/');
    let name = i >= 0 ? s.substring(i + 1) : s;
    try {
      name = decodeURIComponent(name);
    } catch (e) { /* 保留原样 */ }
    return name;
  }

  private uniqueDestination(dir: string, name: string): string {
    let base = this.stripExt(name);
    let ext = this.extOf(name);
    let candidate = this.join(dir, name);
    let i = 2;
    while (this.pathExists(candidate)) {
      let n = ext.length > 0 ? base + ' ' + i + '.' + ext : base + ' ' + i;
      candidate = this.join(dir, n);
      i += 1;
    }
    return candidate;
  }

  private copyUriToFile(uri: string, dest: string): boolean {
    let src: fs.File | undefined = undefined;
    let dst: fs.File | undefined = undefined;
    try {
      src = fs.openSync(uri, fs.OpenMode.READ_ONLY);
      dst = fs.openSync(dest, fs.OpenMode.READ_WRITE | fs.OpenMode.CREATE | fs.OpenMode.TRUNC);
      let buf = new ArrayBuffer(256 * 1024);
      while (true) {
        let n = fs.readSync(src.fd, buf);
        if (n <= 0) break;
        fs.writeSync(dst.fd, buf, { length: n });
      }
      fs.closeSync(dst);
      dst = undefined;
      fs.closeSync(src);
      src = undefined;
      return true;
    } catch (e) {
      if (dst !== undefined) {
        try { fs.closeSync(dst); } catch (e1) { /* ignore */ }
      }
      if (src !== undefined) {
        try { fs.closeSync(src); } catch (e2) { /* ignore */ }
      }
      try {
        if (this.pathExists(dest)) fs.unlinkSync(dest);
      } catch (e3) { /* ignore */ }
      return false;
    }
  }
}
