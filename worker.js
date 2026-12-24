import {
  Input, Output, Conversion, BlobSource, BufferTarget, Mp4OutputFormat, WebMOutputFormat,
  ALL_FORMATS, getFirstEncodableVideoCodec, getFirstEncodableAudioCodec,
} from './vendor/mediabunny.min.mjs';

const even = (n) => Math.max(2, Math.round(n / 2) * 2);
const openInput = (f) => new Input({ source: new BlobSource(f), formats: ALL_FORMATS });

async function probe(file) {
  const input = openInput(file);
  const video = await input.getPrimaryVideoTrack();
  if (!video) throw new Error('No video track found.');
  const audio = await input.getPrimaryAudioTrack();
  return {
    duration: await input.computeDuration(),
    width: await video.getDisplayWidth(),
    height: await video.getDisplayHeight(),
    fps: (await video.computePacketStats(120)).averagePacketRate,
    audio: audio && {
      codec: await audio.getCodec(),
      bitrate: (await audio.computePacketStats(200)).averageBitrate,
    },
  };
}

async function encode(file, o, meta, clip, videoBitrate, audioBitrate, hardwareAcceleration, onProgress) {
  const fast = o.mode === 'fast';
  const fpsCap = o.fps || (fast ? 30 : 0);
  const fps = fpsCap ? Math.min(fpsCap, meta.fps || fpsCap) : meta.fps || 30;
  const short = Math.min(meta.width, meta.height);
  const aspect = Math.max(meta.width, meta.height) / short;
  let side = o.res === 'auto'
    ? Math.max(240, Math.sqrt(videoBitrate / (0.07 * fps * aspect)))
    : Number(o.res) || short;
  if (fast && o.res === 'auto') side = Math.min(side, 720);
  const scale = Math.min(1, side / short);
  const width = even(meta.width * scale), height = even(meta.height * scale);

  const size = { width, height, bitrate: videoBitrate };
  let format = new Mp4OutputFormat({ fastStart: 'in-memory' });
  let videoCodec = await getFirstEncodableVideoCodec(['avc'], size);
  if (!videoCodec) {
    format = new WebMOutputFormat();
    videoCodec = await getFirstEncodableVideoCodec(['vp9', 'vp8'], size);
  }
  if (!videoCodec) throw new Error('This browser cannot encode video.');

  let audio = { discard: true };
  if (audioBitrate) {
    const mp4 = format instanceof Mp4OutputFormat;
    const source = meta.audio;
    // Copying audio that already fits is faster and loses no quality.
    if (source.bitrate <= audioBitrate && (mp4 ? ['aac', 'opus'] : ['opus']).includes(source.codec)) {
      audio = {};
    } else {
      const codec = await getFirstEncodableAudioCodec(mp4 ? ['aac', 'opus'] : ['opus'], { bitrate: audioBitrate });
      if (!codec) throw new Error('This browser cannot encode audio. Try "Remove audio".');
      audio = { codec, bitrate: audioBitrate, forceTranscode: true };
    }
  }

  const output = new Output({ format, target: new BufferTarget() });
  const conversion = await Conversion.init({
    input: openInput(file),
    output,
    tracks: 'primary',
    trim: { start: clip.start, end: clip.end },
    video: {
      width, height, fit: 'contain', codec: videoCodec, bitrate: videoBitrate,
      forceTranscode: true, hardwareAcceleration, keyFrameInterval: 10,
      ...(fpsCap && meta.fps > fpsCap ? { frameRate: fpsCap } : {}),
    },
    audio,
  });
  const dropped = conversion.discardedTracks.find((t) => t.reason !== 'discarded_by_user');
  if (!conversion.isValid || dropped) throw new Error(`Unsupported video (${dropped?.reason ?? 'unknown'}).`);
  conversion.onProgress = onProgress;
  await conversion.execute();
  return { buffer: output.target.buffer, ext: format.fileExtension, type: format.mimeType };
}

async function compress(file, o) {
  const meta = await probe(file);
  const clip = { start: Math.max(0, o.start || 0), end: Math.min(meta.duration, o.end || meta.duration) };
  const length = clip.end - clip.start;
  if (!(length > 0)) throw new Error('Trim end must be after trim start.');
  const targetBytes = o.targetMB * 1e6;
  if (targetBytes >= file.size) throw new Error('Already smaller than the target.');

  const total = (targetBytes * 8 * (o.mode === 'fast' ? 0.9 : 0.95)) / length;
  const audioBitrate = meta.audio && !o.mute ? (total > 800e3 ? 128e3 : total > 300e3 ? 96e3 : 64e3) : 0;
  let videoBitrate = Math.floor(total - audioBitrate);
  if (videoBitrate < 50e3) throw new Error('Target too small for this length.');

  const run = async (label) => {
    const report = (p) => postMessage({ progress: p, label });
    try {
      return await encode(file, o, meta, clip, videoBitrate, audioBitrate, 'prefer-hardware', report);
    } catch {
      return encode(file, o, meta, clip, videoBitrate, audioBitrate, 'no-preference', report);
    }
  };
  let result = await run('Compressing');
  if (o.mode === 'best' && result.buffer.byteLength > targetBytes) {
    videoBitrate = Math.floor(videoBitrate * (targetBytes / result.buffer.byteLength) * 0.9);
    result = await run('Too big, second pass');
  }
  return result;
}

onmessage = async ({ data }) => {
  try {
    const result = await compress(data.file, data.options);
    postMessage({ result }, [result.buffer]);
  } catch (e) {
    postMessage({ error: e.message });
  }
};
