"""Audit the 64-second WAV saved through Android's Downloads provider."""
import argparse
import array
import hashlib
import math
from pathlib import Path
import sys
import wave


def verify(path: Path) -> None:
    print(f'Saved artifact: {path.name}')
    print(f'Bytes: {path.stat().st_size}')
    print(f'SHA-256: {hashlib.sha256(path.read_bytes()).hexdigest()}')
    with wave.open(str(path)) as reader:
        channels = reader.getnchannels()
        width = reader.getsampwidth()
        rate = reader.getframerate()
        frames = reader.getnframes()
        assert (channels, width, rate, frames) == (2, 2, 48_000, 3_072_000)
        print(f'PCM16 audio: {channels} channels, {rate} Hz, {frames} frames, {frames / rate:.3f} seconds')
        total_peak = 0
        for start in range(0, 64, 8):
            samples = array.array('h')
            samples.frombytes(reader.readframes(rate * 8))
            if sys.byteorder == 'big':
                samples.byteswap()
            assert len(samples) == rate * 8 * channels
            peak = max(abs(sample) for sample in samples)
            rms = math.sqrt(sum(sample * sample for sample in samples) / len(samples))
            assert peak > 1024 and rms > 64, f'Unexpectedly quiet interval at {start} s'
            total_peak = max(total_peak, peak)
            print(f'{start:02d}–{start + 8:02d} s: peak {peak} LSB, RMS {rms:.2f} LSB')
        print(f'Peak: {20 * math.log10(total_peak / 32768):.3f} dBFS')
    print('PASS: correct length and real signal in each 8-second interval')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('wav', type=Path)
    verify(parser.parse_args().wav)
