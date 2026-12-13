import AVFoundation
import Foundation
import Observation
import UIKit

@MainActor
@Observable
public final class FeedbackEngine {
    public static let shared = FeedbackEngine()

    private enum DefaultsKey {
        static let sound = "overture_sound_enabled_v1"
        static let haptics = "overture_haptics_enabled_v1"
    }

    public var soundEnabled: Bool {
        didSet { UserDefaults.standard.set(soundEnabled, forKey: DefaultsKey.sound) }
    }

    public var hapticsEnabled: Bool {
        didSet { UserDefaults.standard.set(hapticsEnabled, forKey: DefaultsKey.haptics) }
    }

    private let engine = AVAudioEngine()
    private let player = AVAudioPlayerNode()
    private let format: AVAudioFormat
    private var audioReady = false

    private var moveBuffer: AVAudioPCMBuffer?
    private var captureBuffer: AVAudioPCMBuffer?
    private var checkBuffer: AVAudioPCMBuffer?
    private var lineCompleteBuffer: AVAudioPCMBuffer?
    private var sessionCompleteBuffer: AVAudioPCMBuffer?
    private var errorBuffer: AVAudioPCMBuffer?

    private let lightImpact = UIImpactFeedbackGenerator(style: .light)
    private let mediumImpact = UIImpactFeedbackGenerator(style: .medium)
    private let softImpact = UIImpactFeedbackGenerator(style: .soft)
    private let notifyGenerator = UINotificationFeedbackGenerator()

    private init() {
        let soundDefault = UserDefaults.standard.object(forKey: DefaultsKey.sound) as? Bool
        let hapticsDefault = UserDefaults.standard.object(forKey: DefaultsKey.haptics) as? Bool
        self.soundEnabled = soundDefault ?? true
        self.hapticsEnabled = hapticsDefault ?? true
        self.format = AVAudioFormat(standardFormatWithSampleRate: 44100, channels: 1)!

        setupAudio()
    }

    private func setupAudio() {
        do {
            try AVAudioSession.sharedInstance().setCategory(.ambient, options: [.mixWithOthers])
            engine.attach(player)
            engine.connect(player, to: engine.mainMixerNode, format: format)

            moveBuffer = synthesizeToneSequence([(freq: 195, start: 0.0, duration: 0.055, gain: 0.22)])
            captureBuffer = synthesizeToneSequence([
                (freq: 145, start: 0.0, duration: 0.065, gain: 0.28),
                (freq: 92, start: 0.015, duration: 0.065, gain: 0.18),
            ])
            checkBuffer = synthesizeToneSequence([
                (freq: 523.25, start: 0.0, duration: 0.09, gain: 0.14),
                (freq: 659.25, start: 0.045, duration: 0.11, gain: 0.14),
            ])
            lineCompleteBuffer = synthesizeToneSequence([
                (freq: 523.25, start: 0.0, duration: 0.14, gain: 0.16),
                (freq: 659.25, start: 0.065, duration: 0.16, gain: 0.16),
                (freq: 783.99, start: 0.13, duration: 0.22, gain: 0.18),
            ])
            sessionCompleteBuffer = synthesizeToneSequence([
                (freq: 523.25, start: 0.0, duration: 0.16, gain: 0.16),
                (freq: 659.25, start: 0.08, duration: 0.18, gain: 0.16),
                (freq: 783.99, start: 0.16, duration: 0.20, gain: 0.17),
                (freq: 1046.50, start: 0.25, duration: 0.30, gain: 0.18),
            ])
            errorBuffer = synthesizeToneSequence([
                (freq: 220, start: 0.0, duration: 0.08, gain: 0.16),
                (freq: 175, start: 0.075, duration: 0.11, gain: 0.16),
            ])

            audioReady = true
        } catch {
            audioReady = false
        }
    }

    private func synthesizeToneSequence(
        _ notes: [(freq: Double, start: Double, duration: Double, gain: Double)]
    ) -> AVAudioPCMBuffer? {
        let totalDuration = (notes.map { $0.start + $0.duration }.max() ?? 0.1) + 0.02
        let sampleRate = format.sampleRate
        let frameCount = AVAudioFrameCount(totalDuration * sampleRate)
        guard let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: frameCount) else { return nil }
        buffer.frameLength = frameCount
        guard let channel = buffer.floatChannelData?[0] else { return nil }

        for i in 0..<Int(frameCount) {
            channel[i] = 0
        }

        for note in notes {
            let startIdx = Int(note.start * sampleRate)
            let len = Int(note.duration * sampleRate)
            for offset in 0..<len {
                let idx = startIdx + offset
                guard idx < Int(frameCount) else { break }
                let t = Double(offset) / sampleRate
                let attack = min(1.0, t / 0.006)
                let decay = exp(-t / max(0.015, note.duration * 0.42))
                let wave = sin(2.0 * .pi * note.freq * t)
                channel[idx] += Float(wave * attack * decay * note.gain)
            }
        }
        return buffer
    }

    private func play(_ buffer: AVAudioPCMBuffer?) {
        guard soundEnabled, audioReady, let buffer else { return }
        if !engine.isRunning {
            try? engine.start()
        }
        if !player.isPlaying {
            player.play()
        }
        player.scheduleBuffer(buffer, at: nil, options: [])
    }

    public func playMove(isCapture: Bool = false, isCheck: Bool = false) {
        if hapticsEnabled {
            if isCheck {
                mediumImpact.impactOccurred(intensity: 0.85)
            } else if isCapture {
                mediumImpact.impactOccurred(intensity: 0.68)
            } else {
                lightImpact.impactOccurred(intensity: 0.55)
            }
        }
        if isCheck {
            play(checkBuffer)
        } else if isCapture {
            play(captureBuffer)
        } else {
            play(moveBuffer)
        }
    }

    public func playAlternateCue() {
        if hapticsEnabled {
            softImpact.impactOccurred(intensity: 0.5)
        }
    }

    public func playLineComplete() {
        if hapticsEnabled {
            notifyGenerator.notificationOccurred(.success)
        }
        play(lineCompleteBuffer)
    }

    public func playSessionComplete() {
        if hapticsEnabled {
            notifyGenerator.notificationOccurred(.success)
        }
        play(sessionCompleteBuffer)
    }

    public func playError() {
        if hapticsEnabled {
            notifyGenerator.notificationOccurred(.error)
        }
        play(errorBuffer)
    }
}
