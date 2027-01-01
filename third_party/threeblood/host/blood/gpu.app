namespace host

// The app of this build, for an app with start(width, height) and animate(app, time). tools/gpu/entry.blood is its other side.
fn appStart(width: f64, height: f64, time: f64, scale: f64, _camera: u32, _assets: str) -> Result<u64, str> needs { Sdl, std.Unsafe } {
    .Ok(web.start(width, height, time, scale))
}
fn appReport(_app: u64, mut _words: [u32]) -> bool needs { std.Unsafe } { true }
