import CoreGraphics
import Foundation
import XCTest

final class TapeCutSimulatorUITests: XCTestCase {
    private let app = XCUIApplication()
    private let station = "Station.wav"
    private let timeField = "Time in minutes and seconds"
    private let sample = "Station, Voice, starts 00:06.000, duration 00:03.000, Station.wav"

    func testImportPlaceReopenAndExport() throws {
        continueAfterFailure = false
        XCUIDevice.shared.orientation = .portrait
        app.launch()

        try importNightBus()
        try makeFirstCut()
        try verifyFirstCutAfterRelaunch()
        try exportFirstCut()
        try exportNightBus()
    }

    private func importNightBus() throws {
        try tap(button("Import project"))
        try tap(button("Choose a .tapecut file"))
        try pickFile("Night bus.tapecut")

        try require(button("Night bus, project menu"))
        try seek(to: "6", displayedAs: "00:06.000")
        let platformCall = app.buttons.matching(
            NSPredicate(format: "label BEGINSWITH %@", "Platform call, Voice, starts ")
        ).firstMatch
        try tap(platformCall)
        try capture("arrange-night-bus")

        try tap(button("Projects"))
        try require(button("Continue editing Night bus"))
    }

    private func makeFirstCut() throws {
        try tap(button("New project"))
        try tap(button("Files"))
        try pickFile(station)
        try require(button("Add to arrangement"), timeout: 40)
        try require(app.staticTexts[station])

        // Back through the source library to name the new project and set the exact
        // arrangement playhead. The imported audio remains available in Samples.
        try tap(button("Samples"))
        let newProject = NSPredicate(format: "label BEGINSWITH %@", "New project")
        try tap(app.buttons.matching(newProject).firstMatch)
        try tap(app.buttons.matching(
            NSPredicate(format: "label BEGINSWITH %@ AND label ENDSWITH %@", "New project", ", project menu")
        ).firstMatch)
        try tap(button("Rename"))
        try replace(app.textFields["Project name"], with: "First cut", autoSelect: false)
        try tap(button("Save name"))
        try require(button("First cut, project menu"))
        try seek(to: "6", displayedAs: "00:06.000")

        try workspace("Samples")
        try tap(button("Open sampler for \(station)"))
        try require(button("Start, 00:00.000"))
        try require(button("End, 00:10.000"))

        try tap(button("Start, 00:00.000"))
        try enterTime("3")
        try tap(button("End, 00:10.000"))
        try enterTime("6")
        try require(button("Start, 00:03.000"))
        try require(button("End, 00:06.000"))

        // Looping keeps native preview active until explicitly paused.
        try tap(button("Loop selection"))
        try tap(button("Preview"))
        try tap(button("Pause preview"), timeout: 12)
        try tap(button("Loop selection"))
        try require(button("Preview"))
        try capture("sampler-station-3s-6s")

        try tap(button("Add to arrangement"))
        try require(button("Destination track, Voice"))
        try require(app.staticTexts.matching(identifier: "00:06.000").firstMatch)
        try require(app.staticTexts.matching(identifier: "00:03.000").firstMatch)
        try tap(button("Add clip"))
        let placed = button(sample)
        try require(placed)
        try wait("New clip is selected") { placed.isSelected }
        try capture("placement-result")

        try tap(button("Undo"))
        try wait("Undo removes the clip") { !placed.exists }
        try tap(button("Redo"))
        try require(placed)
        try require(app.staticTexts["Saved on device"])
    }

    private func verifyFirstCutAfterRelaunch() throws {
        app.terminate()
        app.launch()
        try tap(button("Continue editing First cut"), timeout: 40)
        try require(button(sample))
        try require(button("Playhead, 00:06.000"))
        try require(button("Play"))
    }

    private func exportFirstCut() throws {
        try tap(button("Export"))
        try tap(button("WAV"))
        let normalize = app.switches["Normalize"]
        try require(normalize)
        if (normalize.value as? String) == "1" {
            try tap(normalize)
        }
        try wait("Normalization is off for the PCM comparison") {
            (normalize.value as? String) == "0"
        }
        try tap(button("Render audio"), scrolling: true)
        try require(app.staticTexts["Export ready"], timeout: 60)
        try require(app.staticTexts["First cut.wav"])
        try tap(button("Save to Files"))
        try openFilesDocumentFolder()
        try tap(filesNavigation.buttons.matching(identifier: "Save").firstMatch, timeout: 45)
        try require(app.staticTexts["Saved"], timeout: 20)
        try tap(button("Done"))
    }

    private func exportNightBus() throws {
        try tap(button("Projects"))
        let recent = app.buttons.matching(
            NSPredicate(format: "label BEGINSWITH %@", "Night bus")
        ).firstMatch
        try tap(recent, scrolling: true)
        try require(button("Night bus, project menu"))
        try workspace("Mix")
        try require(button("Options for Voice"))
        try capture("mix")
        let mute = button("Mute Voice")
        try tap(mute)
        try wait("Voice mute becomes selected") { mute.isSelected }
        try tap(button("Undo"))
        try wait("Undo restores Voice mute") { mute.exists && !mute.isSelected }

        try workspace("Arrange")
        try tap(button("Export"))
        try tap(button("MP3"))
        try tap(button("Render audio"), scrolling: true)
        try require(app.staticTexts["Export ready"], timeout: 60)
        try require(app.staticTexts["Night bus.mp3"])
        try capture("export-ready")
        try tap(button("Share"))
        let close = app.buttons.matching(NSPredicate(
            format: "label == %@ OR label == %@", "Close", "Close Share Sheet"
        )).firstMatch
        let copy = button("Copy")
        try wait("iOS displays its share sheet") { close.isHittable || copy.isHittable }
        if close.isHittable {
            close.tap()
        } else {
            app.swipeDown()
        }
        try require(app.staticTexts["Export ready"])
        try tap(button("Done"))
        try tap(button("Projects"))
        try require(button("Continue editing Night bus"))
        try require(app.staticTexts["Recent projects"])
        try capture("projects")
    }

    private func workspace(_ name: String) throws {
        let identifier = "workspace-\(name.lowercased())"
        let tab = app.descendants(matching: .any).matching(identifier: identifier).firstMatch
        try tap(tab)
    }

    private func seek(to text: String, displayedAs display: String) throws {
        let playhead = app.buttons.matching(
            NSPredicate(format: "label BEGINSWITH %@", "Playhead, ")
        ).firstMatch
        try tap(playhead)
        try enterTime(text)
        try require(button("Playhead, \(display)"))
    }

    private func enterTime(_ value: String) throws {
        let field = app.textFields[timeField]
        try replace(field, with: value, autoSelect: true)
        field.typeText("\n")
    }

    private func replace(_ field: XCUIElement, with value: String, autoSelect: Bool) throws {
        try require(field)
        if autoSelect {
            field.tap()
            field.typeText(value)
            if (field.value as? String) == value { return }
        }
        // If the keyboard didn't select the whole value, tap its trailing edge
        // and delete the existing characters before entering the new value.
        field.coordinate(withNormalizedOffset: CGVector(dx: 0.96, dy: 0.5)).tap()
        if let existing = field.value as? String, !existing.isEmpty {
            field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: existing.count))
        }
        field.typeText(value)
        try wait("Enter \(value) in \(field.label)") { (field.value as? String) == value }
    }

    private func pickFile(_ name: String) throws {
        let stem = (name as NSString).deletingPathExtension
        let ext = (name as NSString).pathExtension
        let file = app.cells.matching(NSPredicate(
            format: "identifier == %@ OR identifier == %@", "\(name), \(ext)", "\(stem), \(ext)"
        )).firstMatch
        let open = filesNavigation.buttons.matching(identifier: "Open").firstMatch
        if !file.exists {
            try openFilesDocumentFolder()
        }
        try tap(file, timeout: 45)
        // The audio picker allows multiple selection and may offer Open after a
        // selection, whereas the project picker normally commits on the first tap.
        if open.waitForExistence(timeout: 2), open.isEnabled, open.isHittable {
            open.tap()
        }
    }

    private var filesNavigation: XCUIElement {
        app.navigationBars.matching(identifier: "FullDocumentManagerViewControllerNavigationBar").firstMatch
    }

    private func openFilesDocumentFolder() throws {
        let navigation = filesNavigation
        try require(navigation, timeout: 45)
        let tapeCutTitle = navigation.buttons.matching(identifier: "TapeCut, Actions Menu").firstMatch
        let stationTile = app.cells.matching(identifier: "Station, wav").firstMatch
        if tapeCutTitle.exists || stationTile.exists { return }
        let localTitle = app.otherElements.matching(NSPredicate(
            format: "identifier BEGINSWITH %@ AND identifier ENDSWITH %@",
            "DOC.browsingRoot ", "Title: On My iPhone"
        )).firstMatch
        let browseTitle = navigation.staticTexts.matching(identifier: "Browse").firstMatch
        let local = app.descendants(matching: .any).matching(NSPredicate(
            format: "label == %@", "On My iPhone"
        )).firstMatch
        let tapeCut = app.cells.matching(NSPredicate(
            format: "label == %@ OR label BEGINSWITH %@", "TapeCut", "TapeCut,"
        )).firstMatch
        if !localTitle.exists {
            if !browseTitle.exists {
                try tap(button("Browse"), timeout: 45)
            }
            if tapeCutTitle.exists || stationTile.exists { return }
            if !localTitle.exists {
                try tap(local, timeout: 45)
            }
        }
        try tap(tapeCut, timeout: 45)
    }

    private func capture(_ slug: String) throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent("TapeCutCapture")
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let request = directory.appendingPathComponent("request.txt")
        let ack = directory.appendingPathComponent("ack.txt")
        if FileManager.default.fileExists(atPath: ack.path) {
            try FileManager.default.removeItem(at: ack)
        }
        try Data(slug.utf8).write(to: request, options: .atomic)
        do {
            try wait("Host captures \(slug) with simctl", timeout: 45) {
                (try? String(contentsOf: ack, encoding: .utf8)) == slug
            }
        } catch {
            let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
            attachment.name = "\(slug)-xcuitest-fallback"
            attachment.lifetime = .keepAlways
            add(attachment)
            throw error
        }
    }

    private func button(_ label: String) -> XCUIElement {
        app.buttons.matching(NSPredicate(format: "label == %@ OR identifier == %@", label, label)).firstMatch
    }

    private func tap(_ element: XCUIElement, timeout: TimeInterval = 12, scrolling: Bool = false) throws {
        if scrolling {
            // Page rows and document tiles can be in the hierarchy but below the fold.
            for _ in 0..<3 {
                if element.exists && element.isHittable { break }
                if !element.exists {
                    _ = element.waitForExistence(timeout: 1)
                    if element.exists && element.isHittable { break }
                }
                app.swipeUp()
            }
        }
        try wait("Tap \(element) when it is visible and enabled", timeout: timeout) {
            element.exists && element.isHittable && element.isEnabled
        }
        element.tap()
    }

    private func require(_ element: XCUIElement, timeout: TimeInterval = 12) throws {
        if !element.waitForExistence(timeout: timeout) {
            throw Failure(description: "Missing accessibility element \(element)\n\(app.debugDescription)")
        }
    }

    private func wait(_ description: String, timeout: TimeInterval = 12, until check: @escaping () -> Bool) throws {
        let condition = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in check() }, object: nil)
        guard XCTWaiter.wait(for: [condition], timeout: timeout) == .completed else {
            throw Failure(description: "\(description)\n\(app.debugDescription)")
        }
    }

    private struct Failure: Error, CustomStringConvertible {
        let description: String
    }
}
