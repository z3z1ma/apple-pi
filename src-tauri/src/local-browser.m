#import "local-browser.h"
#import <WebKit/WebKit.h>

@interface ApplePiBrowserTab ()
@property(nonatomic, copy) NSString *failure;
@property(nonatomic, copy) NSURL *failedURL;
@end
@implementation ApplePiBrowserTab
@end

@interface ApplePiLocalBrowser () <WKNavigationDelegate, WKUIDelegate, NSTextFieldDelegate>
@property(nonatomic) uint16_t workspacePort;
@property(nonatomic, strong) WKWebsiteDataStore *profile;
@property(nonatomic, strong) NSMutableArray<ApplePiBrowserTab *> *tabs;
@property(nonatomic, strong) ApplePiBrowserTab *current;
@property(nonatomic, strong) NSPopUpButton *picker;
@property(nonatomic, strong) NSButton *add, *close, *back, *forward, *reload, *external;
@property(nonatomic, strong) NSTextField *address, *notice, *profileLabel;
@end

static void *tabObservation = &tabObservation;
static NSArray<NSString *> *tabKeys(void) {
    return @[@"URL", @"title", @"loading", @"canGoBack", @"canGoForward"];
}

// Keep WebKit's own desktop UA prefix. Some sites choose their Safari code
// path only with the Version and Safari tokens. The latter, like AppleWebKit,
// is frozen at 605.1.15 on Mac; the former is the installed release, not the
// OS version (Safari updates independently). Don't guess on other engines.
static NSString *safariCompatibilitySuffix(void) {
    NSBundle *webKit = [NSBundle bundleForClass:WKWebView.class];
    NSString *build = webKit.infoDictionary[@"CFBundleVersion"];
    NSBundle *safari = [NSBundle bundleWithPath:@"/Applications/Safari.app"];
    if (!safari) {
        NSURL *url = [NSWorkspace.sharedWorkspace URLForApplicationWithBundleIdentifier:@"com.apple.Safari"];
        if (url) safari = [NSBundle bundleWithURL:url];
    }
    if (![safari.bundleIdentifier isEqual:@"com.apple.Safari"] ||
        ![build isEqual:safari.infoDictionary[@"CFBundleVersion"]]) return nil;
    NSString *version = safari.infoDictionary[@"CFBundleShortVersionString"];
    if (![version isKindOfClass:NSString.class] ||
        [version rangeOfString:@"^[0-9]{1,3}[.][0-9]{1,3}([.][0-9]{1,3})?$" options:NSRegularExpressionSearch].location != 0)
        return nil;
    return [NSString stringWithFormat:@"Version/%@ Safari/605.1.15", version];
}

@implementation ApplePiLocalBrowser
- (NSButton *)button:(NSString *)symbol hint:(NSString *)hint action:(SEL)action {
    NSImage *image = [NSImage imageWithSystemSymbolName:symbol accessibilityDescription:hint];
    NSButton *button = [NSButton buttonWithImage:image target:self action:action];
    button.bordered = NO;
    button.toolTip = hint;
    [self addSubview:button];
    return button;
}

- (instancetype)initWithFrame:(NSRect)frame workspacePort:(uint16_t)port {
    if ((self = [super initWithFrame:frame])) {
        self.clipsToBounds = YES;
        _workspacePort = port;
        // Never inherit the default store used for human-only browsing in older builds.
        if (@available(macOS 14.0, *)) {
            NSUUID *identifier = [[NSUUID alloc] initWithUUIDString:@"57D24AEB-0C5E-40DA-B7CE-367521DDB28E"];
            _profile = [WKWebsiteDataStore dataStoreForIdentifier:identifier];
        } else _profile = WKWebsiteDataStore.nonPersistentDataStore;
        _tabs = [NSMutableArray array];
        _picker = [[NSPopUpButton alloc] initWithFrame:NSZeroRect pullsDown:NO];
        _picker.target = self;
        _picker.action = @selector(pickTab:);
        _picker.bordered = NO;
        _picker.cell.lineBreakMode = NSLineBreakByTruncatingTail;
        _picker.toolTip = @"Local tabs";
        [self addSubview:_picker];
        _handoff = [[NSPopUpButton alloc] initWithFrame:NSZeroRect pullsDown:YES];
        _handoff.bezelStyle = NSBezelStyleRounded;
        _handoff.toolTip = @"Give an agent control of this tab";
        [self addSubview:_handoff];
        [self setAgents:@[]];
        _takeBack = [NSButton buttonWithTitle:@"Take back" target:nil action:nil];
        _takeBack.hidden = YES;
        _takeBack.cell.lineBreakMode = NSLineBreakByTruncatingTail;
        _takeBack.contentTintColor = NSColor.systemRedColor;
        [self addSubview:_takeBack];
        _hidePane = [self button:@"chevron.down" hint:@"Hide browser" action:NULL];
        _add = [self button:@"plus" hint:@"New tab (⌘T)" action:@selector(newTab:)];
        _close = [self button:@"xmark" hint:@"Close tab (⌘W)" action:@selector(closeTab:)];
        _back = [self button:@"chevron.left" hint:@"Back (⌘[)" action:@selector(back:)];
        _forward = [self button:@"chevron.right" hint:@"Forward (⌘])" action:@selector(forward:)];
        _reload = [self button:@"arrow.clockwise" hint:@"Reload (⌘R)" action:@selector(reload:)];
        _external = [self button:@"arrow.up.forward.square" hint:@"Open in default browser" action:@selector(openExternal:)];
        _address = [NSTextField textFieldWithString:@""];
        _address.bezelStyle = NSTextFieldRoundedBezel;
        _address.usesSingleLineMode = YES;
        _address.cell.scrollable = YES;
        _address.placeholderString = @"Search DuckDuckGo or enter address";
        _profileLabel = [NSTextField labelWithString:@"Agents share this browser’s sign-ins"];
        _profileLabel.alignment = NSTextAlignmentCenter;
        _profileLabel.font = [NSFont systemFontOfSize:NSFont.smallSystemFontSize];
        _profileLabel.textColor = NSColor.secondaryLabelColor;
        _profileLabel.toolTip = _address.toolTip = _profile.isPersistent ?
            @"Agents can open their own tabs with these sign-ins, even in other Apple Pi workspaces on this Mac." :
            @"Agents can open their own tabs with these sign-ins. This temporary profile is cleared when the browser closes.";
        [self addSubview:_profileLabel];
        _address.target = self;
        _address.delegate = self;
        _address.action = @selector(go:);
        // A click or an agent focusing the page ends editing too. Only Return navigates.
        _address.cell.sendsActionOnEndEditing = NO;
        [self addSubview:_address];
        _notice = [NSTextField wrappingLabelWithString:@""];
        _notice.alignment = NSTextAlignmentCenter;
        _notice.textColor = NSColor.secondaryLabelColor;
        [self addSubview:_notice];
    }
    return self;
}

- (void)show {
    self.hidden = NO;
    if (!_tabs.count) [self newTab:nil];
    else if (!_current) [self selectTab:_tabs.firstObject];
}

- (ApplePiBrowserTab *)tabForGrant:(NSString *)identifier {
    for (ApplePiBrowserTab *tab in _tabs)
        if ([tab.grant isEqual:identifier]) return tab;
    return nil;
}

- (BOOL)isFlipped { return YES; }
- (void)drawRect:(NSRect)rect {
    [NSColor.windowBackgroundColor setFill];
    NSRectFill(rect);
}

- (void)setAgents:(NSArray *)agents {
    [_handoff removeAllItems];
    [_handoff addItemWithTitle:@"Give control…"];
    for (id agent in agents) {
        if (![agent isKindOfClass:NSDictionary.class] || ![agent[@"id"] isKindOfClass:NSString.class] ||
            ![agent[@"name"] isKindOfClass:NSString.class]) continue;
        NSMenuItem *item = [_handoff.menu addItemWithTitle:agent[@"name"] action:nil keyEquivalent:@""];
        item.representedObject = agent[@"id"];
        item.target = _handoff.target;
        item.action = _handoff.action;
    }
    _handoff.enabled = _handoff.numberOfItems > 1;
    _handoff.toolTip = _handoff.enabled ? @"Give an agent control of this tab" : @"Start an agent to give it control";
}

- (void)layout {
    [super layout];
    CGFloat width = NSWidth(self.bounds), height = NSHeight(self.bounds);
    // The tab, handoff and navigation controls all belong to this native
    // view. No DOM controls can end up behind the WebKit surface.
    BOOL compact = width < 350;
    CGFloat controls = MIN(174, MAX(124, floor(width * .26)));
    CGFloat pickerWidth = MAX(0, width - 104 - (compact ? 0 : controls));
    _picker.frame = NSMakeRect(8, 5, pickerWidth, 26);
    _add.frame = NSMakeRect(pickerWidth + 8, 5, 28, 26);
    _close.frame = NSMakeRect(pickerWidth + 36, 5, 28, 26);
    _hidePane.frame = NSMakeRect(width - 34, 5, 28, 26);
    _handoff.frame = _takeBack.frame = compact ? NSMakeRect(6, 35, MAX(0, width - 12), 26) :
        NSMakeRect(width - 36 - controls, 5, controls, 26);
    CGFloat x = 6, y = compact ? 66 : 36;
    _back.frame = NSMakeRect(x, y, 28, 26);
    _forward.frame = NSMakeRect(x + 28, y, 28, 26);
    _reload.frame = NSMakeRect(x + 56, y, 28, 26);
    _address.frame = NSMakeRect(x + 88, y + 1, MAX(0, width - x - 128), 24);
    _external.frame = NSMakeRect(width - 34, y, 28, 26);
    _profileLabel.frame = NSMakeRect(6, y + 28, MAX(0, width - 12), 16);
    CGFloat top = y + 47;
    _current.frame = NSMakeRect(0, top, width, MAX(0, height - top));
    _notice.frame = NSMakeRect(16, MAX(top, (height + top) / 2 - 32), MAX(0, width - 32), 90);
}

// The popup configuration comes only from a local tab. A new user tab never
// borrows the workspace's content controller, scripts, handlers or data store.
- (ApplePiBrowserTab *)addTab:(WKWebViewConfiguration *)configuration {
    // Detached tabs need a real viewport for layout, hit testing and snapshots
    // before the first show. Once watched they keep their last pane dimensions.
    ApplePiBrowserTab *tab = [[ApplePiBrowserTab alloc] initWithFrame:NSMakeRect(0, 0, 1280, 800)
                                                      configuration:configuration];
    tab.navigationDelegate = self;
    tab.UIDelegate = self;
    tab.allowsBackForwardNavigationGestures = YES;
    tab.allowsMagnification = YES;
    [_tabs addObject:tab];
    [_picker.menu addItemWithTitle:@"New tab" action:nil keyEquivalent:@""];
    for (NSString *key in tabKeys())
        [tab addObserver:self forKeyPath:key options:0 context:tabObservation];
    return tab;
}

- (ApplePiBrowserTab *)addBackgroundTab {
    WKWebViewConfiguration *config = [WKWebViewConfiguration new];
    config.websiteDataStore = _profile;
    config.applicationNameForUserAgent = safariCompatibilitySuffix();
    config.defaultWebpagePreferences.preferredContentMode = WKContentModeDesktop;
    // Allow silent inline video, but require a gesture for audible playback.
    config.mediaTypesRequiringUserActionForPlayback = WKAudiovisualMediaTypeAudio;
    config.preferences.javaScriptCanOpenWindowsAutomatically = NO;
    return [self addTab:config];
}

- (void)newTab:(id)sender {
    [self selectTab:[self addBackgroundTab]];
    [self focusAddress];
}

- (void)selectTab:(ApplePiBrowserTab *)tab {
    if (_current == tab) return;
    if (_current.grant && !_current.autonomous) [self.accessDelegate revoke:_current];
    [_address abortEditing];
    [_current removeFromSuperview];
    self.current = tab;
    [self addSubview:tab];
    [_picker selectItemAtIndex:[_tabs indexOfObject:tab]];
    if (!self.hiddenOrHasHiddenAncestor) [self.window makeFirstResponder:tab];
    [self refreshDrivers];
    [self refresh];
    self.needsLayout = YES;
}

- (void)pickTab:(id)sender { [self selectTab:_tabs[_picker.indexOfSelectedItem]]; }
- (void)closeTab:(id)sender { [self webViewDidClose:_current]; }
- (void)webViewDidClose:(WKWebView *)view {
    NSUInteger index = [_tabs indexOfObject:(ApplePiBrowserTab *)view];
    if (index == NSNotFound) return;
    [self.accessDelegate revoke:_tabs[index]];
    view.navigationDelegate = nil;
    view.UIDelegate = nil;
    for (NSString *key in tabKeys())
        [view removeObserver:self forKeyPath:key context:tabObservation];
    [view stopLoading];
    [_tabs removeObjectAtIndex:index];
    [_picker removeItemAtIndex:index];
    if (!_tabs.count && _current) [self newTab:nil];
    else if (view == _current) [self selectTab:_tabs[MIN(index, _tabs.count - 1)]];
}

- (void)observeValueForKeyPath:(NSString *)key ofObject:(id)object change:(NSDictionary *)change context:(void *)context {
    if (context != tabObservation) {
        [super observeValueForKeyPath:key ofObject:object change:change context:context];
        return;
    }
    ApplePiBrowserTab *tab = object;
    if ([key isEqual:@"title"] || [key isEqual:@"URL"]) {
        [self refreshTitles];
        if (tab.autonomous) [self.accessDelegate metadataChanged:tab];
    }
    if (tab == _current) [self refresh];
}

- (void)refreshTitles {
    NSUInteger driving = 0;
    for (ApplePiBrowserTab *tab in _tabs) if (tab.driver) driving++;
    NSInteger index = 0;
    for (ApplePiBrowserTab *tab in _tabs) {
        NSString *title = tab.title.length ? tab.title : tab.URL.host ?: @"New tab";
        if (tab.driver) title = [NSString stringWithFormat:@"%@ driving · %@", tab.driver, title];
        else if (tab == _current && driving)
            title = [NSString stringWithFormat:@"%lu agent tab%@ · %@", (unsigned long)driving, driving == 1 ? @"" : @"s", title];
        [_picker itemAtIndex:index++].title = title;
    }
}

- (void)refreshDrivers {
    [self refreshTitles];
    _handoff.hidden = _current.driver != nil;
    _takeBack.hidden = !_handoff.hidden;
    if (_current.driver) {
        _takeBack.title = [@"Take back · " stringByAppendingString:_current.driver];
        _takeBack.toolTip = [NSString stringWithFormat:@"%@ has access. Take back control now.", _current.driver];
    }
}

- (void)refresh {
    NSURL *url = _current.failedURL ?: _current.URL;
    if (!_address.currentEditor || self.window.firstResponder != _address.currentEditor)
        _address.stringValue = url.absoluteString ?: @"";
    _external.enabled = [self allowsURL:url];
    _back.enabled = _current.canGoBack || (_current.failure && _current.URL);
    _forward.enabled = _current.canGoForward;
    _reload.enabled = url || _current.loading;
    _reload.toolTip = _current.loading ? @"Stop" : @"Reload (⌘R)";
    _reload.image = [NSImage imageWithSystemSymbolName:_current.loading ? @"xmark" : @"arrow.clockwise"
                             accessibilityDescription:_reload.toolTip];
    _current.hidden = _current.failure || (!url && !_current.loading);
    _notice.hidden = !_current.hidden;
    _notice.stringValue = _current.failure ?: @"Search or enter an address above.\nOnly sign in to accounts you want agents to use.";
}

- (void)focusAddress {
    if (!self.window || self.hiddenOrHasHiddenAncestor) return;
    [self layoutSubtreeIfNeeded];
    [_address selectText:nil];
}
- (void)controlTextDidEndEditing:(NSNotification *)note {
    if ([note.userInfo[@"NSTextMovement"] integerValue] != NSReturnTextMovement)
        _address.stringValue = (_current.failedURL ?: _current.URL).absoluteString ?: @"";
}

// Reserve the ephemeral workspace port regardless of hostname (including
// aliases and noncanonical IP literals). This is a navigation policy, not a
// filter on subresource traffic; the host must still authenticate requests.
- (BOOL)allowsURL:(NSURL *)url {
    NSString *scheme = url.scheme.lowercaseString;
    if (![scheme isEqual:@"https"] && ![scheme isEqual:@"http"]) return NO;
    NSInteger port = url.port ? url.port.integerValue : ([scheme isEqual:@"https"] ? 443 : 80);
    return url.host.length && !url.user && !url.password && port > 0 &&
        port <= UINT16_MAX && port != _workspacePort;
}

- (NSURL *)destination:(NSString *)input {
    NSCharacterSet *spaces = NSCharacterSet.whitespaceAndNewlineCharacterSet;
    NSString *text = [input stringByTrimmingCharactersInSet:spaces];
    if (!text.length || [text hasPrefix:@"/"] || [text hasPrefix:@"~/"] || [text hasPrefix:@"./"] ||
        [text hasPrefix:@"../"] || [text containsString:@"\\"]) return nil;
    // Recognize explicit schemes before making a search, even when NSURL
    // rejects malformed input. A bare hostname:port is the one ambiguity.
    BOOL hasScheme = [text rangeOfString:@"^[A-Za-z][A-Za-z0-9+.-]*:" options:NSRegularExpressionSearch].location == 0;
    BOOL hostPort = [text rangeOfString:@"^(localhost|[^/: ]+[.][^/: ]+):[0-9]+([/?#]|$)"
                                options:NSRegularExpressionSearch | NSCaseInsensitiveSearch].location == 0;
    if ((hasScheme && !hostPort) || [text containsString:@"://"]) {
        NSURL *url = [NSURL URLWithString:text];
        return [self allowsURL:url] ? url : nil;
    }
    NSString *host = [text componentsSeparatedByCharactersInSet:[NSCharacterSet characterSetWithCharactersInString:@"/?#"]].firstObject;
    BOOL local = [host rangeOfString:@"^(localhost|127[.]0[.]0[.]1|\\[::1\\])(:|$)"
                             options:NSRegularExpressionSearch | NSCaseInsensitiveSearch].location == 0;
    if (local || hostPort || ([host containsString:@"."] && [host rangeOfCharacterFromSet:spaces].location == NSNotFound)) {
        NSURL *url = [NSURL URLWithString:[(local ? @"http://" : @"https://") stringByAppendingString:text]];
        return [self allowsURL:url] ? url : nil;
    }
    // Never send a short intranet path or query string to a search engine.
    if ([text rangeOfString:@"^\\S*[/?#@:]" options:NSRegularExpressionSearch].location == 0) return nil;
    NSURLComponents *search = [NSURLComponents componentsWithString:@"https://duckduckgo.com/"];
    search.queryItems = @[[NSURLQueryItem queryItemWithName:@"q" value:text]];
    search.percentEncodedQuery = [search.percentEncodedQuery stringByReplacingOccurrencesOfString:@"+" withString:@"%2B"];
    return [self allowsURL:search.URL] ? search.URL : nil;
}

- (void)go:(id)sender {
    NSString *input = _address.stringValue;
    NSURL *url = [self destination:input];
    if (!url) {
        if (!_current.URL && !_current.loading)
            [self showFailure:@"Enter a search or a web address outside the Apple Pi workspace." url:nil tab:_current];
        _address.stringValue = input;
        NSBeep();
        [self focusAddress];
        return;
    }
    _current.hidden = NO;
    [self.window makeFirstResponder:_current];
    [_current loadRequest:[NSURLRequest requestWithURL:url]];
}

- (void)back:(id)sender {
    if (_current.failure && _current.URL) {
        _current.failure = nil;
        _current.failedURL = nil;
        [self refresh];
    } else [_current goBack];
}
- (void)forward:(id)sender { [_current goForward]; }
- (void)reload:(id)sender {
    if (_current.loading) [_current stopLoading];
    else if (_current.failedURL) [_current loadRequest:[NSURLRequest requestWithURL:_current.failedURL]];
    else [_current reload];
}
- (void)openExternal:(id)sender {
    NSURL *url = _current.failedURL ?: _current.URL;
    if ([self allowsURL:url]) [NSWorkspace.sharedWorkspace openURL:url];
}

- (BOOL)performKeyEquivalent:(NSEvent *)event {
    NSResponder *focus = self.window.firstResponder;
    if (!self.hiddenOrHasHiddenAncestor && event.window == self.window &&
        (([focus isKindOfClass:NSView.class] && [(NSView *)focus isDescendantOf:self]) ||
         (focus && focus == _address.currentEditor)) &&
        (event.modifierFlags & NSEventModifierFlagDeviceIndependentFlagsMask) == NSEventModifierFlagCommand) {
        NSString *key = event.charactersIgnoringModifiers.lowercaseString;
        if ([key isEqual:@"l"]) [self focusAddress];
        else if ([key isEqual:@"t"]) [self newTab:nil];
        else if ([key isEqual:@"w"]) [self closeTab:nil];
        else if ([key isEqual:@"r"]) [self reload:nil];
        else if ([key isEqual:@"["]) [self back:nil];
        else if ([key isEqual:@"]"]) [self forward:nil];
        else return [super performKeyEquivalent:event];
        return YES;
    }
    return [super performKeyEquivalent:event];
}

- (BOOL)allowsNavigation:(NSURL *)url {
    // Empty documents are needed for popup initialization and inline frames.
    return [self allowsURL:url] || [url.absoluteString isEqual:@"about:blank"] ||
        [url.absoluteString isEqual:@"about:srcdoc"];
}

- (void)webView:(WKWebView *)view decidePolicyForNavigationAction:(WKNavigationAction *)action
    decisionHandler:(void (^)(WKNavigationActionPolicy))decide {
    decide([self allowsNavigation:action.request.URL] ? WKNavigationActionPolicyAllow : WKNavigationActionPolicyCancel);
}

- (void)webView:(WKWebView *)view decidePolicyForNavigationResponse:(WKNavigationResponse *)response
    decisionHandler:(void (^)(WKNavigationResponsePolicy))decide {
    NSURL *url = response.response.URL;
    if (![self allowsNavigation:url] || !response.canShowMIMEType) {
        if (response.isForMainFrame && [self allowsURL:url])
            [self showFailure:@"WebKit can’t display this file. Open it in your default browser instead." url:url tab:(ApplePiBrowserTab *)view];
        decide(WKNavigationResponsePolicyCancel);
    } else decide(WKNavigationResponsePolicyAllow);
}

- (WKWebView *)webView:(WKWebView *)view createWebViewWithConfiguration:(WKWebViewConfiguration *)configuration
    forNavigationAction:(WKNavigationAction *)action windowFeatures:(WKWindowFeatures *)features {
    if (view != _current || self.hiddenOrHasHiddenAncestor || ![self allowsNavigation:action.request.URL]) return nil;
    ApplePiBrowserTab *tab = [self addTab:configuration];
    [self selectTab:tab];
    return tab;
}

- (void)webView:(WKWebView *)view didStartProvisionalNavigation:(WKNavigation *)navigation {
    ApplePiBrowserTab *tab = (ApplePiBrowserTab *)view;
    tab.hidden = NO;
    tab.failure = nil;
    tab.failedURL = nil;
    if (tab == _current) [self refresh];
}

- (void)showFailure:(NSString *)message url:(NSURL *)url tab:(ApplePiBrowserTab *)tab {
    tab.hidden = YES;
    tab.failure = message;
    tab.failedURL = [self allowsURL:url] ? url : nil;
    if (tab == _current) [self refresh];
}

- (void)webView:(WKWebView *)view didFailNavigation:(WKNavigation *)navigation withError:(NSError *)error {
    if (([error.domain isEqual:NSURLErrorDomain] && error.code == NSURLErrorCancelled) ||
        ([error.domain isEqual:@"WebKitErrorDomain"] && error.code == 102) /* cancelled by navigation policy */) return;
    [self showFailure:error.localizedDescription url:error.userInfo[NSURLErrorFailingURLErrorKey] ?: view.URL
                  tab:(ApplePiBrowserTab *)view];
}

- (void)webView:(WKWebView *)view didFailProvisionalNavigation:(WKNavigation *)navigation withError:(NSError *)error {
    [self webView:view didFailNavigation:navigation withError:error];
}

- (void)webViewWebContentProcessDidTerminate:(WKWebView *)view {
    [self showFailure:@"The page stopped responding. Reload to try again." url:view.URL tab:(ApplePiBrowserTab *)view];
}

// The desktop shell has no camera or microphone usage declarations. Sites
// needing capture can be opened explicitly in the system browser.
- (void)webView:(WKWebView *)view requestMediaCapturePermissionForOrigin:(WKSecurityOrigin *)origin
    initiatedByFrame:(WKFrameInfo *)frame type:(WKMediaCaptureType)type
    decisionHandler:(void (^)(WKPermissionDecision))decide API_AVAILABLE(macos(12.0)) {
    decide(WKPermissionDecisionDeny);
}

- (BOOL)canPresentFor:(WKWebView *)view {
    return view == _current && !view.hiddenOrHasHiddenAncestor && self.window.isKeyWindow && !self.window.attachedSheet;
}

- (void)webView:(WKWebView *)view runOpenPanelWithParameters:(WKOpenPanelParameters *)parameters
    initiatedByFrame:(WKFrameInfo *)frame completionHandler:(void (^)(NSArray<NSURL *> *))complete {
    if (![self canPresentFor:view]) { complete(nil); return; }
    NSOpenPanel *panel = NSOpenPanel.openPanel;
    panel.message = [NSString stringWithFormat:@"Choose files to upload to %@", frame.securityOrigin.host];
    panel.allowsMultipleSelection = parameters.allowsMultipleSelection;
    panel.canChooseDirectories = parameters.allowsDirectories;
    panel.canChooseFiles = !parameters.allowsDirectories;
    [panel beginSheetModalForWindow:self.window completionHandler:^(NSModalResponse result) {
        complete(result == NSModalResponseOK ? panel.URLs : nil);
    }];
}

- (NSAlert *)dialog:(NSString *)message frame:(WKFrameInfo *)frame {
    NSAlert *alert = [NSAlert new];
    alert.messageText = [NSString stringWithFormat:@"Website: %@", frame.securityOrigin.host];
    alert.informativeText = message;
    [alert addButtonWithTitle:@"OK"];
    return alert;
}

- (void)webView:(WKWebView *)view runJavaScriptAlertPanelWithMessage:(NSString *)message
    initiatedByFrame:(WKFrameInfo *)frame completionHandler:(void (^)(void))complete {
    if (![self canPresentFor:view]) { complete(); return; }
    [[self dialog:message frame:frame] beginSheetModalForWindow:self.window completionHandler:^(NSModalResponse result) {
        (void)result;
        complete();
    }];
}

- (void)webView:(WKWebView *)view runJavaScriptConfirmPanelWithMessage:(NSString *)message
    initiatedByFrame:(WKFrameInfo *)frame completionHandler:(void (^)(BOOL))complete {
    if (![self canPresentFor:view]) { complete(NO); return; }
    NSAlert *alert = [self dialog:message frame:frame];
    [alert addButtonWithTitle:@"Cancel"];
    [alert beginSheetModalForWindow:self.window completionHandler:^(NSModalResponse result) {
        complete(result == NSAlertFirstButtonReturn);
    }];
}

- (void)webView:(WKWebView *)view runJavaScriptTextInputPanelWithPrompt:(NSString *)prompt defaultText:(NSString *)text
    initiatedByFrame:(WKFrameInfo *)frame completionHandler:(void (^)(NSString *))complete {
    if (![self canPresentFor:view]) { complete(nil); return; }
    NSAlert *alert = [self dialog:prompt frame:frame];
    [alert addButtonWithTitle:@"Cancel"];
    NSTextField *input = [[NSTextField alloc] initWithFrame:NSMakeRect(0, 0, 260, 24)];
    input.stringValue = text ?: @"";
    alert.accessoryView = input;
    alert.window.initialFirstResponder = input;
    [alert beginSheetModalForWindow:self.window completionHandler:^(NSModalResponse result) {
        complete(result == NSAlertFirstButtonReturn ? input.stringValue : nil);
    }];
}
@end
