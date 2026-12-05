#import <Foundation/Foundation.h>
#import <React/RCTBridgeModule.h>
#if __has_include(<ReactCodegen/TapeCutSpec/TapeCutSpec.h>)
#import <ReactCodegen/TapeCutSpec/TapeCutSpec.h>
#else
#import <TapeCutSpec/TapeCutSpec.h>
#endif
#import <React_RCTAppDelegate/RCTDefaultReactNativeFactoryDelegate.h>
#import "TapeCut-Swift.h"

@interface RCTTapeCutNative : NSObject <NativeTapeCutSpec>
@end

@implementation RCTTapeCutNative {
  TapeCutService *_service;
}

+ (NSString *)moduleName { return @"TapeCutNative"; }

- (instancetype)init
{
  self = [super init];
  if (self) _service = [TapeCutService new];
  return self;
}

+ (BOOL)requiresMainQueueSetup { return NO; }

- (void)execute:(NSString *)action
    payloadJSON:(NSString *)payloadJSON
        resolve:(RCTPromiseResolveBlock)resolve
         reject:(RCTPromiseRejectBlock)reject
{
  [_service executeAction:action payloadJSON:payloadJSON completion:^(NSString *result, NSError *error) {
    if (error) reject(@"TAPECUT_NATIVE", error.localizedDescription, error);
    else resolve(result ?: @"null");
  }];
}

- (std::shared_ptr<facebook::react::TurboModule>)getTurboModule:
    (const facebook::react::ObjCTurboModule::InitParams &)params
{
  return std::make_shared<facebook::react::NativeTapeCutSpecJSI>(params);
}

@end
