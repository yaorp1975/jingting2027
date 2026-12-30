//
//  SceneDelegate.swift
//  静听2027 (iOS)
//

import UIKit

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {

    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }
        let w = UIWindow(windowScene: windowScene)
        w.backgroundColor = UIColor(red: 6.0 / 255.0, green: 26.0 / 255.0, blue: 52.0 / 255.0, alpha: 1.0)
        w.rootViewController = PlayerViewController()
        w.makeKeyAndVisible()
        window = w
    }
}
