import AVFoundation
import os

// Four ticks per quarter. The two samplers share the engine's frame clock.
// Neither the notation clock nor its sound ever uses the recording transport.
final class NotationRender {
    enum Failure: Error { case invalidScore, unavailable }
    static let rate = 48000.0
    let engine = AVAudioEngine()
    private let click = AVAudioUnitSampler()
    private let frame = OSAllocatedUnfairLock(initialState: Int64(0))
    private let offset, framesPerTick: Double
    private let ticks: Int
    private let loop: Bool
    private var observers: [(AUAudioUnit, Int)] = []

    private struct Event {
        let tick: Int
        let key, velocity: UInt8
    }

    // One writer per instrument, called only by its render observer. A note
    // ending at the repeat boundary must release before the next note-on.
    private final class Track {
        let events: [Event]
        let step, length: Double
        let loop: Bool
        var epoch: Double
        var index = 0
        var rendered: Int64 = 0
        var resume: Event?

        init(_ events: [Event], step: Double, ticks: Int, loop: Bool, offset: Double, sustain: Bool) {
            self.events = events
            self.step = step
            self.length = Double(ticks) * step
            self.loop = loop
            epoch = -offset * step
            while index < events.count && Double(events[index].tick) < offset {
                index += 1
            }
            // Restore a sustained note when the user resumes inside it.
            if sustain, index < events.count, events[index].velocity == 0,
               Double(events[index].tick) > offset {
                resume = events[index - 1]
            }
        }

        func render(_ count: UInt32, _ send: AUScheduleMIDIEventBlock) {
            let end = rendered + Int64(count)
            func dispatch(_ event: Event, _ delay: Int64) {
                var bytes: (UInt8, UInt8, UInt8) = (event.velocity == 0 ? 0x80 : 0x90, event.key, event.velocity)
                withUnsafeBytes(of: &bytes) {
                    send(AUEventSampleTimeImmediate + delay, 0, 3, $0.baseAddress!.assumingMemoryBound(to: UInt8.self))
                }
            }
            if let event = resume { dispatch(event, 0); resume = nil }
            while !events.isEmpty {
                if index == events.count {
                    if !loop { break }
                    index = 0
                    epoch += length
                }
                let event = events[index]
                // Round the absolute frame once per event. Carry the fractional
                // remainder across repeats, including at non-integer tempos.
                let at = Int64((epoch + Double(event.tick) * step).rounded())
                if at >= end { break }
                dispatch(event, at - rendered)
                index += 1
            }
            rendered = end
        }
    }

    init(_ data: [String:Any]) throws {
        guard let bpm = data["bpm"] as? Double, (10...500).contains(bpm),
              let ticks = data["ticks"] as? Int, (4...160000).contains(ticks),
              let offset = data["offset"] as? Double, offset >= 0, offset < Double(ticks),
              let loop = data["loop"] as? Bool, let enabled = data["click"] as? Bool,
              let bass = data["bass"] as? Bool,
              let bars = data["beats"] as? [Int], bars.first == 0, bars.count <= 5000,
              let notes = data["notes"] as? [[Int]], notes.count <= ticks else { throw Failure.invalidScore }
        self.ticks = ticks
        self.offset = offset
        self.loop = loop
        framesPerTick = Self.rate * 15 / bpm
        var clicks: [Event] = [], melody: [Event] = []
        for (start, end) in zip(bars, bars.dropFirst() + [ticks]) {
            guard start >= 0, end <= ticks, end > start, end - start <= 32,
                  (end - start) % 4 == 0 else { throw Failure.invalidScore }
            for at in stride(from: start, to: end, by: 4) {
                // GM high and low wood blocks. Accent beat one in each meter.
                let key: UInt8 = at == start ? 76 : 77
                clicks.append(Event(tick: at, key: key, velocity: at == start ? 85 : 65))
                clicks.append(Event(tick: at + 1, key: key, velocity: 0))
            }
        }
        var previousEnd = 0
        for n in notes {
            guard n.count == 3, n[0] >= previousEnd, n[0] < ticks, n[1] > 0,
                  n[1] <= ticks - n[0], (12...84).contains(n[2]) else { throw Failure.invalidScore }
            previousEnd = n[0] + n[1]
            melody.append(Event(tick: n[0], key: UInt8(n[2]), velocity: 100))
            melody.append(Event(tick: previousEnd, key: UInt8(n[2]), velocity: 0))
        }
        try attach(click, clicks, percussion: true)
        setClick(enabled)
        if bass && !melody.isEmpty { try attach(AVAudioUnitSampler(), melody, percussion: false) }
    }

    private func attach(_ sampler: AVAudioUnitSampler, _ events: [Event], percussion: Bool) throws {
        let bank = URL(fileURLWithPath: "/System/Library/Components/CoreAudio.component/Contents/Resources/gs_instruments.dls")
        let format = AVAudioFormat(standardFormatWithSampleRate: Self.rate, channels: 2)!
        engine.attach(sampler)
        engine.connect(sampler, to: engine.mainMixerNode, format: format)
        // The local General MIDI sound bank numbers Electric Bass (finger) from zero.
        try sampler.loadSoundBankInstrument(at: bank, program: percussion ? 0 : 33,
                                           bankMSB: percussion ? 120 : 121, bankLSB: 0)
        let unit = sampler.auAudioUnit
        guard let send = unit.scheduleMIDIEventBlock else { throw Failure.unavailable }
        let track = Track(events, step: framesPerTick, ticks: ticks, loop: loop, offset: offset,
                          sustain: !percussion)
        let token = unit.token(byAddingRenderObserver: { [frame] flags, _, count, _ in
            guard flags.contains(.unitRenderAction_PreRender) else { return }
            track.render(count, send)
            if percussion {
                let position = track.rendered
                _ = frame.withLockIfAvailable { $0 = position }
            }
        })
        observers.append((unit, token))
    }

    // Keep the click track running silently so changing it cannot shift a beat.
    func setClick(_ enabled: Bool) { click.volume = enabled ? 0.6 : 0 }

    var position: Double {
        let t = offset + Double(frame.withLock { $0 }) / framesPerTick
        return loop ? t.truncatingRemainder(dividingBy: Double(ticks)) : min(t, Double(ticks))
    }
    var ended: Bool { !loop && position >= Double(ticks) }

    deinit {
        engine.stop()
        for (unit, token) in observers { unit.removeRenderObserver(token) }
    }
}

final class NotationPlayer {
    private var render: NotationRender?
    private var clock: Timer?
    private let muted: Bool

    init(muted: Bool = false) { self.muted = muted }

    func play(_ data: [String:Any], update: @escaping (Double) -> Void, finished: @escaping () -> Void) throws {
        stop()
        let next = try NotationRender(data)
        if muted { next.engine.mainMixerNode.outputVolume = 0 }
        try next.engine.start()
        render = next
        // This timer only paints the score and cleans up after natural end.
        let timer = Timer(timeInterval: 1.0 / 30, repeats: true) { [weak self, weak next] _ in
            guard let self, let next, self.render === next else { return }
            if next.ended || !next.engine.isRunning {
                self.stop()
                finished()
            } else { update(next.position) }
        }
        clock = timer
        RunLoop.main.add(timer, forMode: .common)
    }

    func setClick(_ enabled: Bool) { render?.setClick(enabled) }
    func stop() {
        clock?.invalidate()
        clock = nil
        render = nil
    }
    deinit { stop() }
}
