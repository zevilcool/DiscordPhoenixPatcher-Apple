// SPDX-License-Identifier: GPL-3.0-or-later
#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN
typedef void (^VPBridgeCompletion)(NSDictionary *response);

// Transport only. A verified Phoenix adapter must own and retain the draft,
// check draft revisions on completion, and commit on Phoenix's owning thread.
@interface VPBridge : NSObject
- (instancetype)initWithDescriptor:(NSString *)path harness:(BOOL)harness;
- (void)connect:(VPBridgeCompletion)completion;
- (void)transform:(NSDictionary *)copiedEvent completion:(VPBridgeCompletion)completion;
- (void)disconnect;
@end
NS_ASSUME_NONNULL_END
