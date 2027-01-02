// SPDX-License-Identifier: GPL-3.0-or-later
#define _DARWIN_C_SOURCE
#import "VPHostProcess.h"
#include <sys/socket.h>
#include <poll.h>
#include <fcntl.h>
#include <unistd.h>
#include <chrono>
#include <cerrno>
#include <cstring>

using VPClock = std::chrono::steady_clock;
static NSDictionary *Failure(void) { return @{ @"ok": @NO, @"preserveDraft": @YES }; }
static BOOL Wait(int fd, short events, VPClock::time_point deadline) {
    while (true) {
        auto left = std::chrono::duration_cast<std::chrono::milliseconds>(deadline - VPClock::now()).count();
        if (left <= 0) return NO;
        pollfd item{fd, events, 0};
        int status = poll(&item, 1, static_cast<int>(left));
        if (status < 0 && errno == EINTR) continue;
        return status > 0 && (item.revents & events);
    }
}

@implementation VPHostProcess {
    NSURL *_runtime;
    NSURL *_script;
    NSString *_settings;
    NSString *_session;
    NSTask *_task;
    NSLock *_lock;
    int _socket;
    BOOL _ready;
}
- (instancetype)initWithRuntime:(NSURL *)runtime script:(NSURL *)script settings:(NSString *)settings {
    if ((self = [super init])) {
        _runtime = runtime; _script = script; _settings = settings;
        _session = NSUUID.UUID.UUIDString; _socket = -1; _lock = [NSLock new];
    }
    return self;
}
- (BOOL)ready { @synchronized(self) { return _ready; } }
- (void)setReady:(BOOL)value { @synchronized(self) { _ready = value; } }
- (void)closeLocked {
    [self setReady:NO];
    if (_socket >= 0) { shutdown(_socket, SHUT_RDWR); close(_socket); _socket = -1; }
    if (_task.running) [_task terminate];
}
- (NSDictionary *)exchange:(NSDictionary *)request timeout:(double)timeout {
    if (_socket < 0 || !_task.running) return Failure();
    NSMutableDictionary *envelope = [request mutableCopy];
    NSString *ident = NSUUID.UUID.UUIDString;
    envelope[@"version"] = @1; envelope[@"id"] = ident; envelope[@"session"] = _session;
    NSData *json = [NSJSONSerialization dataWithJSONObject:envelope options:0 error:nullptr];
    if (!json || json.length >= 65536) return Failure();
    NSMutableData *frame = [json mutableCopy]; [frame appendBytes:"\n" length:1];
    auto deadline = VPClock::now() + std::chrono::milliseconds(static_cast<int>(timeout * 1000));
    size_t written = 0;
    while (written < frame.length) {
        if (!Wait(_socket, POLLOUT, deadline)) return Failure();
        ssize_t count = send(_socket, static_cast<const char *>(frame.bytes) + written, frame.length - written, 0);
        if (count < 0 && (errno == EINTR || errno == EAGAIN)) continue;
        if (count <= 0) return Failure();
        written += static_cast<size_t>(count);
    }
    NSMutableData *response = [NSMutableData data];
    while (response.length < 65536) {
        if (!Wait(_socket, POLLIN, deadline)) return Failure();
        char buffer[4096];
        ssize_t count = recv(_socket, buffer, sizeof(buffer), 0);
        if (count < 0 && (errno == EINTR || errno == EAGAIN)) continue;
        if (count <= 0) return Failure();
        [response appendBytes:buffer length:static_cast<NSUInteger>(count)];
        if (response.length > 65536) return Failure();
        const char *bytes = static_cast<const char *>(response.bytes);
        const char *newline = static_cast<const char *>(memchr(bytes, '\n', response.length));
        if (!newline) continue;
        if (newline != bytes + response.length - 1 || VPClock::now() >= deadline) return Failure();
        id object = [NSJSONSerialization JSONObjectWithData:response options:0 error:nullptr];
        if (![object isKindOfClass:NSDictionary.class] || ![object[@"version"] isEqual:@1] ||
            ![object[@"id"] isEqual:ident]) return Failure();
        return object;
    }
    return Failure();
}
- (NSDictionary *)request:(NSDictionary *)request timeout:(double)timeout {
    if (!self.ready || ![_lock tryLock]) return Failure();
    NSDictionary *result;
    @try {
        result = [self exchange:request timeout:timeout];
        if (![result[@"ok"] isEqual:@YES]) [self closeLocked];
    } @catch (NSException *exception) { (void)exception; [self closeLocked]; result = Failure(); }
    @finally { [_lock unlock]; }
    return result;
}
- (void)start:(void (^)(NSDictionary *))completion {
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
        [self->_lock lock];
        NSDictionary *response = Failure();
        @try {
            [self closeLocked];
            int sockets[2];
            if (socketpair(AF_UNIX, SOCK_STREAM, 0, sockets) == 0) {
                self->_socket = sockets[0];
                int yes = 1;
                setsockopt(self->_socket, SOL_SOCKET, SO_NOSIGPIPE, &yes, sizeof(yes));
                fcntl(self->_socket, F_SETFL, O_NONBLOCK);
                fcntl(self->_socket, F_SETFD, FD_CLOEXEC);
                NSFileHandle *child = [[NSFileHandle alloc] initWithFileDescriptor:sockets[1] closeOnDealloc:YES];
                NSTask *task = [NSTask new];
                task.executableURL = self->_runtime;
                task.arguments = @[@"--jitless", self->_script.path, self->_settings];
                task.environment = @{ @"HOME": NSHomeDirectory(), @"PATH": @"/usr/bin:/bin", @"LANG": @"en_US.UTF-8" };
                task.standardInput = child; task.standardOutput = child; task.standardError = [NSFileHandle fileHandleWithNullDevice];
                self->_task = task;
                NSError *error = nil;
                BOOL launched = [task launchAndReturnError:&error];
                [child closeFile];
                if (launched) {
                    response = [self exchange:@{ @"op": @"hello" } timeout:8.0];
                    id result = response[@"result"];
                    BOOL valid = [result isKindOfClass:NSDictionary.class] && [result[@"version"] isEqual:@"0.0.11"] &&
                        [result[@"mode"] isEqual:@"appkit-plain-draft"] && [result[@"nativeHooksVerified"] isEqual:@NO];
                    [self setReady:[response[@"ok"] isEqual:@YES] && valid];
                }
            }
            if (!self.ready) [self closeLocked];
        } @catch (NSException *exception) { (void)exception; [self closeLocked]; }
        @finally { [self->_lock unlock]; }
        dispatch_async(dispatch_get_main_queue(), ^{ completion(response); });
    });
}
- (void)stop { dispatch_async(dispatch_get_global_queue(QOS_CLASS_UTILITY, 0), ^{
    [self->_lock lock]; [self closeLocked]; [self->_lock unlock];
}); }
- (void)dealloc { if (_socket >= 0) close(_socket); if (_task.running) [_task terminate]; }
@end
