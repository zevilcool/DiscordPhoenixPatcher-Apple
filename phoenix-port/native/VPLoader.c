// SPDX-License-Identifier: GPL-3.0-or-later
#define _POSIX_C_SOURCE 200809L
#if defined(__APPLE__)
#define _DARWIN_C_SOURCE
#endif
#include <errno.h>
#include <fcntl.h>
#include <pwd.h>
#include <pthread.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include <sys/stat.h>
#include <sys/types.h>
#include <time.h>
#include <unistd.h>

#ifndef VP_BUILD_ID
#define VP_BUILD_ID "unpackaged"
#endif

#if defined(VP_LOADER_TEST)
#define VP_MAPPED "false"
#define VP_BUILD_MODE "portable-test"
#else
#define VP_MAPPED "true"
#define VP_BUILD_MODE "macos-library"
#endif

#if defined(__APPLE__) && !defined(VP_LOADER_TEST)
#include <mach-o/dyld.h>
#endif

static int OpenDirectory(int parent, const char *name, bool private) {
    if (mkdirat(parent, name, 0700) != 0 && errno != EEXIST) return -1;
    int descriptor = openat(parent, name, O_RDONLY | O_DIRECTORY | O_CLOEXEC | O_NOFOLLOW);
    if (descriptor < 0) return -1;
    struct stat metadata;
    if (fstat(descriptor, &metadata) != 0 || metadata.st_uid != geteuid() ||
        (metadata.st_mode & 0022) != 0 || (private && (metadata.st_mode & 0077) != 0)) {
        close(descriptor);
        return -1;
    }
    return descriptor;
}

static int WriteReport(const char *home, bool mainNameMatched) {
    int descriptor = open(home, O_RDONLY | O_DIRECTORY | O_CLOEXEC | O_NOFOLLOW);
    if (descriptor < 0) return 1;
    struct stat metadata;
    if (fstat(descriptor, &metadata) != 0 || metadata.st_uid != geteuid() || (metadata.st_mode & 0022) != 0) {
        close(descriptor);
        return 1;
    }
    const char *components[] = { "Library", "Application Support", "VencordPhoenix" };
    for (size_t index = 0; index < sizeof(components) / sizeof(components[0]); index++) {
        int next = OpenDirectory(descriptor, components[index], index == 2);
        close(descriptor);
        if (next < 0) return 1;
        descriptor = next;
    }
    struct timespec now;
    if (clock_gettime(CLOCK_REALTIME, &now) != 0) { close(descriptor); return 1; }
    char name[128];
    int length = snprintf(name, sizeof(name), "loader-%ld-%lld-%ld.json",
        (long)getpid(), (long long)now.tv_sec, now.tv_nsec);
    if (length < 0 || (size_t)length >= sizeof(name)) { close(descriptor); return 1; }
    int report = openat(descriptor, name, O_WRONLY | O_CREAT | O_EXCL | O_CLOEXEC | O_NOFOLLOW, 0600);
    if (report < 0) { close(descriptor); return 1; }
    char body[1024];
    length = snprintf(body, sizeof(body),
        "{\n  \"schemaVersion\": 1,\n  \"kind\": \"direct-loader-bootstrap\",\n"
        "  \"loaderVersion\": \"0.0.11\",\n  \"libraryMappedIntoProcess\": " VP_MAPPED ",\n"
        "  \"buildMode\": \"" VP_BUILD_MODE "\",\n"
        "  \"buildId\": \"" VP_BUILD_ID "\",\n"
        "  \"phoenixExecutableNameMatched\": %s,\n  \"pid\": %ld,\n"
        "  \"createdAtUnix\": %lld,\n  \"nativeHooksVerified\": false,\n"
        "  \"verifiedPhoenixPlugins\": 0,\n  \"capabilities\": []\n}\n",
        mainNameMatched ? "true" : "false", (long)getpid(), (long long)now.tv_sec);
    bool ok = length > 0 && (size_t)length < sizeof(body);
    size_t offset = 0;
    while (ok && offset < (size_t)length) {
        ssize_t count = write(report, body + offset, (size_t)length - offset);
        if (count < 0 && errno == EINTR) continue;
        if (count <= 0) { ok = false; break; }
        offset += (size_t)count;
    }
    if (ok && fsync(report) != 0) ok = false;
    if (close(report) != 0) ok = false;
    if (!ok) unlinkat(descriptor, name, 0);
    close(descriptor);
    return ok ? 0 : 1;
}

#if defined(VP_LOADER_TEST)
int main(int argc, const char *argv[]) {
    return argc == 2 ? WriteReport(argv[1], false) : 2;
}
#elif defined(__APPLE__)
__attribute__((visibility("default"))) unsigned VPStandaloneLoaderABIVersion(void) { return 1; }

static void *RunLoader(void *unused) {
    (void)unused;
    struct passwd entry;
    struct passwd *result = NULL;
    char scratch[16384];
    if (getpwuid_r(geteuid(), &entry, scratch, sizeof(scratch), &result) != 0 ||
        !result || !result->pw_dir) return NULL;
    char executable[4096];
    uint32_t size = sizeof(executable);
    bool matched = false;
    if (_NSGetExecutablePath(executable, &size) == 0) {
        const char *leaf = strrchr(executable, '/');
        matched = strcmp(leaf ? leaf + 1 : executable, "Discord Development") == 0;
    }
    (void)WriteReport(result->pw_dir, matched);
    return NULL;
}

__attribute__((constructor)) static void InitializeLoader(void) {
    pthread_t worker;
    if (pthread_create(&worker, NULL, RunLoader, NULL) == 0) (void)pthread_detach(worker);
#if defined(VP_NATIVE_INTEGRATION)
    extern void VPStartIntegration(void);
    VPStartIntegration();
#endif
}
#else
#error Build the loader on macOS, or define VP_LOADER_TEST for the portable report tests.
#endif
