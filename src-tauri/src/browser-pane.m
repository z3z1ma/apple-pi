#import "browser-pane.h"
#import "local-browser.h"

#import "browser-access.h"

// Placement and agent access are separate channels. Both require the exact
// workspace main frame. Sharing a human tab additionally requires native confirmation.
API_AVAILABLE(macos(11.0))
@interface ApplePiBrowserPane : NSObject <WKScriptMessageHandlerWithReply>
@property(nonatomic, weak) WKWebView *workspace;
@property(nonatomic) uint16_t port;
@property(nonatomic, copy) NSString *script;
@property(nonatomic, copy) NSArray *agents;
@property(nonatomic, strong) ApplePiBrowserAccess *access;
@property(nonatomic, strong) ApplePiLocalBrowser *browser;
@end

// Fractions of the workspace viewport stay valid at every Tauri zoom level.
// Convert out of WebKit's top-left coordinates before placing the sibling view.
static NSRect paneFrame(WKWebView *view, id body) {
    if (![body isKindOfClass:NSArray.class] || [body count] != 4) return NSZeroRect;
    for (id n in body) {
        if (![n isKindOfClass:NSNumber.class] || !isfinite([n doubleValue]) ||
            [n doubleValue] < 0 || [n doubleValue] > 1) return NSZeroRect;
    }
    NSRect bounds = view.bounds;
    // A full-size AppKit content view can extend underneath the title bar;
    // the workspace viewport starts below it, not at the top of the window.
    if (view.window) bounds = NSIntersectionRect(bounds, [view convertRect:view.window.contentLayoutRect fromView:nil]);
    CGFloat x = [body[0] doubleValue], y = [body[1] doubleValue];
    CGFloat w = [body[2] doubleValue], h = [body[3] doubleValue];
    if (!view.isFlipped) y = 1 - y - h;
    NSRect frame = NSMakeRect(NSMinX(bounds) + x * bounds.size.width,
                              NSMinY(bounds) + y * bounds.size.height,
                              w * bounds.size.width, h * bounds.size.height);
    return [view convertRect:NSIntersectionRect(bounds, frame) toView:view.superview];
}

@implementation ApplePiBrowserPane
- (void)prepareBrowser {
    if (self.browser) return;
    WKWebView *view = self.workspace;
    self.browser = [[ApplePiLocalBrowser alloc] initWithFrame:view.bounds workspacePort:self.port];
    self.browser.hidden = YES;
    [view.superview addSubview:self.browser positioned:NSWindowAbove relativeTo:view];
    self.access = [[ApplePiBrowserAccess alloc] initWithWorkspace:view browser:self.browser script:self.script];
    [self.browser setAgents:self.agents];
}

- (void)hide {
    [self.access paneHidden];
    NSWindow *window = self.browser.window;
    NSResponder *focus = window.firstResponder;
    if ([focus isKindOfClass:NSView.class] && [(NSView *)focus isDescendantOf:self.browser])
        [window makeFirstResponder:self.workspace];
    self.browser.hidden = YES;
}

- (void)userContentController:(WKUserContentController *)controller
      didReceiveScriptMessage:(WKScriptMessage *)message replyHandler:(void (^)(id, NSString *))reply {
    WKWebView *view = self.workspace;
    WKSecurityOrigin *origin = message.frameInfo.securityOrigin;
    if (!view || message.webView != view || !message.frameInfo.mainFrame ||
        ![origin.protocol isEqual:@"http"] || ![origin.host isEqual:@"127.0.0.1"] ||
        origin.port != self.port) {
        reply(nil, @"Invalid desktop source");
        return;
    }
    if ([message.name isEqual:@"applePiBrowserControls"]) {
        if (![message.body isKindOfClass:NSArray.class]) { reply(nil, @"Invalid roster"); return; }
        self.agents = message.body;
        [self.browser setAgents:self.agents];
        reply(@YES, nil);
        return;
    }
    if ([message.name isEqual:@"applePiBrowserAgent"]) {
        if ([message.body isKindOfClass:NSDictionary.class] && message.body[@"open"]) [self prepareBrowser];
        if (self.access) [self.access handle:message.body reply:reply];
        else reply(nil, @"No local browser");
        return;
    }
    if ([message.body isEqual:@"hide"]) {
        [self hide];
        reply(@YES, nil);
        return;
    }
    NSRect frame = paneFrame(view, message.body);
    if (!view.superview || NSIsEmptyRect(frame)) {
        [self hide];
        reply(nil, @"Invalid browser bounds");
        return;
    }
    [self prepareBrowser];
    self.browser.frame = frame;
    [self.browser show];
    reply(@YES, nil);
}
@end

void installBrowserPane(WKWebView *workspace, uint16_t port, NSString *script) {
    ApplePiBrowserPane *pane = [ApplePiBrowserPane new];
    pane.workspace = workspace;
    pane.port = port;
    pane.script = script;
    [workspace.configuration.userContentController addScriptMessageHandlerWithReply:pane
        contentWorld:WKContentWorld.pageWorld name:@"applePiBrowserControls"];
    [workspace.configuration.userContentController addScriptMessageHandlerWithReply:pane
        contentWorld:WKContentWorld.pageWorld name:@"applePiBrowserAgent"];
    [workspace.configuration.userContentController addScriptMessageHandlerWithReply:pane
        contentWorld:WKContentWorld.pageWorld name:@"applePiBrowser"];
}
