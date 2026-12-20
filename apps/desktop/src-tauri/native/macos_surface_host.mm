#import <Cocoa/Cocoa.h>
#import <CoreVideo/CoreVideo.h>
#import <IOSurface/IOSurface.h>
#import <QuartzCore/QuartzCore.h>

#include <algorithm>
#include <atomic>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <memory>

@interface GSUnitySurfaceView : NSView
@end

@implementation GSUnitySurfaceView

- (NSView*)hitTest:(NSPoint)point {
    (void)point;
    return nil;
}

- (BOOL)acceptsFirstMouse:(NSEvent*)event {
    (void)event;
    return NO;
}

- (BOOL)mouseDownCanMoveWindow {
    return NO;
}

- (BOOL)wantsUpdateLayer {
    return NO;
}

@end

namespace {

struct GsMacosSurfaceHostInner {
    GSUnitySurfaceView* view = nil;
    CALayer* surface_layer = nil;
    CVDisplayLinkRef display_link = nullptr;
    std::shared_ptr<GsMacosSurfaceHostInner>* callback_ctx = nullptr;
    id<NSObject> miniaturize_observer = nil;
    id<NSObject> deminiaturize_observer = nil;

    std::atomic<uint32_t> active_surface_id{0};
    std::atomic<int32_t> flipped_y{0};
    std::atomic<bool> visible{false};
    std::atomic<bool> window_miniaturized{false};
    std::atomic<bool> link_running{false};
    std::atomic<bool> stopped{false};
    std::atomic<bool> frame_pending{false};

    uint32_t bound_surface_id = 0;
    int32_t bound_flipped_y = -1;
};

void WriteErr(char* err_buf, int32_t err_buf_len, const char* msg) {
    if (!err_buf || err_buf_len <= 0 || !msg) return;
    std::snprintf(err_buf, static_cast<size_t>(err_buf_len), "%s", msg);
}

void RunOnMainSync(void (^block)(void)) {
    if ([NSThread isMainThread]) {
        block();
    } else {
        dispatch_sync(dispatch_get_main_queue(), block);
    }
}

void StopDisplayLinkOnMain(const std::shared_ptr<GsMacosSurfaceHostInner>& inner, bool release_link) {
    if (!inner || !inner->display_link) return;
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
    if (inner->link_running.load(std::memory_order_acquire)) {
        CVDisplayLinkStop(inner->display_link);
        inner->link_running.store(false, std::memory_order_release);
    }
    if (release_link) {
        CVDisplayLinkRelease(inner->display_link);
        inner->display_link = nullptr;
        delete inner->callback_ctx;
        inner->callback_ctx = nullptr;
    }
#pragma clang diagnostic pop
}

void StartDisplayLinkIfNeededOnMain(const std::shared_ptr<GsMacosSurfaceHostInner>& inner) {
    if (!inner || !inner->display_link || inner->stopped.load(std::memory_order_acquire)) {
        return;
    }
    if (!inner->visible.load(std::memory_order_acquire) ||
        inner->window_miniaturized.load(std::memory_order_acquire)) {
        return;
    }
    if (inner->link_running.load(std::memory_order_acquire)) {
        return;
    }
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
    CVReturn status = CVDisplayLinkStart(inner->display_link);
#pragma clang diagnostic pop
    if (status == kCVReturnSuccess) {
        inner->link_running.store(true, std::memory_order_release);
    }
}

void ApplySurfaceFrameOnMain(const std::shared_ptr<GsMacosSurfaceHostInner>& inner) {
    if (!inner || inner->stopped.load(std::memory_order_acquire)) return;
    if (!inner->view || !inner->surface_layer) return;

    const uint32_t sid = inner->active_surface_id.load(std::memory_order_acquire);
    const int32_t flip = inner->flipped_y.load(std::memory_order_acquire);
    if (sid == 0 || !inner->visible.load(std::memory_order_acquire) ||
        inner->window_miniaturized.load(std::memory_order_acquire)) {
        return;
    }

    IOSurfaceRef surface = IOSurfaceLookup(sid);
    [CATransaction begin];
    [CATransaction setDisableActions:YES];
    if (surface != nullptr) {
        id surface_obj = CFBridgingRelease(surface);
        inner->surface_layer.contents = surface_obj;
        if (inner->bound_surface_id == sid) {
            [inner->surface_layer setNeedsDisplay];
        }
        inner->bound_surface_id = sid;
    } else {
        inner->surface_layer.contents = nil;
        inner->bound_surface_id = 0;
    }

    if (inner->bound_flipped_y != flip) {
        inner->surface_layer.transform =
            (flip != 0) ? CATransform3DMakeScale(1.0, -1.0, 1.0) : CATransform3DIdentity;
        inner->bound_flipped_y = flip;
    }
    [CATransaction commit];
}

void ApplyRectOnMain(
    const std::shared_ptr<GsMacosSurfaceHostInner>& inner,
    double x,
    double y,
    double width,
    double height,
    double dpr,
    int32_t visible
) {
    if (!inner || inner->stopped.load(std::memory_order_acquire)) return;
    if (!inner->view || !inner->surface_layer) return;

    NSView* parent_view = inner->view.superview;
    if (!parent_view) return;

    const double content_h = std::max(0.0, static_cast<double>(NSHeight(parent_view.bounds)));
    const double safe_x = std::isfinite(x) ? x : 0.0;
    const double safe_y = std::isfinite(y) ? y : 0.0;
    const double safe_w = (std::isfinite(width) && width > 0.0) ? width : 0.0;
    const double safe_h = (std::isfinite(height) && height > 0.0) ? height : 0.0;
    const double ns_y = content_h - safe_y - safe_h;
    const BOOL should_show = (visible != 0) && safe_w > 0.0 && safe_h > 0.0;
    const BOOL miniaturized = inner->window_miniaturized.load(std::memory_order_acquire) ? YES : NO;
    const BOOL effective_show = should_show && !miniaturized;

    CGFloat scale = 2.0;
    if (std::isfinite(dpr) && dpr > 0.0) {
        scale = static_cast<CGFloat>(dpr);
    } else if (inner->view.window && inner->view.window.backingScaleFactor > 0.0) {
        scale = inner->view.window.backingScaleFactor;
    }

    [CATransaction begin];
    [CATransaction setDisableActions:YES];
    inner->view.frame = NSMakeRect(safe_x, ns_y, safe_w, safe_h);
    inner->view.hidden = !effective_show;
    inner->surface_layer.bounds = CGRectMake(0.0, 0.0, safe_w, safe_h);
    inner->surface_layer.position = CGPointMake(safe_w * 0.5, safe_h * 0.5);
    inner->surface_layer.contentsScale = scale;
    [CATransaction commit];

    inner->visible.store(should_show == YES, std::memory_order_release);
    if (effective_show) {
        ApplySurfaceFrameOnMain(inner);
        StartDisplayLinkIfNeededOnMain(inner);
    } else {
        StopDisplayLinkOnMain(inner, false);
    }
}

void UnregisterWindowObserversOnMain(const std::shared_ptr<GsMacosSurfaceHostInner>& inner) {
    if (!inner) return;
    NSNotificationCenter* nc = [NSNotificationCenter defaultCenter];
    if (inner->miniaturize_observer) {
        [nc removeObserver:inner->miniaturize_observer];
        inner->miniaturize_observer = nil;
    }
    if (inner->deminiaturize_observer) {
        [nc removeObserver:inner->deminiaturize_observer];
        inner->deminiaturize_observer = nil;
    }
}

void RegisterWindowObserversOnMain(
    const std::shared_ptr<GsMacosSurfaceHostInner>& inner,
    NSWindow* window
) {
    if (!inner || !window) return;
    NSNotificationCenter* nc = [NSNotificationCenter defaultCenter];
    std::weak_ptr<GsMacosSurfaceHostInner> weak_inner = inner;

    inner->miniaturize_observer = [nc addObserverForName:NSWindowWillMiniaturizeNotification
                                                  object:window
                                                   queue:[NSOperationQueue mainQueue]
                                              usingBlock:^(NSNotification* /*note*/) {
                                                  auto locked = weak_inner.lock();
                                                  if (!locked || locked->stopped.load(std::memory_order_acquire)) {
                                                      return;
                                                  }
                                                  locked->window_miniaturized.store(true, std::memory_order_release);
                                                  StopDisplayLinkOnMain(locked, false);
                                                  if (locked->view) {
                                                      locked->view.hidden = YES;
                                                  }
                                              }];

    inner->deminiaturize_observer = [nc addObserverForName:NSWindowDidDeminiaturizeNotification
                                                    object:window
                                                     queue:[NSOperationQueue mainQueue]
                                                usingBlock:^(NSNotification* /*note*/) {
                                                    auto locked = weak_inner.lock();
                                                    if (!locked || locked->stopped.load(std::memory_order_acquire)) {
                                                        return;
                                                    }
                                                    locked->window_miniaturized.store(false, std::memory_order_release);
                                                    const bool should_show =
                                                        locked->visible.load(std::memory_order_acquire);
                                                    if (locked->view) {
                                                        locked->view.hidden = !should_show;
                                                    }
                                                    if (should_show) {
                                                        ApplySurfaceFrameOnMain(locked);
                                                        StartDisplayLinkIfNeededOnMain(locked);
                                                    }
                                                }];
}

CVReturn DisplayLinkCallback(
    CVDisplayLinkRef /*display_link*/,
    const CVTimeStamp* /*in_now*/,
    const CVTimeStamp* /*in_output_time*/,
    CVOptionFlags /*flags_in*/,
    CVOptionFlags* /*flags_out*/,
    void* display_link_context
) {
    if (!display_link_context) return kCVReturnSuccess;
    auto* holder = static_cast<std::shared_ptr<GsMacosSurfaceHostInner>*>(display_link_context);
    std::shared_ptr<GsMacosSurfaceHostInner> inner = *holder;
    if (!inner || inner->stopped.load(std::memory_order_acquire)) {
        return kCVReturnSuccess;
    }
    if (!inner->visible.load(std::memory_order_acquire) ||
        inner->window_miniaturized.load(std::memory_order_acquire)) {
        return kCVReturnSuccess;
    }
    bool expected = false;
    if (!inner->frame_pending.compare_exchange_strong(expected, true, std::memory_order_acq_rel)) {
        return kCVReturnSuccess;
    }
    dispatch_async(dispatch_get_main_queue(), ^{
        inner->frame_pending.store(false, std::memory_order_release);
        if (inner->stopped.load(std::memory_order_acquire)) {
            return;
        }
        ApplySurfaceFrameOnMain(inner);
    });
    return kCVReturnSuccess;
}

}  // namespace

struct GsMacosSurfaceHost {
    std::shared_ptr<GsMacosSurfaceHostInner> inner;
};

extern "C" {

GsMacosSurfaceHost* gs_macos_surface_attach(
    void* ns_view_ptr,
    uint32_t surface_id,
    int32_t flipped_y,
    double x,
    double y,
    double width,
    double height,
    double dpr,
    int32_t visible,
    char* err_buf,
    int32_t err_buf_len
) {
    if (!ns_view_ptr) {
        WriteErr(err_buf, err_buf_len, "missing NSView handle");
        return nullptr;
    }
    if (surface_id == 0) {
        WriteErr(err_buf, err_buf_len, "IOSurface ID must be > 0");
        return nullptr;
    }

    IOSurfaceRef probe = IOSurfaceLookup(surface_id);
    if (!probe) {
        WriteErr(err_buf, err_buf_len, "IOSurfaceLookup failed for surface ID");
        return nullptr;
    }
    CFRelease(probe);

    auto* host = new GsMacosSurfaceHost{std::make_shared<GsMacosSurfaceHostInner>()};
    auto inner = host->inner;
    inner->active_surface_id.store(surface_id, std::memory_order_release);
    inner->flipped_y.store(flipped_y != 0 ? 1 : 0, std::memory_order_release);

    __block bool ok = false;
    RunOnMainSync(^{
        NSView* base_view = (__bridge NSView*)ns_view_ptr;
        NSView* host_view =
            (base_view.window && base_view.window.contentView) ? base_view.window.contentView : base_view;
        if (!host_view) {
            WriteErr(err_buf, err_buf_len, "unable to resolve host NSView contentView");
            return;
        }

        host_view.wantsLayer = YES;

        GSUnitySurfaceView* view = [[GSUnitySurfaceView alloc] initWithFrame:NSZeroRect];
        view.wantsLayer = YES;
        view.layerContentsRedrawPolicy = NSViewLayerContentsRedrawOnSetNeedsDisplay;
        view.hidden = YES;

        CALayer* backing = view.layer;
        if (!backing) {
            WriteErr(err_buf, err_buf_len, "failed to create backing CALayer");
            return;
        }
        backing.masksToBounds = YES;
        backing.opaque = NO;

        CALayer* surface_layer = [CALayer layer];
        surface_layer.anchorPoint = CGPointMake(0.5, 0.5);
        surface_layer.contentsGravity = kCAGravityResize;
        surface_layer.opaque = NO;
        surface_layer.masksToBounds = YES;
        [backing addSublayer:surface_layer];

        [host_view addSubview:view positioned:NSWindowAbove relativeTo:nil];

        CVDisplayLinkRef link = nullptr;
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
        CVReturn link_status = CVDisplayLinkCreateWithActiveCGDisplays(&link);
        if (link_status != kCVReturnSuccess || !link) {
            [surface_layer removeFromSuperlayer];
            [view removeFromSuperview];
            WriteErr(err_buf, err_buf_len, "CVDisplayLinkCreateWithActiveCGDisplays failed");
            return;
        }
        auto* ctx = new std::shared_ptr<GsMacosSurfaceHostInner>(inner);
        link_status = CVDisplayLinkSetOutputCallback(link, &DisplayLinkCallback, ctx);
        if (link_status != kCVReturnSuccess) {
            CVDisplayLinkRelease(link);
            delete ctx;
            [surface_layer removeFromSuperlayer];
            [view removeFromSuperview];
            WriteErr(err_buf, err_buf_len, "CVDisplayLinkSetOutputCallback failed");
            return;
        }
#pragma clang diagnostic pop

        inner->view = view;
        inner->surface_layer = surface_layer;
        inner->display_link = link;
        inner->callback_ctx = ctx;

        NSWindow* parent_window = host_view.window;
        if (parent_window) {
            inner->window_miniaturized.store(parent_window.miniaturized == YES, std::memory_order_release);
            RegisterWindowObserversOnMain(inner, parent_window);
        }

        ApplyRectOnMain(inner, x, y, width, height, dpr, visible);
        ok = true;
    });

    if (!ok) {
        inner->stopped.store(true, std::memory_order_release);
        delete host;
        return nullptr;
    }
    return host;
}

int32_t gs_macos_surface_update(
    GsMacosSurfaceHost* host,
    uint32_t surface_id,
    int32_t flipped_y,
    double x,
    double y,
    double width,
    double height,
    double dpr,
    int32_t visible
) {
    if (!host || !host->inner || surface_id == 0) return -1;
    IOSurfaceRef probe = IOSurfaceLookup(surface_id);
    if (!probe) return -2;
    CFRelease(probe);

    auto inner = host->inner;
    inner->active_surface_id.store(surface_id, std::memory_order_release);
    inner->flipped_y.store(flipped_y != 0 ? 1 : 0, std::memory_order_release);

    RunOnMainSync(^{
        if (inner->stopped.load(std::memory_order_acquire)) return;
        ApplyRectOnMain(inner, x, y, width, height, dpr, visible);
    });
    return 0;
}

int32_t gs_macos_surface_update_rect(
    GsMacosSurfaceHost* host,
    double x,
    double y,
    double width,
    double height,
    double dpr,
    int32_t visible
) {
    if (!host || !host->inner) return -1;
    auto inner = host->inner;
    RunOnMainSync(^{
        if (inner->stopped.load(std::memory_order_acquire)) return;
        ApplyRectOnMain(inner, x, y, width, height, dpr, visible);
    });
    return 0;
}

void gs_macos_surface_detach(GsMacosSurfaceHost* host) {
    if (!host) return;
    auto inner = host->inner;
    if (inner) {
        inner->stopped.store(true, std::memory_order_release);
        RunOnMainSync(^{
            UnregisterWindowObserversOnMain(inner);
            StopDisplayLinkOnMain(inner, true);
            if (inner->surface_layer) {
                [CATransaction begin];
                [CATransaction setDisableActions:YES];
                inner->surface_layer.contents = nil;
                [CATransaction commit];
                [inner->surface_layer removeFromSuperlayer];
                inner->surface_layer = nil;
            }
            if (inner->view) {
                [inner->view removeFromSuperview];
                inner->view = nil;
            }
        });
    }
    delete host;
}

}  // extern "C"
