/* 静听2027 鸿蒙版 — UIAbility 入口
 *  - 加载 pages/Index；设置深蓝状态栏配色
 *  - onForeground 时更新 AppStorage 的 jtForegroundTick，页面据此做原生 → 页面 sync 对齐
 */
import { AbilityConstant, UIAbility, Want } from '@kit.AbilityKit';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { window } from '@kit.ArkUI';
import { BusinessError } from '@kit.BasicServicesKit';

const DOMAIN: number = 0x2027;
const TAG: string = 'Jingting2027';

export default class EntryAbility extends UIAbility {
  onCreate(want: Want, launchParam: AbilityConstant.LaunchParam): void {
    hilog.info(DOMAIN, TAG, 'onCreate');
  }

  onWindowStageCreate(windowStage: window.WindowStage): void {
    windowStage.loadContent('pages/Index', (err: BusinessError) => {
      if (err && err.code) {
        hilog.error(DOMAIN, TAG, 'loadContent failed: %{public}s', JSON.stringify(err));
        return;
      }
      try {
        let win = windowStage.getMainWindowSync();
        win.setWindowSystemBarProperties({
          statusBarColor: '#061A34',
          statusBarContentColor: '#FFFFFF',
          navigationBarColor: '#061A34',
          navigationBarContentColor: '#FFFFFF'
        }).catch((e: BusinessError) => {
          hilog.error(DOMAIN, TAG, 'setWindowSystemBarProperties failed: %{public}s', JSON.stringify(e));
        });
      } catch (e) {
        hilog.error(DOMAIN, TAG, 'getMainWindowSync failed: %{public}s', JSON.stringify(e));
      }
    });
  }

  onForeground(): void {
    AppStorage.setOrCreate('jtForegroundTick', Date.now());
  }

  onBackground(): void {
    // 背景播放在长时任务 + AVSession 下继续，无需处理
  }

  onWindowStageDestroy(): void {
    hilog.info(DOMAIN, TAG, 'onWindowStageDestroy');
  }

  onDestroy(): void {
    hilog.info(DOMAIN, TAG, 'onDestroy');
  }
}
