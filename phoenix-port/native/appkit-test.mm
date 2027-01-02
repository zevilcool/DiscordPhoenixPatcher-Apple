// SPDX-License-Identifier: GPL-3.0-or-later
#import "VPDraftAdapter.h"
#import "VPHostProcess.h"

@interface VPTestInput : NSView <NSTextInputClient>
@property (copy) NSString *text;
@property NSRange selection;
@property BOOL marked;
@property NSRange lastReplacement;
@end
@implementation VPTestInput
- (BOOL)hasMarkedText { return _marked; }
- (NSRange)markedRange { return _marked ? _selection : NSMakeRange(NSNotFound, 0); }
- (NSRange)selectedRange { return _selection; }
- (NSArray<NSAttributedStringKey> *)validAttributesForMarkedText { return @[]; }
- (void)unmarkText { _marked = NO; }
- (void)setMarkedText:(id)value selectedRange:(NSRange)selection replacementRange:(NSRange)range { (void)value; (void)range; _marked = YES; _selection = selection; }
- (NSRect)firstRectForCharacterRange:(NSRange)range actualRange:(NSRangePointer)actual { (void)range; (void)actual; return NSZeroRect; }
- (NSUInteger)characterIndexForPoint:(NSPoint)point { (void)point; return 0; }
- (NSAttributedString *)attributedSubstringForProposedRange:(NSRange)range actualRange:(NSRangePointer)actual {
    if (range.location > _text.length) return nil;
    range.length = MIN(range.length, _text.length - range.location);
    if (actual) *actual = range;
    return [[NSAttributedString alloc] initWithString:[_text substringWithRange:range]];
}
- (void)insertText:(id)value replacementRange:(NSRange)range {
    NSString *text = [value isKindOfClass:NSAttributedString.class] ? [value string] : value;
    _lastReplacement = range; _text = [_text stringByReplacingCharactersInRange:range withString:text];
    _selection = NSMakeRange(range.location + text.length, 0);
}
@end

static void Check(BOOL condition, const char *name) {
    if (!condition) { fprintf(stderr, "FAIL: %s\n", name); exit(1); }
    printf("PASS: %s\n", name);
}
static VPTestInput *Input(NSString *text) { VPTestInput *input = [VPTestInput new]; input.text = text; input.selection = NSMakeRange(text.length, 0); return input; }

int main(int argc, const char *argv[]) {
    @autoreleasepool {
        [NSApplication sharedApplication];
        Check([NSThread isMainThread], "AppKit main-thread ownership");
        VPTestInput *input = Input(@"😀 https://example.com/?utm_source=test&keep=1");
        Check(VPInputBoundaryAvailable(input), "documented NSTextInputClient signatures");
        NSDictionary *result = VPApplyDraft(input, ^NSString *(NSString *text) { (void)text; return @"😀 https://example.com/?keep=1"; }, ^BOOL { return YES; });
        Check([result[@"changed"] isEqual:@YES] && [input.text isEqual:@"😀 https://example.com/?keep=1"], "native draft replacement and Unicode preservation");
        input = Input(@"Meet at `23:59`");
        result = VPApplyDraft(input, ^NSString *(NSString *text) { (void)text; return @"Meet at <t:1798934340:t>"; }, ^BOOL { return YES; });
        Check([result[@"applied"] isEqual:@YES] && [input.text containsString:@"<t:"], "timestamp markup read-back");
        result = VPApplyDraft(input, ^NSString *(NSString *text) { return text; }, ^BOOL { return YES; });
        Check([result[@"applied"] isEqual:@YES] && [result[@"changed"] isEqual:@NO], "timestamp draft can be reapplied");
        input = Input(@"draft"); input.marked = YES;
        result = VPApplyDraft(input, ^NSString *(NSString *text) { (void)text; abort(); }, ^BOOL { return YES; });
        Check([result[@"applied"] isEqual:@NO] && [input.text isEqual:@"draft"], "IME composition is untouched");
        input = Input(@"draft");
        result = VPApplyDraft(input, ^NSString *(NSString *text) { (void)text; return nil; }, ^BOOL { return YES; });
        Check([result[@"applied"] isEqual:@NO] && [input.text isEqual:@"draft"], "host failure retains original draft");
        __block BOOL current = YES;
        result = VPApplyDraft(input, ^NSString *(NSString *text) { (void)text; current = NO; return @"changed"; }, ^BOOL { return current; });
        Check([result[@"applied"] isEqual:@NO] && [input.text isEqual:@"draft"], "focus revision changes cannot commit");
        for (NSString *rich in @[@"<@123>", @"email@example.com", @"\ufffc"]) {
            input = Input(rich);
            result = VPApplyDraft(input, ^NSString *(NSString *text) { (void)text; abort(); }, ^BOOL { return YES; });
            Check([result[@"applied"] isEqual:@NO] && [input.text isEqual:rich], "unsupported rich input is untouched");
        }
        Check(!VPInputBoundaryAvailable([NSObject new]), "unknown method ABI is rejected");
        if (argc == 4) {
            VPHostProcess *host = [[VPHostProcess alloc] initWithRuntime:[NSURL fileURLWithPath:[NSString stringWithUTF8String:argv[1]]]
                script:[NSURL fileURLWithPath:[NSString stringWithUTF8String:argv[2]]] settings:[NSString stringWithUTF8String:argv[3]]];
            __block BOOL finished = NO;
            [host start:^(NSDictionary *response) { (void)response; finished = YES; }];
            NSDate *deadline = [NSDate dateWithTimeIntervalSinceNow:10];
            while (!finished && deadline.timeIntervalSinceNow > 0) [[NSRunLoop mainRunLoop] runUntilDate:[NSDate dateWithTimeIntervalSinceNow:0.01]];
            Check(finished && host.ready, "signed-runtime-compatible private host handshake");
            NSDictionary *response = [host request:@{ @"op": @"transformDraft", @"content": @"https://example.com/?fbclid=test&keep=1" } timeout:0.12];
            Check([response[@"ok"] isEqual:@YES] && [response[@"result"][@"content"] isEqual:@"https://example.com/?keep=1"], "Objective-C to real plugin worker round trip");
            [host stop];
        }
        puts("AppKit harness passed; live Phoenix acceptance remains unverified.");
    }
    return 0;
}
