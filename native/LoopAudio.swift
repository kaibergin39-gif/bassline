import AVFoundation
import Foundation

// Both the normal streaming player and a resident practice loop use the same
// transport. Only the engine's render clock advances the position.
protocol AudioTransport: AnyObject {
    var duration: Double { get }
    var currentTime: Double { get set }
    var isPlaying: Bool { get }
    var rate: Float { get set }
    var volume: Float { get set }
    func play() -> Bool
    func pause()
    func stop()
#if LOOP_TESTS
    var format: AVAudioFormat { get }
    var numberOfLoops: Int { get }
    var numberOfChannels: Int { get }
#endif
}
extension AVAudioPlayer: AudioTransport {}

// Apply only the two half-cosine tapers, even on a long streamed excerpt.
// Frame offsets are relative to the whole loop, never to the decoder chunk.
// Keep the exact bar length and the attacks in the interior untouched.
func smoothLoopEdges(_ pcm: AVAudioPCMBuffer, offset: Int64, audibleFrames: Int64) {
    let width = min(Int64((pcm.format.sampleRate * 0.004).rounded()), audibleFrames / 2)
    let end = offset + Int64(pcm.frameLength)
    guard width > 0, offset < width || end > audibleFrames - width,
          let samples = pcm.floatChannelData else { return }
    func taper(_ first: Int64, _ last: Int64, entering: Bool) {
        guard first < last else { return }
        for frame in first..<last {
            let distance = entering ? frame : audibleFrames - 1 - frame
            let gain = Float(0.5 - 0.5 * cos(Double.pi * Double(distance) / Double(width)))
            for ch in 0..<Int(pcm.format.channelCount) {
                samples[ch][Int(frame-offset)] *= gain
            }
        }
    }
    taper(offset, min(end,width), entering:true)
    taper(max(offset,audibleFrames-width), min(end,audibleFrames), entering:false)
}

// A native looping buffer is scheduled once, with no disk access, timer,
// per-wrap scheduling or Swift callbacks on the audio thread.
final class BufferedLoop: AudioTransport {
    static let byteLimit: Int64 = 64 * 1024 * 1024
    let pcm: AVAudioPCMBuffer
    private let engine = AVAudioEngine()
    private let node = AVAudioPlayerNode()
    private let pitch = AVAudioUnitTimePitch()
    private var startFrame: Int64 = 0
    private var scheduled = false
    var format: AVAudioFormat { pcm.format }
    var duration: Double { Double(pcm.frameLength) / format.sampleRate }
    var rate: Float = 1 {
        didSet {
            guard rate != oldValue else { return }
            pitch.rate = rate
            pitch.bypass = rate == 1
        }
    }
    var volume: Float {
        get { engine.mainMixerNode.outputVolume }
        set { engine.mainMixerNode.outputVolume = newValue }
    }
    var isPlaying: Bool { node.isPlaying && engine.isRunning }
#if LOOP_TESTS
    var numberOfLoops: Int { -1 }
    var numberOfChannels: Int { Int(format.channelCount) }
    var testEngine: AVAudioEngine { engine }
#endif

    init(_ buffer: AVAudioPCMBuffer) {
        pcm = buffer
        engine.attach(node)
        engine.attach(pitch)
        engine.connect(node, to:pitch, format:format)
        engine.connect(pitch, to:engine.mainMixerNode, format:format)
        pitch.bypass = true
    }
    func prepare() { engine.prepare() }

    private var frame: Int64 {
        guard scheduled, let time = node.lastRenderTime,
              let played = node.playerTime(forNodeTime:time) else { return startFrame }
        return (startFrame + max(0, played.sampleTime)) % Int64(pcm.frameLength)
    }
    var currentTime: Double {
        get { Double(frame) / format.sampleRate }
        set {
            let target = min(Int64(pcm.frameLength)-1, max(0, Int64((newValue * format.sampleRate).rounded())))
            if target == frame { return }
            let resume = isPlaying
            node.stop()
            scheduled = false
            startFrame = target
            if resume { schedule(); node.play() }
        }
    }

    // After a seek, queue the remainder of this pass followed by the same
    // complete loop. The slice shares immutable sample memory with pcm.
    private func tail() -> AVAudioPCMBuffer? {
        let buffers = UnsafeMutableAudioBufferListPointer(pcm.mutableAudioBufferList)
        let list = AudioBufferList.allocate(maximumBuffers:buffers.count)
        defer { list.unsafeMutablePointer.deallocate() }
        let bytes = Int(startFrame) * MemoryLayout<Float>.stride
        for i in buffers.indices {
            list[i] = buffers[i]
            list[i].mData = buffers[i].mData?.advanced(by:bytes)
            list[i].mDataByteSize -= UInt32(bytes)
        }
        let slice = AVAudioPCMBuffer(pcmFormat:format, bufferListNoCopy:list.unsafePointer) { [pcm] _ in
            withExtendedLifetime(pcm) {}
        }
        slice?.frameLength = pcm.frameLength - AVAudioFrameCount(startFrame)
        return slice
    }
    private func schedule() {
        if startFrame > 0, let partial = tail() {
            node.scheduleBuffer(partial)
        } else {
            startFrame = 0
        }
        node.scheduleBuffer(pcm, at:nil, options:.loops)
        scheduled = true
    }
    func play() -> Bool {
        guard !isPlaying else { return true }
        do {
            if !scheduled { schedule() }
            if !engine.isRunning { try engine.start() }
            node.play()
            return true
        } catch { return false }
    }
    func pause() {
        guard isPlaying else { return }
        startFrame = frame
        node.stop()
        scheduled = false
        engine.pause()
    }
    func stop() {
        node.stop()
        engine.stop()
        scheduled = false
        startFrame = 0
    }
}
