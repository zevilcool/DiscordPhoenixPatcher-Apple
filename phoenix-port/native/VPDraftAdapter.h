// SPDX-License-Identifier: GPL-3.0-or-later
#import <AppKit/AppKit.h>

NS_ASSUME_NONNULL_BEGIN
typedef NSString *_Nullable (^VPDraftTransform)(NSString *content);
typedef BOOL (^VPDraftCurrent)(void);
BOOL VPInputBoundaryAvailable(id client);
NSDictionary *VPApplyDraft(id<NSTextInputClient> client, VPDraftTransform transform, VPDraftCurrent current);
NS_ASSUME_NONNULL_END
