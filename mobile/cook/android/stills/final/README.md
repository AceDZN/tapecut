# Final phone captures

All five PNGs are full-resolution Android screencaps. The comparison JPEGs place the approved board on the left and the running application on the right. The contact sheet resizes the five captures and places captions above them.

Medium_Phone_API_37.0, Android 17 API 37 ARM64, 4 KiB pages, 1080 × 2400 at 420 dpi. System font scale 1.0. Fingerprint `google/sdk_gphone64_arm64/emu64a:17/CE2A.260420.051.A2/16418371:user/release-keys`. APK SHA-256 on the host and in the installed package was `798fe773ec0b920cfc7c9fc5966f0943d6e1cbd50f0ec3eba819959f537dd80a`.

| Screen | Comparison | PNG SHA-256 |
| --- | --- | --- |
| [Projects](projects.png) | [Side by side](../../compare/final/projects.jpg) | `85983afaae0abd30afeb33b7255d27ffd72ea0afcf41d4cbb854e59afa209f2e` |
| [Arrange](arrange.png) | [Side by side](../../compare/final/arrange.jpg) | `daabc04e24c38a0af76b062fbfc14aaf0409657517469b3d88a0a6e2cec5a451` |
| [Sampler](sampler.png) | [Side by side](../../compare/final/sampler.jpg) | `48b988caa35165766e96e458811cfae1861a580029222726d3ace5c85d8a30dc` |
| [Mix](mix.png) | [Side by side](../../compare/final/mix.jpg) | `1a0f06d45a1c466130650825c0d35d98d83e590905b0d9aa6ab71ac101884c57` |
| [Export](export.png) | [Side by side](../../compare/final/export.jpg) | `6b0d57cf967dff33802351b3aaaacfd18a9e12daefd6fefee6b8f021001a2fca` |

Projects highlights Night bus. Arrange has three populated tracks and a playhead at 6 s. The reopened Station.wav sampler shows [144000, 288000). Mix is paused. Export shows the measured summary of the 12-second Night bus MP3 at 192 kbps, including the applied gain of +4.0 dB. The OS navigation bar and status bar are part of the captures.

## Sampled contrast

These ratios use exact foreground and background colors found in the specified PNG. They describe the two flat colors listed in each row. Antialiased edge pixels and other control states have different values.

| Pair | Screen | Colors | WCAG ratio |
| --- | --- | --- | ---: |
| Body / canvas | Projects | `#fff6e5` / `#100e12` | 17.89:1 |
| Muted text / panel | Projects | `#b5aeb9` / `#17141a` | 8.44:1 |
| Cream / selection | Sampler | `#ead7b8` / `#4a3825` | 7.92:1 |
| Waveform / panel | Sampler | `#938a99` / `#17141a` | 5.50:1 |
| Amber / raised | Mix | `#ffb84d` / `#211d25` | 9.64:1 |
| Dark label / amber | Export | `#1a1204` / `#ffb84d` | 10.79:1 |

[Contact sheet](../../compare/final/overview.jpg) · [Real preview motion](preview.mp4) · [Motion strip with frame timestamps](preview-motion.jpg) · [Independent UI and audio timing](../../qa/audition/outputs/measurement.txt)
