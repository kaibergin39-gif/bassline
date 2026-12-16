import AVFoundation

// Exercise the real MIDI graph without starting the Mac's speaker output.
// swiftc native/NotationPlayer.swift tests/NotationPlayerTests.swift -o tmp/check-notation
@main struct NotationPlayerTests {
    static func main() throws {
        let score: [String:Any] = ["ticks":12,"beats":[0,8],"bpm":120.0,"offset":0.0,
                                   "loop":true,"bass":true,"click":false,
                                   "notes":[[1,2,33],[4,4,40],[8,1,40]]]
        func setup(_ edits: [String:Any], rate: Double = NotationRender.rate) throws -> NotationRender {
            let session = try NotationRender(score.merging(edits) { _, new in new })
            let fmt = AVAudioFormat(standardFormatWithSampleRate: rate, channels: 2)!
            try session.engine.enableManualRenderingMode(.offline, format: fmt, maximumFrameCount: 1024)
            try session.engine.start()
            return session
        }
        func render(_ session: NotationRender, _ frames: Int) throws -> [Float] {
            var output: [Float] = []
            let pcm = AVAudioPCMBuffer(pcmFormat: session.engine.manualRenderingFormat, frameCapacity: 1024)!
            while output.count < frames {
                let count = UInt32(min(frames-output.count, 1024))
                let result = try session.engine.renderOffline(count, to: pcm)
                precondition(result == .success && pcm.frameLength == count)
                output += UnsafeBufferPointer(start: pcm.floatChannelData![0],count: Int(count))
            }
            return output
        }
        func peak(_ x: [Float], _ i: Int, _ n: Int = 1500) -> Float {
            x[i..<(i+n)].map(abs).max()!
        }
        let bass = try setup([:])
        let x = try render(bass, 87000)
        precondition(peak(x,0,6000) < 0.00001 && peak(x,6000) > 0.03)
        precondition(peak(x,21600) < 0.00001 && peak(x,24000) > 0.03)
        precondition(peak(x,62000) < 0.00001 && peak(x,78000) > 0.03)
        precondition(abs(bass.position - 2.5) < 0.001)
        // Fundamental of MIDI 33 is 55 Hz.
        func power(_ hz: Double) -> Double {
            var re = 0.0, im = 0.0
            for i in 6300..<18000 {
                let a = Double(i)*2*Double.pi*hz / NotationRender.rate
                re += cos(a)*Double(x[i])
                im += sin(a)*Double(x[i])
            }
            return re*re+im*im
        }
        precondition(power(55) > 4*max(power(49),power(62)))
        let metronome = try setup(["bass":false,"click":true])
        let clicks = try render(metronome, 72000)
        precondition(peak(clicks,0) > peak(clicks,24000) && peak(clicks,24000) > 0.015)
        precondition(peak(clicks,48000) > peak(clicks,24000))
        precondition(peak(clicks,12000) < 0.00001)
        metronome.setClick(false)
        let muted = try render(metronome, 48000)
        precondition(peak(muted,24000) < 0.00001)
        precondition(abs(metronome.position - 8) < 0.001)
        metronome.setClick(true)
        let unmuted = try render(metronome, 24000)
        precondition(peak(unmuted,100) > 0.015)
        let partial = try setup(["offset":1.5,"loop":false])
        let remaining = try render(partial, 64000)
        precondition(peak(remaining,0) > 0.03 && peak(remaining,13200) < 0.00001)
        precondition(partial.position == 12 && partial.ended)
        // A click is a transient. Resuming just after a beat must stay silent until the next beat.
        let midBeat = try setup(["offset":0.2,"click":true,"bass":false])
        let resumed = try render(midBeat, 25000)
        precondition(peak(resumed,0,22000) < 0.00001 && peak(resumed,22800) > 0.015)
        let converted = try setup([:], rate: 44100)
        let otherRate = try render(converted,44100)
        precondition(abs(converted.position - 8) < 0.05)
        precondition(peak(otherRate,0,4800) < 0.00001 && peak(otherRate,5600) > 0.03)
        for bad in [["bpm":0], ["beats":[0,3]], ["offset":12],
                    ["notes":[[0,2,30],[1,1,40]]], ["ticks":Int.max]] as [[String:Any]] {
            do {
                _ = try NotationRender(score.merging(bad) { _, new in new })
                preconditionFailure("Accepted invalid score")
            } catch NotationRender.Failure.invalidScore {}
        }
        print("Verified GM bass pitch, rests, loop wrap, click accents, click mute, fractional resume and validation")
    }
}
