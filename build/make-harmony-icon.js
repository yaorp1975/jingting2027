'use strict';
/* 生成鸿蒙 App 图标（由 build/icon.png 放大并把透明区域合成到深蓝底）
 * 输出：
 *   harmony/Jingting2027/AppScope/resources/base/media/app_icon.png        (1024x1024)
 *   harmony/Jingting2027/entry/src/main/resources/base/media/startIcon.png  (512x512)
 * 运行：env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS ./node_modules/electron/dist/electron.exe build/make-harmony-icon.js
 */
const { app, nativeImage } = require('electron');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'build', 'icon.png');
const OUTS = [
  { file: path.join(ROOT, 'harmony', 'Jingting2027', 'AppScope', 'resources', 'base', 'media', 'app_icon.png'), size: 1024 },
  { file: path.join(ROOT, 'harmony', 'Jingting2027', 'entry', 'src', 'main', 'resources', 'base', 'media', 'startIcon.png'), size: 512 }
];

app.whenReady().then(() => {
  try {
    const src = nativeImage.createFromPath(SRC);
    if (src.isEmpty()) throw new Error('source icon is empty: ' + SRC);
    for (const item of OUTS) {
      const size = item.size;
      const resized = src.resize({ width: size, height: size, quality: 'best' });
      const bmp = resized.toBitmap(); // BGRA
      const bgB = 120, bgG = 69, bgR = 26; // #1a4578
      for (let i = 0; i < bmp.length; i += 4) {
        const a = bmp[i + 3] / 255;
        bmp[i] = Math.round(bmp[i] * a + bgB * (1 - a));
        bmp[i + 1] = Math.round(bmp[i + 1] * a + bgG * (1 - a));
        bmp[i + 2] = Math.round(bmp[i + 2] * a + bgR * (1 - a));
        bmp[i + 3] = 255;
      }
      const out = nativeImage.createFromBitmap(bmp, { width: size, height: size });
      fs.mkdirSync(path.dirname(item.file), { recursive: true });
      const png = out.toPNG();
      fs.writeFileSync(item.file, png);
      console.log('HarmonyOS icon generated: ' + item.file + ' ' + size + 'x' + size + ' (' + png.length + ' bytes)');
    }
    app.exit(0);
  } catch (e) {
    console.error('make-harmony-icon failed: ' + (e && e.stack ? e.stack : e));
    app.exit(1);
  }
});
