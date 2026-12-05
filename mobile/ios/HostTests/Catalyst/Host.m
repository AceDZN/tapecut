#import <UIKit/UIKit.h>

#import "Probe.h"

// Build and run the shipping Swift AppDelegate. This class only installs the
// optional in-process capture and UI probe in the verification target.
@interface CatalystProbeBootstrap : NSObject
@end

@implementation CatalystProbeBootstrap
+ (void)load
{
  if (![NSProcessInfo.processInfo.arguments containsObject:@"--tapecut-catalyst-probe"]) {
    return;
  }
  [NSNotificationCenter.defaultCenter addObserverForName:UIApplicationDidFinishLaunchingNotification
                                                  object:nil
                                                   queue:NSOperationQueue.mainQueue
                                              usingBlock:^(NSNotification *notification) {
    UIApplication *application = notification.object;
    dispatch_async(dispatch_get_main_queue(), ^{
      UIWindow *window = application.delegate.window;
      if (window) {
        TapeCutStartCatalystProbe(window);
      }
    });
  }];
}
@end
