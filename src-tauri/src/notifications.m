#import "quick-panel.h"
#import "browser-pane.h"
#import <UserNotifications/UserNotifications.h>

// The controller retains the handler. No general Tauri IPC or URL-opening capability.
API_AVAILABLE(macos(11.0))
@interface ApplePiNotifications : NSObject <WKScriptMessageHandlerWithReply, UNUserNotificationCenterDelegate>
@property(nonatomic, weak) WKWebView *view;
@property(nonatomic) uint16_t port;
@property(nonatomic, strong) ApplePiQuickPanel *panel;
@end

typedef void (^Reply)(id, NSString *);

// Notification Center calls back on a private queue; WebKit replies belong on main.
static void finish(Reply reply, NSString *result, NSError *error) {
    dispatch_async(dispatch_get_main_queue(), ^{
        reply(result, error ? @"Notifications unavailable" : nil);
    });
}

@implementation ApplePiNotifications
- (void)userContentController:(WKUserContentController *)controller
      didReceiveScriptMessage:(WKScriptMessage *)message replyHandler:(Reply)reply {
    WKSecurityOrigin *origin = message.frameInfo.securityOrigin;
    if (message.webView != self.view || !message.frameInfo.mainFrame ||
        ![origin.protocol isEqual:@"http"] || ![origin.host isEqual:@"127.0.0.1"] ||
        origin.port != self.port || ![message.body isKindOfClass:NSString.class]) {
        reply(nil, @"Invalid desktop source");
        return;
    }
    if ([message.name isEqual:@"applePiTheme"]) {
        // Override just the workspace, including its title bar and sidebar material.
        // In System mode AppKit must drive WebKit's prefers-color-scheme, not vice versa.
        NSAppearance *appearance = nil;
        if ([message.body isEqual:@"dark"]) appearance = [NSAppearance appearanceNamed:NSAppearanceNameDarkAqua];
        else if ([message.body isEqual:@"light"]) appearance = [NSAppearance appearanceNamed:NSAppearanceNameAqua];
        else if (![message.body isEqual:@"system"]) {
            reply(nil, @"Invalid appearance");
            return;
        }
        self.view.window.appearance = appearance;
        reply(nil, nil);
        return;
    }
    if ([message.name isEqual:@"applePiQuickPanel"]) {
        NSString *status = [self.panel command:message.body];
        reply(status, status ? nil : @"Invalid shortcut command");
        return;
    }
    UNUserNotificationCenter *center = UNUserNotificationCenter.currentNotificationCenter;
    NSString *command = message.body;
    if ([command isEqual:@"status"]) {
        [center getNotificationSettingsWithCompletionHandler:^(UNNotificationSettings *settings) {
            UNAuthorizationStatus status = settings.authorizationStatus;
            finish(reply, status == UNAuthorizationStatusNotDetermined ? @"default" :
                          status == UNAuthorizationStatusDenied ? @"denied" : @"granted", nil);
        }];
    } else if ([command isEqual:@"request"]) {
        [center requestAuthorizationWithOptions:UNAuthorizationOptionAlert completionHandler:^(BOOL granted, NSError *error) {
            finish(reply, granted ? @"granted" : @"denied", error);
        }];
    } else if (command.length == 36 && [[NSUUID alloc] initWithUUIDString:command]) {
        // Never display arbitrary workspace text on the lock screen. Only an opaque
        // per-notification ID crosses this boundary, not a question, path or agent name.
        UNMutableNotificationContent *content = [UNMutableNotificationContent new];
        content.title = @"Apple Pi";
        content.body = @"A new item needs your attention.";
        UNNotificationRequest *request = [UNNotificationRequest requestWithIdentifier:command content:content trigger:nil];
        [center addNotificationRequest:request withCompletionHandler:^(NSError *error) {
            finish(reply, nil, error);
        }];
    } else {
        reply(nil, @"Invalid notification command");
    }
}

- (void)userNotificationCenter:(UNUserNotificationCenter *)center
       willPresentNotification:(UNNotification *)notification
         withCompletionHandler:(void (^)(UNNotificationPresentationOptions))completion {
    completion(UNNotificationPresentationOptionBanner | UNNotificationPresentationOptionList);
}

- (void)userNotificationCenter:(UNUserNotificationCenter *)center
 didReceiveNotificationResponse:(UNNotificationResponse *)response
          withCompletionHandler:(void (^)(void))completion {
    dispatch_async(dispatch_get_main_queue(), ^{
        WKWebView *view = self.view;
        if (view && [response.actionIdentifier isEqual:UNNotificationDefaultActionIdentifier]) {
            [view.window deminiaturize:nil];
            [view.window makeKeyAndOrderFront:nil];
            if (@available(macOS 14.0, *)) [NSApp activate];
            else [NSApp activateIgnoringOtherApps:YES];
            [view callAsyncJavaScript:@"dispatchEvent(new CustomEvent('apple-pi-notification', {detail: token}))"
                           arguments:@{@"token": response.notification.request.identifier}
                             inFrame:nil inContentWorld:WKContentWorld.pageWorld completionHandler:nil];
        }
        completion();
    });
}
@end

void apple_pi_notifications(void *webview, uint16_t port, const char *actions) {
    // UNUserNotificationCenter raises an exception for unbundled development binaries.
    if (@available(macOS 11.0, *)) {
        WKWebView *view = (__bridge WKWebView *)webview;
        installBrowserPane(view, port, [NSString stringWithUTF8String:actions]);
        ApplePiNotifications *handler = [ApplePiNotifications new];
        handler.view = view;
        handler.port = port;
        [view.configuration.userContentController addScriptMessageHandlerWithReply:handler
            contentWorld:WKContentWorld.pageWorld name:@"applePiTheme"];
        if (![NSBundle.mainBundle.bundleIdentifier isEqual:@"com.apple-pi.desktop"]) return;
        handler.panel = [[ApplePiQuickPanel alloc] initWithView:view];
        [view.configuration.userContentController addScriptMessageHandlerWithReply:handler
            contentWorld:WKContentWorld.pageWorld name:@"applePiQuickPanel"];
        [view.configuration.userContentController addScriptMessageHandlerWithReply:handler
            contentWorld:WKContentWorld.pageWorld name:@"applePiNotifications"];
        UNUserNotificationCenter.currentNotificationCenter.delegate = handler;
    }
}
