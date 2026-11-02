#import <AppKit/AppKit.h>
#import <QuartzCore/QuartzCore.h>
#import <WebKit/WebKit.h>
#import <objc/message.h>

extern "C" const char *newsnextPeekUserAgentSuffix(void) {
  static NSString *suffix;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    NSURL *url = [[NSWorkspace sharedWorkspace] URLForApplicationWithBundleIdentifier:@"com.apple.Safari"];
    NSString *version = url ? [[NSBundle bundleWithURL:url] objectForInfoDictionaryKey:@"CFBundleShortVersionString"] : nil;
    // WKWebView omits Safari's browser tokens. Use the installed browser's
    // compatibility identity while preserving the system WebView's own UA.
    suffix = version.length ? [NSString stringWithFormat:@"Version/%@ Safari/605.1.15", version] : @"";
  });
  return suffix.UTF8String;
}

static void configureView(NSView *view) {
  if ([view isKindOfClass:[WKWebView class]]) {
    WKPreferences *preferences = ((WKWebView *)view).configuration.preferences;
    Class preferenceClass = [WKPreferences class];
    SEL listSelector = NSSelectorFromString(@"_features");
    SEL setSelector = NSSelectorFromString(@"_setEnabled:forFeature:");
    SEL keySelector = NSSelectorFromString(@"key");
    if ([preferenceClass respondsToSelector:listSelector] && [preferences respondsToSelector:setSelector]) {
      NSArray *features = ((id (*)(id, SEL))objc_msgSend)(preferenceClass, listSelector);
      for (id feature in features) {
        if (![feature respondsToSelector:keySelector]) continue;
        NSString *key = ((id (*)(id, SEL))objc_msgSend)(feature, keySelector);
        if (![key isEqualToString:@"PreferPageRenderingUpdatesNear60FPSEnabled"]) continue;
        // WKWebView preferences are independent of Safari's feature flags.
        ((void (*)(id, SEL, BOOL, id))objc_msgSend)(preferences, setSelector, NO, feature);
        break;
      }
    }
  }
  for (NSView *child in view.subviews) configureView(child);
}

extern "C" void newsnextEnableHighRefreshRate(void) {
  @autoreleasepool {
    @try {
      // Only inspect windows owned by this application process.
      for (NSWindow *window in NSApp.windows) {
        configureView(window.contentView);
      }
    } @catch (NSException *exception) {
      NSLog(@"NewsNext could not configure WebView refresh rate: %@", exception.reason);
    }
  }
}

static int roundWebViews(NSView *view, CGFloat radius) {
  if ([view isKindOfClass:[WKWebView class]]) {
    NSView *container = view.superview;
    if (!container || container.subviews.count != 1) return 0;
    // Clip the native page itself, including its initial background and scrollbars.
    container.wantsLayer = YES;
    container.layer.cornerRadius = radius;
    container.layer.cornerCurve = kCACornerCurveContinuous;
    container.layer.masksToBounds = YES;
    return 1;
  }
  int count = 0;
  for (NSView *child in view.subviews) count += roundWebViews(child, radius);
  return count;
}

@interface NewsNextPeekPresentationView : NSView
@property(nonatomic, strong) NSView *backdrop;
@end

@implementation NewsNextPeekPresentationView
@end

static NewsNextPeekPresentationView *peekPresentation(NSWindow *window) {
  for (NSView *view in window.contentView.subviews) {
    if ([view isKindOfClass:[NewsNextPeekPresentationView class]]) return (NewsNextPeekPresentationView *)view;
  }
  return nil;
}

extern "C" int newsnextPreparePeek(void *handle, double radius) {
  if (!handle || radius < 0 || ![NSThread isMainThread]) return 0;
  NSWindow *window = (__bridge NSWindow *)handle;
  int count = roundWebViews(window.contentView, radius);
  if (count != 1) return count;
  NSView *root = window.contentView;
  NSView *backdrop = [[NSView alloc] initWithFrame:root.bounds];
  backdrop.wantsLayer = YES;
  backdrop.layer.backgroundColor = [[NSColor blackColor] colorWithAlphaComponent:.75].CGColor;
  backdrop.layer.opacity = 0;
  backdrop.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
  NewsNextPeekPresentationView *presentation = [[NewsNextPeekPresentationView alloc] initWithFrame:root.bounds];
  presentation.wantsLayer = YES;
  presentation.layer.opacity = 0;
  presentation.backdrop = backdrop;
  presentation.clipsToBounds = NO;
  presentation.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
  // Keep the page, UI hole, shadow and buttons in one compositor transform.
  // The dialog's backdrop stays outside the content transform.
  for (NSView *view in [root.subviews copy]) {
    [view removeFromSuperview];
    [presentation addSubview:view];
  }
  [root addSubview:backdrop];
  [root addSubview:presentation];
  return count;
}

extern "C" void newsnextSetPeekPresentation(void *handle, double scale, double opacity, double backdropOpacity) {
  if (!handle || scale <= 0 || ![NSThread isMainThread]) return;
  NSWindow *window = (__bridge NSWindow *)handle;
  NewsNextPeekPresentationView *presentation = peekPresentation(window);
  CALayer *layer = presentation.layer;
  if (!layer) return;
  CGPoint pivot = CGPointMake((.5 - layer.anchorPoint.x) * layer.bounds.size.width,
                             (.5 - layer.anchorPoint.y) * layer.bounds.size.height);
  CGAffineTransform transform = CGAffineTransformMakeTranslation(pivot.x, pivot.y);
  transform = CGAffineTransformScale(transform, scale, scale);
  transform = CGAffineTransformTranslate(transform, -pivot.x, -pivot.y);
  [CATransaction begin];
  [CATransaction setDisableActions:YES];
  layer.affineTransform = transform;
  layer.opacity = opacity;
  presentation.backdrop.layer.opacity = backdropOpacity;
  [CATransaction commit];
}
