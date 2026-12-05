# Combined Release playback failure

The fresh iPhone Release app from commit `5ab7e830a50d` loaded all five stems and exposed the 15-clip project. Both UI tests reached real playback. The precision preview stopped after selecting Station.wav 3–6 s. The demo arrangement advanced from 6.000 to 8.027 s, then stopped. Both accessibility hierarchies contained “Audio preparation fell behind. Tap Play to resume.” The demo master meter read “Paused.” XCTest recorded two failures in 191.588 s. This round produced two partial simctl frames.

The 48 kHz output had 4,096 queued frames at startup and during playback. Its producer started after AVAudioEngine startup and filled PCM pages synchronously. The demo stopped at the next two-second source page boundary. [Failure log](xctest.log) · [Simulator and SDK](host.json)
