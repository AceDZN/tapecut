#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

/// The render callback consumes a preallocated single-producer, single-consumer PCM ring.
@interface TapeCutOutput : NSObject

- (instancetype)initWithPosition:(int64_t)position;
- (BOOL)startWithError:(NSError **)error;
- (void)stop;
- (BOOL)pushFrames:(const float *)frames count:(NSUInteger)count firstFrame:(int64_t)firstFrame;
- (void)markFinished;
- (void)markUnfinished;
@property(nonatomic, readonly) NSUInteger bufferedFrames;
@property(nonatomic, readonly) int64_t position;
@property(nonatomic, readonly) float peak;
@property(nonatomic, readonly) BOOL drained;
@property(nonatomic, readonly) BOOL starved;

#if TARGET_OS_OSX
/// Host verification can clock the same AVAudioSourceNode without an output device.
- (nullable NSData *)renderHostFrames:(NSUInteger)count error:(NSError **)error;
#endif

@end

NS_ASSUME_NONNULL_END
