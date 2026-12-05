# Corrected playback and simulator timeout

The corrected Release product successfully previewed and paused the 3–6 s Station.wav range, placed the clip, and performed Undo. XCTest timed out on the subsequent Redo interaction. Its recorded hierarchy shows the Redo button enabled. Individual accessibility queries took up to 16 seconds against the 12-second default. The demo test then timed out asking the Simulator to launch the app. No audio underrun appears in this log. Three raw frames were captured. [XCTest receipt](xctest.log)
