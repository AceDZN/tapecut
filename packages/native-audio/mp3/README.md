# MP3 export

The encoder consumes an internal stereo PCM16 48 kHz WAV prepared by the shared mixer at the MP3 sample-peak ceiling. It writes CBR at 128, 192, 256 or 320 kbps, includes encoder delay and end padding, and checks for cancellation between blocks. Output and scratch-file cleanup belong to the platform job. The C ABI in encoder.h accepts seekable descriptors.

libmp3lame builds as a separate shared library from the original LAME 4.0 distribution, included with its license and source. The local CMake target selects the encoder sources and the Clang mobile configuration. The archive's COPYING and LICENSE files contain the upstream distribution terms. The archive SHA-256 is 3df5124d5ad3a98312ffd7ba6a9b36230e4f8a3e66d3ce0f425e336c32d216eb. Source distribution: https://downloads.sourceforge.net/project/lame/lame/4.0/lame-4.0.tar.gz

For a host check, configure this directory with CMake and build the tapecut_mp3 target. The same C ABI is used in Android JNI. Release packaging and notices need review for each distribution channel.
