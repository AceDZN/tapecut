"""Check a 48 kHz stereo WAV cut from 59:50 to 60:00 of ControlHour.mp3."""

import argparse
import array
import math
import sys
import wave


def amplitude(samples, frequency):
    omega = 2 * math.pi * frequency / 48000
    sine = sum(sample * math.sin(omega * index) for index, sample in enumerate(samples))
    cosine = sum(sample * math.cos(omega * index) for index, sample in enumerate(samples))
    return 2 * math.hypot(sine, cosine) / len(samples)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("wav")
    args = parser.parse_args()
    with wave.open(args.wav, "rb") as exported:
        assert (exported.getnchannels(), exported.getsampwidth(), exported.getframerate(),
                exported.getnframes()) == (2, 2, 48000, 480000), exported.getparams()
        pcm = array.array("h", exported.readframes(480000))
    if sys.byteorder != "little":
        pcm.byteswap()
    left = pcm[::2]
    # Inspect well inside both ranges and bracket the eight-second marker change.
    for start, correct, other in [(7.25, 283, 739), (8.25, 739, 283), (9.25, 739, 283)]:
        frame = round(start * 48000)
        segment = left[frame:frame + 24000]
        wanted = amplitude(segment, correct)
        noise = amplitude(segment, other)
        assert wanted > 350 and wanted > 12 * noise, (start, wanted, noise)
        print(f"{start:.2f}s: {correct} Hz amplitude {wanted:.1f} LSB, {other} Hz amplitude {noise:.1f} LSB")
    change = 8 * 48000
    rises = [i for i in range(change - 400, change + 400) if left[i - 1] < 0 <= left[i]]
    switch = next(i for before, i, after in zip(rises, rises[1:], rises[2:])
                  if 168 <= i - before <= 171 and 64 <= after - i <= 66)
    assert abs(switch - change) <= 2, (switch, change)
    print(f"Tone period changed from 283 Hz to 739 Hz at output frame {switch}.")
    print("Verified 480,000 stereo frames and the 283 Hz → 739 Hz far-seek marker.")


if __name__ == "__main__":
    main()
