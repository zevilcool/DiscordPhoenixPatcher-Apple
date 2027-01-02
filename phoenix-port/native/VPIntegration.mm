// SPDX-License-Identifier: GPL-3.0-or-later
#import <AppKit/AppKit.h>
#import "VPDraftAdapter.h"
#import "VPHostProcess.h"

#ifndef VP_BUILD_ID
#error The native integration requires a build identifier.
#endif

static id FocusedElement(void) {
    id element = [NSApp accessibilityFocusedUIElement];
    return [element respondsToSelector:@selector(accessibilityRole)] ? element : nil;
}

@interface VPIntegration : NSObject
- (void)install;
@end

@implementation VPIntegration {
    VPHostProcess *_host;
    NSMenuItem *_menuItem;
    NSWindow *_window;
    NSTextField *_status;
    NSMutableDictionary<NSString *, NSButton *> *_toggles;
    NSButton *_automatic;
    id _monitor;
    id _termination;
    NSTimer *_timer;
    __weak NSView *_armedClient;
    id _armedElement;
    NSMutableDictionary *_report;
    BOOL _dirty;
    BOOL _disabled;
    BOOL _autoEnabled;
    BOOL _settingsBusy;
}

- (void)setStatus:(NSString *)text reason:(NSString *)reason {
    _status.stringValue = text;
    _report[@"lastResult"] = reason;
    _dirty = YES;
}

- (void)startHost {
    if (_disabled) return;
    _settingsBusy = NO;
    [_host stop];
    NSBundle *bundle = NSBundle.mainBundle;
    NSURL *runtime = [bundle.bundleURL URLByAppendingPathComponent:@"Contents/Helpers/VencordPhoenixHost"];
    NSURL *script = [bundle.resourceURL URLByAppendingPathComponent:@"VencordPhoenix/dist/appkit-host.js"];
    NSString *settings = [NSHomeDirectory() stringByAppendingPathComponent:@"Library/Application Support/VencordPhoenix/native-settings.json"];
    VPHostProcess *host = [[VPHostProcess alloc] initWithRuntime:runtime script:script settings:settings];
    _host = host;
    [self setStatus:@"Starting the plugin host…" reason:@"host-starting"];
    [host start:^(NSDictionary *response) {
        if (self->_disabled || self->_host != host) { [host stop]; return; }
        self->_report[@"runtimeReady"] = @(host.ready);
        NSDictionary *result = response[@"result"];
        NSDictionary *plugins = [result isKindOfClass:NSDictionary.class] ? result[@"plugins"] : nil;
        if (host.ready && [plugins isKindOfClass:NSDictionary.class]) {
            for (NSString *name in self->_toggles) {
                self->_toggles[name].state = [plugins[name] isEqual:@YES] ? NSControlStateValueOn : NSControlStateValueOff;
                self->_toggles[name].enabled = YES;
            }
            [self setStatus:@"Ready. Focus a plain-text draft and choose Vencord → Apply Draft Plugins." reason:@"host-ready"];
        } else [self setStatus:@"The plugin host could not start. Use Restart Plugin Host." reason:@"host-start-failed"];
    }];
}

- (void)showSettings:(id)sender {
    (void)sender; [_window center]; [_window makeKeyAndOrderFront:nil]; [NSApp activateIgnoringOtherApps:YES];
}

- (void)settingsChanged:(NSButton *)sender {
    (void)sender;
    if (_settingsBusy || _disabled) return;
    NSMutableDictionary *plugins = [NSMutableDictionary dictionary];
    for (NSString *name in _toggles) plugins[name] = @(_toggles[name].state == NSControlStateValueOn);
    _settingsBusy = YES;
    for (NSButton *button in _toggles.allValues) button.enabled = NO;
    VPHostProcess *host = _host;
    [self setStatus:@"Saving plugin settings…" reason:@"settings-saving"];
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
        NSDictionary *response = [host request:@{ @"op": @"settings", @"plugins": plugins } timeout:6.0];
        dispatch_async(dispatch_get_main_queue(), ^{
            if (self->_disabled || self->_host != host) return;
            self->_settingsBusy = NO;
            for (NSButton *button in self->_toggles.allValues) button.enabled = YES;
            self->_report[@"runtimeReady"] = @(host.ready);
            if ([response[@"ok"] isEqual:@YES]) [self setStatus:@"Plugin settings saved." reason:@"settings-saved"];
            else [self setStatus:@"Settings were not confirmed. Restart the plugin host before applying drafts." reason:@"settings-failed"];
        });
    });
}

- (void)automaticChanged:(NSButton *)sender {
    _autoEnabled = sender.state == NSControlStateValueOn;
    _armedClient = nil; _armedElement = nil;
    _report[@"beforeReturnEnabled"] = @(_autoEnabled);
    [self setStatus:_autoEnabled ? @"Apply once in the current composer to arm Return transforms. Shift+Return stays unchanged." :
        @"Automatic Return transforms disabled. Apply Draft Plugins is still available." reason:@"return-setting-changed"];
}

- (void)restart:(id)sender { (void)sender; _armedClient = nil; _armedElement = nil; [self startHost]; }

- (BOOL)capture:(NSView **)client element:(id *)element window:(NSWindow **)window {
    NSWindow *key = NSApp.keyWindow;
    id responder = key.firstResponder;
    Class gpui = NSClassFromString(@"GPUIView");
    id focused = FocusedElement();
    BOOL supported = gpui && [responder isKindOfClass:gpui] &&
        [[focused accessibilityRole] isEqual:NSAccessibilityTextAreaRole] && VPInputBoundaryAvailable(responder);
    _report[@"inputBoundaryAvailable"] = @(supported); _dirty = YES;
    if (!supported) return NO;
    *client = responder; *element = focused; *window = key;
    return YES;
}

- (BOOL)apply:(BOOL)beforeReturn {
    NSView *client = nil; NSWindow *window = nil; id element = nil;
    if (_disabled || ![self capture:&client element:&element window:&window]) {
        [self setStatus:@"Focus a Phoenix plain-text message area first. Passwords, mentions and rich drafts are unsupported." reason:@"unsupported-focus"];
        return NO;
    }
    NSDictionary *result = VPApplyDraft((id<NSTextInputClient>)client, ^NSString *(NSString *content) {
        NSDictionary *reply = [self->_host request:@{ @"op": @"transformDraft", @"content": content } timeout:0.12];
        if (![reply[@"ok"] isEqual:@YES] || ![reply[@"result"] isKindOfClass:NSDictionary.class]) return nil;
        id output = reply[@"result"][@"content"];
        return [output isKindOfClass:NSString.class] ? output : nil;
    }, ^BOOL {
        return NSApp.keyWindow == window && window.firstResponder == client && FocusedElement() == element && !self->_disabled;
    });
    if ([result[@"applied"] isEqual:@YES]) {
        _armedClient = client; _armedElement = element;
        _report[@"draftApplications"] = @([_report[@"draftApplications"] unsignedIntegerValue] + 1);
        if ([result[@"changed"] isEqual:@YES]) _report[@"draftChanges"] = @([_report[@"draftChanges"] unsignedIntegerValue] + 1);
        [self setStatus:[result[@"changed"] isEqual:@YES] ? @"Plugins updated the draft." : @"Draft checked; no changes needed." reason:@"draft-applied"];
        return YES;
    }
    if (beforeReturn) _report[@"returnEventsCancelled"] = @([_report[@"returnEventsCancelled"] unsignedIntegerValue] + 1);
    NSString *reason = [result[@"reason"] isKindOfClass:NSString.class] ? result[@"reason"] : @"draft-failed";
    [self setStatus:@"Return was not sent by this action. Check the draft; a plugin result was not confirmed." reason:reason];
    _report[@"runtimeReady"] = @(_host.ready);
    return NO;
}

- (void)applyMenu:(id)sender { (void)sender; [self apply:NO]; }

- (NSEvent *)handleEvent:(NSEvent *)event {
    NSEventModifierFlags modifiers = event.modifierFlags & (NSEventModifierFlagCommand | NSEventModifierFlagControl | NSEventModifierFlagOption | NSEventModifierFlagShift);
    if (_disabled || !_autoEnabled || event.isARepeat || modifiers || (event.keyCode != 36 && event.keyCode != 76)) return event;
    NSView *client = nil; NSWindow *window = nil; id element = nil;
    if (![self capture:&client element:&element window:&window] || client != _armedClient || element != _armedElement ||
        [(id<NSTextInputClient>)client hasMarkedText]) return event;
    return [self apply:YES] ? event : nil;
}

- (void)writeReport {
    if (!_dirty) return;
    _dirty = NO;
    NSString *path = [NSHomeDirectory() stringByAppendingPathComponent:@"Library/Application Support/VencordPhoenix"];
    path = [path stringByAppendingPathComponent:[NSString stringWithFormat:@"integration-%s.json", VP_BUILD_ID]];
    NSData *data = [NSJSONSerialization dataWithJSONObject:_report options:NSJSONWritingPrettyPrinted error:nullptr];
    if (data) {
        [data writeToFile:path options:NSDataWritingAtomic error:nullptr];
        [NSFileManager.defaultManager setAttributes:@{NSFilePosixPermissions: @0600} ofItemAtPath:path error:nullptr];
    }
}

- (void)disable:(id)sender {
    (void)sender; _disabled = YES; _autoEnabled = NO; _automatic.state = NSControlStateValueOff;
    if (_monitor) { [NSEvent removeMonitor:_monitor]; _monitor = nil; }
    _armedClient = nil; _armedElement = nil; [_host stop];
    for (NSButton *button in _toggles.allValues) button.enabled = NO;
    _automatic.enabled = NO;
    _report[@"disabled"] = @YES; _report[@"runtimeReady"] = @NO; _report[@"beforeReturnEnabled"] = @NO;
    [self setStatus:@"Vencord disabled. Reopen this app to enable it again." reason:@"disabled"]; [self writeReport];
}

- (void)install {
    _report = [@{ @"schemaVersion": @1, @"kind": @"appkit-draft-integration", @"version": @"0.0.11",
        @"buildId": @VP_BUILD_ID, @"nativeUIInstalled": @YES, @"runtimeReady": @NO, @"inputBoundaryAvailable": @NO,
        @"draftApplications": @0, @"draftChanges": @0, @"returnEventsCancelled": @0,
        @"beforeReturnEnabled": @NO, @"disabled": @NO, @"nativeHooksVerified": @NO, @"verifiedPhoenixPlugins": @0,
        @"candidatePlugins": @[@"ClearURLs", @"SendTimestamps", @"Unindent"], @"lastResult": @"starting" } mutableCopy];
    _window = [[NSWindow alloc] initWithContentRect:NSMakeRect(0, 0, 560, 360)
        styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskClosable backing:NSBackingStoreBuffered defer:NO];
    _window.title = @"Vencord Phoenix — Draft Plugins"; _window.releasedWhenClosed = NO;
    NSTextField *description = [NSTextField wrappingLabelWithString:@"Apply plugins to a focused plain-text message draft with ⌥⌘V. This changes the draft; sending remains Phoenix’s action. Mentions, rich fields and active IME composition are left alone."];
    description.frame = NSMakeRect(20, 270, 520, 65); [_window.contentView addSubview:description];
    _toggles = [NSMutableDictionary dictionary];
    NSArray *names = @[@"ClearURLs", @"SendTimestamps", @"Unindent"];
    for (NSUInteger i = 0; i < names.count; i++) {
        NSButton *toggle = [NSButton checkboxWithTitle:names[i] target:self action:@selector(settingsChanged:)];
        toggle.frame = NSMakeRect(20, 235 - 30 * i, 250, 24); [_window.contentView addSubview:toggle]; _toggles[names[i]] = toggle;
    }
    _automatic = [NSButton checkboxWithTitle:@"Apply before plain Return after arming this composer" target:self action:@selector(automaticChanged:)];
    _automatic.frame = NSMakeRect(20, 135, 520, 26); [_window.contentView addSubview:_automatic];
    _status = [NSTextField wrappingLabelWithString:@"Starting…"]; _status.frame = NSMakeRect(20, 60, 520, 65); [_window.contentView addSubview:_status];
    NSButton *restart = [NSButton buttonWithTitle:@"Restart Plugin Host" target:self action:@selector(restart:)];
    restart.frame = NSMakeRect(20, 20, 190, 30); [_window.contentView addSubview:restart];
    NSButton *disable = [NSButton buttonWithTitle:@"Disable Vencord" target:self action:@selector(disable:)];
    disable.frame = NSMakeRect(225, 20, 170, 30); [_window.contentView addSubview:disable];
    NSMenu *menu = [[NSMenu alloc] initWithTitle:@"Vencord"];
    NSMenuItem *settings = [menu addItemWithTitle:@"Plugin Settings…" action:@selector(showSettings:) keyEquivalent:@","];
    settings.target = self; settings.keyEquivalentModifierMask = NSEventModifierFlagCommand | NSEventModifierFlagOption;
    NSMenuItem *apply = [menu addItemWithTitle:@"Apply Draft Plugins" action:@selector(applyMenu:) keyEquivalent:@"v"];
    apply.target = self; apply.keyEquivalentModifierMask = NSEventModifierFlagCommand | NSEventModifierFlagOption;
    [menu addItem:NSMenuItem.separatorItem];
    [menu addItemWithTitle:@"Disable Vencord" action:@selector(disable:) keyEquivalent:@""].target = self;
    _menuItem = [[NSMenuItem alloc] initWithTitle:@"Vencord" action:nil keyEquivalent:@""]; _menuItem.submenu = menu;
    __weak VPIntegration *weak = self;
    _monitor = [NSEvent addLocalMonitorForEventsMatchingMask:NSEventMaskKeyDown handler:^NSEvent *(NSEvent *event) { return [weak handleEvent:event]; }];
    _termination = [NSNotificationCenter.defaultCenter addObserverForName:NSApplicationWillTerminateNotification object:NSApp queue:NSOperationQueue.mainQueue usingBlock:^(NSNotification *note) { (void)note; [weak disable:nil]; }];
    _timer = [NSTimer scheduledTimerWithTimeInterval:1 repeats:YES block:^(NSTimer *timer) {
        (void)timer; VPIntegration *self = weak; if (!self) return;
        if (NSApp.mainMenu && self->_menuItem.menu != NSApp.mainMenu) {
            [self->_menuItem.menu removeItem:self->_menuItem]; [NSApp.mainMenu addItem:self->_menuItem];
        }
        [self writeReport];
    }];
    _dirty = YES; [self startHost];
}
@end

static void StartWhenReady(unsigned attempts) {
    if (!NSApp || !NSApp.mainMenu) {
        if (attempts) dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 100 * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{
            StartWhenReady(attempts - 1);
        });
        return;
    }
    static VPIntegration *integration;
    if (!integration) { integration = [VPIntegration new]; [integration install]; }
}

extern "C" void VPStartIntegration(void) {
    dispatch_async(dispatch_get_main_queue(), ^{ StartWhenReady(200); });
}
