//
//  PlayerViewController.swift
//  静听2027 (iOS)
//
//  全屏 WKWebView 宿主：加载随包附带的 www/index.html（与桌面版 / 安卓版同一套前端）。
//  - 页面内的 android-bridge.js 在 iOS 包里由 ios-bridge.js 替换（见 ios/sync-www.js）
//  - JS 通过 window.webkit.messageHandlers.jt 调用原生（见 Bridge.swift）
//  - 允许内联播放；不需要用户手势即可播放（由原生 AVAudioPlayer 出声，与 <audio> 无关）
//

import UIKit
import WebKit

final class PlayerViewController: UIViewController {

    private var webView: WKWebView!
    private let bridge = Bridge()

    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(red: 6.0 / 255.0, green: 26.0 / 255.0, blue: 52.0 / 255.0, alpha: 1.0)

        let config = WKWebViewConfiguration()
        config.mediaTypesRequiringUserActionForPlayback = []
        config.allowsInlineMediaPlayback = true
        if #available(iOS 14.0, *) {
            config.defaultWebpagePreferences.allowsContentJavaScript = true
        }
        let ucc = WKUserContentController()
        ucc.add(bridge, name: "jt")
        config.userContentController = ucc

        webView = WKWebView(frame: view.bounds, configuration: config)
        webView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        webView.isOpaque = false
        webView.backgroundColor = .clear
        webView.scrollView.backgroundColor = .clear
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.scrollView.bounces = false
        webView.scrollView.showsVerticalScrollIndicator = false
        webView.scrollView.showsHorizontalScrollIndicator = false
        webView.allowsBackForwardNavigationGestures = false
        if #available(iOS 16.4, *) {
            webView.isInspectable = true // Safari 网页检查器可调试页面
        }
        view.addSubview(webView)

        bridge.webView = webView
        bridge.presenter = self
        loadPage()
    }

    private func loadPage() {
        guard let url = Bundle.main.url(forResource: "index", withExtension: "html", subdirectory: "www") else {
            NSLog("[静听2027] bundle 中缺少 www/index.html")
            return
        }
        webView.loadFileURL(url, allowingReadAccessTo: url.deletingLastPathComponent())
    }
}
