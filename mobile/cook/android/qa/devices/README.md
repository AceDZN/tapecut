# Android device checks

## Android 10

A fresh ARM64 Pixel 3 AVD ran Android 10 (API 29, 4 KiB pages) and installed the offline APK with SHA-256 `46d4d2fa63a97b5edab006aeb9804c503c2267ebf3233912f6011a77d3566c50`. A cold launch reached Projects. The test opened a WAV through Android's document picker, auditioned it, added it to the arrangement, exported WAV, and saved it to Downloads through Android's document provider.

The saved export contained exactly 384,000 stereo PCM16 frames at 48 kHz. Normalize raised the peak to −1 dBFS. The interior samples differed from the gain-adjusted input by at most three PCM16 steps. See [device output](api29.log), [Projects](api29-projects.png), [Sampler](api29-sampler.png), and [Export](api29-export.png).

The emulator and its task-specific AVD data were retired after the test.

## Pixel Fold

The offline APK with SHA-256 `d48bf2c288bd3249b6ebffcc9da562f5e84371354ace32881a78f2d4dbfb5d22` ran on a fresh stock Pixel Fold profile with the Android 37 ARM64 system image. The emulator reported an enabled physical hinge-angle sensor and separate inner and cover displays. The app used the display dimensions reported by Android.

Changing the OS base state to `HALF_OPENED` at the same 2,208 × 1,840 display size moved Sources and Arrange into separate panes with a clear hinge gutter. Opening Station.wav replaced the left Sources list with its sampler while the selected clip and 6-second playhead stayed visible in Arrange. Rotating the half-open display to 1,840 × 2,208 moved transport below the horizontal hinge while retaining the selected clip and playhead. Closing the device switched to the 1,080 × 2,092 cover display. After waking the cover, the same project opened with the same selection and playhead and the compact destinations remained reachable. Tapping Mix on the cover exposed the track mute and solo controls. Android posture and rotation overrides were reset before retiring the task AVD.

See the [device log](fold.log), [open posture](fold-opened.png), [vertical hinge](fold-half-opened.png), [sampler across the hinge](fold-half-sampler.png), [horizontal hinge](fold-rotated.png), and [cover display](fold-closed.png). Physical-hardware posture and reachability still require verification.

Compared with the approved R11 board, the running app keeps the same source and arrangement separation. The panels size themselves around the actual centered hinge of this device profile. The unfolded library uses a quieter Add audio button, and the arrangement shows its overview beneath the tracks.
