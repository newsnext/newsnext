#import <AppKit/AppKit.h>
#import <WebKit/WebKit.h>
#import <objc/message.h>

static int configureView(NSView *view) {
  int count = 0;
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
        count++;
        break;
      }
    }
  }
  for (NSView *child in view.subviews) count += configureView(child);
  return count;
}

extern "C" int newsnextEnableHighRefreshRate(void) {
  __block int count = 0;
  void (^configure)(void) = ^{
    @autoreleasepool {
      @try {
        // Only inspect windows owned by this application process.
        for (NSWindow *window in NSApp.windows) {
          if (window.contentView) count += configureView(window.contentView);
        }
      } @catch (NSException *exception) {
        NSLog(@"NewsNext could not configure WebView refresh rate: %@", exception.reason);
        count = -1;
      }
    }
  };
  // The Bun application runs on a worker; AppKit must run on the main thread.
  if ([NSThread isMainThread]) configure();
  else dispatch_sync(dispatch_get_main_queue(), configure);
  return count;
}
