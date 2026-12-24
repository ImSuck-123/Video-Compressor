import {
  Input, Output, Conversion, ConversionCanceledError, BlobSource, BufferTarget,
  Mp4OutputFormat, WebMOutputFormat, ALL_FORMATS,
  getFirstEncodableVideoCodec, getFirstEncodableAudioCodec,
} from './vendor/mediabunny.min.mjs';

const $ = (id) => document.getElementById(id);
const MB = 1e6;
let file, meta, conversion, outFile, url, busy = false, cancelled = false;

const fmt = (bytes) => (bytes / MB).toFixed(2) + ' MB';
const fail = (msg) => { $('error').textContent = msg; };
const even = (n) => Math.max(2, Math.round(n / 2) * 2);
const openInput = (f) => new Input({ source: new BlobSource(f), formats: ALL_FORMATS });

async function load(f) {
  if (!f || busy) return;
  fail('');
  $('done').hidden = true;
  $('go').disabled = true;
  file = null;
  $('info').textContent = 'Reading video...';
  try {
    const input = openInput(f);
    const video = await input.getPrimaryVideoTrack();
    if (!video) throw new Error('No video track found in this file.');
    meta = {
      duration: await input.computeDuration(),
      width: await video.getDisplayWidth(),
      height: await video.getDisplayHeight(),
      fps: (await video.computePacketStats(120)).averagePacketRate,
      audio: !!(await input.getPrimaryAudioTrack()),
    };
    file = f;
    $('info').textContent = `${f.name} - ${fmt(f.size)}, ${meta.width}x${meta.height}, ${Math.round(meta.duration)} s`;
    $('go').disabled = false;
  } catch (e) {
    $('info').textContent = 'Tap to choose a video, or drop one here';
    fail('Could not read that file. ' + e.message);
  }
}

// Short side (the "p" in 720p) that still looks reasonable at this bitrate.
function autoShortSide(bitrate, fps) {
  const aspect = Math.max(meta.width, meta.height) / Math.min(meta.width, meta.height);
  return Math.sqrt(bitrate / (0.07 * fps * aspect));
}

async function encode(videoBitrate, audioBitrate) {
  const fpsCap = Number($('fps').value);
  const fps = fpsCap ? Math.min(fpsCap, meta.fps || fpsCap) : meta.fps || 30;
  const short = Math.min(meta.width, meta.height);
  const choice = $('res').value;
  let target = choice === 'auto' ? Math.max(240, autoShortSide(videoBitrate, fps)) : Number(choice) || short;
  const scale = Math.min(1, target / short);
  const width = even(meta.width * scale), height = even(meta.height * scale);

  // MP4 with H.264 plays almost everywhere; WebM is the fallback.
  const size = { width, height, bitrate: videoBitrate };
  let format = new Mp4OutputFormat({ fastStart: 'in-memory' });
  let videoCodec = await getFirstEncodableVideoCodec(['avc'], size);
  if (!videoCodec) {
    format = new WebMOutputFormat();
    videoCodec = await getFirstEncodableVideoCodec(['vp9', 'vp8'], size);
  }
  if (!videoCodec) throw new Error('This browser cannot encode video. Update it, or try Chrome, Edge or Safari.');

  let audio = { discard: true };
  if (audioBitrate) {
    const wanted = format instanceof Mp4OutputFormat ? ['aac', 'opus'] : ['opus'];
    const codec = await getFirstEncodableAudioCodec(wanted, { bitrate: audioBitrate });
    if (!codec) throw new Error('This browser cannot encode audio. Tick "Remove audio" and try again.');
    audio = { codec, bitrate: audioBitrate, forceTranscode: true };
  }

  const output = new Output({ format, target: new BufferTarget() });
  conversion = await Conversion.init({
    input: openInput(file),
    output,
    tracks: 'primary',
    video: {
      width, height, fit: 'contain', codec: videoCodec, bitrate: videoBitrate, forceTranscode: true,
      ...(fpsCap && meta.fps > fpsCap ? { frameRate: fpsCap } : {}),
    },
    audio,
  });
  if (cancelled) throw new ConversionCanceledError();
  const dropped = conversion.discardedTracks.find((t) => t.reason !== 'discarded_by_user');
  if (!conversion.isValid || dropped) {
    throw new Error(`This browser cannot process this video (${dropped?.reason ?? 'unsupported'}).`);
  }
  conversion.onProgress = (p) => {
    $('bar').value = p;
    $('pct').textContent = Math.round(p * 100) + '%';
  };
  await conversion.execute();
  const ext = format.fileExtension;
  const name = file.name.replace(/\.[^.]+$/, '') + '-compressed' + ext;
  return new File([output.target.buffer], name, { type: format.mimeType });
}

async function compress() {
  const targetBytes = Number($('size').value) * MB;
  if (!(targetBytes > 0)) return fail('Enter a target size above 0.');
  if (targetBytes >= file.size) return fail('The target must be smaller than the original file.');

  const total = (targetBytes * 8 * 0.95) / meta.duration;
  const keepAudio = meta.audio && !$('mute').checked;
  const audioBitrate = keepAudio ? (total > 800e3 ? 128e3 : total > 300e3 ? 96e3 : 64e3) : 0;
  let videoBitrate = Math.floor(total - audioBitrate);
  if (videoBitrate < 50e3) return fail('That target is too small for a video this long. Raise it or remove audio.');

  fail('');
  busy = true;
  cancelled = false;
  $('go').disabled = $('file').disabled = true;
  $('done').hidden = true;
  $('work').hidden = false;
  $('bar').value = 0;
  $('pct').textContent = 'Starting...';
  let lock;
  try { lock = await navigator.wakeLock?.request('screen'); } catch {}

  try {
    let result = await encode(videoBitrate, audioBitrate);
    // Encoders only approximate the bitrate, so retry once if we overshot.
    if (result.size > targetBytes) {
      videoBitrate = Math.floor(videoBitrate * (targetBytes / result.size) * 0.9);
      result = await encode(videoBitrate, audioBitrate);
    }
    show(result, targetBytes);
  } catch (e) {
    if (!cancelled && !(e instanceof ConversionCanceledError)) fail(e.message);
  } finally {
    lock?.release().catch(() => {});
    busy = false;
    $('go').disabled = $('file').disabled = false;
    $('work').hidden = true;
  }
}

function show(result, targetBytes) {
  outFile = result;
  if (url) URL.revokeObjectURL(url);
  url = URL.createObjectURL(result);
  $('preview').src = url;
  $('save').href = url;
  $('save').download = result.name;
  const saved = Math.round((1 - result.size / file.size) * 100);
  $('result').textContent = `${fmt(file.size)} to ${fmt(result.size)} (${saved}% smaller)` +
    (result.size > targetBytes ? '. Still above the target: try a lower resolution or frame rate.' : '');
  $('share').hidden = !navigator.canShare?.({ files: [result] });
  $('done').hidden = false;
}

$('file').onchange = (e) => load(e.target.files[0]);
$('go').onclick = compress;
$('cancel').onclick = () => { cancelled = true; conversion?.cancel(); };
$('share').onclick = () => navigator.share({ files: [outFile] }).catch(() => {});
for (const type of ['dragover', 'dragleave', 'drop']) {
  addEventListener(type, (e) => {
    e.preventDefault();
    $('drop').classList.toggle('over', type === 'dragover');
    if (type === 'drop') load(e.dataTransfer.files[0]);
  });
}
if (!('VideoEncoder' in window)) {
  fail('This browser does not support video encoding (WebCodecs). Use a recent Chrome, Edge, Safari or Firefox, over https.');
  $('file').disabled = true;
}
