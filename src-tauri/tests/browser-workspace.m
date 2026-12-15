// Offscreen integration check. Uses actual macOS WebKit, not a simulated JS handler.
#import "browser-pane.h"
#import "local-browser.h"

static void waitFor(NSString *what, BOOL (^ready)(void)) {
    NSDate *end = [NSDate dateWithTimeIntervalSinceNow:25];
    while (!ready()) {
        if (end.timeIntervalSinceNow <= 0) {
            NSLog(@"Timed out: %@", what);
            exit(1);
        }
        [NSRunLoop.currentRunLoop runUntilDate:[NSDate dateWithTimeIntervalSinceNow:0.01]];
    }
}

int main(void) {
    @autoreleasepool {
        [NSApplication sharedApplication];
        NSRect rect = NSMakeRect(0, 0, 1000, 800);
        NSWindow *window = [[NSWindow alloc] initWithContentRect:rect styleMask:NSWindowStyleMaskTitled
            backing:NSBackingStoreBuffered defer:NO];
        WKWebViewConfiguration *config = [WKWebViewConfiguration new];
        config.websiteDataStore = WKWebsiteDataStore.nonPersistentDataStore;
        WKWebView *workspace = [[WKWebView alloc] initWithFrame:rect configuration:config];
        [window.contentView addSubview:workspace];
        NSURL *url = [NSURL URLWithString:[[NSString alloc] initWithData:NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile encoding:NSUTF8StringEncoding]];
        installBrowserPane(workspace, url.port.integerValue, [NSString stringWithContentsOfFile:@"src-tauri/src/browser-actions.js" encoding:NSUTF8StringEncoding error:nil]);
        [window setFrameOrigin:NSMakePoint(-15000,-15000)];
        [window orderBack:nil];
        [workspace loadRequest:[NSURLRequest requestWithURL:url]];
        waitFor(@"workspace load", ^BOOL{ return !workspace.loading; });
        // The agent must have finished editing before a person opens the pane.
        waitFor(@"agent browser", ^{ return [window.contentView.subviews.lastObject isKindOfClass:ApplePiLocalBrowser.class]; });
        ApplePiLocalBrowser *pane = (id)window.contentView.subviews.lastObject;
        assert(pane.hidden && !pane.current && !window.attachedSheet);
        [workspace evaluateJavaScript:@"var timer=setInterval(()=>{const b=document.querySelector('.machine button[aria-label=\"Browser: Oslo\"]');"
          "if(b){clearInterval(timer);b.dispatchEvent(new MouseEvent('click',{shiftKey:true,bubbles:true}));}},50)" completionHandler:nil];
        waitFor(@"watch in split", ^BOOL{ return !pane.hidden && [pane.current.title isEqual:@"Oslo"]; });
        assert(NSWidth(pane.frame) > 150 && NSMinX(pane.frame)>300);
        [pane layoutSubtreeIfNeeded];
        assert(!NSIntersectsRect(pane.takeBack.frame, pane.current.frame));
        assert(!pane.takeBack.hidden && [pane.current.driver isEqual:@"Mira"]);
        [pane.takeBack performClick:nil];
        assert(!pane.current.grant && [pane.current.title isEqual:@"Oslo"]);
        [NSRunLoop.currentRunLoop runUntilDate:[NSDate dateWithTimeIntervalSinceNow:0.5]];
    }
}
