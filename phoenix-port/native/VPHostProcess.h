// SPDX-License-Identifier: GPL-3.0-or-later
#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN
@interface VPHostProcess : NSObject
@property (atomic, readonly) BOOL ready;
- (instancetype)initWithRuntime:(NSURL *)runtime script:(NSURL *)script settings:(NSString *)settings;
- (void)start:(void (^)(NSDictionary *response))completion;
- (NSDictionary *)request:(NSDictionary *)request timeout:(double)timeout;
- (void)stop;
@end
NS_ASSUME_NONNULL_END
