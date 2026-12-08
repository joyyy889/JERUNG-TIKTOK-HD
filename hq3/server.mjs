import { createServer } from 'node:http';
import { createReadStream, createWriteStream } from 'node:fs';
import { writeFile, copyFile, mkdir, mkdtemp, open, readdir, rm, stat, statfs } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { compare, inspect, probe } from './media.mjs';
import { methods, processMedia, validateMp4Container } from './methods.mjs';
import { analyzeOutput } from './kilat-analysis.mjs';
import { classify, rendition, tiktokUrl, tikwm } from './tiktok.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(process.env.HQ3_DATA_DIR || path.join(here, 'data'));
const mediaDir = path.join(root, 'media');
const maximumUpload = 150 * 1024 ** 2;
const uploadChunk = 1024 ** 2;
const uploadExpiry = 30 * 60_000;
const storageLimit = 5 * 1024 ** 3;
const retention = 14 * 86400_000;
const uuid = /^[0-9a-f-]{36}$/;
const phases = ['Immediately', '24 hours', '72 hours', '7 days'];
await mkdir(mediaDir, { recursive: true, mode: 0o700 });
const db = new DatabaseSync(path.join(root, 'history.sqlite'));
db.exec('PRAGMA journal_mode = WAL; CREATE TABLE IF NOT EXISTS runs (id TEXT PRIMARY KEY, created INTEGER NOT NULL, state TEXT NOT NULL)');
const save = run => db.prepare('INSERT INTO runs VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET state=excluded.state')
  .run(run.id, run.created, JSON.stringify(run));
const get = id => {
  const row = db.prepare('SELECT state FROM runs WHERE id=?').get(id);
  return row ? JSON.parse(row.state) : null;
};
const all = () => db.prepare('SELECT state FROM runs ORDER BY created DESC').all().map(row => JSON.parse(row.state));
const folder = run => path.join(mediaDir, run.id);
const sourcePath = run => path.join(folder(run), 'source' + run.ext);
const resultPath = (run, item) => path.join(folder(run), item.id + '.mp4');
async function downloadableOutput(run, item) {
  if (item?.status !== 'complete') return null;
  const file = resultPath(run, item);
  if (item.outputFormat === 'mp4') return file;
  try {
    await validateMp4Container(file);
    return file;
  } catch {
    return null;
  }
}
const failure = (status, message) => Object.assign(new Error(message), { status });

let running = false;
const queued = [];
const active = new Set();
const uploads = new Set();
const transfers = new Map();
const readers = new Map();
function reserve(run, task) {
  active.add(run.id);
  queued.push({ task, id: run.id });
  void drain();
}
async function drain() {
  if (running) return;
  running = true;
  while (queued.length) {
    const { task, id } = queued.shift();
    try { await task(); } catch (error) { console.error(error); }
    finally { active.delete(id); }
  }
  running = false;
}

async function storage(directory = mediaDir) {
  let bytes = 0;
  for (const entry of await readdir(directory, { withFileTypes: true }).catch(() => [])) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) bytes += await storage(file);
    else bytes += (await stat(file).catch(() => null))?.size ?? 0;
  }
  return bytes;
}
async function space() {
  const disk = await statfs(root);
  if (disk.bavail * disk.bsize < maximumUpload * 2 || await storage() >= storageLimit) {
    throw failure(507, 'Storage limit reached. Clear video files in History.');
  }
}
async function receive(stream, output) {
  if (Number(stream.headers?.['content-length']) > maximumUpload) {
    throw failure(413, 'Maximum video size is 150 MiB');
  }
  let size = 0;
  await pipeline(stream, new Transform({
    transform(bytes, encoding, callback) {
      size += bytes.length;
      callback(size > maximumUpload ? failure(413, 'Maximum video size is 150 MiB') : null, bytes);
    }
  }), createWriteStream(output, { flags: 'wx', mode: 0o600 }));
  if (!size) throw failure(400, 'Empty video');
}
async function removeFiles(run) {
  if (readers.has(run.id)) throw failure(409, 'Wait for the preview or download to finish');
  run.filesRemoved = true;
  save(run);
  await rm(folder(run), { recursive: true, force: true });
}
async function cleanup() {
  for (const [id, transfer] of transfers) {
    if (!transfer.busy && transfer.updated < Date.now() - uploadExpiry) {
      transfers.delete(id);
      await rm(folder(transfer.run), { recursive: true, force: true });
    }
  }
  for (const run of all()) {
    if (!run.filesRemoved && (run.finished ?? run.created) < Date.now() - retention &&
        !active.has(run.id) && !uploads.has(run.id) && !readers.has(run.id)) await removeFiles(run);
  }
}

for (const run of all()) {
  let dirty = false;
  for (const item of run.results) {
    if (['queued', 'processing', 'verifying'].includes(item.status)) {
      Object.assign(item, { status: 'failed', classification: 'Processing Failed', error: 'Server restarted before processing finished' });
      dirty = true;
    }
    for (const observation of item.observations ?? []) {
      if (observation.pending) {
        observation.pending = false;
        observation.error = 'Server restarted before observation finished';
        dirty = true;
      }
    }
  }
  if (dirty) { run.status = 'completed'; run.finished = Date.now(); save(run); }
}
for (const entry of await readdir(mediaDir, { withFileTypes: true })) {
  if (!entry.isDirectory() || !uuid.test(entry.name)) continue;
  const run = get(entry.name);
  const dir = path.join(mediaDir, entry.name);
  if (!run || run.filesRemoved) await rm(dir, { recursive: true, force: true });
  else {
    for (const file of await readdir(dir)) {
      if (file.startsWith('work-') || file.startsWith('delivery-') || file.startsWith('attach-')) {
        await rm(path.join(dir, file), { recursive: true, force: true });
      }
    }
  }
}
await cleanup();
setInterval(() => void cleanup().catch(console.error), 3600_000).unref();

async function processRun(run) {
  run.status = 'running';
  save(run);
  const baselines = new Map();
  let workspace;
  try {
    workspace = await mkdtemp(path.join(folder(run), 'work-'));
    for (const item of run.results) {
      const begin = Date.now();
      let lastUpdate = 0;
      const stage = message => {
        if (Date.now() - lastUpdate < 400) return;
        lastUpdate = Date.now();
        item.stage = message;
        save(run);
      };
      try {
        await space();
        item.status = 'processing';
        stage('Running the selected engine');
        const method = methods.find(candidate => candidate.id === item.id);
        if (method.engine !== 'binary' && !run.original.decode) {
          run.original = await inspect(sourcePath(run), stage);
        }
        const output = resultPath(run, item);
        item.engine = await processMedia(method, sourcePath(run), output, workspace, stage, baselines);
        item.outputFormat = 'mp4';
        item.processMs = Date.now() - begin;
        item.status = 'verifying';
        item.stage = 'Verifying output';
        save(run);
        Object.assign(item, await analyzeOutput(method, run.original, output, item.engine, baselines, stage));
        item.status = 'complete';
        item.classification = item.validation.status === 'failed' ? 'Playback Issue' : 'Inconclusive';
      } catch (error) {
        item.status = 'failed';
        if (error.binary) item.engine = { binary: error.binary };
        item.classification = 'Processing Failed';
        item.error = error.message.slice(-1800);
        await rm(resultPath(run, item), { force: true });
      } finally {
        item.elapsedMs = Date.now() - begin;
        delete item.stage;
        save(run);
      }
    }
  } catch (error) {
    for (const item of run.results) {
      Object.assign(item, { status: 'failed', classification: 'Processing Failed', error: error.message.slice(-1800) });
    }
  } finally {
    if (workspace) await rm(workspace, { recursive: true, force: true }).catch(console.error);
    run.status = 'completed';
    run.finished = Date.now();
    delete run.stage;
    save(run);
  }
}

async function observationJob(run, item, observation, attached) {
  const destination = attached || path.join(folder(run), `delivery-${randomUUID()}.mp4`);
  try {
    if (observation.url) {
      try { observation.tikwm = await tikwm(observation.url); }
      catch (error) { observation.metadataError = error.message; }
    }
    if (attached || observation.tikwm) {
      if (!attached) {
        await space();
        await receive(await rendition(observation.tikwm), destination);
      }
      observation.evidence = attached ? 'Operator-supplied file' : 'TikWM-delivered rendition';
      if (!run.original.decode) run.original = await inspect(sourcePath(run));
      if (!item.media?.decode) item.media = await inspect(resultPath(run, item));
      observation.media = await inspect(destination, stage => { observation.stage = stage; save(run); });
      observation.vsSource = compare(run.original, observation.media);
      observation.vsUpload = compare(item.media, observation.media);
    }
  } catch (error) {
    observation.error = error.message.slice(-1200);
  } finally {
    observation.classification = classify(item.media, observation.media, observation.observed);
    observation.pending = false;
    delete observation.stage;
    await rm(destination, { force: true });
    save(run);
  }
}

function json(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(value));
}
function newUpload(name) {
  name = String(name || '').slice(0, 180);
  const ext = path.extname(name).toLowerCase();
  if (!['.mp4', '.mov'].includes(ext)) throw failure(400, 'Select an MP4 or MOV');
  return { id: randomUUID(), name, ext, created: Date.now(), status: 'ready', results: [] };
}

async function finishUpload(run) {
  try { run.original = await probe(sourcePath(run)); }
  catch { throw failure(422, 'FFprobe could not read a video track from this MP4 or MOV'); }
  save(run);
  return run;
}

async function writeChunk(req, transfer, offset) {
  if (!Number.isSafeInteger(offset) || offset < 0 || offset >= transfer.size) {
    throw failure(400, 'Invalid upload offset');
  }
  if (offset > transfer.offset || (offset < transfer.offset && offset % uploadChunk !== 0)) {
    throw failure(409, 'Upload offset is out of sequence');
  }
  const expected = Math.min(uploadChunk, transfer.size - offset);
  const bytes = Buffer.allocUnsafe(expected);
  let received = 0;
  for await (const chunk of req) {
    if (received + chunk.length > expected) throw failure(413, 'Upload segment too large');
    chunk.copy(bytes, received);
    received += chunk.length;
  }
  if (received !== expected) throw failure(408, 'Incomplete video segment');
  // The browser may repeat a segment after losing its acknowledgement.
  if (offset < transfer.offset) return;
  const fd = await open(sourcePath(transfer.run), 'r+');
  try {
    const { bytesWritten } = await fd.write(bytes, 0, bytes.length, offset);
    if (bytesWritten !== bytes.length) throw failure(507, 'Could not write the full video segment');
  } finally {
    await fd.close();
  }
  transfer.offset += received;
}

async function body(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 32 * 1024) throw failure(413, 'Request too large');
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks)); } catch { throw failure(400, 'Expected JSON'); }
}

function withReader(run, res) {
  readers.set(run.id, (readers.get(run.id) ?? 0) + 1);
  res.once('close', () => {
    const next = readers.get(run.id) - 1;
    if (next) readers.set(run.id, next);
    else readers.delete(run.id);
  });
}
async function sendFile(req, res, file, mime, download) {
  const { size } = await stat(file);
  let start = 0;
  let end = size - 1;
  const range = req.headers.range;
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (match?.[1]) {
      start = Number(match[1]);
      end = match[2] ? Math.min(end, Number(match[2])) : end;
    } else if (Number(match?.[2]) > 0) {
      start = Math.max(0, size - Number(match[2]));
    } else {
      start = size;
    }
    if (!Number.isSafeInteger(start) || start > end) {
      res.writeHead(416, { 'Content-Range': `bytes */${size}` });
      res.end();
      return;
    }
  }
  res.writeHead(range ? 206 : 200, {
    'Content-Type': mime, 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1,
    ...(range && { 'Content-Range': `bytes ${start}-${end}/${size}` }),
    ...(download && { 'Content-Disposition': `attachment; filename="${download}"` })
  });
  if (req.method === 'HEAD') return res.end();
  await pipeline(createReadStream(file, { start, end }), res);
}
function video(req, res, run, file, name) {
  if (run.filesRemoved) throw failure(410, 'Video files have been cleared');
  if (name && new URL(req.url, 'http://localhost').searchParams.has('download')) {
    name = name.replace(/[^a-z0-9_.-]/gi, '_');
  } else name = null;
  withReader(run, res);
  return sendFile(req, res, file, file.endsWith('.mov') ? 'video/quicktime' : 'video/mp4', name);
}

const assets = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/app.mjs': ['app.mjs', 'text/javascript; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8']
};

const server = createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'self'; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  let temporary;
  let uploadId;
  try {
    const url = new URL(req.url, 'http://localhost');
    const parts = url.pathname.split('/').filter(Boolean);
    const read = req.method === 'GET' || req.method === 'HEAD';
    if (!read && req.headers['x-hq3-request'] !== '1') throw failure(403, 'Missing lab request header');
    if (read && assets[url.pathname]) {
      const [file, mime] = assets[url.pathname];
      await sendFile(req, res, path.join(here, 'public', file), mime);
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/methods') return json(res, 200, { methods, phases });
    if (req.method === 'GET' && url.pathname === '/api/history') {
      return json(res, 200, { bytes: await storage(), limit: storageLimit, runs: all().map(run => ({
        id: run.id, name: run.name, created: run.created, status: run.status, filesRemoved: run.filesRemoved,
        results: run.results.map(({ id, status, classification, observations }) => ({
          id, status, classification: observations?.filter(o => !o.pending).at(-1)?.classification ?? classification
        }))
      })) });
    }
    if (req.method === 'POST' && url.pathname === '/api/uploads/init') {
      const { name, size } = await body(req);
      if (!Number.isSafeInteger(size) || size <= 0 || size > maximumUpload) {
        throw failure(400, 'Choose a video between 1 byte and 150 MiB');
      }
      const run = newUpload(name);
      if (transfers.size >= 8) throw failure(429, 'The upload queue is full. Try again shortly.');
      const transfer = { run, size, offset: 0, updated: Date.now(), busy: true };
      transfers.set(run.id, transfer);
      try {
        await space();
        await mkdir(folder(run), { mode: 0o700 });
        await (await open(sourcePath(run), 'wx', 0o600)).close();
        return json(res, 201, { id: run.id, chunkSize: uploadChunk });
      } catch (error) {
        transfers.delete(run.id);
        await rm(folder(run), { recursive: true, force: true });
        throw error;
      } finally {
        transfer.busy = false;
      }
    }
    if (parts[0] === 'api' && parts[1] === 'uploads' && uuid.test(parts[2] ?? '')) {
      const [id, action] = parts.slice(2);
      const transfer = transfers.get(id);
      if (req.method === 'POST' && action === 'finish' && !transfer) {
        const completed = get(id);
        if (completed) return json(res, 200, completed);
      }
      if (!transfer) throw failure(410, 'This upload expired. Choose the video again.');
      if (transfer.busy) throw failure(409, 'The previous upload segment is still being handled');
      transfer.updated = Date.now();
      transfer.busy = true;
      try {
        if (req.method === 'PUT' && !action) {
          const value = url.searchParams.get('offset');
          await writeChunk(req, transfer, value === null ? NaN : Number(value));
          return json(res, 200, { offset: transfer.offset });
        }
        if (req.method === 'POST' && action === 'finish') {
          if (transfer.offset !== transfer.size) throw failure(409, 'The video upload is incomplete');
          try {
            return json(res, 201, await finishUpload(transfer.run));
          } catch (error) {
            await rm(folder(transfer.run), { recursive: true, force: true });
            throw error;
          } finally {
            transfers.delete(id);
          }
        }
        if (req.method === 'DELETE' && !action) {
          transfers.delete(id);
          await rm(folder(transfer.run), { recursive: true, force: true });
          return json(res, 200, { removed: true });
        }
        throw failure(404, 'Not found');
      } finally {
        transfer.busy = false;
      }
    }
    if (req.method === 'POST' && url.pathname === '/api/uploads') {
      const run = newUpload(url.searchParams.get('name'));
      if (uploads.size >= 2) throw failure(429, 'Two uploads are already in progress');
      uploadId = run.id;
      uploads.add(uploadId);
      await space();
      temporary = folder(run);
      await mkdir(temporary, { mode: 0o700 });
      await receive(req, sourcePath(run));
      await finishUpload(run);
      temporary = null;
      return json(res, 201, run);
    }
    if (parts[0] !== 'api' || parts[1] !== 'runs' || !uuid.test(parts[2] ?? '')) throw failure(404, 'Not found');
    const run = get(parts[2]);
    if (!run) throw failure(404, 'Run not found');
    const action = parts[3];
    const item = run.results.find(result => result.id === parts[4]);
    if (read && !action) return json(res, 200, run);
    if (read && action === 'source') return await video(req, res, run, sourcePath(run), run.name);
    if (read && action === 'output' && item?.status === 'complete') {
      const file = await downloadableOutput(run, item);
      if (!file) throw failure(409, 'This archived output is unavailable as a validated MP4. Reuse its source to regenerate it.');
      return await video(req, res, run, file, path.basename(file));
    }
    if (req.method === 'GET' && action === 'zip') {
      if (run.filesRemoved) throw failure(410, 'Video files have been cleared');
      if (run.status !== 'completed') throw failure(409, 'Wait for processing to finish before exporting');
      withReader(run, res);
      const files = [];
      for (const result of run.results) {
        const file = await downloadableOutput(run, result);
        if (file) files.push(file);
      }
      temporary = await mkdtemp(path.join(tmpdir(), 'hq3-report-'));
      const report = path.join(temporary, 'diagnostics.json');
      await writeFile(report, JSON.stringify(run, null, 2));
      files.push(report);
      const zip = spawn('zip', ['-q', '-0', '-j', '-', ...files], { stdio: ['ignore', 'pipe', 'ignore'] });
      zip.once('error', error => res.destroy(error));
      res.once('close', () => { if (zip.exitCode === null) zip.kill(); });
      res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Disposition': 'attachment; filename="jerung-hq3.zip"' });
      await pipeline(zip.stdout, res);
      return;
    }
    if (req.method === 'POST' && action === 'reuse') {
      if (run.filesRemoved || run.status !== 'completed') throw failure(409, 'A completed run with an available source is required');
      const next = newUpload(run.name);
      await space();
      temporary = folder(next);
      await mkdir(temporary, { mode: 0o700 });
      await copyFile(sourcePath(run), sourcePath(next));
      next.original = run.original;
      save(next);
      temporary = null;
      return json(res, 201, next);
    }
    if (req.method === 'POST' && action === 'start') {
      const payload = await body(req);
      const latest = get(run.id);
      if (latest.status !== 'ready' || latest.filesRemoved || active.has(run.id)) throw failure(409, 'This upload cannot be started again');
      if (queued.length >= 8) throw failure(429, 'The processing queue is full');
      const ids = Array.isArray(payload.methods) ? [...new Set(payload.methods)] : [];
      if (!ids.length || ids.length > methods.length) throw failure(400, 'Select at least one method');
      try {
        latest.results = ids.map(id => {
          const method = methods.find(x => x.id === id);
          if (!method) throw new Error('An unavailable method was selected');
          return { id, status: 'queued', observations: [] };
        });
      } catch (error) { throw failure(400, error.message); }
      latest.status = 'queued';
      save(latest);
      reserve(latest, () => processRun(latest));
      return json(res, 202, latest);
    }
    if (req.method === 'POST' && action === 'observe' && item?.status === 'complete' && (item.media?.decode || item.engine?.binary)) {
      const phase = url.searchParams.get('phase');
      if (!phases.includes(phase)) throw failure(400, 'Choose a checkpoint');
      const notes = (url.searchParams.get('notes') || '').slice(0, 600);
      const observed = url.searchParams.get('observed');
      if (observed && !['Playback Issue', 'Quality Retained'].includes(observed)) throw failure(400, 'Invalid observation');
      if (observed && !notes.trim()) throw failure(400, 'Describe the manual playback or visual assessment');
      const link = url.searchParams.get('url');
      let normalized;
      if (link) {
        try { normalized = tiktokUrl(link); } catch (error) { throw failure(400, error.message); }
      }
      if (!normalized && !notes.trim()) throw failure(400, 'Add a TikTok link or observation notes');
      if (queued.length >= 8 || active.has(run.id) || run.status !== 'completed' || run.filesRemoved) {
        throw failure(409, 'Wait until the run is idle and keep its files available');
      }
      const attached = req.headers['x-hq3-attachment'] === '1' ? path.join(folder(run), `attach-${randomUUID()}.mp4`) : null;
      const observation = { phase, notes, observed, url: normalized, pending: true, recorded: Date.now() };
      active.add(run.id);
      try {
        if (attached) {
          await space();
          temporary = attached;
          await receive(req, attached);
        }
        item.observations.push(observation);
        save(run);
        temporary = null;
        reserve(run, () => observationJob(run, item, observation, attached));
      } catch (error) {
        active.delete(run.id);
        throw error;
      }
      return json(res, 202, observation);
    }
    if (req.method === 'DELETE' && action === 'files') {
      if (active.has(run.id)) throw failure(409, 'Wait for this run to finish');
      await removeFiles(run);
      return json(res, 200, { removed: true });
    }
    throw failure(404, 'Not found');
  } catch (error) {
    if (!res.headersSent && !res.destroyed) json(res, error.status || (error.code === 'ENOENT' ? 404 : 500), { error: error.message });
    else if (!res.destroyed) res.destroy();
  } finally {
    if (temporary) await rm(temporary, { recursive: true, force: true }).catch(console.error);
    if (uploadId) uploads.delete(uploadId);
  }
});
server.requestTimeout = 15 * 60_000;
server.listen(Number(process.env.PORT || 3000), '0.0.0.0', () => console.log('JERUNG R&D Lab listening on port', server.address().port));
