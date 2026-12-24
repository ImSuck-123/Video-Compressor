const $ = (id) => document.getElementById(id);
const fmt = (bytes) => (bytes / 1e6).toFixed(2) + ' MB';
let files = [], worker, stop, busy = false, urls = [];

function pick(list) {
  if (busy || !list.length) return;
  files = [...list];
  $('info').textContent = files.length === 1
    ? `${files[0].name} - ${fmt(files[0].size)}`
    : `${files.length} videos - ${fmt(files.reduce((s, f) => s + f.size, 0))}`;
  $('trim').hidden = files.length > 1;
  $('start').value = $('end').value = '';
  $('go').disabled = false;
}

// One fresh worker per video, so cancelling is just terminating it.
function run(file, options) {
  return new Promise((resolve, reject) => {
    worker = new Worker('worker.js', { type: 'module' });
    const began = performance.now();
    let pass;
    let passStart = began;
    const finish = (fn, value) => { worker.terminate(); fn(value); };
    stop = () => finish(reject, new Error('cancelled'));
    worker.onerror = () => finish(reject, new Error('The compressor failed to start or ran out of memory.'));
    worker.onmessage = ({ data }) => {
      if (data.error) return finish(reject, new Error(data.error));
      if (data.result) return finish(resolve, { ...data.result, seconds: (performance.now() - began) / 1000 });
      if (data.label !== pass) { pass = data.label; passStart = performance.now(); }
      const p = data.progress;
      const left = p > 0.05 ? `, about ${Math.ceil((performance.now() - passStart) / 1000 * (1 - p) / p)} s left` : '';
      $('bar').value = p;
      $('status').textContent = `${data.label} ${file.name}: ${Math.round(p * 100)}%${left}`;
    };
    worker.postMessage({ file, options });
  });
}

function addResult(file, r, targetMB) {
  const name = file.name.replace(/\.[^.]+$/, '') + '-compressed' + r.ext;
  const out = new File([r.buffer], name, { type: r.type });
  const url = URL.createObjectURL(out);
  urls.push(url);
  const card = $('row').content.cloneNode(true);
  const q = (s) => card.querySelector(s);
  q('video').src = url;
  q('p').textContent = `${name}: ${fmt(file.size)} to ${fmt(out.size)} in ${r.seconds.toFixed(1)} s` +
    (out.size > targetMB * 1e6 ? '. Over target: try Best mode or a lower resolution.' : '');
  q('a').href = url;
  q('a').download = name;
  if (navigator.canShare?.({ files: [out] })) {
    q('button').hidden = false;
    q('button').onclick = () => navigator.share({ files: [out] }).catch(() => {});
  }
  $('results').append(card);
}

async function compressAll() {
  const options = {
    targetMB: Number($('size').value),
    res: $('res').value,
    fps: Number($('fps').value),
    mode: $('mode').value,
    mute: $('mute').checked,
    start: files.length === 1 ? Number($('start').value) : 0,
    end: files.length === 1 ? Number($('end').value) : 0,
  };
  $('error').textContent = '';
  if (!(options.targetMB > 0)) return ($('error').textContent = 'Enter a target size above 0.');

  busy = true;
  $('go').disabled = $('file').disabled = true;
  $('work').hidden = false;
  $('results').replaceChildren();
  urls.forEach(URL.revokeObjectURL);
  urls = [];
  let lock;
  try { lock = await navigator.wakeLock?.request('screen'); } catch {}

  for (const file of files) {
    $('bar').value = 0;
    $('status').textContent = `Reading ${file.name}...`;
    try {
      addResult(file, await run(file, options), options.targetMB);
    } catch (e) {
      if (e.message === 'cancelled') break;
      $('error').textContent += `${file.name}: ${e.message}\n`;
    }
  }

  lock?.release().catch(() => {});
  busy = false;
  $('go').disabled = $('file').disabled = false;
  $('work').hidden = true;
}

$('file').onchange = (e) => pick(e.target.files);
$('go').onclick = compressAll;
$('cancel').onclick = () => stop?.();
for (const b of document.querySelectorAll('[data-mb]')) b.onclick = () => { $('size').value = b.dataset.mb; };
for (const type of ['dragover', 'dragleave', 'drop']) {
  addEventListener(type, (e) => {
    e.preventDefault();
    $('drop').classList.toggle('over', type === 'dragover');
    if (type === 'drop') pick(e.dataTransfer.files);
  });
}
if (!('VideoEncoder' in window)) {
  $('error').textContent = 'This browser cannot encode video. Use a recent Chrome, Edge, Safari or Firefox, over https.';
  $('file').disabled = true;
}
navigator.serviceWorker?.register('sw.js').catch(() => {});
