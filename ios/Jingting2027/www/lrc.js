/* LRC 歌词解析器（渲染进程） */
(function (global) {
  'use strict';

  var META_LINE = /^\[(ti|ar|al|by|offset|re|ve|length|kana|tool|encoding|hash|total|id):([^\]]*)\]\s*$/i;
  var TIME_TAG = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
  var LEAD_TAGS = /^(?:\s*\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\])+/;

  /**
   * 解析 LRC 文本。
   * @returns {{synced:boolean, lines:Array<{time:(number|null), text:string}>, meta:Object, offset:number}|null}
   */
  function parseLrc(text) {
    if (typeof text !== 'string') return null;
    var src = text.replace(/^\uFEFF/, '').replace(/\u0000/g, '');
    var meta = {};
    var offset = 0;
    var timed = [];
    var plain = [];
    var rows = src.split(/\r\n|\r|\n/);

    for (var r = 0; r < rows.length; r++) {
      var line = rows[r].trim();
      if (!line) continue;

      // 纯元数据行
      var mm = META_LINE.exec(line);
      if (mm) {
        var key = mm[1].toLowerCase();
        var val = mm[2].trim();
        if (key === 'offset') {
          var ov = parseFloat(val);
          if (!isNaN(ov)) offset = ov;
        } else {
          meta[key] = val;
        }
        continue;
      }

      // 提取时间标签
      var times = [];
      var m;
      TIME_TAG.lastIndex = 0;
      while ((m = TIME_TAG.exec(line)) !== null) {
        var min = parseInt(m[1], 10);
        var sec = parseInt(m[2], 10);
        var frac = 0;
        if (m[3] !== undefined) frac = parseInt(m[3], 10) / Math.pow(10, m[3].length);
        times.push(min * 60 + sec + frac);
      }

      if (!times.length) {
        // 忽略 [xx:...] 这类无法识别的标签行
        if (/^\[[^\]]+\]\s*$/.test(line)) continue;
        plain.push(line);
        continue;
      }

      var content = line
        .replace(/\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\]/g, '')
        .replace(/<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g, '')
        .replace(/\s+/g, ' ')
        .trim();

      for (var i = 0; i < times.length; i++) {
        timed.push({ time: times[i], text: content });
      }
    }

    if (timed.length) {
      var shift = offset / 1000;
      for (var k = 0; k < timed.length; k++) {
        timed[k].time = Math.max(0, Math.round((timed[k].time - shift) * 1000) / 1000);
      }
      timed.sort(function (a, b) { return a.time - b.time; });
      return { synced: true, lines: timed, meta: meta, offset: offset };
    }
    if (plain.length) {
      var lines = [];
      for (var p = 0; p < plain.length; p++) lines.push({ time: null, text: plain[p] });
      return { synced: false, lines: lines, meta: meta, offset: offset };
    }
    return null;
  }

  /** 二分查找当前时间对应的歌词行下标（无则 -1） */
  function findLineIndex(lines, time) {
    var lo = 0, hi = lines.length - 1, ans = -1;
    while (lo <= hi) {
      var mid = (lo + hi) >> 1;
      if (lines[mid].time <= time) { ans = mid; lo = mid + 1; }
      else hi = mid - 1;
    }
    return ans;
  }

  global.LrcParser = { parseLrc: parseLrc, findLineIndex: findLineIndex };
})(window);
