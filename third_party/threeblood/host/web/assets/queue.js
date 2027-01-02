// One queue per asset slot. The host drains its single completion into the next frame's inputs.
const maxBytes = 8 * 1024 * 1024

async function fetchGLB(path, signal) {
  const response = await fetch(path, {signal,mode:'same-origin',redirect:'error'})
  if (!response.ok || !response.body) throw Error('Failed to fetch GLB')
  const length = Number(response.headers.get('content-length'))
  if (length > maxBytes) {
    await response.body.cancel()
    throw RangeError('GLB size limit exceeded')
  }
  const reader = response.body.getReader()
  // Check the file's own byte count before allocating, even for compressed/chunked HTTP.
  const header = new Uint8Array(12)
  let data = header
  let offset = 0
  try {
    for (;;) {
      const {done,value} = await reader.read()
      if (done) break
      let chunk = value
      if (offset < 12) {
        const n = Math.min(12-offset,chunk.length)
        header.set(chunk.subarray(0,n),offset)
        offset += n
        if (offset < 12) continue
        const size = new DataView(header.buffer).getUint32(8,true)
        if (size < 28 || size > maxBytes) throw RangeError('Invalid GLB size')
        data = new Uint8Array(size)
        data.set(header)
        chunk = chunk.subarray(n)
      }
      if (offset + chunk.length > data.length) throw RangeError('Trailing GLB data')
      data.set(chunk,offset)
      offset += chunk.length
    }
    if (offset !== data.length || offset < 28) throw RangeError('Truncated GLB')
    return data
  } finally {
    await reader.cancel()
  }
}

function decodePNG(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 33 || bytes.length > maxBytes)
    throw RangeError('Invalid PNG size')
  const h = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const w = h.getUint32(16), height = h.getUint32(20)
  if (h.getUint32(0) !== 0x89504e47 || h.getUint32(4) !== 0x0d0a1a0a ||
      h.getUint32(8) !== 13 || h.getUint32(12) !== 0x49484452 ||
      !w || !height || w > 2048 || height > 2048)
    throw RangeError('Invalid PNG header')
  return createImageBitmap(new Blob([bytes],{type:'image/png'}),{colorSpaceConversion:'none'})
}

export function createAssetQueue() {
  let generation = 0, controller, ready, fetched = false
  function dispose() {
    controller?.abort()
    controller = undefined
    ready?.bitmap?.close()
    ready = undefined
    fetched = false
  }
  async function complete(id, key, work) {
    try {
      const value = await work()
      if (generation !== id || !controller) {
        if (key === 'bitmap') value.close()
        return
      }
      ready = {generation:id,[key]:value}
    } catch (error) {
      if (generation === id && controller) ready = {generation:id,error:error.message}
    }
  }
  return {
    request(id,path) {
      if (!Number.isInteger(id) || id <= generation || id > 0xffffffff) throw RangeError('Invalid asset generation')
      if (typeof path !== 'string' || path.length > 512 || !/^[a-zA-Z0-9_.-]+(?:\/[a-zA-Z0-9_.-]+)*\.glb$/.test(path) || path.includes('..'))
        throw RangeError('Expected a relative GLB path')
      dispose()
      generation = id
      controller = new AbortController()
      return complete(id,'data',()=>fetchGLB(path,controller.signal))
    },
    decode(id,bytes) {
      if (!fetched || id !== generation || !controller) throw Error('No matching asset')
      fetched = false
      return complete(id,'bitmap',()=>decodePNG(bytes))
    },
    dispose,
    drain(deliver) {
      if (!ready) return
      const completion = ready
      ready = undefined
      fetched = !!completion.data
      deliver(completion)
    }
  }
}
