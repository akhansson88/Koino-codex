import ExpoModulesCore
import Vision

public class BiblePageOcrModule: Module {
  public func definition() -> ModuleDefinition {
    Name("BiblePageOcr")

    AsyncFunction("scanPage") { (uri: String, width: Double, height: Double, languages: [String], promise: Promise) in
      DispatchQueue.global(qos: .userInitiated).async {
        guard let url = URL(string: uri) else {
          promise.reject("bad_uri", "The photo address is not valid")
          return
        }

        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        request.usesLanguageCorrection = true
        let supported = (try? VNRecognizeTextRequest.supportedRecognitionLanguages(
          for: .accurate,
          revision: VNRecognizeTextRequestRevision3
        )) ?? ["en-US"]
        let wanted = languages.filter { supported.contains($0) }
        request.recognitionLanguages = wanted.isEmpty ? ["en-US"] : wanted
        if #available(iOS 16.0, *) {
          request.automaticallyDetectsLanguage = true
        }

        let handler = VNImageRequestHandler(url: url, options: [:])
        do {
          try handler.perform([request])
          let observations = request.results ?? []
          let lines: [[String: Any]] = observations.compactMap { observation in
            guard let candidate = observation.topCandidates(1).first else { return nil }
            let box = observation.boundingBox
            return [
              "text": candidate.string,
              "box": [
                "x": box.origin.x,
                "y": 1.0 - box.origin.y - box.height,
                "width": box.width,
                "height": box.height
              ],
              "confidence": Double(candidate.confidence)
            ]
          }
          promise.resolve(["lines": lines])
        } catch {
          promise.reject("ocr_failed", error.localizedDescription)
        }
      }
    }
  }
}
