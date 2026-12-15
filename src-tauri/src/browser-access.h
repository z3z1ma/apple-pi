#import <WebKit/WebKit.h>
@class ApplePiLocalBrowser;

API_AVAILABLE(macos(11.0))
@interface ApplePiBrowserAccess : NSObject
- (instancetype)initWithWorkspace:(WKWebView *)workspace browser:(ApplePiLocalBrowser *)browser script:(NSString *)script;
- (void)paneHidden;
- (void)handle:(id)body reply:(void (^)(id, NSString *))reply;
@end
