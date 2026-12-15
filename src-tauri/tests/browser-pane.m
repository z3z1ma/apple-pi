// Offscreen integration check. Uses actual macOS WebKit, not a simulated JS handler.
#import "browser-pane.h"
#import "local-browser.h"

@interface ApplePiLocalBrowser (Test)
- (NSURL *)destination:(NSString *)input;
- (void)newTab:(id)sender;
- (void)closeTab:(id)sender;
@end

static void waitFor(NSString *what, BOOL (^ready)(void)) {
    NSDate *end = [NSDate dateWithTimeIntervalSinceNow:10];
    while (!ready()) {
        if (end.timeIntervalSinceNow <= 0) {
            NSLog(@"Timed out: %@", what);
            exit(1);
        }
        [NSRunLoop.currentRunLoop runUntilDate:[NSDate dateWithTimeIntervalSinceNow:0.01]];
    }
}

static id run(WKWebView *workspace, NSString *script) {
    __block BOOL done = NO;
    __block id result;
    [workspace callAsyncJavaScript:script arguments:@{} inFrame:nil inContentWorld:WKContentWorld.pageWorld
        completionHandler:^(id value, NSError *error) {
            if (error) NSLog(@"%@: %@", script, error);
            assert(!error);
            result = value;
            done = YES;
        }];
    waitFor(script, ^{ return done; });
    return result;
}

static void backgroundTabs(WKWebView *workspace, NSWindow *window) {
    [window makeFirstResponder:workspace];
    NSResponder *focus = window.firstResponder;
    run(workspace, @"window.agent=webkit.messageHandlers.applePiBrowserAgent;"
        "window.pane=webkit.messageHandlers.applePiBrowser;"
        "window.a='native-'+crypto.randomUUID(); window.b='native-'+crypto.randomUUID();"
        "window.openTab=(id,name,url='about:blank')=>agent.postMessage({open:{id,name,url}});"
        "window.send=(id,action)=>agent.postMessage({id,command:{action}});"
        "window.updates={}; window.ended=[];"
        "addEventListener('apple-pi-browser-update',({detail:d})=>updates[d.id]=d);"
        "addEventListener('apple-pi-browser-ended',e=>ended.push(e.detail));");
    assert(run(workspace, @"return (await openTab(a,'Pia',location.origin)).error"));
    assert(run(workspace, @"return (await openTab(a,'Pia','file:///tmp/example')).error"));
    assert([run(workspace, @"return openTab(a,'Pia')") isEqual:@YES]);
    assert(run(workspace, @"return (await openTab(a,'Other')).error"));
    assert([run(workspace, @"return openTab(b,'Lou')") isEqual:@YES]);
    ApplePiLocalBrowser *pane = (id)window.contentView.subviews.lastObject;
    assert(pane.hidden && !pane.current && window.firstResponder == focus);
    NSPopUpButton *picker = [pane valueForKey:@"picker"];
    assert(picker.numberOfItems == 2);
    ApplePiBrowserTab *first = [pane tabForGrant:run(workspace, @"return a")];
    ApplePiBrowserTab *second = [pane tabForGrant:run(workspace, @"return b")];
    waitFor(@"background navigation", ^BOOL{ return !first.loading && !second.loading && first.URL && second.URL; });
    assert([run(workspace, @"return updates[b].url") isEqual:@"about:blank"]);
    [first loadHTMLString:@"<title>Flights</title><style>body{background:red}</style><p>Oslo</p><input aria-label='City'>"
        baseURL:[NSURL URLWithString:@"https://example.invalid/flights"]];
    waitFor(@"background title", ^{ return [first.title isEqual:@"Flights"]; });
    assert([run(workspace, @"return (await send(a,'text')).text.trim()") isEqual:@"Oslo"]);
    assert([run(workspace, @"return updates[a].title+' '+updates[a].url") isEqual:@"Flights https://example.invalid/flights"]);
    assert([run(workspace, @"let ref=(await send(a,'snapshot')).text.split('\\n').find(line=>line.includes('textbox')).split(' ')[0];"
        "await agent.postMessage({id:a,command:{action:'fill',ref,text:'Rome'}});"
        "return (await agent.postMessage({id:a,command:{action:'get',ref,field:'value'}})).value") isEqual:@"Rome"]);
    NSString *png = run(workspace, @"return (await send(a,'screenshot')).data");
    NSBitmapImageRep *bitmap = [NSBitmapImageRep imageRepWithData:[[NSData alloc] initWithBase64EncodedString:png options:0]];
    NSColor *color = [[bitmap colorAtX:bitmap.pixelsWide / 2 y:bitmap.pixelsHigh / 2] colorUsingColorSpace:NSColorSpace.sRGBColorSpace];
    assert(color.redComponent > .9 && color.greenComponent < .3 && color.blueComponent < .3);
    assert([run(workspace, @"return (await send(b,'text')).text") isEqual:@""]);
    assert(window.firstResponder == focus);
    run(workspace, @"await pane.postMessage([0,0,1,.5])");
    assert(pane.current == first && !pane.takeBack.hidden && [picker.title containsString:@"Pia"]);
    assert([[picker itemAtIndex:1].title containsString:@"Lou"]);
    run(workspace, @"await agent.postMessage({select:b}); await pane.postMessage('hide')");
    assert(pane.hidden && pane.current == second && [pane.takeBack.title containsString:@"Lou"]);
    assert([run(workspace, @"return (await send(a,'text')).text.trim()") isEqual:@"Oslo"]);
    assert([run(workspace, @"return (await send(b,'text')).text") isEqual:@""]);
    run(workspace, @"await agent.postMessage({select:a}); await pane.postMessage([0,0,1,.5])");
    [pane.takeBack performClick:nil];
    assert(pane.current == first && !first.grant && second.grant && pane.takeBack.hidden);
    assert([run(workspace, @"return send(a,'close').then(()=>false,()=>ended.includes(a))") isEqual:@YES]);
    assert([run(workspace, @"window.c='native-'+crypto.randomUUID(); return openTab(c,'Kit')") isEqual:@YES]);
    assert(pane.current == first && picker.numberOfItems == 3);
    run(workspace, @"await send(b,'close')");
    assert(picker.numberOfItems == 2 && [run(workspace, @"return ended.includes(b)") isEqual:@YES]);
    run(workspace, @"await agent.postMessage({id:c,revoke:true})");
    assert(picker.numberOfItems == 2 && pane.current == first);
    [pane closeTab:nil];
    assert(!pane.current.grant);
    assert(first.configuration.websiteDataStore == second.configuration.websiteDataStore);
    [pane closeTab:nil];
    assert(first.configuration.websiteDataStore == pane.current.configuration.websiteDataStore);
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
        NSString *script = [NSString stringWithContentsOfFile:@"src-tauri/src/browser-actions.js" encoding:NSUTF8StringEncoding error:nil];
        assert(script.length);
        installBrowserPane(workspace, 4242, script);
        NSURL *origin = [NSURL URLWithString:@"http://127.0.0.1:4242/"];
        NSString *show = @"<script>webkit.messageHandlers.applePiBrowser.postMessage([.5,.125,.5,.75])"
            ".then(()=>document.title='shown',()=>document.title='denied')</script>";
        [workspace loadHTMLString:show baseURL:[NSURL URLWithString:@"http://127.0.0.1:4243/"]];
        waitFor(@"deny other origins", ^{ return [workspace.title isEqual:@"denied"]; });
        assert(window.contentView.subviews.count == 1);
        [workspace loadHTMLString:@"<iframe srcdoc=\"<script>webkit.messageHandlers.applePiBrowser.postMessage([0,0,1,1])"
            ".then(()=>parent.document.title='accepted',()=>parent.document.title='frame denied')</script>\"></iframe>"
            baseURL:origin];
        waitFor(@"deny embedded frames", ^{ return [workspace.title isEqual:@"frame denied"]; });
        assert(window.contentView.subviews.count == 1);
        [workspace loadHTMLString:@"<title>ready</title>" baseURL:origin];
        waitFor(@"workspace loaded", ^{ return [workspace.title isEqual:@"ready"]; });
        backgroundTabs(workspace, window);
        [workspace loadHTMLString:show baseURL:origin];
        waitFor(@"verified workspace", ^{ return [workspace.title isEqual:@"shown"]; });
        ApplePiLocalBrowser *pane = (id)window.contentView.subviews.lastObject;
        assert([pane isKindOfClass:ApplePiLocalBrowser.class]);
        assert(NSEqualRects(pane.frame, NSMakeRect(500, 100, 500, 600)));
        assert(![pane destination:@"file:///tmp/example"]);
        assert(![pane destination:@"javascript:alert(1)"]);
        assert(![pane destination:@"http://127.0.0.1:4242/#code=private"]);
        assert(![pane destination:@"localhost:4242"]);
        assert(![pane destination:@"intranet/reset?token=private"]);
        assert(![pane destination:@"intranet?token=private"]);
        assert(![pane destination:@"\\\\server\\private"]);
        assert(![pane destination:@"../private"]);
        assert([[pane destination:@"apple pie"].host isEqual:@"duckduckgo.com"]);
        assert([[pane destination:@"localhost:5173"].scheme isEqual:@"http"]);
        assert([[pane destination:@"example.org"].scheme isEqual:@"https"]);
        WKWebView *tab = [pane valueForKey:@"current"];
        WKWebsiteDataStore *profile = tab.configuration.websiteDataStore;
        assert(profile != workspace.configuration.websiteDataStore && profile != WKWebsiteDataStore.defaultDataStore);
        if (@available(macOS 14.0, *)) assert(profile.isPersistent && profile.identifier);
        else assert(!profile.isPersistent);
        assert(tab.configuration.userContentController != workspace.configuration.userContentController);
        [tab loadHTMLString:@"<input aria-label='City'><script>document.title=window.webkit?.messageHandlers?.applePiBrowserAgent?'leak':'isolated'</script>"
            baseURL:[NSURL URLWithString:@"https://example.invalid/"]];
        waitFor(@"isolated page", ^{ return [tab.title isEqual:@"isolated"]; });
        [workspace evaluateJavaScript:@"var agent=webkit.messageHandlers.applePiBrowserAgent;"
            "addEventListener('apple-pi-browser-share',e=>{if(e.detail==='agent-id')"
            "agent.postMessage({share:'Mira'}).then(id=>{window.grant=id; document.title='ready'})});"
            "void webkit.messageHandlers.applePiBrowserControls.postMessage([{name:'Mira',id:'agent-id'}])" completionHandler:nil];
        waitFor(@"native agent menu", ^BOOL{ return pane.handoff.enabled; });
        assert([[pane.handoff itemAtIndex:1].title isEqual:@"Mira"]);
        for (NSNumber *width in @[@240, @350, @700]) {
            [pane setFrameSize:NSMakeSize(width.doubleValue, 600)];
            [pane layoutSubtreeIfNeeded];
            for (NSView *control in @[pane.handoff, pane.takeBack, pane.hidePane]) {
                assert(NSContainsRect(pane.bounds, control.frame));
                assert(!NSIntersectsRect(control.frame, tab.frame));
            }
        }
        [pane.handoff.menu performActionForItemAtIndex:1];
        waitFor(@"native confirmation", ^BOOL{ return window.attachedSheet != nil; });
        [window endSheet:window.attachedSheet returnCode:NSAlertSecondButtonReturn];
        waitFor(@"grant", ^{return [workspace.title isEqual:@"ready"];});
        assert(pane.handoff.hidden && !pane.takeBack.hidden);
        assert([pane.takeBack.title containsString:@"Mira"]);
        assert(run(workspace, @"return (await agent.postMessage({id:grant,command:{action:'close'}})).error"));
        [workspace evaluateJavaScript:@"var run = command => agent.postMessage({id:grant,command});"
            "void (async()=>{let {text}=await run({action:'snapshot',interactive:true});"
            "let ref=text.split(' ')[0]; await run({action:'fill',ref,text:'Oslo'});"
            "document.title=(await run({action:'get',ref,field:'value'})).value;})();" completionHandler:nil];
        waitFor(@"snapshot, fill and read the same native page", ^{return [workspace.title isEqual:@"Oslo"];});
        [workspace evaluateJavaScript:@"void run({action:'screenshot'}).then(r=>document.title=r.data.slice(0,5))" completionHandler:nil];
        waitFor(@"on-demand PNG", ^{return [workspace.title isEqual:@"iVBOR"];});
        [pane.takeBack performClick:nil];
        assert(!pane.handoff.hidden && pane.takeBack.hidden);
        [workspace evaluateJavaScript:@"void run({action:'text'}).then(()=>document.title='leak',()=>document.title='taken back')" completionHandler:nil];
        waitFor(@"immediate native take back", ^{return [workspace.title isEqual:@"taken back"];});
        [pane.handoff.menu performActionForItemAtIndex:1];
        waitFor(@"new confirmation", ^BOOL{ return window.attachedSheet != nil; });
        [window endSheet:window.attachedSheet returnCode:NSAlertSecondButtonReturn];
        waitFor(@"second grant", ^{return [workspace.title isEqual:@"ready"];});
        [pane newTab:nil];
        assert([pane valueForKey:@"current"] != tab);
        [pane closeTab:nil];
        assert([pane valueForKey:@"current"] == tab);
        [workspace evaluateJavaScript:@"void run({action:'snapshot'}).then(()=>document.title='leak',()=>document.title='revoked')" completionHandler:nil];
        waitFor(@"switching away revokes permanently", ^{return [workspace.title isEqual:@"revoked"];});
        [pane.handoff.menu performActionForItemAtIndex:1];
        waitFor(@"confirm again", ^BOOL{ return window.attachedSheet != nil; });
        [window endSheet:window.attachedSheet returnCode:NSAlertSecondButtonReturn];
        waitFor(@"third grant", ^{ return [workspace.title isEqual:@"ready"]; });
        assert([run(workspace, @"window.autoID='native-'+crypto.randomUUID();"
            "return agent.postMessage({open:{id:autoID,name:'Lou',url:'about:blank'}})") isEqual:@YES]);
        assert(pane.current == tab && pane.current.grant && [pane.takeBack.title containsString:@"Mira"]);
        [workspace evaluateJavaScript:@"void webkit.messageHandlers.applePiBrowser.postMessage('hide')" completionHandler:nil];
        waitFor(@"hide", ^{ return pane.hidden; });
        assert(!pane.current.grant && [pane tabForGrant:run(workspace, @"return autoID")]);
        assert([run(workspace, @"return run({action:'text'}).then(()=>false,()=>true)") isEqual:@YES]);
        [workspace evaluateJavaScript:@"void webkit.messageHandlers.applePiBrowser.postMessage([0,0,1,.5])" completionHandler:nil];
        waitFor(@"restore", ^BOOL{ return !pane.hidden; });
        assert(NSEqualRects(pane.frame, NSMakeRect(0, 400, 1000, 400)));
        assert([pane valueForKey:@"current"] == tab);
        NSLog(@"Native browser checks passed");
    }
}
