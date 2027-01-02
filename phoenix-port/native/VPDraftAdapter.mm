// SPDX-License-Identifier: GPL-3.0-or-later
#import "VPDraftAdapter.h"
#include <cstring>

static NSString *Canonical(const char *type) {
    NSString *value = [NSString stringWithUTF8String:type];
    return [value stringByReplacingOccurrencesOfString:@"[{][^=]+=" withString:@"{"
        options:NSRegularExpressionSearch range:NSMakeRange(0, value.length)];
}

static BOOL Method(id client, SEL selector, const char *result, NSArray<NSString *> *arguments) {
    NSMethodSignature *signature = [client methodSignatureForSelector:selector];
    if (![client respondsToSelector:selector] || !signature || signature.numberOfArguments != arguments.count + 2 ||
        ![Canonical(signature.methodReturnType) isEqualToString:Canonical(result)]) return NO;
    for (NSUInteger index = 0; index < arguments.count; index++)
        if (![Canonical([signature getArgumentTypeAtIndex:index + 2]) isEqualToString:arguments[index]]) return NO;
    return YES;
}

BOOL VPInputBoundaryAvailable(id client) {
    if (!client || ![NSThread isMainThread]) return NO;
    NSString *range = Canonical(@encode(NSRange));
    NSString *pointer = Canonical(@encode(NSRange *));
    return Method(client, @selector(selectedRange), @encode(NSRange), @[]) &&
        Method(client, @selector(hasMarkedText), @encode(BOOL), @[]) &&
        Method(client, @selector(attributedSubstringForProposedRange:actualRange:), @encode(id), @[range, pointer]) &&
        Method(client, @selector(insertText:replacementRange:), @encode(void), @[@"@", range]);
}

static NSString *ReadDraft(id<NSTextInputClient> client, NSRange *selection) {
    if (!VPInputBoundaryAvailable(client) || [client hasMarkedText]) return nil;
    *selection = [client selectedRange];
    if (selection->location == NSNotFound || selection->location > 16384 || selection->length > 16384 - selection->location) return nil;
    NSRange actual = NSMakeRange(0, 16385);
    NSAttributedString *text = [client attributedSubstringForProposedRange:actual actualRange:&actual];
    if (![text isKindOfClass:NSAttributedString.class] || !text.length || text.length > 16384 ||
        actual.location != 0 || actual.length != text.length || NSMaxRange(*selection) > text.length) return nil;
    NSString *value = text.string;
    NSData *encoded = [value dataUsingEncoding:NSUTF8StringEncoding];
    if (!encoded || encoded.length > 16384 || memchr(encoded.bytes, 0, encoded.length)) return nil;
    NSCharacterSet *unsupported = [NSCharacterSet characterSetWithCharactersInString:@"\ufffc"];
    if ([value rangeOfCharacterFromSet:unsupported].location != NSNotFound) return nil;
    __block BOOL attachment = NO;
    [text enumerateAttribute:NSAttachmentAttributeName inRange:NSMakeRange(0, text.length) options:0
        usingBlock:^(id item, NSRange range, BOOL *stop) { (void)range; if (item) { attachment = YES; *stop = YES; } }];
    return attachment ? nil : [value copy];
}

static NSDictionary *Kept(NSString *reason) { return @{ @"applied": @NO, @"changed": @NO, @"reason": reason }; }

NSDictionary *VPApplyDraft(id<NSTextInputClient> client, VPDraftTransform transform, VPDraftCurrent current) {
    if (![NSThread isMainThread] || !current()) return Kept(@"focus-changed");
    @try {
        NSRange selection;
        NSString *original = ReadDraft(client, &selection);
        if (!original) return Kept(@"unsupported-draft");
        NSString *plain = [original stringByReplacingOccurrencesOfString:@"<t:[0-9]{1,12}:[tTdDfFR]>" withString:@""
            options:NSRegularExpressionSearch range:NSMakeRange(0, original.length)];
        if ([plain rangeOfCharacterFromSet:[NSCharacterSet characterSetWithCharactersInString:@"@<>"]].location != NSNotFound)
            return Kept(@"unsupported-rich-draft");
        NSString *result = transform(original);
        if (![result isKindOfClass:NSString.class] || ![result dataUsingEncoding:NSUTF8StringEncoding] ||
            [result lengthOfBytesUsingEncoding:NSUTF8StringEncoding] > 16384) return Kept(@"host-unavailable");
        NSRange latestSelection;
        if (!current() || ![ReadDraft(client, &latestSelection) isEqualToString:original] ||
            !NSEqualRanges(selection, latestSelection)) return Kept(@"draft-changed");
        if ([original isEqualToString:result]) return @{ @"applied": @YES, @"changed": @NO };
        NSUInteger prefix = 0, suffix = 0;
        while (prefix < MIN(original.length, result.length) && [original characterAtIndex:prefix] == [result characterAtIndex:prefix]) prefix++;
        if (prefix && prefix < original.length && [original characterAtIndex:prefix] >= 0xdc00 &&
            [original characterAtIndex:prefix] <= 0xdfff) prefix--;
        while (suffix < MIN(original.length, result.length) - prefix &&
            [original characterAtIndex:original.length - suffix - 1] == [result characterAtIndex:result.length - suffix - 1]) suffix++;
        if (suffix && [original characterAtIndex:original.length - suffix] >= 0xdc00 &&
            [original characterAtIndex:original.length - suffix] <= 0xdfff) suffix--;
        NSRange replace = NSMakeRange(prefix, original.length - prefix - suffix);
        NSString *replacement = [result substringWithRange:NSMakeRange(prefix, result.length - prefix - suffix)];
        [client insertText:replacement replacementRange:replace];
        NSRange afterSelection;
        if (!current() || ![ReadDraft(client, &afterSelection) isEqualToString:result])
            return Kept(@"replacement-not-confirmed");
        return @{ @"applied": @YES, @"changed": @YES };
    } @catch (NSException *exception) {
        (void)exception;
        return Kept(@"input-method-failed");
    }
}
