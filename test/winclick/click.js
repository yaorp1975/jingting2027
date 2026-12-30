'use strict';
// 使用真实的 OS 鼠标事件点击窗口按钮，验证非合成点击下的行为
const koffi = require('koffi');
const user32 = koffi.load('user32.dll');

const RECT = koffi.struct('RECT', { left: 'int', top: 'int', right: 'int', bottom: 'int' });

const EnumWindows = user32.func('bool __stdcall EnumWindows(void* cb, intptr_t lp)');
const GetWindowTextW = user32.func('int __stdcall GetWindowTextW(void* h, _Out_ char16_t* buf, int n)');
const IsWindowVisible = user32.func('bool __stdcall IsWindowVisible(void* h)');
const GetWindowRect = user32.func('bool __stdcall GetWindowRect(void* hwnd, _Out_ RECT* rect)');
const IsIconic = user32.func('bool __stdcall IsIconic(void* hwnd)');
const ShowWindow = user32.func('bool __stdcall ShowWindow(void* hwnd, int cmd)');
const SetForegroundWindow = user32.func('bool __stdcall SetForegroundWindow(void* hwnd)');
const SetCursorPos = user32.func('bool __stdcall SetCursorPos(int x, int y)');
const mouse_event = user32.func('void __stdcall mouse_event(uint32_t flags, int32_t dx, int32_t dy, uint32_t data, uintptr_t extra)');

const action = process.argv[2] || 'inspect';
let cssX, cssY;
if (action === 'click' || action === 'drag') {
  cssX = Number(process.argv[3]);
  cssY = Number(process.argv[4]);
} else {
  cssX = { pin: 813, min: 847, close: 881 }[action];
  cssY = 18;
}

function sleep(ms) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); }

let found = null;
const cbProto = koffi.proto('bool __stdcall EnumProc(void* h, intptr_t lp)');
const cb = koffi.register((h, lp) => {
  if (!IsWindowVisible(h)) return true;
  const buf = new Uint16Array(256);
  const n = GetWindowTextW(h, buf, 256);
  if (n <= 0) return true;
  const t = Buffer.from(buf.buffer, 0, n * 2).toString('utf16le');
  if (t.endsWith('静听2027')) { found = { h, title: t }; return false; }
  return true;
}, koffi.pointer(cbProto));
EnumWindows(cb, 0);
koffi.unregister(cb);

if (!found) { console.log('WINDOW_NOT_FOUND'); process.exit(2); }
const hwnd = found.h;
console.log('found:', found.title);

function report(tag) {
  const r = {};
  GetWindowRect(hwnd, r);
  console.log(JSON.stringify({ tag, rect: [r.left, r.top, r.right, r.bottom], iconic: !!IsIconic(hwnd), visible: !!IsWindowVisible(hwnd) }));
}
report('before');

if (cssX) {
  if (IsIconic(hwnd)) { ShowWindow(hwnd, 9); sleep(500); }
  SetForegroundWindow(hwnd);
  sleep(400);
  const r = {};
  GetWindowRect(hwnd, r);
  const bx = Math.round(r.left + 6.5 + cssX);
  const by = Math.round(r.top + 3.5 + cssY);
  console.log('clicking at', bx, by);
  SetCursorPos(bx, by);
  sleep(250);
  mouse_event(0x0002, 0, 0, 0, 0);
  sleep(60);
  if (action === 'drag') {
    for (let i = 1; i <= 10; i++) {
      SetCursorPos(bx + i * 6, by + i * 4);
      sleep(30);
    }
  }
  mouse_event(0x0004, 0, 0, 0, 0);
  sleep(900);
  report('after-' + action);
}
