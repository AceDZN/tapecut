import AVFoundation
import UIKit

extension ServiceCheck {
    @MainActor static func verifyLifecycle(_ project: TapeCutJSON, range: TapeCutJSON) async throws {
        let play: TapeCutJSON = ["project":project,"fromFrame":288000,"loop":true]
        @MainActor func post(_ name: Notification.Name, _ info: [AnyHashable:Any]? = nil) async throws {
            NotificationCenter.default.post(name:name,object:nil,userInfo:info)
            try await Task.sleep(nanoseconds:120_000_000)
        }
        func assertPlaying(_ expected: Bool) async throws {
            let status = try TapeCutValue.object(try await call("transport"))
            try check(status["playing"] as? Bool == expected, "Unexpected lifecycle playback state")
        }
        _ = try await call("background",["enabled":false])
        _ = try await call("play",play)
        try await post(UIApplication.didEnterBackgroundNotification)
        try await assertPlaying(false)
        _ = try await call("background",["enabled":true])
        _ = try await call("play",play)
        try await post(UIApplication.didEnterBackgroundNotification)
        try await assertPlaying(true)
        try await post(AVAudioSession.routeChangeNotification,[AVAudioSessionRouteChangeReasonKey:AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue])
        try await assertPlaying(false)
        _ = try await call("audition",range)
        try await post(UIApplication.didEnterBackgroundNotification)
        try await assertPlaying(false)
        _ = try await call("play",play)
        try await post(AVAudioSession.interruptionNotification,[AVAudioSessionInterruptionTypeKey:AVAudioSession.InterruptionType.began.rawValue])
        try await assertPlaying(false)
        _ = try await call("play",play)
        try await post(AVAudioSession.mediaServicesWereResetNotification)
        try await assertPlaying(false)
        _ = try await call("background",["enabled":false])
        print("Injected UIKit / AVAudioSession notifications exercised background policy, preview pause, old route loss, interruption and service reset.")
    }
}
