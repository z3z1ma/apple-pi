#import "quick-panel.h"
#import <Carbon/Carbon.h>

// One reserved chord, not a keyboard monitor. No event data or application
// identity crosses into the page. Only the verified main frame can opt in.
static NSString *const preference = @"NeedsYouShortcut";
static const EventHotKeyID shortcut = { 'APiN', 1 };

@interface ApplePiQuickPanel ()
@property(nonatomic, weak) WKWebView *view;
@property(nonatomic) EventHandlerRef handler;
@property(nonatomic) EventHotKeyRef key;
@property(nonatomic) BOOL down;
@property(nonatomic) BOOL opening;
@property(nonatomic, strong) NSRunningApplication *previous;
@property(nonatomic) NSRect frame;
@property(nonatomic) BOOL minimized;
@property(nonatomic) BOOL hidden;
- (void)show;
@end

API_AVAILABLE(macos(11.0))
static OSStatus hotKey(EventHandlerCallRef next, EventRef event, void *context) {
    (void)next;
    EventHotKeyID identifier;
    if (GetEventParameter(event, kEventParamDirectObject, typeEventHotKeyID, NULL,
                          sizeof(identifier), NULL, &identifier) != noErr ||
        identifier.signature != shortcut.signature || identifier.id != shortcut.id)
        return eventNotHandledErr;
    ApplePiQuickPanel *panel = (__bridge ApplePiQuickPanel *)context;
    BOOL pressed = GetEventKind(event) == kEventHotKeyPressed;
    BOOL trigger = pressed && !panel.down;
    panel.down = pressed;
    if (trigger && panel.key) [panel show];
    return noErr;
}

@implementation ApplePiQuickPanel
- (instancetype)initWithView:(WKWebView *)view {
    if ((self = [super init])) {
        self.view = view;
        [NSNotificationCenter.defaultCenter addObserver:self selector:@selector(resigned:)
            name:NSApplicationDidResignActiveNotification object:NSApp];
    }
    return self;
}

- (void)dealloc {
    if (_key) UnregisterEventHotKey(_key);
    if (_handler) RemoveEventHandler(_handler);
}

- (BOOL)registerShortcut {
    if (_key) return YES;
    if (!_handler) {
        const EventTypeSpec events[] = {
            { kEventClassKeyboard, kEventHotKeyPressed }, { kEventClassKeyboard, kEventHotKeyReleased }
        };
        if (InstallApplicationEventHandler(hotKey, 2, events, (__bridge void *)self, &_handler) != noErr)
            return NO;
    }
    EventHotKeyRef key = NULL;
    if (RegisterEventHotKey(kVK_ANSI_J, controlKey | cmdKey, shortcut,
                            GetApplicationEventTarget(), 0, &key) != noErr) return NO;
    _key = key;
    return YES;
}

- (NSString *)command:(NSString *)command {
    NSUserDefaults *defaults = NSUserDefaults.standardUserDefaults;
    BOOL saved = [defaults boolForKey:preference];
    if ([command isEqual:@"enable"]) {
        if (![self registerShortcut]) return saved ? @"blocked" : @"conflict";
        [defaults setBool:YES forKey:preference];
    } else if ([command isEqual:@"disable"]) {
        if (_key && UnregisterEventHotKey(_key) != noErr) return @"enabled";
        _key = NULL;
        self.down = NO;
        [defaults setBool:NO forKey:preference];
    } else if ([command isEqual:@"status"]) {
        if (saved && ![self registerShortcut]) return @"blocked";
    } else if ([command isEqual:@"stay"] || [command isEqual:@"return"]) {
        [self finish:[command isEqual:@"return"]];
    } else return nil;
    return _key ? @"enabled" : @"disabled";
}

- (void)show {
    WKWebView *view = self.view;
    NSWindow *window = view.window;
    if (!window || self.opening || self.previous || window.attachedSheet || NSApp.modalWindow) return;
    self.opening = YES;
    NSRunningApplication *origin = NSWorkspace.sharedWorkspace.frontmostApplication;
    // Let the existing sheet take focus first. If another dialog owns the
    // workspace, or routing took us to a peer, show the normal window instead.
    [view callAsyncJavaScript:@"return !dispatchEvent(new Event('apple-pi-quick-panel', {cancelable:true}))"
        arguments:@{} inFrame:nil inContentWorld:WKContentWorld.pageWorld
        completionHandler:^(id result, NSError *error) {
            self.opening = NO;
            if (error || !self.key || ![origin isEqual:NSWorkspace.sharedWorkspace.frontmostApplication]) return;
            if ([result isEqual:@YES] && !NSApp.active) [self prepare:window from:origin];
            [window deminiaturize:nil];
            [window makeKeyAndOrderFront:nil];
            if (@available(macOS 14.0, *)) [NSApp activate];
            else [NSApp activateIgnoringOtherApps:YES];
        }];
}

- (void)prepare:(NSWindow *)window from:(NSRunningApplication *)origin {
    self.previous = origin;
    self.hidden = NSApp.hidden;
    self.minimized = window.miniaturized;
    NSScreen *screen = NSScreen.mainScreen;
    if (!screen || (window.styleMask & NSWindowStyleMaskFullScreen)) return;
    self.frame = window.frame;
    NSRect area = screen.visibleFrame;
    CGFloat width = MIN(944, NSWidth(area)), height = MIN(760, NSHeight(area));
    [window setFrame:NSMakeRect(round(NSMidX(area) - width / 2), round(NSMidY(area) - height / 2),
                               width, height) display:YES];
}

// Switching away by hand abandons the return target, not the draft.
- (void)resigned:(NSNotification *)note { [self finish:NO]; }

- (void)finish:(BOOL)restoreFocus {
    NSRunningApplication *origin = self.previous;
    if (!origin) return;
    self.previous = nil;
    NSWindow *window = self.view.window;
    if (!NSIsEmptyRect(self.frame) && !(window.styleMask & NSWindowStyleMaskFullScreen))
        [window setFrame:self.frame display:YES];
    self.frame = NSZeroRect;
    if (!restoreFocus || !NSApp.active || origin.terminated) return;
    if (@available(macOS 14.0, *)) [NSApp yieldActivationToApplication:origin];
    [origin activateWithOptions:0];
    if (self.minimized) [window miniaturize:nil];
    if (self.hidden) [NSApp hide:nil];
}
@end
