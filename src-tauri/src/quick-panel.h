#import <WebKit/WebKit.h>

API_AVAILABLE(macos(11.0))
@interface ApplePiQuickPanel : NSObject
- (instancetype)initWithView:(WKWebView *)view;
- (NSString *)command:(NSString *)command;
@end
