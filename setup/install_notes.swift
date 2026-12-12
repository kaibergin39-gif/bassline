// Small Core ML runner for Spotify Basic Pitch. Input is mono 22.05 kHz float32.
// Keep the original frame times for every overlapping model window.
import Foundation
import CoreML

func run() throws {
    guard CommandLine.arguments.count == 4 else { throw CocoaError(.fileReadInvalidFileName) }
    let args = CommandLine.arguments
    let package = URL(fileURLWithPath: args[1])
    let config = MLModelConfiguration()
    config.computeUnits = .cpuOnly
    let path = try MLModel.compileModel(at: package)
    defer { try? FileManager.default.removeItem(at: path) }
    let model = try MLModel(contentsOf: path, configuration: config)
    let input = try Data(contentsOf: URL(fileURLWithPath: args[2]))
    let n = 43844, hop = 256, frames = 172, notes = 88
    let padding = 15, step = n - padding * 2 * hop
    let block = try MLMultiArray(shape: [1, NSNumber(value: n), 1], dataType: .float32)
    let x = try MLDictionaryFeatureProvider(dictionary: ["input_2": block])
    var data = Data()
    let count = input.count / 4
    for offset in stride(from: -padding * hop, to: count - padding * hop, by: step) {
        try autoreleasepool {
            let start = max(0, offset), end = min(count, offset + n)
            memset(block.dataPointer, 0, n * 4)
            input.copyBytes(to: block.dataPointer.advanced(by: (start - offset) * 4).assumingMemoryBound(to: UInt8.self),
                            from: (start * 4)..<(end * 4))
            let prediction = try model.prediction(from: x)
            for key in ["Identity_1", "Identity_2"] {
                guard let m = prediction.featureValue(for: key)?.multiArrayValue,
                      m.shape.count == 3, m.count == frames * notes else { throw CocoaError(.fileReadCorruptFile) }
                if m.dataType == .float32 && m.strides[1] == NSNumber(value:notes) && m.strides[2] == 1 {
                    data.append(m.dataPointer.assumingMemoryBound(to: UInt8.self), count: m.count * 4)
                } else {
                    for j in 0..<m.count {
                        var v = m[j].floatValue
                        withUnsafeBytes(of: &v) { data.append(contentsOf: $0) }
                    }
                }
            }
            print("progress", Double(offset + step + padding * hop) / Double(count))
            fflush(stdout)
        }
    }
    try data.write(to: URL(fileURLWithPath: args[3]))
}

do {
    try run()
} catch {
    FileHandle.standardError.write(Data((error.localizedDescription + "\n").utf8))
    exit(1)
}
