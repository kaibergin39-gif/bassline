// Build alongside native/main.swift and native/LoopAudio.swift with -D LOOP_TESTS. No app, user
// library, notification timer or user volume settings are involved.
import AVFoundation
import Foundation

private func check(_ condition:Bool, _ message:String, line:Int = #line) {
    if !condition { print("FAIL at line \(line): \(message)"); exit(1) }
}

private func fixture(_ url:URL, channels:AVAudioChannelCount) throws {
    let format = AVAudioFormat(standardFormatWithSampleRate:48000, channels:channels)!
    var settings = format.settings
    settings[AVLinearPCMIsNonInterleaved] = false
    let out = try AVAudioFile(forWriting:url, settings:settings)
    let buffer = AVAudioPCMBuffer(pcmFormat:format, frameCapacity:48000)!
    buffer.frameLength = 48000
    for ch in 0..<Int(channels) {
        for i in 0..<48000 {buffer.floatChannelData![ch][i] = Float(0.01 * sin(Double(i) * 0.02))}
    }
    for _ in 0..<59 { try out.write(from:buffer) }
    if channels == 1 {buffer.frameLength -= 480} // simulate 10 ms of decoder padding difference
    try out.write(from:buffer)
}

private func waitForDecoder(_ p:PracticePlayer) {
    let expiry = Date().addingTimeInterval(5)
    while p.isPreparing && Date() < expiry {
        RunLoop.current.run(until:Date().addingTimeInterval(0.005))
    }
    check(!p.isPreparing, "audio decode timeout")
    check(p.instrumentedPlayer.volume == 0, "transport must stay muted")
}

// Exercise the real render graph without sending any samples to the speakers.
// Check every frame across many joins, including a partial pass after a seek.
private func verifyRepeats(_ player:PracticePlayer, passes:Int = 12) throws {
    guard let clip = player.instrumentedPlayer as? BufferedLoop else {
        check(false, "ordinary loop was not resident")
        return
    }
    let pcm = clip.pcm, count = Int(pcm.frameLength)
    let format = pcm.format, channels = Int(format.channelCount)
    for channel in 0..<channels {
        let data = pcm.floatChannelData![channel]
        check(data[0] == 0 && data[count-1] == 0, "discontinuity at wrap")
    }
    let voice = BufferedLoop(pcm), engine = voice.testEngine
    let block:AVAudioFrameCount = 512
    try engine.enableManualRenderingMode(.offline, format:format, maximumFrameCount:block)
    defer {voice.stop(); engine.disableManualRenderingMode()}
    let out = AVAudioPCMBuffer(pcmFormat:format, frameCapacity:block)!
    let offset = count / 3
    voice.currentTime = Double(offset) / format.sampleRate
    check(voice.play(), "offline playback failed")
    var processed = 0, peakError:Float = 0, attempts = 0
    while processed < passes * count {
        let status = try engine.renderOffline(block, to:out)
        if status == .cannotDoInCurrentContext && attempts < 10 {attempts += 1; continue}
        check(status == .success && out.frameLength == block, "short offline render")
        for ch in 0..<channels {
            let samples = out.floatChannelData![ch], reference = pcm.floatChannelData![ch]
            for i in 0..<Int(block) {
                let expected = reference[(processed + offset + i) % count]
                let error = abs(expected - samples[i])
                if !error.isFinite {check(false, "nonfinite output")}
                peakError = max(peakError,error)
            }
        }
        processed += Int(block)
    }
    print("Rendered",processed,"frames across",passes,"wraps from offset",offset,"maximum error",peakError)
    check(peakError < 0.00001,"loop dropped, repeated or altered PCM samples")
}

private func verifyEdges() {
    let format = AVAudioFormat(standardFormatWithSampleRate:48000, channels:2)!
    let buffer = AVAudioPCMBuffer(pcmFormat:format, frameCapacity:32768)!
    // Both the end of the fade and a stem's silent padding fall in chunk two.
    let length = 32800
    for offset in [0,32768] {
        buffer.frameLength = 32768
        let samples = buffer.floatChannelData!
        for ch in 0..<2 {samples[ch].update(repeating:1, count:32768)}
        smoothLoopEdges(buffer, offset:Int64(offset), audibleFrames:Int64(length))
        for i in 0..<32768 {
            let t = offset+i, distance = min(t,length-1-t)
            let expected:Float = (0..<192).contains(distance)
                ? Float(0.5-0.5*cos(Double.pi*Double(distance)/192)) : 1
            check(samples[0][i] == expected && samples[1][i] == expected, "edge error at frame \(t)")
        }
    }
}

// Check for missing audio in the time-stretcher after its startup latency.
// The tone deliberately doesn't complete a whole cycle at the bar line.
private func verifyPracticeSpeeds() throws {
    let format = AVAudioFormat(standardFormatWithSampleRate:48000, channels:1)!
    let pcm = AVAudioPCMBuffer(pcmFormat:format, frameCapacity:22800)!
    pcm.frameLength = pcm.frameCapacity
    for i in 0..<Int(pcm.frameLength) {
        pcm.floatChannelData![0][i] = Float(0.6 * cos(2 * Double.pi * 87 * Double(i)/48000))
    }
    smoothLoopEdges(pcm,offset:0,audibleFrames:Int64(pcm.frameLength))
    for speed:Float in [0.5,0.65,0.75,0.85,1.25] {
        let voice = BufferedLoop(pcm), engine = voice.testEngine
        let out = AVAudioPCMBuffer(pcmFormat:format,frameCapacity:2048)!
        try engine.enableManualRenderingMode(.offline, format:format, maximumFrameCount:out.frameCapacity)
        defer {voice.stop(); engine.disableManualRenderingMode()}
        voice.rate = speed
        voice.volume = 0.8
        check(voice.play(), "offline time stretching failed")
        var quietest:Float = 1, peak:Float = 0
        for i in 0..<128 {
            let status = try engine.renderOffline(out.frameCapacity, to:out)
            check(status == .success && out.frameLength == out.frameCapacity,"short stretch render")
            if i < 5 {continue}
            let block=UnsafeBufferPointer(start:out.floatChannelData![0],count:Int(out.frameLength))
            let meanSquare = block.reduce(Float(0)) { $0 + $1*$1 } / Float(block.count)
            check(meanSquare.isFinite, "nonfinite stretched output")
            quietest = min(quietest,sqrt(meanSquare))
            peak = max(peak,block.map{abs($0)}.max()!)
        }
        print("Speed",speed,"quietest 43 ms RMS",quietest,"peak",peak)
        check(quietest > 0.06 && peak < 1, "dropout or overload at practice speed")
    }
}

private func observe(_ p:PracticePlayer, _ span:Range<Double>, speed:Float) {
    let clip = p.instrumentedPlayer
    let sr = clip.format.sampleRate
    let frames = (span.upperBound * sr).rounded() - (span.lowerBound * sr).rounded()
    check(abs(clip.duration * sr - frames) < 1, "wrong PCM interval: \(clip.duration * sr) vs \(frames) frames")
    check(clip.numberOfLoops == -1, "not native repeating playback")
    check(clip.rate == speed, "practice speed lost")
    check(p.play(), "failed to play")
    let period = clip.duration / Double(speed)
    // Let the audio engine run unattended for more than two full passes.
    Thread.sleep(forTimeInterval:period * 2.2 + 0.12)
    var last = p.currentTime, wraps = [TimeInterval]()
    let start = ProcessInfo.processInfo.systemUptime
    while ProcessInfo.processInfo.systemUptime - start < period * 2.8 {
        Thread.sleep(forTimeInterval:0.007)
        let t = p.currentTime
        check(p.isPlaying && span.contains(t), "escaped \(span) at \(t)")
        if t < last - clip.duration / 2 {wraps.append(ProcessInfo.processInfo.systemUptime)}
        last = t
    }
    check(wraps.count >= 2, "loop did not wrap twice")
    let actual = (wraps.last! - wraps.first!) / Double(wraps.count-1)
    check(abs(period - actual) < 0.05, "loop period: \(actual), expected \(period)")
    print("Loop \(span) at \(speed)×, \(Int(frames)) frames, observed period \(actual) s")
}

func runPlaybackTests() throws {
    verifyEdges()
    try verifyPracticeSpeeds()
    let dir = URL(fileURLWithPath:fm.currentDirectoryPath).appendingPathComponent("tmp/native-loop")
    try fm.createDirectory(at:dir,withIntermediateDirectories:true)
    let mix = dir.appendingPathComponent("mix-\(UUID()).caf")
    let solo = dir.appendingPathComponent("solo-\(UUID()).caf")
    defer {try? fm.removeItem(at:mix); try? fm.removeItem(at:solo)}
    try fixture(mix, channels:2)
    try fixture(solo, channels:1)

    let recording = try AVAudioPlayer(contentsOf:mix)
    recording.volume = 0
    let p = PracticePlayer(recording)
    p.onError = {check(false,$0)}
    p.setLoop([0.01,59.94])
    p.setLoop([2.500013,2.750011])
    check(p.isPreparing && !p.isPlaying, "new loop started playback")
    p.currentTime = 2.62
    p.setLoop([2.500013,2.750011])
    waitForDecoder(p)
    check(!p.isPlaying && abs(p.currentTime-2.62) < 0.0001, "pending seek lost")
    try verifyRepeats(p)
    let first = p.instrumentedPlayer
    p.setLoop([2.500013,2.750011])
    check(p.instrumentedPlayer === first && !p.isPreparing, "identical command rebuilt loop")
    observe(p,2.500013..<2.750011,speed:1)
    p.pause()
    let frozen = p.currentTime
    Thread.sleep(forTimeInterval:0.1)
    check(!p.isPlaying && abs(frozen - p.currentTime) < 0.001, "pause drift")
    p.switchTo(try AVAudioPlayer(contentsOf:solo))
    waitForDecoder(p)
    check(!p.isPlaying && abs(frozen-p.currentTime)<0.001, "paused source swap")
    check(p.instrumentedPlayer.numberOfChannels == 1, "solo source missing")
    try verifyRepeats(p)
    check(p.play(), "resume failed")
    p.rate = 0.5
    p.setLoop([59.78,p.duration])
    waitForDecoder(p)
    check(p.isPlaying, "new loop paused unexpectedly")
    check(p.duration == 60, "stem changed the chart's duration")
    observe(p,59.78..<60,speed:0.5)

    p.setLoop([8.25,10.75])
    p.currentTime = 9.25
    p.switchTo(try AVAudioPlayer(contentsOf:mix))
    waitForDecoder(p)
    check(p.isPlaying && abs(p.currentTime-9.25)<0.08 && p.instrumentedPlayer.numberOfChannels==2, "playing source swap")
    p.currentTime = 9.7
    p.setLoop([8.25,10.75])
    check(!p.isPreparing && p.isPlaying && abs(p.currentTime-9.7)<0.08, "playing seek or identical loop command")
    p.setLoop([])
    check(p.isPlaying && abs(p.currentTime-9.7)<0.15 && p.instrumentedPlayer.numberOfLoops==0, "disable loop in place")
    p.setLoop([0.125,59.875])
    p.pause()
    waitForDecoder(p)
    check(!p.isPlaying && p.currentTime == 0.125 && abs(p.instrumentedPlayer.duration-59.75)<0.0001, "long loop or pending pause")
    p.setLoop([5.0,5.25])
    check(p.play(), "pending play failed")
    p.setLoop([])
    p.pause()
    RunLoop.current.run(until:Date().addingTimeInterval(0.1))
    check(!p.isPlaying && !p.isPreparing && p.instrumentedPlayer.numberOfLoops==0, "obsolete completion won")
    var events = [String]()
    p.onLoopFailed = {events.append("disabled")}
    p.onError = {_ in events.append("error")}
    p.setLoop([1,1.0000001]) // no complete sample
    waitForDecoder(p)
    check(events == ["disabled","error"] && !p.isPlaying, "failed render did not disable loop")
    p.stop()
    if let path=ProcessInfo.processInfo.environment["CHECK_AUDIO"] {
        let song = try AVAudioPlayer(contentsOf:URL(fileURLWithPath:path))
        song.volume=0
        let actual=PracticePlayer(song)
        actual.onError = {check(false,$0)}
        if let pair=ProcessInfo.processInfo.environment["CHECK_SPAN"]?.split(separator:",").compactMap({Double($0)}),
            pair.count == 2 {
            actual.setLoop(pair)
            waitForDecoder(actual)
            try verifyRepeats(actual)
        }
        actual.rate=0.75
        let start=actual.duration-0.42
        actual.setLoop([start,actual.duration])
        waitForDecoder(actual)
        observe(actual,start..<actual.duration,speed:0.75)
        let format = song.format
        let bytes = actual.duration * format.sampleRate * Double(format.channelCount) * 4
        if bytes > Double(BufferedLoop.byteLimit) && actual.duration < 300 {
            actual.pause()
            actual.setLoop([0,actual.duration])
            waitForDecoder(actual)
            check(actual.instrumentedPlayer is AVAudioPlayer, "long loop should stream")
            check(abs(actual.instrumentedPlayer.duration-actual.duration)<0.0001, "stream length")
            print("Long loop uses bounded streaming fallback")
        }
        actual.stop()
    }
    print("Muted native playback checks passed")
}
