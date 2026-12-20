#pragma once

#include <cstddef>
#include <cstdint>
#include <cstring>
#include <deque>
#include <mutex>
#include <utility>
#include <vector>

namespace gamestudio::bridge {

inline constexpr std::size_t kDefaultPacketRingBytes = 8u * 1024u * 1024u; // 8 MiB
inline constexpr std::uint16_t kPacketFlagKeyframe = 1u;

struct EncodedPacket {
    std::int32_t codec = 0;
    std::uint16_t width = 0;
    std::uint16_t height = 0;
    std::uint16_t flags = 0;
    std::vector<std::uint8_t> data;
};

// Bounded encoded-packet queue (8 MiB default).
// On overflow, evicts oldest non-keyframe (delta) packets first so keyframes are preserved.
class BoundedPacketRing {
public:
    explicit BoundedPacketRing(std::size_t max_bytes = kDefaultPacketRingBytes)
        : max_bytes_(max_bytes) {}

    void push(
        std::int32_t codec,
        std::uint16_t width,
        std::uint16_t height,
        std::uint16_t flags,
        std::vector<std::uint8_t> data
    ) {
        if (data.empty() || data.size() > max_bytes_) {
            return;
        }
        std::lock_guard<std::mutex> lock(mutex_);
        const bool incoming_key = (flags & kPacketFlagKeyframe) != 0;

        // Make room by dropping oldest delta frames first
        while (used_bytes_ + data.size() > max_bytes_ && !queue_.empty()) {
            bool evicted = false;
            for (auto it = queue_.begin(); it != queue_.end(); ++it) {
                if ((it->flags & kPacketFlagKeyframe) == 0) {
                    used_bytes_ -= it->data.size();
                    queue_.erase(it);
                    evicted = true;
                    break;
                }
            }
            if (!evicted) {
                // Only keyframes remain: drop oldest keyframe only if incoming is also a keyframe
                if (!incoming_key) {
                    return;
                }
                used_bytes_ -= queue_.front().data.size();
                queue_.pop_front();
            }
        }

        used_bytes_ += data.size();
        queue_.push_back(EncodedPacket{codec, width, height, flags, std::move(data)});
    }

    // Returns payload size (>0), 0 when empty, or -1 if out_capacity is too small
    // (packet remains at front when out_capacity is insufficient).
    std::int32_t pop(
        std::uint8_t* out_buf,
        std::int32_t out_capacity,
        std::int32_t* out_codec,
        std::uint16_t* out_width,
        std::uint16_t* out_height,
        std::uint16_t* out_flags
    ) {
        std::lock_guard<std::mutex> lock(mutex_);
        if (queue_.empty()) {
            return 0;
        }
        const auto& front = queue_.front();
        if (!out_buf || out_capacity < static_cast<std::int32_t>(front.data.size())) {
            return -static_cast<std::int32_t>(front.data.size());
        }
        std::memcpy(out_buf, front.data.data(), front.data.size());
        if (out_codec) *out_codec = front.codec;
        if (out_width) *out_width = front.width;
        if (out_height) *out_height = front.height;
        if (out_flags) *out_flags = front.flags;
        const auto n = static_cast<std::int32_t>(front.data.size());
        used_bytes_ -= front.data.size();
        queue_.pop_front();
        return n;
    }

    void clear() {
        std::lock_guard<std::mutex> lock(mutex_);
        queue_.clear();
        used_bytes_ = 0;
    }

    std::size_t used_bytes() const {
        std::lock_guard<std::mutex> lock(mutex_);
        return used_bytes_;
    }

    std::size_t count() const {
        std::lock_guard<std::mutex> lock(mutex_);
        return queue_.size();
    }

private:
    const std::size_t max_bytes_;
    mutable std::mutex mutex_;
    std::deque<EncodedPacket> queue_;
    std::size_t used_bytes_ = 0;
};

} // namespace gamestudio::bridge
