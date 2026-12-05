#import "Probe.h"
#import <ImageIO/ImageIO.h>
#import <React/RCTSurfaceTouchHandler.h>
#import <UIKit/UIGestureRecognizerSubclass.h>

static NSDictionary *TapeCutViewFrame(UIView *view, UIWindow *window)
{
  CGRect frame = [view convertRect:view.bounds toView:window];
  return @{@"x": @(CGRectGetMinX(frame)), @"y": @(CGRectGetMinY(frame)),
           @"width": @(CGRectGetWidth(frame)), @"height": @(CGRectGetHeight(frame))};
}

static void TapeCutInspectView(UIView *view, UIWindow *window, NSMutableArray *nodes)
{
  if (view.hidden || view.alpha < 0.01) {
    return;
  }
  NSString *label = view.accessibilityLabel;
  NSString *identifier = view.accessibilityIdentifier;
  if (label.length || identifier.length || view.isAccessibilityElement) {
    [nodes addObject:@{
      @"class": NSStringFromClass(view.class),
      @"label": label ?: @"",
      @"id": identifier ?: @"",
      @"value": view.accessibilityValue ?: @"",
      @"hint": view.accessibilityHint ?: @"",
      @"accessible": @(view.isAccessibilityElement),
      @"traits": @(view.accessibilityTraits),
      @"frame": TapeCutViewFrame(view, window),
    }];
  }
  for (UIView *subview in view.subviews) {
    TapeCutInspectView(subview, window, nodes);
  }
}

static UIView *TapeCutFindAccessibleView(UIView *view, NSString *label)
{
  if (view.hidden || view.alpha < 0.01) {
    return nil;
  }
  if (view.isAccessibilityElement && [view.accessibilityLabel isEqualToString:label]) {
    return view;
  }
  for (UIView *subview in view.subviews.reverseObjectEnumerator) {
    UIView *match = TapeCutFindAccessibleView(subview, label);
    if (match) {
      return match;
    }
  }
  return nil;
}

// Supply a deterministic coordinate to the real Fabric touch recognizer. The
// production React tree still controls hit-testing, press handling, and gestures.
@interface CatalystProbeTouch : UITouch
@property (nonatomic, weak) UIView *targetView;
@property (nonatomic, weak) UIWindow *targetWindow;
@property (nonatomic) CGPoint position;
@property (nonatomic) UITouchPhase progress;
@end

@implementation CatalystProbeTouch
- (UIView *)view { return self.targetView; }
- (UIWindow *)window { return self.targetWindow; }
- (UITouchPhase)phase { return self.progress; }
- (NSTimeInterval)timestamp { return NSProcessInfo.processInfo.systemUptime; }
- (NSUInteger)tapCount { return 1; }
- (CGPoint)locationInView:(UIView *)view
{
  return view ? [self.targetWindow convertPoint:self.position toView:view] : self.position;
}
@end

static BOOL TapeCutClick(UIWindow *window, CGPoint point)
{
  if (!CGRectContainsPoint(window.bounds, point)) {
    return NO;
  }
  UIView *target = [window hitTest:point withEvent:nil];
  for (UIView *candidate = target; candidate; candidate = candidate.superview) {
    for (UIGestureRecognizer *recognizer in candidate.gestureRecognizers) {
      if (![recognizer isKindOfClass:RCTSurfaceTouchHandler.class]) {
        continue;
      }
      CatalystProbeTouch *touch = [CatalystProbeTouch new];
      touch.targetView = target;
      touch.targetWindow = window;
      touch.position = point;
      touch.progress = UITouchPhaseBegan;
      NSSet<UITouch *> *touches = [NSSet setWithObject:touch];
      [recognizer touchesBegan:touches withEvent:nil];
      dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 80 * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{
        touch.progress = UITouchPhaseEnded;
        [recognizer touchesEnded:touches withEvent:nil];
      });
      return YES;
    }
  }
  return NO;
}

static BOOL TapeCutCaptureLayer(UIWindow *window, NSURL *destination)
{
  const CGFloat scale = window.traitCollection.displayScale;
  const size_t width = (size_t)ceil(window.bounds.size.width * scale);
  const size_t height = (size_t)ceil(window.bounds.size.height * scale);
  if (width == 0 || height == 0) {
    return NO;
  }
  CGColorSpaceRef colorSpace = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
  CGContextRef context = CGBitmapContextCreate(NULL, width, height, 8, 0, colorSpace,
                                                kCGImageAlphaPremultipliedLast | kCGBitmapByteOrder32Big);
  CGColorSpaceRelease(colorSpace);
  if (!context) {
    return NO;
  }
  CGContextTranslateCTM(context, 0, height);
  CGContextScaleCTM(context, scale, -scale);
  [window.layer renderInContext:context];
  CGImageRef image = CGBitmapContextCreateImage(context);
  CGContextRelease(context);
  if (!image) {
    return NO;
  }
  CGImageDestinationRef encoder = CGImageDestinationCreateWithURL((__bridge CFURLRef)destination, CFSTR("public.png"), 1, NULL);
  BOOL success = NO;
  if (encoder) {
    CGImageDestinationAddImage(encoder, image, NULL);
    success = CGImageDestinationFinalize(encoder);
    CFRelease(encoder);
  }
  CGImageRelease(image);
  return success;
}

void TapeCutStartCatalystProbe(UIWindow *window)
{
  if (![NSProcessInfo.processInfo.arguments containsObject:@"--tapecut-catalyst-probe"]) {
    return;
  }
  NSURL *cache = [NSFileManager.defaultManager URLsForDirectory:NSCachesDirectory inDomains:NSUserDomainMask].firstObject;
  NSURL *directory = [cache URLByAppendingPathComponent:@"TapeCutHostProbe" isDirectory:YES];
  NSError *creationError;
  if (![NSFileManager.defaultManager createDirectoryAtURL:directory withIntermediateDirectories:YES
                                                 attributes:nil error:&creationError]) {
    NSLog(@"Could not start TapeCut Catalyst probe: %@", creationError);
    return;
  }
  NSLog(@"TapeCut Catalyst probe ready at %@", directory.path);
  NSURL *request = [directory URLByAppendingPathComponent:@"request.json"];
  [NSTimer scheduledTimerWithTimeInterval:0.2 repeats:YES block:^(NSTimer *timer) {
    NSData *message = [NSData dataWithContentsOfURL:request];
    if (!message) {
      return;
    }
    [NSFileManager.defaultManager removeItemAtURL:request error:nil];
    id payload = [NSJSONSerialization JSONObjectWithData:message options:0 error:nil];
    if (![payload isKindOfClass:NSDictionary.class]) {
      return;
    }
    NSString *action = payload[@"action"];
    NSMutableDictionary *response = [NSMutableDictionary dictionary];
    if ([action isEqualToString:@"snapshot"]) {
      NSURL *destination = [directory URLByAppendingPathComponent:@"window.png"];
      response[@"captured"] = @(TapeCutCaptureLayer(window, destination));
      NSMutableArray *presentations = [NSMutableArray array];
      for (UIViewController *controller = window.rootViewController; controller; controller = controller.presentedViewController) {
        [presentations addObject:NSStringFromClass(controller.class)];
      }
      response[@"presentations"] = presentations;
      NSMutableArray *nodes = [NSMutableArray array];
      TapeCutInspectView(window, window, nodes);
      response[@"nodes"] = nodes;
      response[@"window"] = TapeCutViewFrame(window, window);
      response[@"sizeClass"] = @(window.traitCollection.horizontalSizeClass);
    } else if ([action isEqualToString:@"activate"] && [payload[@"label"] isKindOfClass:NSString.class]) {
      UIView *view = TapeCutFindAccessibleView(window, payload[@"label"]);
      response[@"found"] = @(view != nil);
      response[@"activated"] = @([view accessibilityActivate]);
    } else if ([action isEqualToString:@"click"] && [payload[@"x"] isKindOfClass:NSNumber.class] &&
               [payload[@"y"] isKindOfClass:NSNumber.class]) {
      CGPoint point = CGPointMake([payload[@"x"] doubleValue], [payload[@"y"] doubleValue]);
      response[@"posted"] = @(TapeCutClick(window, point));
    } else if ([action isEqualToString:@"tap"] && [payload[@"label"] isKindOfClass:NSString.class]) {
      UIView *view = TapeCutFindAccessibleView(window, payload[@"label"]);
      CGRect rect = [view convertRect:view.bounds toView:window];
      response[@"posted"] = @(view && TapeCutClick(window, CGPointMake(CGRectGetMidX(rect), CGRectGetMidY(rect))));
    } else if ([action isEqualToString:@"resize"] && [payload[@"width"] isKindOfClass:NSNumber.class] &&
               [payload[@"height"] isKindOfClass:NSNumber.class]) {
      window.windowScene.sizeRestrictions.minimumSize = CGSizeMake(300, 300);
      CGRect frame = window.windowScene.effectiveGeometry.systemFrame;
      frame.size = CGSizeMake(MAX(300, [payload[@"width"] doubleValue]), MAX(300, [payload[@"height"] doubleValue]));
      UIWindowSceneGeometryPreferencesMac *size = [[UIWindowSceneGeometryPreferencesMac alloc] initWithSystemFrame:frame];
      [window.windowScene requestGeometryUpdateWithPreferences:size errorHandler:^(NSError *error) {
        NSLog(@"Cannot resize TapeCut Catalyst window: %@", error);
      }];
      response[@"requested"] = @YES;
    }
    response[@"token"] = payload[@"token"] ?: NSNull.null;
    NSData *data = [NSJSONSerialization dataWithJSONObject:response options:NSJSONWritingPrettyPrinted error:nil];
    [data writeToURL:[directory URLByAppendingPathComponent:@"response.json"] atomically:YES];
  }];
}
