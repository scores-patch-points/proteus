// still.mjs: a picture placed in an edit is held on screen for the time the placement gives it. Told by its name; it keeps its shape, with black beside it.
const STILLS = ["jpg", "jpeg", "png", "webp", "bmp", "tif", "tiff", "gif"];
export const isStill = (file) => STILLS.includes(file.slice(file.lastIndexOf(".") + 1).toLowerCase());
export const stillInput = (src, fps) => ["-loop", "1", "-framerate", String(fps), "-i", src];
export const stillFilter = (w, h) => `scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2,setsar=1,format=yuv420p`;
