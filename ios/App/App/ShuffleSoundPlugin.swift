import AVFoundation
import Capacitor

/// Plays the card shuffle when the player has turned on "Play in silent mode".
///
/// The web view cannot do this itself: every web audio session either follows
/// silent mode or pauses other apps. `.playback` with `.mixWithOthers` is heard
/// in silent mode and still leaves music and podcasts playing. `volume` is a
/// fraction of the device volume.
@objc(ShuffleSoundPlugin)
final class ShuffleSoundPlugin: CAPPlugin, CAPBridgedPlugin, AVAudioPlayerDelegate {
    let identifier = "ShuffleSoundPlugin"
    let jsName = "ShuffleSound"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "play", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise)
    ]

    // Activating an audio session can block, so all audio work happens here.
    private let queue = DispatchQueue(label: "dev.ehutt.solitaire.shuffle-sound")
    private var player: AVAudioPlayer?

    @objc func play(_ call: CAPPluginCall) {
        let volume = min(max(call.getFloat("volume") ?? 0.5, 0), 1)
        queue.async {
            do {
                let player = try self.player ?? self.loadPlayer()
                self.player = player
                let session = AVAudioSession.sharedInstance()
                try session.setCategory(.playback, options: .mixWithOthers)
                try session.setActive(true)
                player.volume = volume
                player.currentTime = 0
                guard player.play() else { throw CocoaError(.fileReadUnknown) }
                call.resolve()
            } catch {
                self.player = nil // rebuild it next time
                self.releaseSession()
                call.reject("Could not play the shuffle sound", nil, error)
            }
        }
    }

    @objc func stop(_ call: CAPPluginCall) {
        queue.async {
            self.player?.stop()
            self.releaseSession()
            call.resolve()
        }
    }

    func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
        queue.async {
            // A new deal may have restarted the recording in the meantime.
            if !player.isPlaying { self.releaseSession() }
        }
    }

    private func loadPlayer() throws -> AVAudioPlayer {
        guard let url = Bundle.main.url(
            forResource: "card-shuffle", withExtension: "mp3", subdirectory: "public/assets/audio"
        ) else {
            throw CocoaError(.fileNoSuchFile)
        }
        let player = try AVAudioPlayer(contentsOf: url)
        player.delegate = self
        return player
    }

    private func releaseSession() {
        let session = AVAudioSession.sharedInstance()
        try? session.setActive(false, options: .notifyOthersOnDeactivation)
        // Nothing else in the app should be heard in silent mode.
        try? session.setCategory(.ambient)
    }
}
