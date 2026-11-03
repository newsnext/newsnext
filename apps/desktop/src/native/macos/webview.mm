#import <AppKit/AppKit.h>
#import <WebKit/WebKit.h>
#import <objc/message.h>

extern "C" void newsnextPrepareRadarWindow(void *handle) {
  NSWindow *window = (__bridge NSWindow *)handle;
  // MyGo's frameless content keeps a titled NSWindow. Remove its remaining
  // frame so only the rounded content layer defines the edge and shadow.
  window.styleMask = NSWindowStyleMaskBorderless | NSWindowStyleMaskNonactivatingPanel;
  window.opaque = NO;
  window.backgroundColor = NSColor.clearColor;
  [window invalidateShadow];
  // A nonactivating panel follows the browser's Space without activating the
  // main application or appearing on every Space.
  window.collectionBehavior = NSWindowCollectionBehaviorMoveToActiveSpace |
    NSWindowCollectionBehaviorFullScreenAuxiliary |
    NSWindowCollectionBehaviorCanJoinAllApplications |
    NSWindowCollectionBehaviorTransient |
    NSWindowCollectionBehaviorIgnoresCycle;
}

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
