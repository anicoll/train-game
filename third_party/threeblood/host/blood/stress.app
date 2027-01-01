namespace host

// The app of this build: the stress scene, which takes its files at the start and gives a report. tools/stress/entry.blood is its other side.
fn appStart(width: f64, height: f64, _time: f64, _scale: f64, camera: u32, assets: str) -> Result<u64, str> needs { Sdl, std.Unsafe } {
    let files: Vec<u8> = []
    files.push_u32_le(2)
    for name in ["mannequin.glb", "meshes.glb"] {
        let data = match readFile(inFolder(assets, name)) { .Some(data) => data, .None => return .Err("$assets/$name: ${textAt(Sdl.getError())}") }
        files.push_u32_le(data.len().to_u32())
        files.push_bytes(data.view_of())
        while files.len() % 4 != 0 { files.push(0) }
    }
    .Ok(web.start(width, height, files.view_of(), camera))
}
fn appReport(app: u64, mut words: [u32]) -> bool needs { std.Unsafe } { web.report(app, mut words) >= 6 }
