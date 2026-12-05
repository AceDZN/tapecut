# Round 7 phone captures

All five PNGs are full-resolution Android screencaps. The comparison JPEGs place the approved board on the left and the running application on the right. The contact sheet resizes the five captures and places captions above them.

Medium_Phone_API_37.0, Android 17 API 37 ARM64, 4 KiB pages, 1080 × 2400 at 420 dpi. System font scale 1.0. Fingerprint `google/sdk_gphone64_arm64/emu64a:17/CE2A.260420.051.A2/16418371:user/release-keys`. APK SHA-256 on the host and in the installed package was `2e0d83720a9a903b2ecd9e08ca026154b267a74c8b54466ce34073966b3f6cd2`.

| Screen | Comparison | PNG SHA-256 |
| --- | --- | --- |
| [Projects](projects.png) | [Side by side](../../compare/r07/projects.jpg) | `73bc32becad18d1ef4f5085158176f68830f11c9254d306edd5ab9193dedaf0e` |
| [Arrange](arrange.png) | [Side by side](../../compare/r07/arrange.jpg) | `912f7452d47fe4a809e5d6a6d8754f4dce41eafb31b1dd0e7aef82514cd8007c` |
| [Sampler](sampler.png) | [Side by side](../../compare/r07/sampler.jpg) | `7ff6c376e0b97dde87f33fc7d1fcb110c7d75f3abe9a7e3a2403900706fd6519` |
| [Mix](mix.png) | [Side by side](../../compare/r07/mix.jpg) | `11e121cedad669a52390f86193726394ddf59578aa6eb85a7d3d8dbc7cc7244e` |
| [Export](export.png) | [Side by side](../../compare/r07/export.jpg) | `2cf2e9295961d32281f63989eaffc173faab8828a7ab9ab6a11ff77328300607` |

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

[Contact sheet](../../compare/r07/overview.jpg) · [Real preview motion](preview.mp4)
