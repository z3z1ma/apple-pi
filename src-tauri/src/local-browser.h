#import <WebKit/WebKit.h>

@interface ApplePiBrowserTab : WKWebView
@property(nonatomic, copy) NSString *grant, *driver;
@property(nonatomic) BOOL autonomous;
@end

@protocol ApplePiBrowserAccessDelegate
- (void)revoke:(ApplePiBrowserTab *)tab;
- (void)metadataChanged:(ApplePiBrowserTab *)tab;
@end

API_AVAILABLE(macos(11.0))
@interface ApplePiLocalBrowser : NSView
- (instancetype)initWithFrame:(NSRect)frame workspacePort:(uint16_t)port;
@property(nonatomic, weak) id<ApplePiBrowserAccessDelegate> accessDelegate;
@property(nonatomic, readonly) ApplePiBrowserTab *current;
- (BOOL)allowsURL:(NSURL *)url;
- (void)show;
- (void)selectTab:(ApplePiBrowserTab *)tab;
- (ApplePiBrowserTab *)addBackgroundTab;
- (ApplePiBrowserTab *)tabForGrant:(NSString *)identifier;
- (void)refreshDrivers;
- (void)webViewDidClose:(WKWebView *)view;
@property(nonatomic, readonly) NSPopUpButton *handoff;
@property(nonatomic, readonly) NSButton *takeBack;
@property(nonatomic, readonly) NSButton *hidePane;
- (void)setAgents:(NSArray *)agents;
@end
