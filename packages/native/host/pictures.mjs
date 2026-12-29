/** Pictures and 2D canvases, drawn by Skia (`@napi-rs/canvas`): what a page gets from the browser. */
let skia;
export const useSkia = (module) => { skia = module; };

/** What a drawing call can take for one of ours. */
const inner = (x) => x?.skia ?? x;

/** `getContext('2d')` of a canvas on Skia, taking our canvases and pictures as sources. */
function context2d(canvas) {
  const ctx = canvas.skia.getContext('2d');
  for (const name of ['drawImage', 'createPattern']) {
    const real = ctx[name].bind(ctx);
    Object.defineProperty(ctx, name, { value: (source, ...rest) => real(inner(source), ...rest) });
  }
  Object.defineProperty(ctx, 'canvas', { value: canvas });
  return ctx;
}

/** Give an element made by the page's document what a canvas has. */
export function makeCanvas(element, webgl) {
  let width = 300, height = 150, ctx = null;
  Object.defineProperties(element, {
    skia: { get: () => (element.surface ??= skia.createCanvas(Math.max(1, width), Math.max(1, height))) },
    surface: { value: null, writable: true },
    width: { get: () => width, set: (v) => { width = Math.max(0, Math.floor(Number(v)) || 0); if (element.surface) element.surface.width = Math.max(1, width); } },
    height: { get: () => height, set: (v) => { height = Math.max(0, Math.floor(Number(v)) || 0); if (element.surface) element.surface.height = Math.max(1, height); } },
    clientWidth: { get: () => width }, clientHeight: { get: () => height },
    getContext: { value: (kind) => (kind === '2d' ? (ctx ??= context2d(element)) : kind === 'webgl2' ? webgl(element) : null) },
    toDataURL: { value: (type) => element.skia.toDataURL(type) },
    toBlob: { value: (done, type) => { void element.skia.encode(type === 'image/jpeg' ? 'jpeg' : type === 'image/webp' ? 'webp' : 'png').then((bytes) => done(new Blob([bytes], { type }))); } },
  });
  return element;
}

/** `ImageBitmap`: decoded away from the game's thread, already the way up it was asked for. */
export class ImageBitmap {
  bitmap = true;
  constructor(picture) { this.skia = picture; this.width = picture.width; this.height = picture.height; }
  close() { this.skia = null; }
}
export async function createImageBitmap(source, options = {}) {
  if (options.resizeWidth || options.premultiplyAlpha === 'premultiply') throw new Error('createImageBitmap: no resizing and no premultiplying here');
  const picture = source instanceof Blob ? await skia.loadImage(Buffer.from(await source.arrayBuffer())) : inner(source);
  if (options.imageOrientation !== 'flipY' && !(source instanceof Blob)) return new ImageBitmap(copy(picture));
  return new ImageBitmap(options.imageOrientation === 'flipY' ? copy(picture, true) : picture);
}
function copy(picture, flip = false) {
  const c = skia.createCanvas(picture.width, picture.height), g = c.getContext('2d');
  if (flip) { g.translate(0, picture.height); g.scale(1, -1); }
  g.drawImage(picture, 0, 0);
  return c;
}

/** RGBA bytes of anything a texture can be made from. */
export function pixelsOf(source) {
  if (source.data && source.width) return source;
  let picture = inner(source);
  if (!picture) throw new Error('a picture that has been closed');
  if (!picture.getContext) picture = copy(picture);
  const { width, height } = picture;
  const { data } = picture.getContext('2d').getImageData(0, 0, width, height);
  return { width, height, bitmap: source.bitmap === true, data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) };
}

/** Give an element what an image has: `src` set, `load` or `error` told. */
export function makeImage(element, fetch) {
  let src = '', picture = null;
  Object.defineProperties(element, {
    skia: { get: () => picture },
    complete: { get: () => picture !== null || src === '' },
    width: { get: () => picture?.width ?? 0, set: () => {} }, height: { get: () => picture?.height ?? 0, set: () => {} },
    naturalWidth: { get: () => picture?.width ?? 0 }, naturalHeight: { get: () => picture?.height ?? 0 },
    decode: { value: async () => { while (!picture) await new Promise((ok) => setTimeout(ok, 4)); } },
    src: {
      get: () => src,
      set: (value) => {
        src = String(value); picture = null;
        const wanted = src;
        fetch(src).then((r) => { if (!r.ok) throw new Error(`${r.status} ${src}`); return r.arrayBuffer(); }).then((b) => skia.loadImage(Buffer.from(b))).then(
          (p) => { if (src === wanted) { picture = p; tell(element, 'load'); } },
          (error) => { if (src === wanted) { console.warn('[image]', src, String(error)); tell(element, 'error'); } },
        );
      },
    },
  });
  return element;
}
/** The document's own kind of event: it writes to them as it passes them on, which Node's do not allow. */
function tell(element, type) { const e = element.ownerDocument.createEvent('Event'); e.initEvent(type, false, false); element.dispatchEvent(e); element[`on${type}`]?.(e); }
