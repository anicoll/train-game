// pack <app folder>   Packs the clips of each GLB in <app>/assets in place, and prints config.blood for the entry of the build.
// A clip is packed when one skin of the file has linear rotation, translation and scale keys on all its joints.
// Other clips and files stay as they are.
#include <acl/core/ansi_allocator.h>
#include <acl/compression/compress.h>
#include <acl/decompression/decompress.h>
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <functional>
#include <iterator>
#include <map>
#include <regex>
#include <stdexcept>
#include <string>
#include <vector>
using namespace std;
typedef vector<unsigned char> Bytes;

// ---------- JSON with source positions, so that a file changes only where the packer adds something ----------
struct Json {
    char type = 0; // { [ " n t f 0
    size_t from = 0, to = 0;
    double number = 0;
    string text;
    vector<pair<string, Json>> fields;
    vector<Json> items;
    const Json *get(const char *key) const { for (auto &f : fields) if (f.first == key) return &f.second; return nullptr; }
    size_t index(const char *key, size_t other = SIZE_MAX) const { auto v = get(key); return v && v->type == 'n' && v->number >= 0 && v->number < 1e15 ? size_t(v->number) : other; }
    string str(const char *key, const char *other = "") const { auto v = get(key); return v && v->type == '"' ? v->text : other; }
};
struct Reader {
    const string &s;
    size_t at = 0;
    int depth = 0;
    [[noreturn]] void bad() { throw runtime_error("wrong JSON at byte " + to_string(at)); }
    char peek() { while (at < s.size() && strchr(" \t\r\n", s[at])) at++; if (at >= s.size()) bad(); return s[at]; }
    void eat(char c) { if (peek() != c) bad(); at++; }
    bool word(const char *w) { if (s.compare(at, strlen(w), w)) return false; at += strlen(w); return true; }
    unsigned hex4() {
        unsigned value = 0;
        for (int i = 0; i < 4; i++) {
            if (at == s.size()) bad();
            char c = s[at++];
            value *= 16;
            if (c >= '0' && c <= '9') value += c - '0';
            else if (c >= 'a' && c <= 'f') value += c - 'a' + 10;
            else if (c >= 'A' && c <= 'F') value += c - 'A' + 10;
            else bad();
        }
        return value;
    }
    string quoted() {
        eat('"');
        string out;
        while (at < s.size() && s[at] != '"') {
            unsigned char c = s[at++];
            if (c < 32) bad();
            if (c != '\\') { out += char(c); continue; }
            if (at == s.size()) bad();
            switch (s[at++]) {
            case '"': case '\\': case '/': out += s[at - 1]; break;
            case 'b': out += '\b'; break;
            case 'f': out += '\f'; break;
            case 'n': out += '\n'; break;
            case 'r': out += '\r'; break;
            case 't': out += '\t'; break;
            case 'u': {
                unsigned value = hex4();
                if (value >= 0xd800 && value <= 0xdbff) {
                    if (!word("\\u")) bad();
                    unsigned low = hex4();
                    if (low < 0xdc00 || low > 0xdfff) bad();
                    value = 0x10000 + ((value - 0xd800) << 10) + low - 0xdc00;
                } else if (value >= 0xdc00 && value <= 0xdfff) bad();
                if (value < 0x80) out += char(value);
                else {
                    unsigned count = value < 0x800 ? 2 : value < 0x10000 ? 3 : 4;
                    const unsigned prefix[] = {0, 0, 0xc0, 0xe0, 0xf0};
                    out += char(prefix[count] | (value >> (6 * (count - 1))));
                    while (--count) out += char(0x80 | ((value >> (6 * (count - 1))) & 63));
                }
                break;
            }
            default: bad();
            }
        }
        if (at >= s.size()) bad();
        at++;
        return out;
    }
    Json value() {
        Json v;
        if (++depth > 200) bad();
        char c = peek();
        v.from = at;
        if (c == '{') {
            v.type = c; at++;
            while (peek() != '}') {
                if (!v.fields.empty()) eat(',');
                string key = quoted();
                eat(':');
                v.fields.emplace_back(key, value());
            }
            at++;
        } else if (c == '[') {
            v.type = c; at++;
            while (peek() != ']') { if (!v.items.empty()) eat(','); v.items.push_back(value()); }
            at++;
        } else if (c == '"') { v.type = c; v.text = quoted(); }
        else if (word("true")) v.type = 't';
        else if (word("false")) v.type = 'f';
        else if (word("null")) v.type = '0';
        else { char *end; v.type = 'n'; v.number = strtod(s.c_str() + at, &end); if (end == s.c_str() + at) bad(); at = end - s.c_str(); }
        v.to = at;
        depth--;
        return v;
    }
};
static Json parse(const string &text) {
    Reader r{text};
    Json v = r.value();
    if (text.find_first_not_of(" \t\r\n", r.at) != string::npos) r.bad();
    return v;
}

// ---------- SHA-256: the app decodes only the clips that its own build packed ----------
static string sha256(const Bytes &data) {
    static const uint32_t K[64] = {
        0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
        0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
        0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
        0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2};
    uint32_t h[8] = {0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19};
    Bytes m = data;
    m.push_back(0x80);
    while (m.size() % 64 != 56) m.push_back(0);
    for (int i = 7; i >= 0; i--) m.push_back((uint64_t(data.size()) * 8) >> (i * 8));
    auto turn = [](uint32_t x, int n) { return x >> n | x << (32 - n); };
    for (size_t p = 0; p < m.size(); p += 64) {
        uint32_t w[64], v[8];
        for (int i = 0; i < 16; i++) w[i] = uint32_t(m[p+i*4]) << 24 | m[p+i*4+1] << 16 | m[p+i*4+2] << 8 | m[p+i*4+3];
        for (int i = 16; i < 64; i++) w[i] = w[i-16] + (turn(w[i-15],7) ^ turn(w[i-15],18) ^ w[i-15] >> 3) + w[i-7] + (turn(w[i-2],17) ^ turn(w[i-2],19) ^ w[i-2] >> 10);
        memcpy(v, h, sizeof v);
        for (int i = 0; i < 64; i++) {
            uint32_t a = v[7] + (turn(v[4],6) ^ turn(v[4],11) ^ turn(v[4],25)) + ((v[4] & v[5]) ^ (~v[4] & v[6])) + K[i] + w[i];
            uint32_t b = (turn(v[0],2) ^ turn(v[0],13) ^ turn(v[0],22)) + ((v[0] & v[1]) ^ (v[0] & v[2]) ^ (v[1] & v[2]));
            memmove(v + 1, v, 28);
            v[4] += a;
            v[0] = a + b;
        }
        for (int i = 0; i < 8; i++) h[i] += v[i];
    }
    string out;
    char hex[9];
    for (uint32_t x : h) { snprintf(hex, 9, "%08x", x); out += hex; }
    return out;
}

// ---------- the keys of a clip, sampled as r188 does ----------
struct Keys { vector<float> t, v; };
struct Pose { double q[4], t[3], s[3]; };
struct Joint { Keys keys[3]; uint32_t channel[3] = {UINT32_MAX, UINT32_MAX, UINT32_MAX}; int parent = -1; };

static void sample(const Keys &k, int size, double t, double *out) {
    size_t n = k.t.size(), i = upper_bound(k.t.begin(), k.t.end(), t, [](double a, float b) { return a < b; }) - k.t.begin();
    if (i == 0 || i == n) { for (int c = 0; c < size; c++) out[c] = k.v[(i ? n - 1 : 0) * size + c]; return; }
    const float *a = &k.v[(i - 1) * size], *b = a + size;
    double u = (t - k.t[i-1]) / (double(k.t[i]) - k.t[i-1]), s = 1 - u, sign = 1, length = 1;
    if (size == 4) {
        double dot = 0;
        for (int c = 0; c < 4; c++) dot += double(a[c]) * b[c];
        if (dot < 0) { sign = -1; dot = -dot; }
        if (dot < 0.9995) { double angle = acos(dot), sine = sin(angle); s = sin(s * angle) / sine; u = sin(u * angle) / sine; }
        else { length = 0; for (int c = 0; c < 4; c++) { double x = a[c] * s + sign * b[c] * u; length += x * x; } length = 1 / sqrt(length); }
    }
    for (int c = 0; c < size; c++) out[c] = (a[c] * s + sign * b[c] * u) * length;
}
static Pose sample(const Joint &j, double t) { Pose p; sample(j.keys[0], 4, t, p.q); sample(j.keys[1], 3, t, p.t); sample(j.keys[2], 3, t, p.s); return p; }
static void apply(const Pose &p, double *v) {
    const double *q = p.q, x = v[0] * p.s[0], y = v[1] * p.s[1], z = v[2] * p.s[2];
    double a = 2 * (q[1] * z - q[2] * y), b = 2 * (q[2] * x - q[0] * z), c = 2 * (q[0] * y - q[1] * x);
    v[0] = x + q[3] * a + q[1] * c - q[2] * b + p.t[0];
    v[1] = y + q[3] * b + q[2] * a - q[0] * c + p.t[1];
    v[2] = z + q[3] * c + q[0] * b - q[1] * a + p.t[2];
}
// The largest distance between the two poses, for points at `reach` from each joint, in the space above the root joint.
static double distance(const vector<Joint> &joints, const vector<Pose> &a, const vector<Pose> &b, double reach) {
    double worst = 0;
    for (size_t i = 0; i < joints.size(); i++) for (int axis = 0; axis < 3; axis++) {
        double p[3] = {}, q[3] = {};
        p[axis] = q[axis] = reach;
        for (int j = int(i); j >= 0; j = joints[j].parent) { apply(a[j], p); apply(b[j], q); }
        worst = max(worst, hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]));
    }
    return worst;
}

struct Writer : acl::track_writer {
    vector<Pose> *out;
    void RTM_SIMD_CALL write_rotation(uint32_t i, rtm::quatf_arg0 q) { float f[4]; rtm::quat_store(q, f); copy(f, f + 4, (*out)[i].q); }
    void RTM_SIMD_CALL write_translation(uint32_t i, rtm::vector4f_arg0 v) { float f[4]; rtm::vector_store(v, f); copy(f, f + 3, (*out)[i].t); }
    void RTM_SIMD_CALL write_scale(uint32_t i, rtm::vector4f_arg0 v) { float f[4]; rtm::vector_store(v, f); copy(f, f + 3, (*out)[i].s); }
};

// `unit` turns a length of the rig into meters. Empty when no sample rate reaches the limit.
static Bytes packClip(const vector<Joint> &joints, double unit, double limit) {
    double duration = 0;
    for (auto &j : joints) for (auto &k : j.keys) duration = max(duration, double(k.t.back()));
    if (!(duration > 0) || duration > 600) return {};
    acl::ansi_allocator memory;
    for (int hz : {30, 60, 120}) {
        // The last sample is exactly on the end of the clip.
        uint32_t count = max(2u, uint32_t(ceil(duration * hz - 1e-3)) + 1);
        double rate = (count - 1) / duration;
        acl::track_array_qvvf tracks(memory, uint32_t(joints.size()));
        for (uint32_t i = 0; i < joints.size(); i++) {
            acl::track_desc_transformf desc;
            desc.output_index = i;
            desc.parent_index = joints[i].parent < 0 ? acl::k_invalid_track_index : uint32_t(joints[i].parent);
            desc.precision = float(limit / 10 / unit);
            desc.shell_distance = float(0.3 / unit);
            auto track = acl::track_qvvf::make_reserve(desc, memory, count, float(rate));
            for (uint32_t s = 0; s < count; s++) {
                Pose p = sample(joints[i], min(duration, s / rate));
                track[s].rotation = rtm::quat_normalize(rtm::quat_set(float(p.q[0]), float(p.q[1]), float(p.q[2]), float(p.q[3])));
                track[s].translation = rtm::vector_set(float(p.t[0]), float(p.t[1]), float(p.t[2]));
                track[s].scale = rtm::vector_set(float(p.s[0]), float(p.s[1]), float(p.s[2]));
            }
            tracks[i] = std::move(track);
        }
        auto settings = acl::get_default_compression_settings();
        acl::qvvf_transform_error_metric metric;
        settings.error_metric = &metric;
        acl::output_stats stats;
        acl::compressed_tracks *clip = nullptr;
        if (acl::compress_track_list(memory, tracks, settings, clip, stats).any()) return {};
        acl::decompression_context<acl::default_transform_decompression_settings> context;
        context.initialize(*clip);
        vector<Pose> exact(joints.size()), packed(joints.size());
        Writer writer;
        writer.out = &packed;
        double worst = 0;
        // Eight times for each sample, so the middle between two samples is one of them.
        for (uint32_t s = 0, end = (count - 1) * 8; s <= end && worst * unit <= limit; s++) {
            double t = duration * s / end;
            context.seek(float(t), acl::sample_rounding_policy::none);
            context.decompress_tracks(writer);
            for (size_t i = 0; i < joints.size(); i++) exact[i] = sample(joints[i], t);
            worst = max(worst, distance(joints, exact, packed, 0.1 / unit));
        }
        Bytes out;
        if (worst * unit <= limit) out.assign((unsigned char *)clip, (unsigned char *)clip + clip->get_size());
        memory.deallocate(clip, clip->get_size());
        if (!out.empty()) return out;
    }
    return {};
}

// ---------- GLB ----------
static uint32_t word(const Bytes &b, size_t at) { uint32_t v; memcpy(&v, &b[at], 4); return v; }
static void put(Bytes &b, uint32_t v) { b.insert(b.end(), (unsigned char *)&v, (unsigned char *)&v + 4); }

struct Glb {
    string text;
    Json root;
    Bytes bin;
    const vector<Json> &list(const char *key) const { static const vector<Json> none; auto v = root.get(key); return v ? v->items : none; }
    // Only plain float accessors in the binary chunk. The loader gives their bits to the tracks without a change.
    bool floats(size_t index, const char *type, size_t size, vector<float> &out) const {
        if (index >= list("accessors").size()) return false;
        const Json &a = list("accessors")[index];
        size_t view = a.index("bufferView"), count = a.index("count", 0);
        if (a.str("type") != type || a.index("componentType") != 5126 || a.get("sparse") || view >= list("bufferViews").size() || !count || count > (1u << 24)) return false;
        const Json &v = list("bufferViews")[view];
        size_t stride = v.index("byteStride", size * 4), at = v.index("byteOffset", 0) + a.index("byteOffset", 0);
        if (v.index("buffer", 0) != 0 || v.get("extensions") || stride != size * 4 || at > bin.size() || (bin.size() - at) / (size * 4) < count) return false;
        out.resize(count * size);
        memcpy(out.data(), &bin[at], count * size * 4);
        for (float f : out) if (!isfinite(f)) return false;
        return true;
    }
};

static bool readJoints(const Glb &g, const Json &animation, const Json &skin, const vector<int> &parents, vector<Joint> &joints) {
    auto list = skin.get("joints"), channels = animation.get("channels"), samplers = animation.get("samplers");
    // The engine holds the joints of one clip on its stack: MAX_PACKED_JOINTS in src/animation/compression.blood.
    if (!list || !channels || !samplers || list->items.empty() || list->items.size() > 128) return false;
    joints.assign(list->items.size(), Joint());
    vector<size_t> nodes;
    map<int, int> place;
    for (size_t i = 0; i < joints.size(); i++) {
        double node = list->items[i].number;
        if (!(node >= 0 && node < parents.size()) || !place.emplace(int(node), int(i)).second) return false;
        nodes.push_back(size_t(node));
    }
    for (size_t c = 0; c < channels->items.size(); c++) {
        auto target = channels->items[c].get("target");
        if (!target || target->index("node") >= parents.size()) return false;
        auto found = place.find(int(target->index("node")));
        if (found == place.end()) return false;
        string path = target->str("path");
        int kind = path == "rotation" ? 0 : path == "translation" ? 1 : path == "scale" ? 2 : -1;
        size_t sampler = channels->items[c].index("sampler");
        if (kind < 0 || sampler >= samplers->items.size()) return false;
        const Json &s = samplers->items[sampler];
        Joint &j = joints[found->second];
        if (j.channel[kind] != UINT32_MAX || s.str("interpolation", "LINEAR") != "LINEAR") return false;
        Keys &k = j.keys[kind];
        if (!g.floats(s.index("input"), "SCALAR", 1, k.t) || !g.floats(s.index("output"), kind ? "VEC3" : "VEC4", kind ? 3 : 4, k.v)) return false;
        if (k.v.size() != k.t.size() * (kind ? 3 : 4) || adjacent_find(k.t.begin(), k.t.end(), greater_equal<float>()) != k.t.end()) return false;
        j.channel[kind] = uint32_t(c);
    }
    for (size_t i = 0; i < joints.size(); i++) {
        for (uint32_t c : joints[i].channel) if (c == UINT32_MAX) return false;
        auto up = place.find(parents[nodes[i]]);
        // The engine poses a rig in one pass, so each parent is before its children.
        if (i ? up == place.end() || up->second >= int(i) : up != place.end()) return false;
        if (i) joints[i].parent = up->second;
    }
    return true;
}

// The size of one unit of the rig in meters: the scale of the nodes above the root joint.
static double unitOf(const Glb &g, const vector<int> &parents, size_t node) {
    double unit = 1;
    int steps = 0;
    for (int up = parents[node]; up >= 0 && steps < 1000; up = parents[up], steps++) {
        const Json &n = g.list("nodes")[up];
        auto s = n.get("scale"), m = n.get("matrix");
        if (s && s->items.size() == 3) unit *= max({fabs(s->items[0].number), fabs(s->items[1].number), fabs(s->items[2].number)});
        if (m && m->items.size() == 16) unit *= hypot(m->items[0].number, m->items[1].number, m->items[2].number);
    }
    return unit;
}

static void packFile(const filesystem::path &path, double limit, vector<string> &trusted) {
    ifstream in(path, ios::binary);
    Bytes file((istreambuf_iterator<char>(in)), {});
    if (file.size() < 28 || word(file, 0) != 0x46546c67 || word(file, 4) != 2 || word(file, 16) != 0x4e4f534a) return;
    size_t bin = 20 + size_t(word(file, 12));
    if (bin + 8 > file.size() || word(file, bin + 4) != 0x004e4942 || word(file, bin) > file.size() - bin - 8) return;
    Glb g;
    g.text.assign(file.begin() + 20, file.begin() + bin);
    g.bin.assign(file.begin() + bin + 8, file.begin() + bin + 8 + word(file, bin));
    try { g.root = parse(g.text); } catch (exception &) { return; }
    auto views = g.root.get("bufferViews");
    auto &buffers = g.list("buffers");
    if (g.list("animations").empty() || !views || views->items.empty() || buffers.empty() || buffers[0].get("uri") || !buffers[0].get("byteLength")) return;
    if (g.text.find("THREEBLOOD_packed_animation") != string::npos) return;
    vector<int> parents(g.list("nodes").size(), -1);
    for (size_t i = 0; i < parents.size(); i++) if (auto children = g.list("nodes")[i].get("children"))
        for (auto &c : children->items) if (c.number >= 0 && c.number < parents.size()) parents[size_t(c.number)] = int(i);

    map<size_t, string, greater<size_t>> inserts; // from the end of the text to its start
    size_t added = 0;
    for (const Json &animation : g.list("animations")) for (const Json &skin : g.list("skins")) {
        vector<Joint> joints;
        if (!readJoints(g, animation, skin, parents, joints)) continue;
        double unit = unitOf(g, parents, size_t(skin.get("joints")->items[0].number));
        if (!(unit > 0) || !isfinite(unit)) break;
        Bytes clip = packClip(joints, unit, limit);
        if (clip.empty()) break;
        // FNV-1a over the keys. The app compares it with its tracks, so an edited clip leaves the packed path.
        uint64_t hash = 0xcbf29ce484222325;
        auto mix = [&](uint32_t v) { hash = (hash ^ v) * 0x100000001b3; };
        for (auto &j : joints) for (auto &k : j.keys) {
            mix(uint32_t(k.t.size()));
            for (auto *list : {&k.t, &k.v}) for (float f : *list) { uint32_t v; memcpy(&v, &f, 4); mix(v); }
        }
        Bytes blob;
        for (uint32_t v : {0x31504254u, uint32_t(joints.size()), uint32_t(hash), uint32_t(hash >> 32)}) put(blob, v);
        for (auto &j : joints) for (uint32_t c : j.channel) put(blob, c);
        while (blob.size() % 16) blob.push_back(0);
        blob.insert(blob.end(), clip.begin(), clip.end());
        while (blob.size() % 16) blob.push_back(0);
        trusted.push_back(sha256(blob));
        while (g.bin.size() % 16) g.bin.push_back(0);
        inserts[views->to - 1] += ",{\"buffer\":0,\"byteOffset\":" + to_string(g.bin.size()) + ",\"byteLength\":" + to_string(blob.size()) + "}";
        g.bin.insert(g.bin.end(), blob.begin(), blob.end());
        string body = "\"THREEBLOOD_packed_animation\":{\"bufferView\":" + to_string(views->items.size() + added++) + "}";
        auto extensions = animation.get("extensions");
        if (extensions && extensions->type == '{') inserts[extensions->from + 1] = body + (extensions->fields.empty() ? "" : ",");
        else inserts[animation.from + 1] = "\"extensions\":{" + body + "},";
        break;
    }
    if (!added) return;
    auto used = g.root.get("extensionsUsed");
    if (used && used->type == '[') inserts[used->to - 1] = string(used->items.empty() ? "" : ",") + "\"THREEBLOOD_packed_animation\"";
    else inserts[g.root.from + 1] = "\"extensionsUsed\":[\"THREEBLOOD_packed_animation\"],";
    const Json *length = buffers[0].get("byteLength");
    auto setLength = [&] { g.text.replace(length->from, length->to - length->from, to_string(g.bin.size())); length = nullptr; };
    for (auto &[at, text] : inserts) {
        if (length && at < length->from) setLength();
        g.text.insert(at, text);
    }
    if (length) setLength();
    while (g.text.size() % 4) g.text += ' ';
    Bytes out;
    for (uint32_t v : {0x46546c67u, 2u, uint32_t(28 + g.text.size() + g.bin.size()), uint32_t(g.text.size()), 0x4e4f534au}) put(out, v);
    out.insert(out.end(), g.text.begin(), g.text.end());
    put(out, uint32_t(g.bin.size()));
    put(out, 0x004e4942);
    out.insert(out.end(), g.bin.begin(), g.bin.end());
    ofstream(path, ios::binary | ios::trunc).write((char *)out.data(), out.size());
    fprintf(stderr, "packed %zu of %zu clips in %s\n", added, g.list("animations").size(), path.filename().c_str());
}

// ---------- threeblood.json ----------
namespace fs = filesystem;

struct AppSettings {
    string name = "ThreeBlood", id = "org.threeblood.app", version = "1.0", company;
    unsigned build = 1;
    fs::path icon;
    bool present = false;
};

static string readText(const fs::path &path) {
    ifstream in(path, ios::binary);
    if (!in) throw runtime_error("cannot read " + path.string());
    return string((istreambuf_iterator<char>(in)), {});
}

static void writeText(const fs::path &path, const string &text) {
    ofstream out;
    out.exceptions(ios::failbit | ios::badbit);
    out.open(path, ios::binary);
    out << text;
    out.close();
}

// Check the PNG chunks before the file is sent to a platform tool.
static bool isPng(const string &bytes) {
    if (bytes.compare(0, 8, "\x89PNG\r\n\x1a\n") != 0) return false;
    auto number = [&](size_t pos) {
        uint32_t value = 0;
        for (size_t i = pos; i < pos + 4; i++) value = (value << 8) | static_cast<unsigned char>(bytes[i]);
        return value;
    };
    bool data = false;
    for (size_t at = 8; bytes.size() - at >= 12;) {
        uint32_t size = number(at);
        if (size > bytes.size() - at - 12) return false;
        string kind = bytes.substr(at + 4, 4);
        if (at == 8 && (kind != "IHDR" || size != 13 || !number(at + 8) || !number(at + 12))) return false;
        uint32_t crc = 0xffffffff;
        for (size_t i = at + 4; i < at + 8 + size; i++) {
            crc ^= static_cast<unsigned char>(bytes[i]);
            for (int bit = 0; bit < 8; bit++) crc = (crc >> 1) ^ (crc & 1 ? 0xedb88320 : 0);
        }
        if (~crc != number(at + 8 + size)) return false;
        at += 12 + size_t(size);
        if (kind == "IDAT" && size != 0) data = true;
        if (kind == "IEND") return size == 0 && data && at == bytes.size();
    }
    return false;
}

static fs::path appIcon(const fs::path &app, const string &value) {
    fs::path relative = value;
    if (relative.empty() || relative.is_absolute() || find(relative.begin(), relative.end(), "..") != relative.end() ||
        relative.extension() != ".png") return {};
    error_code error;
    auto path = fs::canonical(app / relative, error);
    if (error || !fs::is_regular_file(path, error)) return {};
    auto base = fs::canonical(app);
    auto rest = path.lexically_relative(base);
    if (rest.empty() || *rest.begin() == ".." || !isPng(readText(path))) return {};
    return path;
}

static void readApp(AppSettings &app, const Json &group, const fs::path &folder) {
    app.present = true;
    if (group.type != '{') throw runtime_error("app must be an object");
    const regex id("[A-Za-z][A-Za-z0-9]*(\\.[A-Za-z][A-Za-z0-9]*)+"), version("[0-9]+(\\.[0-9]+){0,2}");
    for (auto &[key, value] : group.fields) {
        auto wrong = [key = key](const char *why) { throw runtime_error("app." + key + " " + why); };
        if (key == "build") {
            if (value.type != 'n' || value.number < 1 || value.number > 2100000000 || value.number != floor(value.number))
                wrong("must be a whole number from 1 to 2100000000");
            app.build = static_cast<unsigned>(value.number);
            continue;
        }
        if (key != "name" && key != "id" && key != "version" && key != "company" && key != "icon")
            throw runtime_error("unknown setting \"app." + key + "\"");
        if (value.type != '"' || any_of(value.text.begin(), value.text.end(), [](unsigned char c) { return c < 32; }))
            wrong("must be text without control characters");
        if (key == "name") {
            if (value.text.find_first_not_of(' ') == string::npos) wrong("must have a name");
            app.name = value.text;
        } else if (key == "id") {
            if (!regex_match(value.text, id)) wrong("must use two or more parts separated by dots, each starting with a letter");
            app.id = value.text;
        } else if (key == "version") {
            if (!regex_match(value.text, version)) wrong("must use one to three numbers separated by dots");
            app.version = value.text;
        } else if (key == "company") app.company = value.text;
        else {
            app.icon = appIcon(folder, value.text);
            if (app.icon.empty()) wrong("must name a valid PNG inside the app folder");
        }
    }
}

static string quotedCode(const string &text) {
    string result = "\"";
    for (char c : text) {
        if (c == '\\' || c == '"') result += '\\';
        result += c;
    }
    return result + '"';
}

// A text in Blood source. A dollar sign starts a value there, so it is written two times.
static string bloodText(const string &text) {
    string result;
    for (char c : quotedCode(text)) {
        if (c == '$') result += '$';
        result += c;
    }
    return result;
}

static string xml(const string &text) {
    string result;
    for (char c : text) {
        switch (c) {
        case '&': result += "&amp;"; break;
        case '<': result += "&lt;"; break;
        case '>': result += "&gt;"; break;
        case '"': result += "&quot;"; break;
        case '\'': result += "&apos;"; break;
        default: result += c; break;
        }
    }
    return result;
}

static void writeApp(const AppSettings &app, const fs::path &work, const string &target, const fs::path &plist) {
    string build = to_string(app.build);
    if (app.present) {
        // An engine can keep the ThreeBlood package in its own folder.
        auto source = work / "threeblood" / "app-settings.blood";
        if (!fs::exists(source)) source = work / "src" / "app-settings.blood";
        if (!fs::is_regular_file(source)) throw runtime_error("the workspace needs the ThreeBlood app-settings.blood file");
        writeText(source, "namespace three\npub struct AppSettings {}\n"
            "pub fn AppSettings.name() -> str { " + bloodText(app.name) + " }\n"
            "pub fn AppSettings.id() -> str { " + bloodText(app.id) + " }\n"
            "pub fn AppSettings.version() -> str { " + bloodText(app.version) + " }\n"
            "pub fn AppSettings.build() -> u32 { " + build + " }\n"
            "pub fn AppSettings.company() -> str { " + bloodText(app.company) + " }\n");
    }
    if (target == "android-arm64" && app.present) {
        fs::create_directories(work / "app-res/values");
        // Android also treats quotes and backslashes inside the XML text as escapes.
        writeText(work / "app-res/values/app.xml",
            "<resources><string name=\"app_name\" formatted=\"false\">" + xml(quotedCode(app.name)) + "</string></resources>\n");
        writeText(work / "app-android.args", app.id + "\n" + app.version + "\n" + build + "\n");
        if (!app.icon.empty()) {
            fs::create_directories(work / "app-res/drawable-nodpi");
            fs::copy_file(app.icon, work / "app-res/drawable-nodpi/app_icon.png");
        }
    }
    if (target == "ios-arm64" || target == "ios-sim-arm64") {
        const map<string, string> values = {
            {"ID", xml(app.id)}, {"NAME", xml(app.name)}, {"VERSION", xml(app.version)}, {"BUILD", build},
            {"PLATFORM", target == "ios-arm64" ? "iPhoneOS" : "iPhoneSimulator"},
            {"ICON", app.icon.empty() ? "" : "<key>CFBundleIconFiles</key><array><string>AppIcon.png</string></array>"},
        };
        const string source = readText(plist);
        const regex token("@([A-Z]+)@");
        string result;
        size_t from = 0;
        for (sregex_iterator match(source.begin(), source.end(), token), end; match != end; ++match) {
            result += source.substr(from, match->position() - from) + values.at((*match)[1]);
            from = match->position() + match->length();
        }
        writeText(work / "Info.plist", result + source.substr(from));
        if (!app.icon.empty()) fs::copy_file(app.icon, work / "AppIcon.png");
    }
}

struct Config {
    bool compression = true;
    double crowd = 100, maxError = 0.0005;
    AppSettings app;
};
static Config readConfig(const filesystem::path &path) {
    Config c;
    if (!filesystem::exists(path)) return c;
    Json root = parse(readText(path));
    if (root.type != '{') throw runtime_error("the file must be an object");
    for (auto &[name, group] : root.fields) {
        if (name == "app") { readApp(c.app, group, path.parent_path()); continue; }
        if (name != "animation") throw runtime_error("unknown setting \"" + name + "\". Use app or animation");
        if (group.type != '{') throw runtime_error("animation must be an object");
        for (auto &[key, v] : group.fields) {
            if (key == "compression") {
                if (v.type != 't' && v.type != 'f') throw runtime_error("animation.compression must be true or false");
                c.compression = v.type == 't';
            } else if (key == "crowd") {
                if (v.type != 'n' || v.number < 1 || v.number > 1e9 || v.number != floor(v.number)) throw runtime_error("animation.crowd must be a whole number from 1");
                c.crowd = v.number;
            } else if (key == "maxError") {
                if (v.type != 'n' || !(v.number > 0)) throw runtime_error("animation.maxError must be a length in meters, more than 0");
                c.maxError = v.number;
            } else throw runtime_error("unknown setting \"animation." + key + "\". Use compression, crowd or maxError");
        }
    }
    return c;
}

int main(int count, char **args) {
    if (count != 2 && count != 5) { fprintf(stderr, "usage: pack <app folder> [<workspace> <target> <plist template>]\n"); return 2; }
    filesystem::path app = args[1];
    Config config;
    try {
        config = readConfig(app / "threeblood.json");
        if (count == 5) writeApp(config.app, args[2], args[3], args[4]);
    }
    catch (exception &e) { fprintf(stderr, "threeblood.json: %s\n", e.what()); return 1; }
    vector<string> trusted;
    if (config.compression && filesystem::is_directory(app / "assets")) {
        vector<filesystem::path> files;
        for (auto &f : filesystem::recursive_directory_iterator(app / "assets")) if (f.is_regular_file() && f.path().extension() == ".glb") files.push_back(f.path());
        sort(files.begin(), files.end());
        for (auto &f : files) packFile(f, config.maxError, trusted);
    }
    printf("namespace web\n");
    if (!trusted.empty()) printf("priv fn decodePose(clip: u64, time: f64, out: u64) { std.acl.pose(clip, time, out) }\n");
    printf("priv fn configure() {\n    three.AnimationCompression.setEnabled(%s)\n    three.AnimationCompression.setCrowd(%.0f)\n", config.compression ? "true" : "false", config.crowd);
    if (!trusted.empty()) {
        printf("    three.setPoseDecoder(decodePose, \"");
        for (auto &t : trusted) printf("%s", t.c_str());
        printf("\")\n");
    }
    printf("}\n");
}
