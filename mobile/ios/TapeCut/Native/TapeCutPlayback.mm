#import "TapeCutPlayback.h"

#import <AVFoundation/AVFoundation.h>

#include <algorithm>
#include <array>
#include <atomic>
#include <cmath>
#include <cstring>
#include <memory>

namespace {

constexpr uint64_t Capacity = 16'384;
constexpr size_t Channels = 2;
constexpr double SampleRate = 48'000;
constexpr uint64_t IndexMask = Capacity - 1;

static_assert(std::atomic<uint64_t>::is_always_lock_free);
static_assert(std::atomic<float>::is_always_lock_free);

struct Ring {
  alignas(64) std::atomic<uint64_t> read{0};
  alignas(64) std::atomic<uint64_t> written{0};
  std::atomic<int64_t> position{0};
  std::atomic<float> peak{0};
  std::atomic<bool> finished{false};
  std::atomic<bool> starved{false};
  std::array<float, Capacity * Channels> clips{};
  std::array<int64_t, Capacity> nextFrame{};
  uint64_t consecutiveMissing = 0; // owned by the render callback

  bool push(const float *source, size_t count, int64_t firstFrame) noexcept {
    const auto cursor = written.load(std::memory_order_relaxed);
    const auto consumed = read.load(std::memory_order_acquire);
    if (count > Capacity - (cursor - consumed)) return false;
    for (size_t i = 0; i < count; ++i) {
      const auto frame = (cursor + i) & IndexMask;
      clips[frame * Channels] = source[i * Channels];
      clips[frame * Channels + 1] = source[i * Channels + 1];
      nextFrame[frame] = firstFrame + static_cast<int64_t>(i) + 1;
    }
    written.store(cursor + count, std::memory_order_release);
    return true;
  }

  OSStatus render(BOOL *silence, UInt32 requested, AudioBufferList *output) noexcept {
    if (output->mNumberBuffers != Channels || !output->mBuffers[0].mData ||
        !output->mBuffers[1].mData || output->mBuffers[0].mDataByteSize < requested * sizeof(float) ||
        output->mBuffers[1].mDataByteSize < requested * sizeof(float)) {
      for (UInt32 i = 0; i < output->mNumberBuffers; ++i) {
        if (output->mBuffers[i].mData) {
          memset(output->mBuffers[i].mData, 0, output->mBuffers[i].mDataByteSize);
        }
      }
      *silence = YES;
      return noErr;
    }

    float *left = static_cast<float *>(output->mBuffers[0].mData);
    float *right = static_cast<float *>(output->mBuffers[1].mData);
    const auto cursor = read.load(std::memory_order_relaxed);
    const auto count = std::min<uint64_t>(requested, written.load(std::memory_order_acquire) - cursor);
    float maximum = 0;
    for (uint64_t i = 0; i < count; ++i) {
      const auto frame = (cursor + i) & IndexMask;
      const auto l = clips[frame * Channels];
      const auto r = clips[frame * Channels + 1];
      maximum = std::max({maximum, std::abs(l), std::abs(r)});
      left[i] = std::clamp(l, -1.0f, 1.0f);
      right[i] = std::clamp(r, -1.0f, 1.0f);
    }
    std::fill(left + count, left + requested, 0);
    std::fill(right + count, right + requested, 0);
    if (count) {
      position.store(nextFrame[(cursor + count - 1) & IndexMask], std::memory_order_relaxed);
      read.store(cursor + count, std::memory_order_release);
    }
    if (count < requested && !finished.load(std::memory_order_acquire)) {
      consecutiveMissing += requested - count;
      if (consecutiveMissing >= 2048) starved.store(true, std::memory_order_release);
    } else {
      consecutiveMissing = 0;
    }
    const auto oldPeak = peak.load(std::memory_order_relaxed);
    peak.store(std::max(maximum, oldPeak * 0.96f), std::memory_order_relaxed);
    *silence = count == 0;
    return noErr;
  }

  size_t buffered() const noexcept {
    const auto consumed = read.load(std::memory_order_acquire);
    return static_cast<size_t>(written.load(std::memory_order_acquire) - consumed);
  }
};

} // namespace

@implementation TapeCutOutput {
  AVAudioEngine *_engine;
  AVAudioSourceNode *_source;
  std::unique_ptr<Ring> _ring;
}

- (instancetype)initWithPosition:(int64_t)position
{
  self = [super init];
  if (self) {
    _ring = std::make_unique<Ring>();
    _ring->position.store(position, std::memory_order_relaxed);
  }
  return self;
}

- (void)prepareGraph:(AVAudioFormat *)format
{
  _engine = [[AVAudioEngine alloc] init];
  Ring *ring = _ring.get();
  _source = [[AVAudioSourceNode alloc] initWithFormat:format
                                       renderBlock:^OSStatus(BOOL *silence,
                                                              const AudioTimeStamp *,
                                                              AVAudioFrameCount count,
                                                              AudioBufferList *buffers) {
    return ring->render(silence, count, buffers);
  }];
  [_engine attachNode:_source];
  [_engine connect:_source to:_engine.mainMixerNode format:format];
}

- (BOOL)startWithError:(NSError **)error
{
  if (_engine.isRunning) return YES;
  if (!_engine) {
    AVAudioFormat *format = [[AVAudioFormat alloc] initStandardFormatWithSampleRate:SampleRate channels:Channels];
    [self prepareGraph:format];
  }
  [_engine prepare];
  return [_engine startAndReturnError:error];
}

- (void)stop
{
  [_engine stop];
  if (_source) [_engine detachNode:_source];
  _source = nil;
  _engine = nil;
}

- (void)dealloc
{
  [self stop];
}

- (BOOL)pushFrames:(const float *)frames count:(NSUInteger)count firstFrame:(int64_t)firstFrame
{
  return _ring->push(frames, count, firstFrame);
}

- (void)markFinished
{
  _ring->finished.store(true, std::memory_order_release);
}

- (void)markUnfinished
{
  _ring->finished.store(false, std::memory_order_release);
}

- (NSUInteger)bufferedFrames { return _ring->buffered(); }
- (int64_t)position { return _ring->position.load(std::memory_order_relaxed); }
- (float)peak { return _ring->peak.load(std::memory_order_relaxed); }
- (BOOL)drained { return _ring->finished.load(std::memory_order_acquire) && self.bufferedFrames == 0; }
- (BOOL)starved { return _ring->starved.load(std::memory_order_acquire); }

#if TARGET_OS_OSX
- (NSData *)renderHostFrames:(NSUInteger)count error:(NSError **)error
{
  AVAudioFormat *format = [[AVAudioFormat alloc] initStandardFormatWithSampleRate:SampleRate channels:Channels];
  if (!_engine) {
    [self prepareGraph:format];
    if (![_engine enableManualRenderingMode:AVAudioEngineManualRenderingModeOffline
                                      format:format maximumFrameCount:4096 error:error] ||
        ![self startWithError:error]) {
      return nil;
    }
  }
  const auto frames = static_cast<AVAudioFrameCount>(std::min<NSUInteger>(count, 4096));
  AVAudioPCMBuffer *buffer = [[AVAudioPCMBuffer alloc] initWithPCMFormat:format frameCapacity:frames];
  const auto status = [_engine renderOffline:frames toBuffer:buffer error:error];
  if (status != AVAudioEngineManualRenderingStatusSuccess || buffer.frameLength != frames) {
    if (error && !*error) *error = [NSError errorWithDomain:@"TapeCutOutput" code:1 userInfo:nil];
    return nil;
  }
  NSMutableData *samples = [NSMutableData dataWithLength:frames * Channels * sizeof(float)];
  float *interleaved = static_cast<float *>(samples.mutableBytes);
  for (AVAudioFrameCount i = 0; i < frames; ++i) {
    interleaved[i * 2] = buffer.floatChannelData[0][i];
    interleaved[i * 2 + 1] = buffer.floatChannelData[1][i];
  }
  return samples;
}
#endif

@end
