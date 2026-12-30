'use strict';
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const AUDIO_EXTS = new Set(['.mp3', '.wav', '.flac', '.ogg', '.m4a', '.aac']);
const MAX_SCAN_FILES = 3000;

/* ----------------------------- helpers ----------------------------- */

function readSlice(filePath, length, position = 0) {
  const fd = fs.openSync(filePath, 'r');
  try {
    const stat = fs.fstatSync(fd);
    const len = Math.max(0, Math.min(length, stat.size - position));
    const buf = Buffer.alloc(len);
    let read = 0;
    while (read < len) {
      const n = fs.readSync(fd, buf, read, len - read, position + read);
      if (n <= 0) break;
      read += n;
    }
    return read === len ? buf : buf.slice(0, read);
  } finally {
    fs.closeSync(fd);
  }
}

function cleanText(s) {
  if (!s) return '';
  return String(s)
    .replace(/\u0000+/g, '')
    .replace(/[\u0001-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .trim();
}

function swap16(buf) {
  const out = Buffer.from(buf);
  if (out.length % 2) return out.slice(0, out.length - 1).swap16();
  return out.swap16();
}

function decodeId3Text(buf, enc) {
  if (!buf || !buf.length) return '';
  let s = '';
  if (enc === 0) s = buf.toString('latin1');
  else if (enc === 1) {
    if (buf[0] === 0xFF && buf[1] === 0xFE) s = buf.slice(2).toString('utf16le');
    else if (buf[0] === 0xFE && buf[1] === 0xFF) s = swap16(buf.slice(2)).toString('utf16le');
    else s = buf.toString('utf16le');
  } else if (enc === 2) s = swap16(buf).toString('utf16le');
  else s = buf.toString('utf8');
  return cleanText(s.split('\u0000')[0] || '');
}

/* ----------------------------- ID3 (MP3) ----------------------------- */

function parseId3v2(filePath) {
  const head = readSlice(filePath, 10);
  if (head.length < 10 || head.toString('latin1', 0, 3) !== 'ID3') return null;
  const ver = head[3];
  const flags = head[5];
  const size = ((head[6] & 0x7f) << 21) | ((head[7] & 0x7f) << 14) | ((head[8] & 0x7f) << 7) | (head[9] & 0x7f);
  if (size <= 0 || size > 32 * 1024 * 1024) return null;
  let body = readSlice(filePath, size, 10);
  if (flags & 0x80) {
    // unsynchronisation: remove 0x00 after 0xFF
    const out = [];
    for (let i = 0; i < body.length; i++) {
      out.push(body[i]);
      if (body[i] === 0xff && body[i + 1] === 0x00) i++;
    }
    body = Buffer.from(out);
  }
  let p = 0;
  if (flags & 0x40) {
    // extended header
    if (ver === 3) p += 4 + body.readUInt32BE(0);
    else if (ver === 4) p += ((body[0] & 0x7f) << 21) | ((body[1] & 0x7f) << 14) | ((body[2] & 0x7f) << 7) | (body[3] & 0x7f);
    else p = 0;
  }
  const meta = {};
  while (p + 6 <= body.length) {
    if (body[p] === 0) break;
    let id, fsize, hdrLen;
    if (ver === 2) {
      id = body.toString('latin1', p, p + 3);
      fsize = (body[p + 3] << 16) | (body[p + 4] << 8) | body[p + 5];
      hdrLen = 6;
    } else {
      id = body.toString('latin1', p, p + 4);
      if (ver === 4) {
        fsize = ((body[p + 4] & 0x7f) << 21) | ((body[p + 5] & 0x7f) << 14) | ((body[p + 6] & 0x7f) << 7) | (body[p + 7] & 0x7f);
      } else {
        fsize = body.readUInt32BE(p + 4);
      }
      hdrLen = 10;
    }
    if (fsize <= 0 || p + hdrLen + fsize > body.length) break;
    const content = body.slice(p + hdrLen, p + hdrLen + fsize);
    p += hdrLen + fsize;
    if (id === 'TIT2' || id === 'TT2') meta.title = meta.title || decodeId3Text(content.slice(1), content[0]);
    else if (id === 'TPE1' || id === 'TP1') meta.artist = meta.artist || decodeId3Text(content.slice(1), content[0]);
    else if (id === 'TALB' || id === 'TAL') meta.album = meta.album || decodeId3Text(content.slice(1), content[0]);
    if (meta.title && meta.artist && meta.album) break;
  }
  return meta;
}

function parseId3v1(filePath, fileSize) {
  if (fileSize < 128) return null;
  const buf = readSlice(filePath, 128, fileSize - 128);
  if (buf.length < 128 || buf.toString('latin1', 0, 3) !== 'TAG') return null;
  const decode = (b) => {
    const s = b.toString('latin1').replace(/\u0000.*$/, '').trim();
    return s;
  };
  const meta = { title: decode(buf.slice(3, 33)), artist: decode(buf.slice(33, 63)), album: decode(buf.slice(63, 93)) };
  return meta.title || meta.artist ? meta : null;
}

/* ----------------------------- FLAC ----------------------------- */

function parseVorbisComment(buf, start) {
  let p = start;
  if (p + 8 > buf.length) return null;
  const vendorLen = buf.readUInt32LE(p);
  p += 4 + vendorLen;
  if (p + 4 > buf.length) return null;
  let count = buf.readUInt32LE(p);
  p += 4;
  if (count > 4096) count = 4096;
  const meta = {};
  for (let i = 0; i < count && p + 4 <= buf.length; i++) {
    const len = buf.readUInt32LE(p);
    p += 4;
    if (len > 1 << 20 || p + len > buf.length) break;
    const line = buf.toString('utf8', p, p + len);
    p += len;
    const eq = line.indexOf('=');
    if (eq < 0) continue;
    const key = line.slice(0, eq).toUpperCase();
    const val = cleanText(line.slice(eq + 1));
    if (key === 'TITLE' && !meta.title) meta.title = val;
    else if (key === 'ARTIST' && !meta.artist) meta.artist = val;
    else if (key === 'ALBUM' && !meta.album) meta.album = val;
  }
  return meta;
}

function parseFlac(filePath) {
  const buf = readSlice(filePath, 1024 * 1024);
  if (buf.length < 8 || buf.toString('latin1', 0, 4) !== 'fLaC') return null;
  let p = 4;
  const meta = {};
  while (p + 4 <= buf.length) {
    const hdr = buf[p];
    const last = (hdr & 0x80) !== 0;
    const type = hdr & 0x7f;
    const len = (buf[p + 1] << 16) | (buf[p + 2] << 8) | buf[p + 3];
    p += 4;
    if (p + len > buf.length) break;
    if (type === 4) {
      const vc = parseVorbisComment(buf, p);
      if (vc) Object.assign(meta, vc);
    }
    p += len;
    if (last) break;
  }
  return meta;
}

/* ----------------------------- OGG (Vorbis) ----------------------------- */

function parseOgg(filePath) {
  const buf = readSlice(filePath, 512 * 1024);
  const marker = Buffer.from([0x03, 0x76, 0x6f, 0x72, 0x62, 0x69, 0x73]); // \x03vorbis
  const idx = buf.indexOf(marker);
  if (idx < 0) return null;
  return parseVorbisComment(buf, idx + marker.length);
}

/* ----------------------------- MP4 / M4A ----------------------------- */

function walkAtoms(buf, start, end, cb) {
  let p = start;
  while (p + 8 <= end) {
    let size = buf.readUInt32BE(p);
    const type = buf.toString('latin1', p + 4, p + 8);
    let hdr = 8;
    if (size === 1) {
      if (p + 16 > end) break;
      size = Number(buf.readBigUInt64BE(p + 8));
      hdr = 16;
    } else if (size === 0) {
      size = end - p;
    }
    if (size < hdr || p + size > end) break;
    const stop = cb(type, p + hdr, p + size);
    if (stop === false) return;
    p += size;
  }
}

function findAtomDeep(buf, start, end, target, depth = 0) {
  if (depth > 6) return null;
  let found = null;
  walkAtoms(buf, start, end, (type, cStart, cEnd) => {
    if (type === target) {
      found = { start: cStart, end: cEnd };
      return false;
    }
    const container = type === 'moov' || type === 'udta' || type === 'ilst' || type === 'trak' || type === 'mdia' || type === 'edts';
    if (container) {
      found = findAtomDeep(buf, cStart, cEnd, target, depth + 1);
      if (found) return false;
    } else if (type === 'meta') {
      found = findAtomDeep(buf, cStart + 4, cEnd, target, depth + 1);
      if (found) return false;
    }
  });
  return found;
}

function parseM4a(filePath) {
  const fd = fs.openSync(filePath, 'r');
  try {
    const stat = fs.fstatSync(fd);
    const fileSize = stat.size;
    const hdr = Buffer.alloc(16);
    let offset = 0;
    while (offset + 8 <= fileSize) {
      const n = fs.readSync(fd, hdr, 0, 16, offset);
      if (n < 8) break;
      let size = hdr.readUInt32BE(0);
      const type = hdr.toString('latin1', 4, 8);
      let headerLen = 8;
      if (size === 1) {
        if (n < 16) break;
        size = Number(hdr.readBigUInt64BE(8));
        headerLen = 16;
      } else if (size === 0) {
        size = fileSize - offset;
      }
      if (size < headerLen) break;
      if (type === 'moov') {
        const moovSize = Math.min(size - headerLen, 48 * 1024 * 1024);
        const buf = Buffer.alloc(moovSize);
        let read = 0;
        while (read < moovSize) {
          const r = fs.readSync(fd, buf, read, moovSize - read, offset + headerLen + read);
          if (r <= 0) break;
          read += r;
        }
        const body = read === moovSize ? buf : buf.slice(0, read);
        const ilst = findAtomDeep(body, 0, body.length, 'ilst');
        if (!ilst) return {};
        const meta = {};
        walkAtoms(body, ilst.start, ilst.end, (type, cStart, cEnd) => {
          const dataAtom = findAtomDeep(body, cStart, cEnd, 'data');
          if (!dataAtom) return;
          const d = dataAtom;
          if (d.end - d.start < 8) return;
          const dataType = body.readUInt32BE(d.start) & 0xffffff;
          const payload = body.slice(d.start + 8, d.end);
          let text = '';
          if (dataType === 1) text = payload.toString('utf8');
          else if (dataType === 2) text = swap16(payload).toString('utf16le');
          else text = payload.toString('utf8');
          text = cleanText(text);
          if (type === '\u00a9nam' && !meta.title) meta.title = text;
          else if (type === '\u00a9ART' && !meta.artist) meta.artist = text;
          else if (type === '\u00a9alb' && !meta.album) meta.album = text;
        });
        return meta;
      }
      offset += size;
    }
    return {};
  } finally {
    fs.closeSync(fd);
  }
}

/* ----------------------------- WAV ----------------------------- */

function parseWav(filePath) {
  const buf = readSlice(filePath, 2 * 1024 * 1024);
  if (buf.length < 12 || buf.toString('latin1', 0, 4) !== 'RIFF' || buf.toString('latin1', 8, 12) !== 'WAVE') return null;
  let p = 12;
  const meta = {};
  while (p + 8 <= buf.length) {
    const id = buf.toString('latin1', p, p + 4);
    const size = buf.readUInt32LE(p + 4);
    if (id === 'LIST' && p + 12 <= buf.length && buf.toString('latin1', p + 8, p + 12) === 'INFO') {
      let q = p + 12;
      const end = Math.min(buf.length, p + 8 + size);
      while (q + 8 <= end) {
        const sid = buf.toString('latin1', q, q + 4);
        const ssize = buf.readUInt32LE(q + 4);
        const val = cleanText(buf.toString('utf8', q + 8, Math.min(end, q + 8 + ssize)).split('\u0000')[0]);
        if (sid === 'INAM' && !meta.title) meta.title = val;
        else if (sid === 'IART' && !meta.artist) meta.artist = val;
        q += 8 + ssize + (ssize % 2);
      }
    }
    if (id === 'data') break;
    p += 8 + size + (size % 2);
  }
  return meta;
}

/* ----------------------------- metadata entry ----------------------------- */

function parseTags(filePath, ext) {
  try {
    let meta = null;
    if (ext === '.mp3') {
      meta = parseId3v2(filePath);
      if (!meta || (!meta.title && !meta.artist)) {
        const v1 = parseId3v1(filePath, fs.statSync(filePath).size);
        meta = Object.assign({}, v1 || {}, meta || {});
      }
    } else if (ext === '.flac') meta = parseFlac(filePath);
    else if (ext === '.ogg') meta = parseOgg(filePath);
    else if (ext === '.m4a') meta = parseM4a(filePath);
    else if (ext === '.wav') meta = parseWav(filePath);
    return meta || {};
  } catch (err) {
    return {};
  }
}

function buildTrack(filePath, stat) {
  const ext = path.extname(filePath).toLowerCase();
  const base = path.basename(filePath, path.extname(filePath));
  const tags = parseTags(filePath, ext);
  let title = cleanText(tags.title);
  let artist = cleanText(tags.artist);
  if (!title) {
    // "歌手 - 歌名" naming convention
    const m = base.match(/^(.+?)\s*[-–—]\s*(.+)$/);
    if (m && !artist) {
      artist = m[1].trim();
      title = m[2].trim();
    } else {
      title = base;
    }
  }
  return {
    path: filePath,
    url: pathToFileURL(filePath).href,
    dir: path.dirname(filePath),
    name: base,
    ext,
    format: ext.slice(1).toUpperCase(),
    size: stat ? stat.size : 0,
    title: title || base,
    artist: artist || '',
    album: cleanText(tags.album) || ''
  };
}

/* ----------------------------- public API ----------------------------- */

function collectAudio(dir, out, depth = 0) {
  if (depth > 8 || out.length >= MAX_SCAN_FILES) return;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (err) {
    return;
  }
  entries.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true }));
  for (const ent of entries) {
    if (out.length >= MAX_SCAN_FILES) return;
    if (ent.name.startsWith('.')) continue;
    const full = path.join(dir, ent.name);
    try {
      if (ent.isDirectory()) collectAudio(full, out, depth + 1);
      else if (ent.isFile() && AUDIO_EXTS.has(path.extname(ent.name).toLowerCase())) out.push(full);
    } catch (err) {
      /* ignore unreadable entries */
    }
  }
}

function scanPaths(inputPaths) {
  const audioFiles = [];
  const lyricFiles = [];
  for (const p of inputPaths || []) {
    if (!p || typeof p !== 'string') continue;
    let stat;
    try {
      stat = fs.statSync(p);
    } catch (err) {
      continue;
    }
    if (stat.isDirectory()) {
      collectAudio(p, audioFiles);
    } else if (stat.isFile()) {
      const ext = path.extname(p).toLowerCase();
      if (AUDIO_EXTS.has(ext)) audioFiles.push(p);
      else if (ext === '.lrc') lyricFiles.push(p);
    }
  }
  const tracks = [];
  const seen = new Set();
  for (const f of audioFiles) {
    if (seen.has(f)) continue;
    seen.add(f);
    try {
      tracks.push(buildTrack(f, fs.statSync(f)));
    } catch (err) {
      /* skip unreadable file */
    }
  }
  return { tracks, lyrics: lyricFiles };
}

function readTextSmart(filePath) {
  const buf = fs.readFileSync(filePath);
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return buf.slice(3).toString('utf8');
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) return buf.slice(2).toString('utf16le');
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    const even = buf.length - ((buf.length - 2) % 2);
    return swap16(buf.slice(2, even)).toString('utf16le');
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch (err) {
    /* not utf-8 */
  }
  try {
    return new TextDecoder('gb18030').decode(buf);
  } catch (err) {
    return buf.toString('latin1');
  }
}

function readLyric(lrcPath) {
  try {
    return { path: lrcPath, text: readTextSmart(lrcPath) };
  } catch (err) {
    return null;
  }
}

function findLyricFor(audioPath) {
  const dir = path.dirname(audioPath);
  const base = path.basename(audioPath, path.extname(audioPath));
  const direct = path.join(dir, base + '.lrc');
  try {
    if (fs.existsSync(direct)) return direct;
  } catch (err) {
    /* ignore */
  }
  const lower = (base + '.lrc').toLowerCase();
  try {
    for (const name of fs.readdirSync(dir)) {
      if (name.toLowerCase() === lower) return path.join(dir, name);
    }
  } catch (err) {
    /* ignore */
  }
  return null;
}

module.exports = { AUDIO_EXTS, scanPaths, readLyric, findLyricFor, buildTrack, readTextSmart };
