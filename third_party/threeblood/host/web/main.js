import { bridge } from './bridge.js'

async function start() {
  const adapter = await navigator.gpu?.requestAdapter()
  if (!adapter) throw Error('WebGPU unavailable. Enable hardware acceleration in a WebGPU browser.')
  const device = await adapter.requestDevice()
  const context = document.querySelector('canvas').getContext('webgpu')
  const format = navigator.gpu.getPreferredCanvasFormat()
  context.configure({ device, format })
  const module = device.createShaderModule({code: `
    @vertex fn vertex(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
      let p = array(vec2f(-1,-1), vec2f(3,-1), vec2f(-1,3));
      return vec4f(p[i], 0, 1);
    }
    @fragment fn color() -> @location(0) vec4f { return vec4f(0,1,0.75,1); }
  `})
  const pipeline = await device.createRenderPipelineAsync({
    layout:'auto', vertex:{module}, fragment:{module, targets:[{format}]}
  })
  const engine = await bridge(await WebAssembly.compileStreaming(fetch('./app.wasm')))
  const attachment = {loadOp:'clear', storeOp:'store', clearValue:[0.02,0.03,0.06,1]}
  const descriptor = {colorAttachments:[attachment]}
  let pass
  function draw(x) {
    pass.setViewport(x, 24, 16, 16, 0, 1)
    pass.draw(3)
  }
  function tick(time) {
    const encoder = device.createCommandEncoder()
    attachment.view = context.getCurrentTexture().createView()
    pass = encoder.beginRenderPass(descriptor)
    pass.setPipeline(pipeline)
    engine.frame(Math.floor(time / 10) % 241, 1, draw)
    pass.end()
    device.queue.submit([encoder.finish()])
    requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
}
start().catch(error => { document.querySelector('p').textContent = error.message })
