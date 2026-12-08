const $ = id => document.getElementById(id);
function node(tag, text, attributes = {}) {
  const element = document.createElement(tag);
  if (text !== null && text !== undefined) element.textContent = text;
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
  return element;
}
function notice(message = '') {
  $('notice').textContent = message;
  $('notice').hidden = !message;
}
async function api(path, options = {}) {
  const response = await fetch(path, { ...options, headers: { 'X-HQ3-Request': '1', ...options.headers } });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
  return data;
}
const bytes = size => size > 1024 ** 2 ? `${(size / 1024 ** 2).toFixed(2)} MiB` : `${(size / 1024).toFixed(1)} KiB`;
const seconds = value => value != null && Number.isFinite(Number(value)) ? `${Number(value).toFixed(2)} s` : '—';
const fps = value => value != null ? Number(value).toFixed(2) : '—';
const bitrate = value => Number(value) ? `${(Number(value) / 1000).toFixed(1)} kb/s` : '—';
const detail = (caption, content, open = false) => {
  const element = node('details', null, open ? { open: '' } : {});
  element.append(node('summary', caption), content);
  return element;
};
const dump = value => node('pre', JSON.stringify(value, null, 2));
const button = (name, action) => {
  const element = node('button', name, { type: 'button' });
  element.addEventListener('click', action);
  return element;
};
const link = (name, href, className = 'button') => node('a', name, { href, class: className });
const clip = url => {
  const video = node('video', null, { controls: '', playsinline: '', preload: 'metadata', src: url });
  video.addEventListener('error', () => video.after(node('p', 'This browser could not play the original file format or timing. Download to test it locally.', { class: 'status' })), { once: true });
  return video;
};
const endpoint = id => `/api/runs/${id}`;

let methods = [];
let phases = [];
let current;
let sourceKey;
let poll;
const methodControls = new Map();
const resultCards = new Map();

function renderMethods() {
  const list = node('div', null, { class: 'method-list' });
  for (const method of methods) {
    const card = node('article', null, { class: 'method' });
    const label = node('label');
    const checkbox = node('input', null, { type: 'checkbox' });
    checkbox.checked = method.id === 'original';
    checkbox.addEventListener('change', selection);
    label.append(checkbox, node('span', method.name));
    card.append(label, node('p', method.operation));
    methodControls.set(method.id, { checkbox, method });
    list.append(card);
  }
  $('methods').replaceChildren(list);
  selection();
}
function selection() {
  const selected = [...methodControls.values()].filter(({ checkbox }) => checkbox.checked && !checkbox.disabled);
  $('selected').textContent = `${selected.length} selected`;
  $('reuse').hidden = current?.status !== 'completed' || !!current.filesRemoved;
  $('start').hidden = !$('reuse').hidden;
  $('start').disabled = current?.status !== 'ready' || current.filesRemoved || !selected.length;
  $('run-context').textContent = current?.filesRemoved ? 'Video files cleared' :
    ({ ready: 'Ready to run', queued: 'Waiting in queue', running: 'Processing sequentially', completed: 'Run complete' })[current?.status] ?? 'Upload a source to start';
  return selected;
}
function setSelected(value) {
  for (const { checkbox } of methodControls.values()) checkbox.checked = value && !checkbox.disabled;
  selection();
}

function renderSource(run) {
  const key = `${run.id}/${!!run.filesRemoved}`;
  if (key === sourceKey) return;
  sourceKey = key;
  const meta = run.original;
  const content = node('div');
  if (!run.filesRemoved) content.append(clip(endpoint(run.id) + '/source'));
  content.append(node('p', run.name, { class: 'filename' }));
  const metrics = node('div', null, { class: 'metrics' });
  for (const value of [`${meta.video.width} × ${meta.video.height}`, meta.video.codec_name,
    `${meta.video.avg_frame_rate} fps`, seconds(meta.format.duration), bytes(meta.size)]) metrics.append(node('span', value));
  content.append(metrics);
  if (!run.filesRemoved) content.append(link('Download source', endpoint(run.id) + '/source?download'));
  content.append(detail('Source metadata', dump(meta)));
  $('source').replaceChildren(content);
}

async function uploadRequest(path, options, retries = 0) {
  for (let attempt = 0; ; attempt++) {
    let error;
    try {
      const response = await fetch(path, {
        ...options,
        headers: { 'X-HQ3-Request': '1', ...options.headers },
        signal: typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(60_000) : undefined
      });
      const isJson = response.headers.get('content-type')?.includes('application/json');
      const data = isJson ? await response.json() : null;
      if (response.ok && data) return data;
      const message = response.redirected || [401, 403].includes(response.status) ?
        'The private Codespaces session may have expired. Reopen this page from the Codespaces Ports tab, then retry.' :
        data?.error ?? `The forwarded port returned HTTP ${response.status}. Check that npm start is still running.`;
      error = Object.assign(new Error(message), {
        retry: [408, 409, 429, 500, 502, 503, 504].includes(response.status)
      });
    } catch {
      error = Object.assign(new Error('The connection to the forwarded port dropped. Reopen the private URL from the Codespaces Ports tab, check that npm start is running, and keep Safari open during upload.'), { retry: true });
    }
    if (!error.retry || attempt >= retries) throw error;
    await new Promise(resolve => setTimeout(resolve, 700 * (attempt + 1)));
  }
}

async function upload(file) {
  if (!file) return;
  const progress = $('upload-progress');
  if (!progress.hidden) return;
  notice();
  if (!/\.(mp4|mov)$/i.test(file.name) || !file.size || file.size > 150 * 1024 ** 2) {
    notice('Choose an MP4 or MOV no larger than 150 MiB.');
    $('file').value = '';
    return;
  }
  let address;
  progress.hidden = false;
  progress.value = 0;
  try {
    const { id, chunkSize } = await uploadRequest('/api/uploads/init', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: file.name, size: file.size })
    });
    address = '/api/uploads/' + id;
    for (let offset = 0; offset < file.size;) {
      const end = Math.min(offset + chunkSize, file.size);
      const data = await uploadRequest(`${address}?offset=${offset}`, {
        method: 'PUT', body: file.slice(offset, end, 'application/octet-stream')
      }, 3);
      if (data.offset !== end) throw new Error('The server returned an unexpected upload offset. Choose the video again.');
      offset = data.offset;
      progress.value = 100 * offset / file.size;
    }
    const run = await uploadRequest(address + '/finish', { method: 'POST' }, 3);
    address = null;
    selectRun(run);
  } catch (error) {
    notice(error.message);
    if (address) void uploadRequest(address, { method: 'DELETE' }).catch(() => {});
  } finally {
    progress.hidden = true;
    $('file').value = '';
  }
}
function selectRun(run) {
  if (run.id !== current?.id || !!run.filesRemoved !== !!current.filesRemoved) {
    resultCards.clear();
    $('results').replaceChildren();
  }
  current = run;
  if (location.hash !== '#lab') location.hash = '#lab';
  renderRun();
  schedule();
}
function schedule() {
  clearTimeout(poll);
  if (!current || current.filesRemoved) return;
  const pending = ['queued', 'running'].includes(current.status) ||
    current.results.some(result => result.observations.some(o => o.pending));
  if (pending) poll = setTimeout(refresh, 1200);
}
async function refresh() {
  const id = current?.id;
  if (!id) return;
  try {
    const data = await api(endpoint(id));
    if (current?.id === id) {
      current = data;
      renderRun();
    }
  } catch (error) { notice(error.message); }
  finally { schedule(); }
}
async function start() {
  const controls = selection();
  if (!controls.length || !current) return;
  const ids = controls.map(({ method }) => method.id);
  const id = current.id;
  $('start').disabled = true;
  notice();
  try {
    const run = await api(endpoint(id) + '/start', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ methods: ids })
    });
    if (current?.id === id) selectRun(run);
  } catch (error) { notice(error.message); selection(); }
}
function comparisonTable(a, b) {
  const display = meta => [
    `${meta.video.width} × ${meta.video.height}`, meta.video.display_aspect_ratio, meta.video.sample_aspect_ratio,
    meta.video.r_frame_rate, meta.video.avg_frame_rate, fps(meta.decode?.actualFps), fps(meta.decode?.cadenceFps),
    meta.video.codec_name, meta.audio.map(s => s.codec_name).join(', ') || 'None',
    bitrate(meta.video.bit_rate), bitrate(meta.format.bit_rate), bytes(meta.size),
    seconds(meta.format.duration), seconds(meta.video.duration), meta.video.nb_frames, meta.decode?.frameCount,
    meta.packets?.tracks[meta.video.index]?.keyCount, meta.video.time_base,
    meta.audio.length, meta.hdr.transfer ?? 'Unspecified', meta.decode?.ok ? 'Clean FFmpeg decode' : 'Check decode errors'
  ];
  const labels = ['Resolution', 'Display aspect', 'Sample aspect', 'FFprobe nominal FPS', 'Declared average FPS',
    'Decoded average FPS', 'Decoded cadence FPS', 'Video codec', 'Audio codecs', 'Video bitrate', 'Container bitrate', 'Size',
    'Container duration', 'Video duration', 'Declared frames', 'Decoded frames', 'Keyframes', 'Video time base',
    'Audio tracks', 'Transfer', 'Decoder status'];
  return comparisonRows(labels, display(a), display(b));
}

function binaryComparison(before, after) {
  const display = file => {
    const track = file.tracks.find(track => track.type === 'vide');
    return [track.codedDimensions.join(' × '), track.codec, track.fps, file.movieDuration,
      track.samples, track.timescale, track.chunks, bytes(file.size)];
  };
  return comparisonRows(['Resolution', 'Video sample entry', 'Exact FPS', 'Movie duration',
    'Video samples', 'Video timescale', 'Video chunks', 'Size'], display(before), display(after));
}

function comparisonRows(labels, left, right) {
  const table = node('table', null, { class: 'comparison' });
  const header = node('tr');
  for (const value of ['Metric', 'Source', 'Compared']) header.append(node('th', value, { scope: 'col' }));
  const thead = node('thead');
  thead.append(header);
  const tbody = node('tbody');
  labels.forEach((label, index) => {
    const row = node('tr');
    row.append(node('th', label, { scope: 'row' }), node('td', left[index] ?? '—'), node('td', right[index] ?? '—'));
    tbody.append(row);
  });
  table.append(thead, tbody);
  return table;
}
function observationForm(run, item) {
  const form = node('form');
  const add = (text, field) => {
    const label = node('label', text);
    label.append(field);
    form.append(label);
    return field;
  };
  const url = add('TikTok video link', node('input', null, { type: 'url', placeholder: 'https://www.tiktok.com/@…/video/…' }));
  url.value = item.observations.at(-1)?.url ?? '';
  const phase = add('Checkpoint', node('select'));
  for (const value of phases) phase.append(node('option', value));
  const observed = add('Manual assessment', node('select'));
  for (const [value, label] of [['', 'Automatic evidence classification'], ['Quality Retained', 'Quality Retained'], ['Playback Issue', 'Playback Issue']]) {
    observed.append(node('option', label, { value }));
  }
  const notes = add('Playback or quality notes', node('textarea', null, { rows: 2, maxlength: 600 }));
  const file = add('Delivered video file, if available', node('input', null, { type: 'file', accept: '.mp4,.mov' }));
  const submit = node('button', 'Save checkpoint', { type: 'submit' });
  form.append(submit);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    notice();
    submit.disabled = true;
    const params = new URLSearchParams({ url: url.value, phase: phase.value, observed: observed.value, notes: notes.value });
    const attached = file.files[0];
    try {
      await api(endpoint(run.id) + `/observe/${item.id}?` + params, {
        method: 'POST', body: attached, headers: attached ? { 'X-HQ3-Attachment': '1', 'Content-Type': 'application/octet-stream' } : {}
      });
      file.value = '';
      await refresh();
    } catch (error) { notice(error.message); }
    finally { submit.disabled = false; }
  });
  return form;
}

function renderObservations(element, item) {
  const signature = JSON.stringify(item.observations.map(({ recorded, pending, stage, classification }) => [recorded, pending, stage, classification]));
  if (element.dataset.signature === signature) return;
  element.dataset.signature = signature;
  const children = item.observations.map(entry => {
    const content = node('div');
    if (entry.url) content.append(link('Open TikTok video', entry.url, ''), node('br'));
    if (entry.notes) content.append(node('p', entry.notes));
    if (entry.error || entry.metadataError) content.append(node('p', [entry.metadataError, entry.error].filter(Boolean).join(' · '), { class: 'status' }));
    if (entry.tikwm) content.append(detail('TikWM metadata', dump(entry.tikwm)));
    if (entry.media) {
      content.append(node('p', entry.evidence ?? 'Delivered-file evidence', { class: 'status' }), comparisonTable(item.media, entry.media), detail('Delivered bitstream evidence', dump({
        versusUploaded: entry.vsUpload, versusOriginal: entry.vsSource, delivered: entry.media
      })));
    }
    const status = entry.pending ? entry.stage ?? 'Queued or collecting evidence' : entry.classification;
    return detail(`${entry.phase} · ${status} · ${new Date(entry.recorded).toLocaleString()}`, content);
  });
  element.replaceChildren(...children);
}

function renderRun() {
  renderSource(current);
  selection();
  $('results-section').hidden = !current.results.length;
  const completed = current.results.filter(item => ['complete', 'failed'].includes(item.status)).length;
  $('run-stage').textContent = `${completed} of ${current.results.length} finished${current.stage && completed === 0 ? ' · ' + current.stage : ''}`;
  $('zip').hidden = !!current.filesRemoved || current.status !== 'completed';
  $('zip').href = endpoint(current.id) + '/zip';
  for (const item of current.results) {
    const method = methods.find(m => m.id === item.id) ?? {
      name: item.id, operation: 'Archived result'
    };
    let view = resultCards.get(item.id);
    if (!view) {
      const card = node('article', null, { class: 'result' });
      const top = node('div', null, { class: 'result-top' });
      const badge = node('span', null, { class: 'badge' });
      const status = node('p', null, { class: 'status', 'aria-live': 'polite' });
      const media = node('div');
      const observations = node('div');
      top.append(node('h3', method.name), badge);
      card.append(top, node('p', method.operation, { class: 'status' }), status, media, observations);
      $('results').append(card);
      view = { badge, status, media, observations, ready: false };
      resultCards.set(item.id, view);
    }
    const outcome = item.observations.filter(o => !o.pending).at(-1)?.classification ?? item.classification;
    view.badge.textContent = item.validation && item.status === 'complete' ? 'Output generated' : outcome ?? item.status;
    view.badge.classList.toggle('warn', outcome === 'Processing Failed' || outcome === 'Playback Issue');
    const timing = item.processMs !== undefined ? `Engine ${seconds(item.processMs / 1000)} · Total ${seconds(item.elapsedMs / 1000)}` :
      item.elapsedMs !== undefined ? `Elapsed ${seconds(item.elapsedMs / 1000)}` : '';
    view.status.textContent = [item.error, item.stage, timing].filter(Boolean).join(' · ');
    const binary = item.engine?.binary;
    if (!view.ready && item.status === 'failed' && binary) {
      view.media.append(detail('Binary validation diagnostics', dump(binary)));
      view.ready = true;
    }
    if (!view.ready && item.status === 'complete') {
      const videoUrl = endpoint(current.id) + '/output/' + item.id;
      if (!current.filesRemoved) {
        const actions = node('div', null, { class: 'actions' });
        actions.append(link('Download video', videoUrl + '?download'));
        view.media.append(clip(videoUrl), actions);
      }
      if (binary) view.media.append(node('p', `Structural validation: ${binary.structuralValidation}${binary.status === 'NO_CHANGE' ? ' · Already matched the requested layout' : ''}`, { class: 'status' }));
      if (item.validation) view.media.append(node('p', `Playback validation: ${item.validation.status}`, { class: 'status' }));
      const findings = [...(item.comparison?.issues ?? []), ...(item.validation?.warnings ?? [])];
      if (findings.length) {
        const issues = node('ul', null, { class: 'issues' });
        for (const issue of findings) issues.append(node('li', issue));
        view.media.append(issues);
      }
      if (item.fps?.expectedCadenceFps != null) {
        view.media.append(node('p', `Decoded cadence ${fps(item.fps.actualCadenceFps)} FPS · Expected ${fps(item.fps.expectedCadenceFps)} FPS`, { class: 'status' }));
      }
      const evidence = node('div');
      if (binary) {
        evidence.append(binaryComparison(binary.original, binary.output),
          detail('Binary structure and sample integrity', dump(binary)));
      } else {
        if (item.media) evidence.append(comparisonTable(current.original, item.media));
        evidence.append(detail('FFprobe metadata and validation diagnostics', dump({
          engine: item.engine, validation: item.validation, structure: item.structure, comparison: item.comparison, fpsValidation: item.fps, versusV0: item.vsV0, source: current.original, output: item.media
        })));
      }
      view.media.append(detail('Compare source and output', evidence));
      if (!current.filesRemoved && (item.media?.decode || binary)) view.media.append(detail('Record a TikTok checkpoint', observationForm(current, item)));
      view.ready = true;
    }
    renderObservations(view.observations, item);
  }
}

async function history() {
  try {
    const data = await api('/api/history');
    const classifications = ['Confirmed Passthrough', 'Transcoded', 'Quality Retained', 'Playback Issue', 'Inconclusive', 'Processing Failed'];
    $('history-summary').replaceChildren(...classifications.map(classification => {
      const count = data.runs.flatMap(run => run.results).filter(r => r.classification === classification).length;
      const stat = node('article');
      stat.append(node('strong', count), node('span', classification));
      return stat;
    }));
    $('storage').textContent = `${data.runs.length} runs · ${bytes(data.bytes)} of ${bytes(data.limit)} video storage used`;
    const rows = data.runs.map(run => {
      const row = node('div', null, { class: 'history-row' });
      const text = node('div');
      text.append(node('strong', run.name), node('p', `${new Date(run.created).toLocaleString()} · ${run.status} · ${run.results.length} methods${run.filesRemoved ? ' · Files cleared' : ''}`, { class: 'status' }));
      const actions = node('div', null, { class: 'actions' });
      actions.append(button('Open run', async () => {
        try { selectRun(await api(endpoint(run.id))); } catch (error) { notice(error.message); }
      }));
      if (!run.filesRemoved && !['queued', 'running'].includes(run.status)) actions.append(button('Clear video files', async () => {
        if (!confirm('Remove this source and its output videos? Metadata and history will be retained.')) return;
        try {
          await api(endpoint(run.id) + '/files', { method: 'DELETE' });
          if (current?.id === run.id) {
            current.filesRemoved = true;
            resultCards.clear();
            $('results').replaceChildren();
            renderRun();
          }
          await history();
        } catch (error) { notice(error.message); }
      }));
      row.append(text, actions);
      return row;
    });
    $('history-list').replaceChildren(...(rows.length ? rows : [node('p', 'No experiments recorded yet.', { class: 'history-row' })]));
  } catch (error) { notice(error.message); }
}

function navigate() {
  const isHistory = location.hash === '#history';
  $('history').hidden = !isHistory;
  $('lab').hidden = isHistory;
  for (const [name, enabled] of [['lab', !isHistory], ['history', isHistory]]) {
    if (enabled) $('nav-' + name).setAttribute('aria-current', 'page');
    else $('nav-' + name).removeAttribute('aria-current');
  }
  if (isHistory) void history();
}
$('file').addEventListener('change', event => upload(event.target.files[0]));
$('drop').addEventListener('dragover', event => { event.preventDefault(); $('drop').classList.add('drag'); });
$('drop').addEventListener('dragleave', () => $('drop').classList.remove('drag'));
$('drop').addEventListener('drop', event => {
  event.preventDefault();
  $('drop').classList.remove('drag');
  upload(event.dataTransfer.files[0]);
});
$('select-all').addEventListener('click', () => setSelected(true));
$('deselect-all').addEventListener('click', () => setSelected(false));
$('start').addEventListener('click', start);
$('reuse').addEventListener('click', async () => {
  const id = current?.id;
  if (!id) return;
  $('reuse').disabled = true;
  notice();
  try {
    const run = await api(endpoint(id) + '/reuse', { method: 'POST' });
    if (current?.id === id) selectRun(run);
  } catch (error) { notice(error.message); }
  finally { $('reuse').disabled = false; }
});

addEventListener('hashchange', navigate);
try {
  ({ methods, phases } = await api('/api/methods'));
  renderMethods();
} catch (error) { notice(error.message); }
navigate();
