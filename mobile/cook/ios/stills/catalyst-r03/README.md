# Native Catalyst captures

The PNG named after each screen is an original macOS Window Server capture of the TapeCut verification app window. The window ran production AppDelegate, UIKit, React Native Fabric, Hermes, the generated TurboModule and the native TapeCut service on Apple Silicon macOS 15.0.1, using the macOS 15.2 SDK Mac Catalyst runtime. Compact content measured 390 × 845 UIKit points. Catalyst scaling makes the Window Server PNG 600 × 1300 physical screen pixels. Expanded captures use their original window dimensions.

Files ending in `.layer.png` preserve the UIKit CALayer renderInContext captures. Their dark palette matches the window, but these images omit label/icon sublayers on some pressable controls. Files ending in `.methods.png` show the same scene captured from the Window Server (left) and the layer renderer (right). The window visibly includes Export, Split, Duplicate, Edit, More, Mute, Solo, Preview, Loop selection, Add to arrangement and the export transfer actions. Board comparisons read the original Window Server files.

The corresponding `.ax.json` files come from the in-process UIKit view probe. They record labels, traits, values and frames for repeatable interactions. See the handoff for true VoiceOver and hardware checks.
