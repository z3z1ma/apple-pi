#import "browser-access.h"
#import "local-browser.h"

typedef void (^Reply)(id, NSString *);

@interface ApplePiBrowserAccess () <ApplePiBrowserAccessDelegate>
@property(nonatomic, weak) WKWebView *workspace;
@property(nonatomic, weak) ApplePiLocalBrowser *browser;
@property(nonatomic, copy) NSString *script;
@property(nonatomic, strong) WKContentWorld *world;
@property(nonatomic, strong) NSTimer *expiry;
@end

@implementation ApplePiBrowserAccess
- (instancetype)initWithWorkspace:(WKWebView *)workspace browser:(ApplePiLocalBrowser *)browser script:(NSString *)script {
    if ((self = [super init])) {
        _workspace = workspace;
        _browser = browser;
        _script = [script copy];
        _world = [WKContentWorld worldWithName:@"apple-pi-browser-actions"];
        browser.handoff.target = self;
        browser.handoff.action = @selector(chooseAgent:);
        browser.takeBack.target = self;
        browser.takeBack.action = @selector(takeBack:);
        browser.hidePane.target = self;
        browser.hidePane.action = @selector(hidePane:);
        browser.accessDelegate = self;
    }
    return self;
}

- (void)chooseAgent:(id)sender {
    NSMenuItem *item = [sender isKindOfClass:NSMenuItem.class] ? sender : self.browser.handoff.selectedItem;
    if (!item.representedObject || self.browser.current.grant) return;
    [self.workspace callAsyncJavaScript:@"dispatchEvent(new CustomEvent('apple-pi-browser-share',{detail: agent}))"
        arguments:@{@"agent":item.representedObject} inFrame:nil inContentWorld:WKContentWorld.pageWorld completionHandler:nil];
}

- (void)hidePane:(id)sender {
    [self paneHidden];
    [self.workspace callAsyncJavaScript:@"dispatchEvent(new Event('apple-pi-browser-hide'))"
        arguments:@{} inFrame:nil inContentWorld:WKContentWorld.pageWorld completionHandler:nil];
}

- (void)paneHidden {
    if (!self.browser.current.autonomous) [self revoke:self.browser.current];
}

- (void)takeBack:(id)sender { [self revoke:self.browser.current]; }

- (void)metadataChanged:(ApplePiBrowserTab *)tab {
    // Bound site-provided strings before crossing into the workspace process.
    NSString *title = tab.title ?: @"", *url = tab.URL.absoluteString ?: @"";
    NSDictionary *detail = @{@"id":tab.grant, @"title":[title substringToIndex:MIN(title.length, 512)],
                             @"url":[url substringToIndex:MIN(url.length, 16384)]};
    [self.workspace callAsyncJavaScript:@"dispatchEvent(new CustomEvent('apple-pi-browser-update',{detail}))"
        arguments:@{@"detail":detail} inFrame:nil inContentWorld:WKContentWorld.pageWorld completionHandler:nil];
}

- (void)revoke:(ApplePiBrowserTab *)tab {
    NSString *identifier = tab.grant;
    if (!identifier) return;
    if (!tab.autonomous) {
        [self.expiry invalidate];
        self.expiry = nil;
    } else if (@available(macOS 14.0, *)) {
        tab.configuration.preferences.inactiveSchedulingPolicy = WKInactiveSchedulingPolicyThrottle;
    }
    tab.autonomous = NO;
    tab.grant = nil;
    tab.driver = nil;
    [self.browser refreshDrivers];
    [self.workspace callAsyncJavaScript:@"dispatchEvent(new CustomEvent('apple-pi-browser-ended',{detail: identifier}))"
        arguments:@{@"identifier":identifier} inFrame:nil inContentWorld:WKContentWorld.pageWorld completionHandler:nil];
}

- (void)authorize:(id)name reply:(Reply)reply {
    ApplePiBrowserTab *tab = self.browser.current;
    NSWindow *window = self.browser.window;
    if (![name isKindOfClass:NSString.class] || ![name length] || [name length] > 256 ||
        !tab || !window || window.attachedSheet || tab.grant || self.browser.hiddenOrHasHiddenAncestor) {
        reply(nil, @"Select a visible tab and an agent first.");
        return;
    }
    NSAlert *alert = [NSAlert new];
    alert.messageText = [NSString stringWithFormat:@"Let %@ use this tab?", name];
    alert.informativeText = @"The agent can read, screenshot and act on signed-in pages, including other sites it visits in this tab. Results may appear in the workspace record. Choose Take back, hide the pane or switch tabs to revoke access. Access expires after 10 minutes.";
    [alert addButtonWithTitle:@"Cancel"];
    [alert addButtonWithTitle:@"Give control"];
    [alert beginSheetModalForWindow:window completionHandler:^(NSModalResponse response) {
        if (response != NSAlertSecondButtonReturn || self.browser.current != tab || self.browser.hiddenOrHasHiddenAncestor) {
            reply(@NO, nil);
            return;
        }
        tab.grant = [@"native-" stringByAppendingString:NSUUID.UUID.UUIDString.lowercaseString];
        tab.driver = name;
        [self.browser refreshDrivers];
        __weak ApplePiBrowserAccess *weakSelf = self;
        self.expiry = [NSTimer scheduledTimerWithTimeInterval:600 repeats:NO block:^(NSTimer *timer) {
            (void)timer;
            [weakSelf revoke:tab];
        }];
        reply(tab.grant, nil);
    }];
}

- (void)open:(id)request reply:(Reply)reply {
    NSDictionary *fields = [request isKindOfClass:NSDictionary.class] ? request : nil;
    NSString *identifier = fields[@"id"], *name = fields[@"name"], *value = fields[@"url"];
    NSURL *url = [value isKindOfClass:NSString.class] ? [NSURL URLWithString:value] : nil;
    if (![identifier isKindOfClass:NSString.class] || ![identifier hasPrefix:@"native-"] || identifier.length != 43 ||
        ![[NSUUID alloc] initWithUUIDString:[identifier substringFromIndex:7]] || [self.browser tabForGrant:identifier] ||
        ![name isKindOfClass:NSString.class] || !name.length || name.length > 256) {
        reply(@{@"error":@"Invalid agent or tab identifier."}, nil);
        return;
    }
    if (![self.browser allowsURL:url] && ![value isEqual:@"about:blank"]) {
        reply(@{@"error":@"Use a web address outside the workspace."}, nil);
        return;
    }
    ApplePiBrowserTab *tab = [self.browser addBackgroundTab];
    tab.grant = identifier;
    tab.driver = name;
    tab.autonomous = YES;
    if (@available(macOS 14.0, *)) tab.configuration.preferences.inactiveSchedulingPolicy = WKInactiveSchedulingPolicyNone;
    [self.browser refreshDrivers];
    [tab loadRequest:[NSURLRequest requestWithURL:url]];
    reply(@YES, nil);
}

- (void)handle:(id)body reply:(Reply)reply {
    if (![body isKindOfClass:NSDictionary.class]) { reply(nil, @"Invalid tab request"); return; }
    if (body[@"open"]) { [self open:body[@"open"] reply:reply]; return; }
    if (body[@"share"]) { [self authorize:body[@"share"] reply:reply]; return; }
    NSString *identifier = body[@"select"] ?: body[@"id"];
    ApplePiBrowserTab *tab = [self.browser tabForGrant:identifier];
    if (!tab || (!tab.autonomous && tab != self.browser.current)) {
        reply(nil, @"Tab access ended");
        return;
    }
    if (body[@"select"]) {
        [self.browser selectTab:tab];
        reply(@YES, nil);
        return;
    }
    if ([body[@"revoke"] isEqual:@YES]) {
        [self revoke:tab];
        reply(@YES, nil);
        return;
    }
    if (!tab.autonomous && (self.browser.hiddenOrHasHiddenAncestor || self.browser.window.attachedSheet)) {
        reply(@{@"error":@"The browser is covered. Wait for the person to return."}, nil);
        return;
    }
    NSDictionary *command = body[@"command"];
    if (![command isKindOfClass:NSDictionary.class]) { reply(nil, @"Invalid tab command"); return; }
    if ([command[@"action"] isEqual:@"close"]) {
        if (!tab.autonomous) { reply(@{@"error":@"Only the person can close this tab."}, nil); return; }
        reply(@{}, nil);
        [self.browser webViewDidClose:tab];
        return;
    }
    [self perform:command tab:tab complete:^(id result, NSString *error) {
        // A switch or revoke can race an async snapshot. Drop the result too.
        if (![identifier isEqual:tab.grant]) reply(nil, @"Tab access ended");
        else reply(result, error);
    }];
}

- (void)perform:(NSDictionary *)command tab:(ApplePiBrowserTab *)tab complete:(Reply)reply {
    NSString *action = command[@"action"];
    if ([action isEqual:@"navigate"]) {
        id value = command[@"url"];
        NSURL *url = [value isKindOfClass:NSString.class] ? [NSURL URLWithString:value] : nil;
        if (![self.browser allowsURL:url]) { reply(@{@"error":@"Use a web address outside the workspace."}, nil); return; }
        [tab loadRequest:[NSURLRequest requestWithURL:url]];
    } else if ([action isEqual:@"back"]) [tab goBack];
    else if ([action isEqual:@"forward"]) [tab goForward];
    else if ([action isEqual:@"reload"]) [tab reload];
    else if ([action isEqual:@"stop"]) [tab stopLoading];
    else if (tab.hidden || (![self.browser allowsURL:tab.URL] && ![tab.URL.absoluteString isEqual:@"about:blank"])) {
        reply(@{@"error":@"Navigate to a web page first."}, nil);
        return;
    } else if ([action isEqual:@"screenshot"]) {
        [self capture:tab complete:reply];
        return;
    } else {
        NSMutableDictionary *args = [command mutableCopy];
        args[@"grant"] = tab.grant;
        // Only bundled code, never an expression supplied by the caller. No
        // user scripts, message handlers or API tokens installed in the site.
        [tab callAsyncJavaScript:self.script arguments:@{@"command":args} inFrame:nil
            inContentWorld:self.world
            completionHandler:^(id result, NSError *error) {
                if (error || ![result isKindOfClass:NSDictionary.class])
                    reply(@{@"error":@"WebKit could not complete this action. Inspect the page again."}, nil);
                else reply(result, nil);
            }];
        return;
    }
    reply(@{}, nil);
}

- (void)capture:(WKWebView *)tab complete:(Reply)reply {
    WKSnapshotConfiguration *config = [WKSnapshotConfiguration new];
    CGFloat scale = tab.window ? tab.window.backingScaleFactor : NSScreen.mainScreen.backingScaleFactor;
    config.snapshotWidth = @(MIN(1920, NSWidth(tab.bounds)) / MAX(1, scale));
    [tab takeSnapshotWithConfiguration:config completionHandler:^(NSImage *image, NSError *error) {
        CGImageRef pixels = [image CGImageForProposedRect:NULL context:nil hints:nil];
        if (!pixels || error) { reply(@{@"error":@"Snapshot unavailable"}, nil); return; }
        NSBitmapImageRep *bitmap = [[NSBitmapImageRep alloc] initWithCGImage:pixels];
        dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
            NSData *png = [bitmap representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
            NSString *data = png.length <= 8 * 1024 * 1024 ? [png base64EncodedStringWithOptions:0] : nil;
            dispatch_async(dispatch_get_main_queue(), ^{
                reply(data ? @{@"data":data} : @{@"error":@"Snapshot too large. Reduce the pane size."}, nil);
            });
        });
    }];
}
@end
