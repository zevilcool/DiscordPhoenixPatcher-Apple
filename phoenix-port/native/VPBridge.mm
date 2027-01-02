// SPDX-License-Identifier: GPL-3.0-or-later
#import "VPBridge.h"
#include <sys/socket.h>
#include <sys/un.h>
#include <sys/stat.h>
#include <poll.h>
#include <fcntl.h>
#include <unistd.h>
#include <chrono>
#include <cerrno>
#include <cstring>
#include <climits>

using Clock = std::chrono::steady_clock;
static constexpr size_t MaxFrame = 64 * 1024;

static NSDictionary *Failure(NSString *message) {
    return @{ @"version": @1, @"ok": @NO, @"cancel": @YES,
        @"preserveDraft": @YES, @"retryable": @YES, @"error": message };
}

static bool Wait(int fd, short events, Clock::time_point deadline) {
    while (true) {
        auto remaining = std::chrono::duration_cast<std::chrono::milliseconds>(deadline - Clock::now()).count();
        if (remaining <= 0) return false;
        pollfd descriptor{fd, events, 0};
        int result = poll(&descriptor, 1, static_cast<int>(remaining));
        if (result < 0 && errno == EINTR) continue;
        return result > 0 && (descriptor.revents & events) != 0;
    }
}

@implementation VPBridge {
    NSString *_path;
    BOOL _harness;
    BOOL _ready;
    int _socket;
    dispatch_queue_t _queue;
}

- (instancetype)initWithDescriptor:(NSString *)path harness:(BOOL)harness {
    if ((self = [super init])) {
        _path = [path copy];
        _harness = harness;
        _socket = -1;
        _queue = dispatch_queue_create("org.vencord.phoenix.bridge", DISPATCH_QUEUE_SERIAL);
    }
    return self;
}

- (void)closeSocket {
    _ready = NO;
    if (_socket >= 0) { close(_socket); _socket = -1; }
}

- (NSDictionary *)exchange:(NSDictionary *)request deadline:(Clock::time_point)deadline {
    NSData *encoded = [NSJSONSerialization dataWithJSONObject:request options:0 error:nullptr];
    if (!encoded || encoded.length >= MaxFrame) return Failure(@"Invalid request size");
    NSMutableData *frame = [encoded mutableCopy];
    [frame appendBytes:"\n" length:1];
    size_t offset = 0;
    while (offset < frame.length) {
        if (!Wait(_socket, POLLOUT, deadline)) return Failure(@"Bridge deadline exceeded");
        ssize_t count = send(_socket, static_cast<const char *>(frame.bytes) + offset, frame.length - offset, 0);
        if (count < 0 && (errno == EINTR || errno == EAGAIN)) continue;
        if (count <= 0) return Failure(@"Bridge disconnected");
        offset += static_cast<size_t>(count);
    }
    NSMutableData *response = [NSMutableData data];
    while (response.length < MaxFrame) {
        if (!Wait(_socket, POLLIN, deadline)) return Failure(@"Bridge deadline exceeded");
        char bytes[4096];
        ssize_t count = recv(_socket, bytes, sizeof(bytes), 0);
        if (count < 0 && (errno == EINTR || errno == EAGAIN)) continue;
        if (count <= 0) return Failure(@"Bridge disconnected");
        [response appendBytes:bytes length:static_cast<NSUInteger>(count)];
        if (response.length > MaxFrame) return Failure(@"Bridge response too large");
        const char *body = static_cast<const char *>(response.bytes);
        const char *newline = static_cast<const char *>(memchr(body, '\n', response.length));
        if (!newline) continue;
        if (newline != body + response.length - 1 || Clock::now() >= deadline)
            return Failure(@"Invalid or late bridge response");
        id result = [NSJSONSerialization JSONObjectWithData:response options:0 error:nullptr];
        if (![result isKindOfClass:[NSDictionary class]] || ![result[@"version"] isEqual:@1] ||
            ![result[@"id"] isEqual:request[@"id"]]) return Failure(@"Invalid bridge response");
        return result;
    }
    return Failure(@"Bridge response too large");
}

- (void)connect:(VPBridgeCompletion)completion {
    dispatch_async(_queue, ^{
        [self closeSocket];
        struct stat metadata{};
        NSDictionary *response = nil;
        if (lstat(self->_path.fileSystemRepresentation, &metadata) == 0 && S_ISREG(metadata.st_mode) &&
            metadata.st_uid == geteuid() && (metadata.st_mode & 0777) == 0600) {
            NSData *data = [NSData dataWithContentsOfFile:self->_path];
            id descriptor = data && data.length <= MaxFrame ? [NSJSONSerialization JSONObjectWithData:data options:0 error:nullptr] : nil;
            if ([descriptor isKindOfClass:[NSDictionary class]] && [descriptor[@"version"] isEqual:@1] &&
                [descriptor[@"socketPath"] isKindOfClass:[NSString class]] &&
                [descriptor[@"token"] isKindOfClass:[NSString class]]) {
                sockaddr_un address{};
                address.sun_family = AF_UNIX;
                NSString *path = descriptor[@"socketPath"];
                const char *socketPath = path.fileSystemRepresentation;
                if (strlen(socketPath) < sizeof(address.sun_path)) {
                    memcpy(address.sun_path, socketPath, strlen(socketPath) + 1);
                    self->_socket = socket(AF_UNIX, SOCK_STREAM, 0);
                    if (self->_socket >= 0) {
                        int yes = 1;
                        setsockopt(self->_socket, SOL_SOCKET, SO_NOSIGPIPE, &yes, sizeof(yes));
                        fcntl(self->_socket, F_SETFL, O_NONBLOCK);
                        fcntl(self->_socket, F_SETFD, FD_CLOEXEC);
                        auto deadline = Clock::now() + std::chrono::seconds(5);
                        int connected = ::connect(self->_socket, reinterpret_cast<sockaddr *>(&address), sizeof(address));
                        if (connected == 0 || (errno == EINPROGRESS && Wait(self->_socket, POLLOUT, deadline))) {
                            int error = 0;
                            socklen_t length = sizeof(error);
                            if (getsockopt(self->_socket, SOL_SOCKET, SO_ERROR, &error, &length) == 0 && error == 0) {
                                response = [self exchange:@{ @"version": @1, @"id": NSUUID.UUID.UUIDString,
                                    @"op": @"hello", @"token": descriptor[@"token"],
                                    @"adapter": self->_harness ? @"harness" : @"native" } deadline:deadline];
                                self->_ready = [response[@"ready"] isEqual:@YES];
                            }
                        }
                    }
                }
            }
        }
        if (!response) response = Failure(@"Could not connect to private host");
        if (!self->_ready) [self closeSocket];
        dispatch_async(dispatch_get_main_queue(), ^{ completion(response); });
    });
}

- (void)transform:(NSDictionary *)copiedEvent completion:(VPBridgeCompletion)completion {
    // JSON serialization makes an owned snapshot before work crosses threads.
    auto deadline = Clock::now() + std::chrono::milliseconds(100);
    NSData *snapshot = [NSJSONSerialization isValidJSONObject:copiedEvent] ?
        [NSJSONSerialization dataWithJSONObject:copiedEvent options:0 error:nullptr] : nil;
    dispatch_async(_queue, ^{
        NSDictionary *event = snapshot ? [NSJSONSerialization JSONObjectWithData:snapshot options:0 error:nullptr] : nil;
        NSDictionary *response = Failure(@"Bridge unavailable; keep the draft");
        if (self->_ready && event && Clock::now() < deadline) {
            response = [self exchange:@{ @"version": @1, @"id": NSUUID.UUID.UUIDString,
                @"op": @"transform", @"event": event } deadline:deadline];
            if (![response[@"ok"] isEqual:@YES]) [self closeSocket];
        }
        dispatch_async(dispatch_get_main_queue(), ^{
            completion(Clock::now() >= deadline ? Failure(@"Late bridge result discarded; keep the draft") : response);
        });
    });
}

- (void)disconnect { dispatch_async(_queue, ^{ [self closeSocket]; }); }
- (void)dealloc { if (_socket >= 0) close(_socket); }
@end
