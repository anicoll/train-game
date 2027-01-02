// The decoder that ships in an app: one call reads all joints of a packed clip at one time.
#include <acl/decompression/decompress.h>
#include <cstdint>
struct Writer : acl::track_writer {
    float *out;
    void RTM_SIMD_CALL write_rotation(uint32_t i, rtm::quatf_arg0 q) { rtm::quat_store(q, out + i * 12); }
    void RTM_SIMD_CALL write_translation(uint32_t i, rtm::vector4f_arg0 v) { rtm::vector_store(v, out + i * 12 + 4); }
    void RTM_SIMD_CALL write_scale(uint32_t i, rtm::vector4f_arg0 v) { rtm::vector_store(v, out + i * 12 + 8); }
};
extern "C" void acl_pose(uint64_t clip, double time, uint64_t out) {
    acl::decompression_context<acl::default_transform_decompression_settings> context;
    if (!context.initialize(*reinterpret_cast<const acl::compressed_tracks *>(uintptr_t(clip)))) __builtin_trap();
    context.seek(float(time), acl::sample_rounding_policy::none);
    Writer writer;
    writer.out = reinterpret_cast<float *>(uintptr_t(out));
    context.decompress_tracks(writer);
}
