'use strict';
/* 生成 iOS App 图标 1024x1024（由 build/icon.png 放大，并把透明圆角合成到深蓝底，避免 App Store 的 alpha 通道问题）
 * 运行：env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS ./node_modules/electron/dist/electron.exe build/make-ios-icon.js
 */
const { app, nativeImage } = require('electron');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'build', 'icon.png');
const OUT = path.join(ROOT, 'ios', 'Jingting2027', 'Assets.xcassets', 'AppIcon.appiconset', 'AppIcon-1024.png');
const SIZE = 1024;

app.whenReady().then(() => {
  try {
    const src = nativeImage.createFromPath(SRC);
    if (src.isEmpty()) throw new Error('source icon is empty: ' + SRC);
    const resized = src.resize({ width: SIZE, height: SIZE, quality: 'best' });
    const bmp = resized.toBitmap(); // BGRA
    const bgB = 120, bgG = 69, bgR = 26; // #1a4578
    for (let i = 0; i < bmp.length; i += 4) {
      const a = bmp[i + 3] / 255;
      bmp[i] = Math.round(bmp[i] * a + bgB * (1 - a));
      bmp[i + 1] = Math.round(bmp[i + 1] * a + bgG * (1 - a));
      bmp[i + 2] = Math.round(bmp[i + 2] * a + bgR * (1 - a));
      bmp[i + 3] = 255;
    }
    const out = nativeImage.createFromBitmap(bmp, { width: SIZE, height: SIZE });
    fs.mkdirSync(path.dirname(OUT), { recursive: true });
    const png = out.toPNG();
    fs.writeFileSync(OUT, png);
    console.log('iOS AppIcon generated: ' + OUT + ' (' + png.length + ' bytes)');
    app.exit(0);
  } catch (e) {
    console.error('make-ios-icon failed: ' + (e && e.stack ? e.stack : e));
    app.exit(1);
  }
});
