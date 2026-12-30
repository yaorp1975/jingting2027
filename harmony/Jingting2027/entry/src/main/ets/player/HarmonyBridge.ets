/* 静听2027 鸿蒙版 — ArkWeb ↔ ArkTS 桥
 *  ArkWeb javaScriptProxy 注入对象名：HarmonyApp，方法：postMessage(jsonString)
 *  协议与 src/renderer/harmony-bridge.js 对应：
 *    JS → Native：HarmonyApp.postMessage(JSON.stringify({ id?, name, args }))
 *    Native → JS：window.__hmBridgeResolve(id, jsonString)       RPC 回调
 *                 window.__hmEvent('player'|'media'|'seek'|'sync', payload)  事件
 */
import { Library } from './Library';
import { PlaybackCoordinator } from './PlaybackCoordinator';
import { ImportResult, ScanResult } from './Types';

interface BridgeRequest {
  id?: number;
  name?: string;
  args?: Object[];
}

export class HarmonyBridge {
  private library: Library;
  private coordinator: PlaybackCoordinator;
  private evalJs: (script: string) => void = (script: string) => {};

  constructor(library: Library, coordinator: PlaybackCoordinator) {
    this.library = library;
    this.coordinator = coordinator;
  }

  setEval(fn: (script: string) => void): void {
    this.evalJs = fn;
  }

  /** ArkWeb 注入入口：前端 window.HarmonyApp.postMessage(jsonString) */
  postMessage(raw: string): void {
    let req: BridgeRequest | null = null;
    try {
      req = JSON.parse(raw) as BridgeRequest;
    } catch (e) {
      req = null;
    }
    if (req === null || typeof req.name !== 'string') return;
    let name = req.name as string;
    let args: Object[] = req.args !== undefined && req.args !== null ? req.args : [];
    this.dispatch(req.id, name, args);
  }

  /** 原生 → 页面 的事件推送（player / media / seek / sync） */
  emit(kind: string, payload: string): void {
    let script = 'window.__hmEvent(' + this.jsLiteral(kind) + ', ' + this.jsLiteral(payload) + ')';
    this.evalJs(script);
  }

  private dispatch(id: number | undefined, name: string, args: Object[]): void {
    if (name === 'getInfo') {
      this.resolve(id, this.library.getInfo());
    } else if (name === 'listDir') {
      this.resolve(id, this.library.listDir(this.argStr(args, 0)));
    } else if (name === 'scanPaths') {
      let paths = this.argStrings(args, 0);
      this.library.scanPaths(paths).then((res: ScanResult) => {
        this.resolve(id, res);
      }).catch((err: Object) => {
        this.resolve(id, null);
      });
    } else if (name === 'lyricFor') {
      this.resolve(id, this.library.lyricFor(this.argStr(args, 0)));
    } else if (name === 'readLyric') {
      this.resolve(id, this.library.readLyric(this.argStr(args, 0)));
    } else if (name === 'openImport') {
      this.library.importFiles().then((res: ImportResult) => {
        this.resolve(id, res);
      }).catch((err: Object) => {
        this.resolve(id, null);
      });
    } else if (name === 'setSheetOpen') {
      // 面板是否展开只影响页面自己；原生无需处理
    } else if (name === 'setPlaybackState') {
      this.coordinator.setPlaybackState(this.argBool(args, 0), this.argStr(args, 1), this.argStr(args, 2));
    } else if (name === 'setQueue') {
      let rawQueue: Object = args.length > 0 ? args[0] : [];
      this.coordinator.setQueue(rawQueue, this.argInt(args, 1), this.argStr(args, 2));
    } else if (name === 'npLoad') {
      this.coordinator.load(this.argStr(args, 0));
    } else if (name === 'npPlay') {
      this.coordinator.play();
    } else if (name === 'npPause') {
      this.coordinator.pause();
    } else if (name === 'npSeek') {
      this.coordinator.seek(this.argNum(args, 0));
    } else if (name === 'npSetVolume') {
      this.coordinator.setVolume(this.argNum(args, 0));
    } else if (name === 'npUnload') {
      this.coordinator.unload();
    } else if (name === 'syncAck') {
      this.coordinator.syncAck(this.argInt(args, 0));
    }
  }

  private resolve(id: number | undefined, obj: Object | null): void {
    if (id === undefined) return;
    let json = 'null';
    if (obj !== null) {
      try {
        json = JSON.stringify(obj);
      } catch (e) {
        json = 'null';
      }
    }
    let script = 'window.__hmBridgeResolve(' + id + ', ' + this.jsLiteral(json) + ')';
    this.evalJs(script);
  }

  /** 把任意字符串编码为可安全嵌入 JS 代码的双引号字面量 */
  private jsLiteral(s: string): string {
    let json = JSON.stringify(s);
    if (typeof json !== 'string') return '""';
    return json.replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  }

  // MARK: - 参数取值（JSON.parse 后的 string / number / boolean / array）

  private argStr(args: Object[], i: number): string {
    if (i >= args.length) return '';
    let v = args[i];
    if (typeof v === 'string') return v as string;
    return '';
  }

  private argNum(args: Object[], i: number): number {
    if (i >= args.length) return 0;
    let v = args[i];
    if (typeof v === 'number') return v as number;
    if (typeof v === 'string') {
      let n = Number(v as string);
      if (isFinite(n)) return n;
    }
    return 0;
  }

  private argInt(args: Object[], i: number): number {
    return Math.round(this.argNum(args, i));
  }

  private argBool(args: Object[], i: number): boolean {
    if (i >= args.length) return false;
    let v = args[i];
    if (typeof v === 'boolean') return v as boolean;
    if (typeof v === 'string') return (v as string) === 'true' || (v as string) === '1';
    return false;
  }

  private argStrings(args: Object[], i: number): string[] {
    let out: string[] = [];
    if (i >= args.length) return out;
    let v = args[i];
    if (Array.isArray(v)) {
      let arr = v as Object[];
      for (let k = 0; k < arr.length; k++) {
        let it = arr[k];
        if (typeof it === 'string') out.push(it as string);
      }
    }
    return out;
  }
}
