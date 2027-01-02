// SPDX-License-Identifier: GPL-3.0-or-later
#import "VPBridge.h"
#include <cstdio>
#include <cstring>

int main(int argc, const char *argv[]) {
    @autoreleasepool {
        if (argc != 3 || (strcmp(argv[2], "--probe") != 0 && strcmp(argv[2], "--harness") != 0)) {
            fprintf(stderr, "Usage: bridge-probe CONNECTION_JSON --probe|--harness\n");
            return 2;
        }
        BOOL harness = strcmp(argv[2], "--harness") == 0;
        VPBridge *bridge = [[VPBridge alloc] initWithDescriptor:@(argv[1]) harness:harness];
        [bridge connect:^(NSDictionary *hello) {
            if (!harness || ![hello[@"ready"] isEqual:@YES]) {
                NSData *data = [NSJSONSerialization dataWithJSONObject:hello options:NSJSONWritingPrettyPrinted error:nullptr];
                fwrite(data.bytes, 1, data.length, stdout);
                puts("");
                exit(hello[@"error"] == nil ? 0 : 1);
            }
            [bridge transform:@{ @"kind": @"preSend", @"channelId": @"harness",
                @"content": @"https://example.com/?utm_source=chat&keep=yes" } completion:^(NSDictionary *response) {
                NSData *data = [NSJSONSerialization dataWithJSONObject:response options:NSJSONWritingPrettyPrinted error:nullptr];
                fwrite(data.bytes, 1, data.length, stdout);
                puts("");
                exit([response[@"ok"] isEqual:@YES] ? 0 : 1);
            }];
        }];
        [[NSRunLoop mainRunLoop] run];
    }
    return 0;
}
