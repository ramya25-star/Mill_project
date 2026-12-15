import UIKit
import Capacitor

// Apps built with the current iOS SDK must use the scene life cycle, or they
// stop at launch ("UIScene life cycle is required for apps built with this
// SDK"). The window and Capacitor's web view come from Main.storyboard (see
// UIApplicationSceneManifest in Info.plist); links opened into the app are
// passed on to Capacitor through its SceneDelegateProxy.
class SceneDelegate: UIResponder, UIWindowSceneDelegate {

    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        SceneDelegateProxy.shared.scene(scene, openURLContexts: URLContexts)
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }
}
