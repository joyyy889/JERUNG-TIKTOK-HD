let checkerData, checkerRequest;
function checkerView() {
  return sec('TikTok Checker',`<label>${tr('Public TikTok video link','Pautan video TikTok awam')}
    <input id="link" type="url" value="${esc(checkerLink)}" placeholder="https://www.tiktok.com/..."></label>
    ${btn(tr('Check Link','Semak Pautan'),'check','primary wide',!!checkerRequest)}
    <p id="checkstatus" role="status"></p><div id="results">${checkerData ? results(checkerData) : ''}</div>`);
}
function results(data) {
  const locale = lang==='bm'?'ms-MY':'en-GB';
  const number = n => Number.isFinite(n) ? n.toLocaleString(locale) : '—';
  const date = data.uploaded ? new Date(data.uploaded*1000).toLocaleDateString(locale,{dateStyle:'medium'}) : '—';
  const {stats:s,technical:t} = data;
  const items = [
    [tr('Views','Tontonan'),number(s.views)],[tr('Likes','Suka'),number(s.likes)],
    [tr('Comments','Komen'),number(s.comments)],[tr('Shares','Perkongsian'),number(s.shares)],
    [tr('Saves','Simpanan'),number(s.saves)],[tr('Engagement rate','Kadar interaksi'),s.engagement==null?'—':number(s.engagement)+'%']
  ];
  const specs = [
    [tr('Resolution','Resolusi'),t?.width ? t.width+' × '+t.height : '—'],
    ['FPS',number(t?.fps)],[tr('Bitrate','Kadar bit'),t?.bitrate ? number(Math.round(t.bitrate/1000))+' kbps':'—'],
    [tr('Codec','Kodek'),t?.codec?.toUpperCase() || '—']
  ];
  const cells = list => list.map(([label,value])=>`<div class="tile"><small>${label}</small><strong>${esc(value)}</strong></div>`).join('');
  return `<div class="post-summary">
    ${data.thumbnail?`<img alt="${tr('Video thumbnail','Imej video')}" referrerpolicy="no-referrer" src="${esc(data.thumbnail)}">`:''}
    <div><h3>${data.username?'@'+esc(data.username):'—'}</h3><small>${date} · ${data.duration!=null?number(data.duration)+' s':'—'}</small>
    <p>${esc(data.caption || '—')}</p><small>♫ ${esc(data.music || '—')}</small></div></div>
    <div class="checker-stats">${cells(items)}</div>
    <div class="checker-specs">${cells(specs)}</div>
    ${t?'':`<small>${tr('Video stream details unavailable.','Butiran strim video tidak tersedia.')}</small>`}`;
}
function clearChecker() {
  checkerRequest?.abort();
  checkerRequest = checkerData = null;
  checkerStatus = '';
  if ($('results')) {
    $('results').replaceChildren();
    $('checkstatus').textContent = '';
    document.querySelector('[data-action="check"]').disabled = false;
  }
}
async function checkVideo() {
  clearChecker();
  const request = checkerRequest = new AbortController();
  document.querySelector('[data-action="check"]').disabled = true;
  $('checkstatus').textContent = checkerStatus = tr('Checking…','Menyemak…');
  try {
    const response = await fetch('/api/hd/checker',{method:'POST',signal:request.signal,
      headers:{'Content-Type':'application/json'},body:JSON.stringify({url:checkerLink.trim()})});
    if (!response.ok) throw new Error(String(response.status));
    const data = await response.json();
    if (checkerRequest!==request) return;
    $('results').innerHTML = results(data);
    checkerData = data;
    checkerStatus = '';
  } catch (err) {
    if (request.signal.aborted) return;
    checkerStatus = err.message==='400' ? tr('Enter a valid TikTok video URL.','Masukkan pautan video TikTok yang sah.') :
      tr('Could not check this public video. Try again later.','Video awam ini tidak dapat disemak. Cuba lagi nanti.');
  } finally {
    if (checkerRequest===request) {
      checkerRequest = null;
      $('checkstatus').textContent = checkerStatus;
      document.querySelector('[data-action="check"]').disabled = false;
    }
  }
}
