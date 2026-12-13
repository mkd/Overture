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
    private var navTickBuffer: AVAudioPCMBuffer?
    private var lineCompleteBuffer: AVAudioPCMBuffer?
    private var sessionCompleteBuffer: AVAudioPCMBuffer?
    private var errorBuffer: AVAudioPCMBuffer?

    private let lightImpact = UIImpactFeedbackGenerator(style: .light)
    private let mediumImpact = UIImpactFeedbackGenerator(style: .medium)
    private let rigidImpact = UIImpactFeedbackGenerator(style: .rigid)
    private let softImpact = UIImpactFeedbackGenerator(style: .soft)
    private let selectionFeedback = UISelectionFeedbackGenerator()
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
            let session = AVAudioSession.sharedInstance()
            try session.setCategory(.ambient, options: [.mixWithOthers])
            try session.setActive(true)
            engine.attach(player)
            engine.connect(player, to: engine.mainMixerNode, format: format)

            moveBuffer = synthesizeWoodTaps([
                (start: 0.0, baseFreq: 245, endFreq: 95, bodyGain: 0.42, noiseGain: 0.45, duration: 0.058),
            ])
            captureBuffer = synthesizeWoodTaps([
                (start: 0.0, baseFreq: 215, endFreq: 82, bodyGain: 0.48, noiseGain: 0.52, duration: 0.062),
                (start: 0.022, baseFreq: 165, endFreq: 72, bodyGain: 0.34, noiseGain: 0.35, duration: 0.055),
            ])
            checkBuffer = synthesizeWoodTaps(
                [(start: 0.0, baseFreq: 245, endFreq: 95, bodyGain: 0.40, noiseGain: 0.45, duration: 0.055)],
                chimeNotes: [
                    (freq: 523.25, start: 0.012, duration: 0.095, gain: 0.22),
                    (freq: 659.25, start: 0.055, duration: 0.115, gain: 0.22),
                ]
            )
            navTickBuffer = synthesizeWoodTaps([
                (start: 0.0, baseFreq: 280, endFreq: 120, bodyGain: 0.24, noiseGain: 0.26, duration: 0.040),
            ])
            lineCompleteBuffer = synthesizeToneSequence([
                (freq: 523.25, start: 0.0, duration: 0.14, gain: 0.22),
                (freq: 659.25, start: 0.065, duration: 0.16, gain: 0.22),
                (freq: 783.99, start: 0.13, duration: 0.22, gain: 0.24),
            ])
            sessionCompleteBuffer = synthesizeToneSequence([
                (freq: 523.25, start: 0.0, duration: 0.16, gain: 0.22),
                (freq: 659.25, start: 0.08, duration: 0.18, gain: 0.22),
                (freq: 783.99, start: 0.16, duration: 0.20, gain: 0.24),
                (freq: 1046.50, start: 0.25, duration: 0.30, gain: 0.25),
            ])
            errorBuffer = synthesizeToneSequence([
                (freq: 220, start: 0.0, duration: 0.08, gain: 0.22),
                (freq: 175, start: 0.075, duration: 0.11, gain: 0.22),
            ])

            try engine.start()
            audioReady = true
        } catch {
            audioReady = false
        }
    }

    private func synthesizeWoodTaps(
        _ taps: [(start: Double, baseFreq: Double, endFreq: Double, bodyGain: Double, noiseGain: Double, duration: Double)],
        chimeNotes: [(freq: Double, start: Double, duration: Double, gain: Double)] = []
    ) -> AVAudioPCMBuffer? {
        let tapEnd = taps.map { $0.start + $0.duration }.max() ?? 0.06
        let chimeEnd = chimeNotes.map { $0.start + $0.duration }.max() ?? 0.0
        let totalDuration = max(tapEnd, chimeEnd) + 0.025
        let sampleRate = format.sampleRate
        let frameCount = AVAudioFrameCount(totalDuration * sampleRate)
        guard let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: frameCount) else { return nil }
        buffer.frameLength = frameCount
        guard let channel = buffer.floatChannelData?[0] else { return nil }

        for i in 0..<Int(frameCount) {
            channel[i] = 0
        }

        var lcg: UInt64 = 0x5DEECE66D
        func nextWhiteNoise() -> Double {
            lcg = lcg &* 6364136223846793005 &+ 1442695040888963407
            let signed = Int32(truncatingIfNeeded: lcg >> 32)
            return Double(signed) / Double(Int32.max)
        }

        for tap in taps {
            let startIdx = Int(tap.start * sampleRate)
            let len = Int(tap.duration * sampleRate)
            var phase = 0.0
            var lowPass = 0.0
            let alpha = 0.20

            for offset in 0..<len {
                let idx = startIdx + offset
                guard idx < Int(frameCount) else { break }
                let t = Double(offset) / sampleRate
                let freq = tap.endFreq + (tap.baseFreq - tap.endFreq) * exp(-t / 0.011)
                phase += (2.0 * .pi * freq) / sampleRate
                let bodyEnv = min(1.0, t / 0.002) * exp(-t / 0.016)
                let body = (sin(phase) + 0.25 * sin(2.0 * phase)) * bodyEnv * tap.bodyGain

                lowPass += alpha * (nextWhiteNoise() - lowPass)
                let clickEnv = exp(-t / 0.0055)
                let click = lowPass * clickEnv * tap.noiseGain

                channel[idx] += Float(max(-0.95, min(0.95, body + click)))
            }
        }

        for note in chimeNotes {
            let startIdx = Int(note.start * sampleRate)
            let len = Int(note.duration * sampleRate)
            for offset in 0..<len {
                let idx = startIdx + offset
                guard idx < Int(frameCount) else { break }
                let t = Double(offset) / sampleRate
                let attack = min(1.0, t / 0.006)
                let decay = exp(-t / max(0.015, note.duration * 0.42))
                let wave = sin(2.0 * .pi * note.freq * t)
                channel[idx] += Float(max(-0.95, min(0.95, wave * attack * decay * note.gain)))
            }
        }
        return buffer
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
            try? AVAudioSession.sharedInstance().setActive(true)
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
                rigidImpact.prepare()
                rigidImpact.impactOccurred(intensity: 0.85)
            } else if isCapture {
                mediumImpact.prepare()
                mediumImpact.impactOccurred(intensity: 0.88)
            } else {
                lightImpact.prepare()
                lightImpact.impactOccurred(intensity: 0.72)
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

    public func playNavTick() {
        if hapticsEnabled {
            selectionFeedback.prepare()
            selectionFeedback.selectionChanged()
        }
        play(navTickBuffer)
    }

    public func playAlternateCue() {
        if hapticsEnabled {
            softImpact.prepare()
            softImpact.impactOccurred(intensity: 0.6)
        }
    }

    public func playLineComplete() {
        if hapticsEnabled {
            notifyGenerator.prepare()
            notifyGenerator.notificationOccurred(.success)
        }
        play(lineCompleteBuffer)
    }

    public func playSessionComplete() {
        if hapticsEnabled {
            notifyGenerator.prepare()
            notifyGenerator.notificationOccurred(.success)
        }
        play(sessionCompleteBuffer)
    }

    public func playError() {
        if hapticsEnabled {
            notifyGenerator.prepare()
            notifyGenerator.notificationOccurred(.error)
        }
        play(errorBuffer)
    }
}
