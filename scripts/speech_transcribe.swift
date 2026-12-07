import Foundation
import Speech

let args = CommandLine.arguments
guard args.count >= 2 else {
  fputs("usage: speech-transcribe <audio> [locale]\n", stderr)
  exit(2)
}

let localeId = args.count >= 3 ? args[2] : "zh-HK"
let url = URL(fileURLWithPath: args[1])

let authSem = DispatchSemaphore(value: 0)
var authStatus = SFSpeechRecognizer.authorizationStatus()
if authStatus == .notDetermined {
  SFSpeechRecognizer.requestAuthorization { status in
    authStatus = status
    authSem.signal()
  }
  let authDeadline = Date().addingTimeInterval(120)
  while authSem.wait(timeout: .now() + 0.05) == .timedOut {
    RunLoop.current.run(mode: .default, before: Date().addingTimeInterval(0.05))
    if Date() > authDeadline { break }
  }
}
guard authStatus == .authorized else {
  let name: String
  switch authStatus {
  case .denied: name = "denied"
  case .restricted: name = "restricted"
  case .notDetermined: name = "notDetermined"
  default: name = "unauthorized"
  }
  fputs("speech recognition \(name)\n", stderr)
  exit(3)
}

guard let recognizer = SFSpeechRecognizer(locale: Locale(identifier: localeId)) else {
  fputs("speech recognizer missing for \(localeId)\n", stderr)
  exit(4)
}
guard recognizer.supportsOnDeviceRecognition else {
  fputs("on-device recognition unavailable for \(localeId)\n", stderr)
  exit(4)
}

let request = SFSpeechURLRecognitionRequest(url: url)
request.requiresOnDeviceRecognition = true
request.shouldReportPartialResults = true

let group = DispatchGroup()
group.enter()
var transcript = ""
var failed: String?
var finished = false
func finish(_ error: String?) {
  if finished { return }
  finished = true
  if transcript.isEmpty, let error { failed = error }
  group.leave()
}

recognizer.recognitionTask(with: request) { result, error in
  if let result {
    transcript = result.bestTranscription.formattedString
    if result.isFinal { finish(nil) }
  }
  if let error {
    finish(error.localizedDescription)
  }
}

let deadline = Date().addingTimeInterval(45)
while group.wait(timeout: .now() + 0.05) == .timedOut {
  RunLoop.current.run(mode: .default, before: Date().addingTimeInterval(0.05))
  if Date() > deadline {
    finish("timed out")
    break
  }
}

if transcript.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
  fputs(failed ?? "no speech recognized\n", stderr)
  exit(6)
}

let payload: [String: Any] = [
  "text": transcript.trimmingCharacters(in: .whitespacesAndNewlines),
  "locale": localeId,
  "onDevice": true,
]
let data = try JSONSerialization.data(withJSONObject: payload)
FileHandle.standardOutput.write(data)
FileHandle.standardOutput.write(Data([0x0A]))
