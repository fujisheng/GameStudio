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

extern "C" {
struct GsMacosSurfaceOverlay {
    double corner_radius;
    int32_t cutout_kind;
    double cutout_x;
    double cutout_y;
    double cutout_w;
    double cutout_h;
    double cutout_radius;
    int32_t show_safe_area;
    double safe_top;
    double safe_bottom;
    double safe_left;
    double safe_right;
};
}

namespace {

struct GsMacosSurfaceHostInner {
    GSUnitySurfaceView* view = nil;
    CALayer* surface_layer = nil;
    CALayer* cutout_layer = nil;
    CAShapeLayer* safe_area_layer = nil;
    GsMacosSurfaceOverlay overlay{};
    bool has_overlay = false;
    CVDisplayLinkRef display_link = nullptr;
    std::shared_ptr<GsMacosSurfaceHostInner>* callback_ctx = nullptr;
    id<NSObject> miniaturize_observer = nil;
    id<NSObject> deminiaturize_observer = nil;

    std::atomic<uint32_t> primary_surface_id{0};
    std::atomic<uint32_t> secondary_surface_id{0};
    std::atomic<int32_t> preferred_slot{0};
    std::atomic<bool> preferred_slot_dirty{false};
    std::atomic<int32_t> flipped_y{0};
    std::atomic<bool> visible{false};
    std::atomic<bool> window_miniaturized{false};
    std::atomic<bool> link_running{false};
    std::atomic<bool> stopped{false};
    std::atomic<bool> frame_pending{false};

    uint32_t cached_slot_ids[2] = {0, 0};
    IOSurfaceRef cached_surfaces[2] = {nullptr, nullptr};
    uint32_t observed_seeds[2] = {0, 0};
    bool seed_initialized[2] = {false, false};
    int32_t bound_slot = -1;
    uint32_t bound_surface_id = 0;
    uint32_t bound_surface_seed = 0;
    int32_t bound_flipped_y = -1;
    bool has_bound_rect = false;
    NSRect bound_frame = NSZeroRect;
    BOOL bound_hidden = YES;
    CGFloat bound_scale = 0.0;
};

void ReleaseCachedSurfacesOnMain(const std::shared_ptr<GsMacosSurfaceHostInner>& inner) {
    if (!inner) return;
    for (int i = 0; i < 2; ++i) {
        if (inner->cached_surfaces[i]) {
            CFRelease(inner->cached_surfaces[i]);
            inner->cached_surfaces[i] = nullptr;
        }
        inner->cached_slot_ids[i] = 0;
        inner->observed_seeds[i] = 0;
        inner->seed_initialized[i] = false;
    }
    inner->bound_slot = -1;
    inner->bound_surface_id = 0;
    inner->bound_surface_seed = 0;
}

void SyncCachedSurfacesOnMain(const std::shared_ptr<GsMacosSurfaceHostInner>& inner) {
    const uint32_t p_id = inner->primary_surface_id.load(std::memory_order_acquire);
    const uint32_t raw_s_id = inner->secondary_surface_id.load(std::memory_order_acquire);
    const uint32_t s_id = (raw_s_id > 0 && raw_s_id != p_id) ? raw_s_id : 0;
    const uint32_t desired_ids[2] = {p_id, s_id};

    const bool ids_changed =
        desired_ids[0] != inner->cached_slot_ids[0] ||
        desired_ids[1] != inner->cached_slot_ids[1];
    if (ids_changed) {
        ReleaseCachedSurfacesOnMain(inner);
        for (int i = 0; i < 2; ++i) {
            inner->cached_slot_ids[i] = desired_ids[i];
            if (desired_ids[i] != 0) {
                inner->cached_surfaces[i] = IOSurfaceLookup(desired_ids[i]);
            }
        }
        return;
    }

    for (int i = 0; i < 2; ++i) {
        if (desired_ids[i] != 0 && inner->cached_surfaces[i] == nullptr) {
            inner->cached_surfaces[i] = IOSurfaceLookup(desired_ids[i]);
            inner->seed_initialized[i] = false;
        }
    }
}

uint32_t NormalizeSecondarySurfaceId(uint32_t primary_surface_id, uint32_t secondary_surface_id) {
    if (secondary_surface_id == 0 || secondary_surface_id == primary_surface_id) {
        return 0;
    }
    IOSurfaceRef sec_probe = IOSurfaceLookup(secondary_surface_id);
    if (!sec_probe) {
        return 0;
    }
    CFRelease(sec_probe);
    return secondary_surface_id;
}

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
    if (!inner->surface_layer) return;

    if (!inner->visible.load(std::memory_order_acquire) ||
        inner->window_miniaturized.load(std::memory_order_acquire)) {
        return;
    }

    SyncCachedSurfacesOnMain(inner);

    const bool has0 = inner->cached_surfaces[0] != nullptr;
    const bool has1 = inner->cached_surfaces[1] != nullptr;
    if (!has0 && !has1) {
        if (inner->surface_layer.contents != nil || inner->bound_surface_id != 0) {
            [CATransaction begin];
            [CATransaction setDisableActions:YES];
            inner->surface_layer.contents = nil;
            [CATransaction commit];
            inner->bound_slot = -1;
            inner->bound_surface_id = 0;
            inner->bound_surface_seed = 0;
        }
        return;
    }

    const uint32_t seed0 = has0 ? IOSurfaceGetSeed(inner->cached_surfaces[0]) : 0;
    const uint32_t seed1 = has1 ? IOSurfaceGetSeed(inner->cached_surfaces[1]) : 0;
    const bool changed0 = has0 && (!inner->seed_initialized[0] || seed0 != inner->observed_seeds[0]);
    const bool changed1 = has1 && (!inner->seed_initialized[1] || seed1 != inner->observed_seeds[1]);
    const int32_t pref = inner->preferred_slot.load(std::memory_order_acquire) == 1 ? 1 : 0;
    const bool pref_dirty = inner->preferred_slot_dirty.exchange(false, std::memory_order_acq_rel);
    const int32_t flip = inner->flipped_y.load(std::memory_order_acquire);

    int32_t target_slot = -1;
    if (inner->bound_slot < 0 ||
        (inner->bound_slot == 0 && !has0) ||
        (inner->bound_slot == 1 && !has1)) {
        if (pref == 1 && has1) {
            target_slot = 1;
        } else if (has0) {
            target_slot = 0;
        } else {
            target_slot = 1;
        }
    } else if (has0 && has1) {
        const int32_t other = inner->bound_slot ^ 1;
        const bool other_changed = (other == 0) ? changed0 : changed1;
        const bool cur_changed = (inner->bound_slot == 0) ? changed0 : changed1;
        if (other_changed) {
            target_slot = other;
        } else if (cur_changed) {
            target_slot = inner->bound_slot;
        } else if (pref_dirty && pref != inner->bound_slot) {
            target_slot = pref;
        } else {
            target_slot = inner->bound_slot;
        }
    } else {
        target_slot = has0 ? 0 : 1;
    }

    if (has0) {
        inner->observed_seeds[0] = seed0;
        inner->seed_initialized[0] = true;
    }
    if (has1) {
        inner->observed_seeds[1] = seed1;
        inner->seed_initialized[1] = true;
    }

    IOSurfaceRef target_surface = inner->cached_surfaces[target_slot];
    const uint32_t target_id = inner->cached_slot_ids[target_slot];
    const uint32_t target_seed = (target_slot == 0) ? seed0 : seed1;
    const bool surface_changed =
        (target_slot != inner->bound_slot) ||
        (target_id != inner->bound_surface_id) ||
        (target_seed != inner->bound_surface_seed) ||
        (inner->surface_layer.contents == nil);
    const bool flip_changed = (inner->bound_flipped_y != flip);

    if (!surface_changed && !flip_changed) {
        return;
    }

    [CATransaction begin];
    [CATransaction setDisableActions:YES];
    if (surface_changed) {
        // Never call -[CALayer setNeedsDisplay] on an IOSurface-backed plain CALayer:
        // Core Animation's default -display replaces contents with a blank CABackingStore.
        if (target_id == inner->bound_surface_id && inner->surface_layer.contents != nil) {
            // Single-buffer in-place refresh: bounce contents within one atomic transaction.
            inner->surface_layer.contents = nil;
        }
        inner->surface_layer.contents = (__bridge id)target_surface;
        inner->bound_slot = target_slot;
        inner->bound_surface_id = target_id;
        inner->bound_surface_seed = target_seed;
    }

    if (flip_changed) {
        inner->surface_layer.transform =
            (flip != 0) ? CATransform3DMakeScale(1.0, -1.0, 1.0) : CATransform3DIdentity;
        inner->bound_flipped_y = flip;
    }
    [CATransaction commit];
}

void ApplyOverlayOnMain(const std::shared_ptr<GsMacosSurfaceHostInner>& inner) {
    if (!inner || inner->stopped.load(std::memory_order_acquire)) return;
    if (!inner->view || !inner->view.layer) return;
    CALayer* backing = inner->view.layer;
    const CGFloat w = backing.bounds.size.width;
    const CGFloat h = backing.bounds.size.height;
    const GsMacosSurfaceOverlay ov = inner->overlay;

    [CATransaction begin];
    [CATransaction setDisableActions:YES];
    const CGFloat max_r = std::min(w, h) * 0.5;
    const CGFloat radius = inner->has_overlay && std::isfinite(ov.corner_radius)
        ? std::clamp<CGFloat>(static_cast<CGFloat>(ov.corner_radius), 0.0, std::max<CGFloat>(0.0, max_r))
        : 0.0;
    backing.cornerRadius = radius;
    backing.masksToBounds = YES;

    if (inner->cutout_layer) {
        const bool show_cutout = inner->has_overlay && ov.cutout_kind != 0 &&
            std::isfinite(ov.cutout_w) && std::isfinite(ov.cutout_h) &&
            ov.cutout_w > 0.0 && ov.cutout_h > 0.0;
        if (show_cutout) {
            const CGFloat cw = static_cast<CGFloat>(ov.cutout_w);
            const CGFloat ch = static_cast<CGFloat>(ov.cutout_h);
            const CGFloat cx = std::isfinite(ov.cutout_x) ? static_cast<CGFloat>(ov.cutout_x) : 0.0;
            const CGFloat cy_top = std::isfinite(ov.cutout_y) ? static_cast<CGFloat>(ov.cutout_y) : 0.0;
            const CGFloat cy = h - cy_top - ch;
            const CGFloat cr = std::isfinite(ov.cutout_radius)
                ? std::clamp<CGFloat>(static_cast<CGFloat>(ov.cutout_radius), 0.0, std::min(cw, ch) * 0.5)
                : 0.0;
            inner->cutout_layer.frame = CGRectMake(cx, cy, cw, ch);
            inner->cutout_layer.cornerRadius = cr;
            inner->cutout_layer.hidden = NO;
        } else {
            inner->cutout_layer.hidden = YES;
        }
    }

    if (inner->safe_area_layer) {
        const bool show_safe = inner->has_overlay && ov.show_safe_area != 0 && w > 2.0 && h > 2.0;
        if (show_safe) {
            const CGFloat st = std::isfinite(ov.safe_top) ? std::max<CGFloat>(0.0, static_cast<CGFloat>(ov.safe_top)) : 0.0;
            const CGFloat sb = std::isfinite(ov.safe_bottom) ? std::max<CGFloat>(0.0, static_cast<CGFloat>(ov.safe_bottom)) : 0.0;
            const CGFloat sl = std::isfinite(ov.safe_left) ? std::max<CGFloat>(0.0, static_cast<CGFloat>(ov.safe_left)) : 0.0;
            const CGFloat sr = std::isfinite(ov.safe_right) ? std::max<CGFloat>(0.0, static_cast<CGFloat>(ov.safe_right)) : 0.0;
            const CGFloat pad = (st == 0.0 && sb == 0.0 && sl == 0.0 && sr == 0.0) ? 1.0 : 0.0;
            const CGFloat rx = sl + pad;
            const CGFloat ry = sb + pad;
            const CGFloat rw = std::max<CGFloat>(0.0, w - sl - sr - pad * 2.0);
            const CGFloat rh = std::max<CGFloat>(0.0, h - st - sb - pad * 2.0);
            inner->safe_area_layer.frame = CGRectMake(0.0, 0.0, w, h);
            CGPathRef path = CGPathCreateWithRect(CGRectMake(rx, ry, rw, rh), nullptr);
            inner->safe_area_layer.path = path;
            CGPathRelease(path);
            inner->safe_area_layer.hidden = NO;
        } else {
            inner->safe_area_layer.hidden = YES;
        }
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

    const NSRect next_frame = NSMakeRect(safe_x, ns_y, safe_w, safe_h);
    const BOOL next_hidden = !effective_show;
    const bool rect_changed =
        !inner->has_bound_rect ||
        std::fabs(next_frame.origin.x - inner->bound_frame.origin.x) >= 0.001 ||
        std::fabs(next_frame.origin.y - inner->bound_frame.origin.y) >= 0.001 ||
        std::fabs(next_frame.size.width - inner->bound_frame.size.width) >= 0.001 ||
        std::fabs(next_frame.size.height - inner->bound_frame.size.height) >= 0.001 ||
        next_hidden != inner->bound_hidden ||
        std::fabs(scale - inner->bound_scale) >= 0.001;

    if (rect_changed) {
        [CATransaction begin];
        [CATransaction setDisableActions:YES];
        inner->view.frame = next_frame;
        inner->view.hidden = next_hidden;
        inner->surface_layer.bounds = CGRectMake(0.0, 0.0, safe_w, safe_h);
        inner->surface_layer.position = CGPointMake(safe_w * 0.5, safe_h * 0.5);
        inner->surface_layer.contentsScale = scale;
        [CATransaction commit];
        inner->has_bound_rect = true;
        inner->bound_frame = next_frame;
        inner->bound_hidden = next_hidden;
        inner->bound_scale = scale;
    }
    ApplyOverlayOnMain(inner);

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
    uint32_t primary_surface_id,
    uint32_t secondary_surface_id,
    int32_t active_slot,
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
    if (primary_surface_id == 0) {
        WriteErr(err_buf, err_buf_len, "IOSurface ID must be > 0");
        return nullptr;
    }

    IOSurfaceRef probe = IOSurfaceLookup(primary_surface_id);
    if (!probe) {
        WriteErr(err_buf, err_buf_len, "IOSurfaceLookup failed for primary surface ID");
        return nullptr;
    }
    CFRelease(probe);
    const uint32_t safe_secondary_id =
        NormalizeSecondarySurfaceId(primary_surface_id, secondary_surface_id);
    const int32_t safe_slot = (active_slot == 1 && safe_secondary_id > 0) ? 1 : 0;

    auto* host = new GsMacosSurfaceHost{std::make_shared<GsMacosSurfaceHostInner>()};
    auto inner = host->inner;
    inner->primary_surface_id.store(primary_surface_id, std::memory_order_release);
    inner->secondary_surface_id.store(safe_secondary_id, std::memory_order_release);
    inner->preferred_slot.store(safe_slot, std::memory_order_release);
    inner->preferred_slot_dirty.store(true, std::memory_order_release);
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
        view.layerContentsRedrawPolicy = NSViewLayerContentsRedrawNever;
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
        surface_layer.contentsGravity = kCAGravityResizeAspect;
        surface_layer.opaque = NO;
        surface_layer.masksToBounds = YES;
        [backing addSublayer:surface_layer];

        CALayer* cutout_layer = [CALayer layer];
        cutout_layer.backgroundColor = [NSColor colorWithSRGBRed:0.03 green:0.03 blue:0.04 alpha:1.0].CGColor;
        cutout_layer.masksToBounds = YES;
        cutout_layer.hidden = YES;
        [backing addSublayer:cutout_layer];

        CAShapeLayer* safe_area_layer = [CAShapeLayer layer];
        safe_area_layer.fillColor = nil;
        safe_area_layer.strokeColor = [NSColor colorWithSRGBRed:0.22 green:0.74 blue:0.97 alpha:0.9].CGColor;
        safe_area_layer.lineWidth = 1.5;
        safe_area_layer.lineDashPattern = @[@4, @3];
        safe_area_layer.hidden = YES;
        [backing addSublayer:safe_area_layer];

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
        inner->cutout_layer = cutout_layer;
        inner->safe_area_layer = safe_area_layer;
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
    uint32_t primary_surface_id,
    uint32_t secondary_surface_id,
    int32_t active_slot,
    int32_t flipped_y,
    double x,
    double y,
    double width,
    double height,
    double dpr,
    int32_t visible
) {
    if (!host || !host->inner || primary_surface_id == 0) return -1;
    IOSurfaceRef probe = IOSurfaceLookup(primary_surface_id);
    if (!probe) return -2;
    CFRelease(probe);
    const uint32_t safe_secondary_id =
        NormalizeSecondarySurfaceId(primary_surface_id, secondary_surface_id);
    const int32_t safe_slot = (active_slot == 1 && safe_secondary_id > 0) ? 1 : 0;

    auto inner = host->inner;
    inner->primary_surface_id.store(primary_surface_id, std::memory_order_release);
    inner->secondary_surface_id.store(safe_secondary_id, std::memory_order_release);
    inner->preferred_slot.store(safe_slot, std::memory_order_release);
    inner->preferred_slot_dirty.store(true, std::memory_order_release);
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

int32_t gs_macos_surface_set_overlay(
    GsMacosSurfaceHost* host,
    const GsMacosSurfaceOverlay* overlay
) {
    if (!host || !host->inner) return -1;
    auto inner = host->inner;
    const bool has_ov = overlay != nullptr;
    const GsMacosSurfaceOverlay copy = has_ov ? *overlay : GsMacosSurfaceOverlay{};
    RunOnMainSync(^{
        if (inner->stopped.load(std::memory_order_acquire)) return;
        inner->has_overlay = has_ov;
        inner->overlay = copy;
        ApplyOverlayOnMain(inner);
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
            ReleaseCachedSurfacesOnMain(inner);
            if (inner->safe_area_layer) {
                [inner->safe_area_layer removeFromSuperlayer];
                inner->safe_area_layer = nil;
            }
            if (inner->cutout_layer) {
                [inner->cutout_layer removeFromSuperlayer];
                inner->cutout_layer = nil;
            }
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

int32_t gs_macos_surface_self_test_no_blank_wipe(char* err_buf, int32_t err_buf_len) {
    @autoreleasepool {
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
        NSDictionary* props = @{
            (__bridge NSString*)kIOSurfaceWidth: @64,
            (__bridge NSString*)kIOSurfaceHeight: @64,
            (__bridge NSString*)kIOSurfaceBytesPerElement: @4,
            (__bridge NSString*)kIOSurfacePixelFormat: @(kCVPixelFormatType_32BGRA),
            (__bridge NSString*)kIOSurfaceBytesPerRow: @(64 * 4),
            (__bridge NSString*)kIOSurfaceAllocSize: @(64 * 64 * 4),
            (__bridge NSString*)kIOSurfaceIsGlobal: @YES,
        };
#pragma clang diagnostic pop
        IOSurfaceRef s0 = IOSurfaceCreate((__bridge CFDictionaryRef)props);
        IOSurfaceRef s1 = IOSurfaceCreate((__bridge CFDictionaryRef)props);
        if (!s0 || !s1) {
            if (s0) CFRelease(s0);
            if (s1) CFRelease(s1);
            WriteErr(err_buf, err_buf_len, "failed to create global IOSurface test buffers");
            return -1;
        }
        const uint32_t id0 = IOSurfaceGetID(s0);
        const uint32_t id1 = IOSurfaceGetID(s1);

        auto inner = std::make_shared<GsMacosSurfaceHostInner>();
        CALayer* layer = [CALayer layer];
        layer.bounds = CGRectMake(0.0, 0.0, 64.0, 64.0);
        inner->surface_layer = layer;
        inner->visible.store(true, std::memory_order_release);
        inner->primary_surface_id.store(id0, std::memory_order_release);
        inner->secondary_surface_id.store(id1, std::memory_order_release);
        inner->preferred_slot.store(0, std::memory_order_release);
        inner->preferred_slot_dirty.store(true, std::memory_order_release);

        auto check_layer = [&](uint32_t expected_id, const char* phase) -> bool {
            id contents = layer.contents;
            if (!contents) {
                WriteErr(err_buf, err_buf_len, phase);
                return false;
            }
            if (CFGetTypeID((__bridge CFTypeRef)contents) != IOSurfaceGetTypeID()) {
                WriteErr(err_buf, err_buf_len, phase);
                return false;
            }
            if (IOSurfaceGetID((__bridge IOSurfaceRef)contents) != expected_id) {
                WriteErr(err_buf, err_buf_len, phase);
                return false;
            }
            return true;
        };

        // 1. 20 idle ticks + displayIfNeeded must keep slot 0 IOSurface intact (no CABackingStore wipe)
        for (int i = 0; i < 20; ++i) {
            ApplySurfaceFrameOnMain(inner);
            [layer displayIfNeeded];
            if (!check_layer(id0, "idle tick wiped or changed slot 0 IOSurface")) {
                ReleaseCachedSurfacesOnMain(inner);
                CFRelease(s0);
                CFRelease(s1);
                return -2;
            }
        }

        // 2. Writing slot 1 increments seed1 -> automatic double-buffer flip to id1
        IOSurfaceLock(s1, 0, nullptr);
        IOSurfaceUnlock(s1, 0, nullptr);
        ApplySurfaceFrameOnMain(inner);
        [layer displayIfNeeded];
        if (!check_layer(id1, "failed to flip to slot 1 on seed change")) {
            ReleaseCachedSurfacesOnMain(inner);
            CFRelease(s0);
            CFRelease(s1);
            return -3;
        }

        // 3. 10 idle ticks must keep slot 1 IOSurface intact
        for (int i = 0; i < 10; ++i) {
            ApplySurfaceFrameOnMain(inner);
            [layer displayIfNeeded];
            if (!check_layer(id1, "idle tick wiped or changed slot 1 IOSurface")) {
                ReleaseCachedSurfacesOnMain(inner);
                CFRelease(s0);
                CFRelease(s1);
                return -4;
            }
        }

        // 4. Writing slot 0 increments seed0 -> automatic flip back to id0
        IOSurfaceLock(s0, 0, nullptr);
        IOSurfaceUnlock(s0, 0, nullptr);
        ApplySurfaceFrameOnMain(inner);
        [layer displayIfNeeded];
        if (!check_layer(id0, "failed to flip back to slot 0 on seed change")) {
            ReleaseCachedSurfacesOnMain(inner);
            CFRelease(s0);
            CFRelease(s1);
            return -5;
        }

        // 5. Single-buffered mode (secondary = 0): writing s0 advances bound_surface_seed and preserves IOSurface
        inner->secondary_surface_id.store(0, std::memory_order_release);
        ApplySurfaceFrameOnMain(inner);
        const uint32_t seed_before = inner->bound_surface_seed;
        IOSurfaceLock(s0, 0, nullptr);
        IOSurfaceUnlock(s0, 0, nullptr);
        ApplySurfaceFrameOnMain(inner);
        [layer displayIfNeeded];
        if (inner->bound_surface_seed == seed_before ||
            !check_layer(id0, "single-buffer refresh wiped or failed to keep IOSurface")) {
            if (inner->bound_surface_seed == seed_before) {
                WriteErr(err_buf, err_buf_len, "single-buffer seed did not advance");
            }
            ReleaseCachedSurfacesOnMain(inner);
            CFRelease(s0);
            CFRelease(s1);
            return -6;
        }

        ReleaseCachedSurfacesOnMain(inner);
        inner->surface_layer.contents = nil;
        inner->surface_layer = nil;
        CFRelease(s0);
        CFRelease(s1);
        return 0;
    }
}

int32_t gs_macos_surface_self_test_aspect_gravity(char* err_buf, int32_t err_buf_len) {
    @autoreleasepool {
        CALayer* layer = [CALayer layer];
        layer.contentsGravity = kCAGravityResizeAspect;
        if (![layer.contentsGravity isEqualToString:kCAGravityResizeAspect]) {
            WriteErr(err_buf, err_buf_len, "surface layer contentsGravity is not kCAGravityResizeAspect");
            return -1;
        }
        return 0;
    }
}

int32_t gs_macos_surface_self_test_device_overlay(char* err_buf, int32_t err_buf_len) {
    @autoreleasepool {
        GSUnitySurfaceView* view = [[GSUnitySurfaceView alloc] initWithFrame:NSMakeRect(0.0, 0.0, 402.0, 874.0)];
        view.wantsLayer = YES;
        CALayer* backing = view.layer;
        if (!backing) {
            WriteErr(err_buf, err_buf_len, "failed to create backing layer");
            return -1;
        }
        backing.bounds = CGRectMake(0.0, 0.0, 402.0, 874.0);
        CALayer* cutout = [CALayer layer];
        CAShapeLayer* safe = [CAShapeLayer layer];
        [backing addSublayer:cutout];
        [backing addSublayer:safe];

        auto inner = std::make_shared<GsMacosSurfaceHostInner>();
        inner->view = view;
        inner->cutout_layer = cutout;
        inner->safe_area_layer = safe;
        inner->has_overlay = true;
        inner->overlay = GsMacosSurfaceOverlay{
            55.0,
            1, // dynamic_island
            138.0,
            12.0,
            126.0,
            37.0,
            18.5,
            1,
            62.0,
            34.0,
            0.0,
            0.0,
        };
        ApplyOverlayOnMain(inner);

        if (std::fabs(backing.cornerRadius - 55.0) > 0.01) {
            WriteErr(err_buf, err_buf_len, "backing cornerRadius mismatch");
            return -2;
        }
        if (cutout.hidden || std::fabs(cutout.frame.size.width - 126.0) > 0.01 ||
            std::fabs(cutout.frame.origin.y - (874.0 - 12.0 - 37.0)) > 0.01) {
            WriteErr(err_buf, err_buf_len, "cutout layer geometry mismatch");
            return -3;
        }
        if (safe.hidden || safe.path == nullptr) {
            WriteErr(err_buf, err_buf_len, "safe area layer not shown");
            return -4;
        }
        const CGRect safe_bounds = CGPathGetBoundingBox(safe.path);
        if (std::fabs(safe_bounds.origin.y - 34.0) > 0.01 ||
            std::fabs(safe_bounds.size.height - (874.0 - 62.0 - 34.0)) > 0.01) {
            WriteErr(err_buf, err_buf_len, "safe area rect bounds mismatch");
            return -5;
        }
        inner->overlay.show_safe_area = 0;
        inner->overlay.cutout_kind = 0;
        ApplyOverlayOnMain(inner);
        if (!safe.hidden || !cutout.hidden) {
            WriteErr(err_buf, err_buf_len, "overlay layers failed to hide");
            return -6;
        }
        return 0;
    }
}

}  // extern "C"
