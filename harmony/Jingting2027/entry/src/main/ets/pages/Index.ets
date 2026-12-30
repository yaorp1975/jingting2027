/* 静听2027 鸿蒙版 — 播放器页面（ArkWeb 全屏承载共享前端 rawfile/www/index.html）
 *  - 页面内的 android-bridge.js 在鸿蒙包里由 harmony-bridge.js 替换（见 harmony/sync-www.js）
 *  - JS 通过注入对象 window.HarmonyApp.postMessage(json) 调原生（见 HarmonyBridge.ets）
 *  - 原生出声由 AVPlayer 接管（AudioEngine.ets），与页面 <audio> 无关
 */
import { webview } from '@kit.ArkWeb';
import { common } from '@kit.AbilityKit';
import { BusinessError } from '@kit.BasicServicesKit';
import { Library } from '../player/Library';
import { PlaybackCoordinator } from '../player/PlaybackCoordinator';
import { HarmonyBridge } from '../player/HarmonyBridge';

@Entry
@Component
struct Index {
  private controller: webview.WebviewController = new webview.WebviewController();
  private library: Library = new Library();
  private coordinator: PlaybackCoordinator = new PlaybackCoordinator();
  private bridge: HarmonyBridge = new HarmonyBridge(this.library, this.coordinator);
  private ready: boolean = false;
  @StorageLink('jtForegroundTick') @Watch('onForegroundTick') fgTick: number = 0;

  aboutToAppear(): void {
    this.bridge.setEval((script: string) => { this.runJs(script); });
    let ctx = getContext(this) as common.UIAbilityContext;
    this.library.init(ctx);
    this.coordinator.init(ctx, (kind: string, payload: string) => { this.bridge.emit(kind, payload); });
    this.ready = true;
  }

  aboutToDisappear(): void {
    this.ready = false;
    try {
      this.controller.deleteJavaScriptRegister('HarmonyApp');
    } catch (e) { /* ignore */ }
  }

  /** EntryAbility.onForeground 更新 jtForegroundTick：通知协调器做一次 sync 对齐 */
  onForegroundTick(): void {
    if (!this.ready) return;
    this.coordinator.onAppForeground();
    this.runJs('window.__androidOnResume && window.__androidOnResume(); true');
  }

  private runJs(script: string): void {
    try {
      this.controller.runJavaScript(script, (err: BusinessError) => {
        // 页面尚未就绪 / 已销毁时执行失败，直接忽略
      });
    } catch (e) { /* ignore */ }
  }

  build() {
    Column() {
      Web({ src: $rawfile('www/index.html'), controller: this.controller })
        .width('100%')
        .height('100%')
        .backgroundColor('#061A34')
        .javaScriptAccess(true)
        .domStorageAccess(true)
        .databaseAccess(true)
        .fileAccess(true)
        .zoomAccess(false)
        .javaScriptProxy({
          object: this.bridge,
          name: 'HarmonyApp',
          methodList: ['postMessage'],
          controller: this.controller,
          asyncMethodList: []
        })
        .onPageEnd(() => {
          this.coordinator.onAppForeground();
        })
    }
    .width('100%')
    .height('100%')
    .backgroundColor('#061A34')
  }
}
