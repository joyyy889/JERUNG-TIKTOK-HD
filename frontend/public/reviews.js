(() => {
  const tags = {
    trial: ['Trial User', 'Pengguna Percubaan'],
    weekly: ['Weekly User', 'Pengguna Mingguan'],
    monthly: ['Monthly User', 'Pengguna Bulanan'],
    lifetime: ['Lifetime User', 'Pengguna Seumur Hidup']
  };
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char =>
    ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[char]);
  const tag = (key, tr) => Object.hasOwn(tags, key)
    ? `<span class="ws-review-${key}">${tr(...tags[key])}</span>` : '';
  const date = new Intl.DateTimeFormat('en-GB', {
    day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC'
  });
  const upgradeDate = new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'Asia/Kuala_Lumpur'});
  const stars = n => '★'.repeat(n).padEnd(5, '☆');
  // The numeric score already provides the accessible rating; stars are decorative.
  function summaryStars(average) {
    const score = Number.isFinite(average) ? Math.max(0, Math.min(5, average)) : 0;
    const shape = 'M12 1.5l3.2 6.5 7.2 1-5.2 5.1 1.2 7.2-6.4-3.4-6.4 3.4 1.2-7.2-5.2-5.1 7.2-1z';
    return `<div class="ws-summary-stars" aria-hidden="true">${Array.from({length: 5}, (_, i) => {
      const width = (24 * Math.max(0, Math.min(1, score - i))).toFixed(3);
      return `<svg class="ws-summary-star" viewBox="0 0 24 24" focusable="false">
        <path class="ws-summary-star-empty" d="${shape}"/>
        <svg class="ws-summary-star-clip" width="${width}" height="24" overflow="hidden">
          <path class="ws-summary-star-gold" d="${shape}"/>
        </svg>
      </svg>`;
    }).join('')}</div>`;
  }
  let token;
  let acknowledged;
  const signedPattern=/^[A-Za-z0-9_-]{43}\.[a-f0-9]{64}$/;
  const storageKey='jerung-ws-review';
  function clearReviewToken(){token=undefined;try{sessionStorage.removeItem(storageKey)}catch{}}
  try{
    const saved=JSON.parse(sessionStorage.getItem(storageKey)||'null');
    if(saved&&signedPattern.test(saved.token)&&saved.expires>Date.now())token=saved.token;
  }catch{}
  function readReviewLink() {
    const match = /^#ws-review=([A-Za-z0-9_-]{43}\.[a-f0-9]{64})$/.exec(location.hash);
    if (!match) return false;
    token = match[1];
    acknowledged=undefined;
    try{sessionStorage.setItem(storageKey,JSON.stringify({token,expires:Date.now()+15*60*1000}))}catch{}
    const url=new URL(location.href);url.hash='';url.searchParams.set('page','ws');
    history.replaceState(history.state,'',url.pathname+url.search);
    return true;
  }
  readReviewLink();
  window.addEventListener('hashchange', () => {
    if (readReviewLink()) window.dispatchEvent(new Event('whatsapp-review-link'));
  });

  async function request(path, {body, credential} = {}) {
    const headers = {Accept: 'application/json'};
    if (credential) headers.Authorization = 'Bearer ' + credential;
    if (body) headers['Content-Type'] = 'application/json';
    if (!body && ['localhost','127.0.0.1','[::1]'].includes(location.hostname) && new URLSearchParams(location.search).get('audit') === '1' && !credential && !token) {
      if (path.endsWith('/me')) return null;
      return {reviews: [], total: 0, average: null, more: false};
    }
    const response = await fetch(path, {method: body ? 'POST' : 'GET', headers,
      ...(body && {body: JSON.stringify(body)})});
    if (!response.ok) throw Object.assign(new Error('Review request failed'), {status: response.status});
    return response.status === 204 ? null : response.json();
  }

  function card(review, tr, controls = '', ws = false) {
    const upgraded=Number(review.packageUpgradedAt);
    const upgradeLabel=ws&&Number.isSafeInteger(upgraded)&&upgraded>=946684800000&&upgraded<=Date.now()+60000
      ? `<br><span class="ws-review-upgrade-date">${tr('Upgraded', 'Naik taraf')} <time datetime="${new Date(upgraded).toISOString()}">${upgradeDate.format(new Date(upgraded))}</time></span>` : '';
    return `<article class="tile ws-review-card">
      <strong>${escape(review.displayName)}</strong>
      <small>${tag(review.packageId, tr)} · <time datetime="${escape(review.createdAt)}">${date.format(new Date(review.createdAt))}</time>${upgradeLabel}</small>
      <div class="stars"${ws ? ' role="img"' : ''} aria-label="${review.rating} / 5">${ws ? `<span class="review-star-filled" aria-hidden="true">${'★'.repeat(review.rating)}</span><span class="review-star-empty" aria-hidden="true">${'☆'.repeat(5 - review.rating)}</span>` : stars(review.rating)}</div>
      ${review.comment ? `<p>${escape(review.comment)}</p>` : ''}${controls}</article>`;
  }

  function googleLink(tr, destination) {
    return `<a href="/auth/google" class="btn" data-review-login="${destination}">${tr('Sign in with Google', 'Log masuk dengan Google')}</a>`;
  }

  document.addEventListener('click', event => {
    const link = event.target.closest('[data-review-login]');
    if (link) sessionStorage.setItem('review-login-return', link.dataset.reviewLogin);
  });

  function mountPublic(root, service, tr) {
    const endpoint = `/api/${service}/reviews`;
    const ws = service === 'ws';
    root.innerHTML = `
      <h2>${tr('Rating & Review', 'Penilaian & Ulasan')}</h2>
      <div class="center" data-review-summary aria-live="polite"></div>
      <div data-review-action>
        ${ws ? `<p>${tr('Type !review to the bot after a successful processing.', 'Taip !review kepada bot selepas pemprosesan berjaya.')}</p>` : ''}
      </div>
      <div class="grid${ws ? ' ws-review-filters' : ''}">
        <label>${tr('Package', 'Pakej')}<select data-review-package>
          <option value="">${tr('All packages', 'Semua pakej')}</option>
          ${Object.entries(tags).filter(([id]) => ws || id !== 'weekly').map(([id, label]) =>
            `<option value="${id}">${tr(...label)}</option>`).join('')}
        </select></label>
        <label>${tr('Rating', 'Penilaian')}<select data-review-rating>
          <option value="">${tr('All ratings', 'Semua penilaian')}</option>
          ${[5, 4, 3, 2, 1].map(n => `<option value="${n}">${n} ★</option>`).join('')}
        </select></label>
      </div>
      <div data-review-list></div><p data-review-status role="status"></p>
      <button type="button" data-review-more hidden>${tr('View More Reviews', 'Lihat Lagi Ulasan')}</button>`;
    const summary = root.querySelector('[data-review-summary]');
    const action = root.querySelector('[data-review-action]');
    const list = root.querySelector('[data-review-list]');
    const status = root.querySelector('[data-review-status]');
    const more = root.querySelector('[data-review-more]');
    const pkg = root.querySelector('[data-review-package]');
    const rating = root.querySelector('[data-review-rating]');
    let offset = 0;
    let queryId = 0;

    async function load(reset = false) {
      const id = ++queryId;
      if (reset) { offset = 0; list.replaceChildren(); more.hidden = true; }
      more.disabled = true;
      status.textContent = '';
      const query = new URLSearchParams({offset});
      if (pkg.value) query.set('package', pkg.value);
      if (rating.value) query.set('rating', rating.value);
      try {
        const result = await request(endpoint + '?' + query);
        if (id !== queryId) return;
        const average = result.average === null ? '—' : result.average.toFixed(1);
        summary.innerHTML = ws
          ? `<div class="price ws-summary-score">${average} <span class="ws-summary-scale">/ 5</span></div>
             ${summaryStars(result.average)}
             <p class="ws-summary-count">${result.total} ${tr('reviews', 'ulasan')}</p>`
          : `<div class="price">${average} / 5</div><p>${result.total} ${tr('reviews', 'ulasan')}</p>`;
        list.insertAdjacentHTML('beforeend', result.reviews.map(review => card(review, tr, '', ws)).join(''));
        offset += result.reviews.length;
        more.hidden = !result.more;
        if (!offset) status.textContent = tr('No reviews to display.', 'Tiada ulasan untuk dipaparkan.');
      } catch {
        if (id === queryId) status.textContent = tr('Reviews are unavailable.', 'Ulasan tidak tersedia.');
      } finally {
        if (id === queryId) more.disabled = false;
      }
    }

    function showForm(details, credential) {
      action.innerHTML = `<form class="tile review-form">
        <h3>${details.editing ? tr('Edit Review', 'Edit Ulasan') : tr('Write a Review', 'Tulis Ulasan')}</h3>
        <p>${tag(details.packageId, tr)}</p>
        <label>${tr('Display name', 'Nama paparan')}
          <input name="displayName" value="${escape(details.displayName)}" required maxlength="80"></label>
        <fieldset><legend>${tr('Rating', 'Penilaian')}</legend>
          <div class="review-stars">${[1, 2, 3, 4, 5].map(n => `<label>
            <input type="radio" name="rating" value="${n}" required ${details.rating === n ? 'checked' : ''}> ${n} ${ws ? '<span class="review-option-star" aria-hidden="true">★</span>' : '★'}
          </label>`).join('')}</div>
        </fieldset>
        <label>${tr('Comment (optional, max 300 characters)', 'Komen (pilihan, maksimum 300 aksara)')}
          <textarea name="comment" rows="3" maxlength="300">${escape(details.comment)}</textarea></label>
        <button type="submit" class="primary">${tr('Save Review', 'Simpan Ulasan')}</button>
        <p role="status"></p>
      </form>`;
      const form = action.querySelector('form');
      form.onsubmit = async event => {
        event.preventDefault();
        const submit = form.querySelector('button');
        const feedback = form.querySelector('[role=status]');
        const data = new FormData(form);
        submit.disabled = true;
        try {
          await request(endpoint + '/me', {credential, body: {
            displayName: data.get('displayName'), rating: Number(data.get('rating')), comment: data.get('comment')
          }});
          if (ws) clearReviewToken();
          action.innerHTML = `<p role="status">${tr('Review saved.', 'Ulasan disimpan.')}</p>`;
          if (!ws) await eligibility();
          await load(true);
        } catch (error) {
          feedback.textContent = error.status === 403 && ws
            ? tr('Request a new link with !review.', 'Minta pautan baharu dengan !review.')
            : tr('Could not save the review. Check your input and try again.', 'Ulasan gagal disimpan. Semak maklumat anda dan cuba lagi.');
        } finally {
          submit.disabled = false;
        }
      };
    }

    async function eligibility() {
      if (ws && !token) return;
      try {
        const details = await request(endpoint + '/me', {credential: ws ? token : undefined});
        if (!details) {
          action.innerHTML = `<p>${tr('Complete a successful video processing to write a review.', 'Lengkapkan satu pemprosesan video yang berjaya untuk menulis ulasan.')}</p>`;
        } else if (ws) {
          if(!root.isConnected)return;
          const credential=token;
          showForm(details,credential);
          action.scrollIntoView({block:'center'});
          // Do not acknowledge a link from a preview, prerender or scripted event.
          // First real pointer/keyboard interaction (including choosing a rating)
          // proves a visible user is present; it adds no extra button or step.
          const confirmOpen=event=>{
            if(!event.isTrusted||document.visibilityState!=='visible'||token!==credential||acknowledged===credential)return;
            acknowledged=credential;
            request(endpoint+'/opened',{credential,body:{opened:true}}).catch(()=>{if(acknowledged===credential)acknowledged=undefined});
          };
          action.addEventListener('pointerdown',confirmOpen);
          action.addEventListener('keydown',confirmOpen);
        } else {
          const button = document.createElement('button');
          button.textContent = details.editing ? tr('Edit Review', 'Edit Ulasan') : tr('Write a Review', 'Tulis Ulasan');
          button.onclick = async () => {
            button.disabled = true;
            try {
              const latest = await request(endpoint + '/me');
              if (latest) showForm(latest);
              else await eligibility();
            } catch {
              action.innerHTML = `<p>${tr('Could not open the review form.', 'Borang ulasan tidak dapat dibuka.')}</p>`;
            } finally {
              button.disabled = false;
            }
          };
          action.append(button);
        }
      } catch (error) {
        if (!ws && error.status === 401) action.innerHTML = googleLink(tr, 'tt');
        if (ws && error.status === 403) clearReviewToken();
        if (ws) action.innerHTML = `<p role="status">${tr('This link is unavailable. Request a new link with !review.', 'Pautan ini tidak tersedia. Minta pautan baharu dengan !review.')}</p>`;
      }
    }

    pkg.onchange = rating.onchange = () => load(true);
    more.onclick = () => load();
    load();
    eligibility();
  }

  function mountAdmin(root, tr) {
    root.innerHTML = `<label>${tr('Service', 'Perkhidmatan')}
      <select><option value="ws">WhatsApp HD</option><option value="tt">TikTok HD</option></select></label>
      <div data-admin-reviews></div><p role="status"></p>
      <button type="button" data-admin-more hidden>${tr('View More Reviews', 'Lihat Lagi Ulasan')}</button>`;
    const service = root.querySelector('select');
    const list = root.querySelector('[data-admin-reviews]');
    const status = root.querySelector('[role=status]');
    const more = root.querySelector('[data-admin-more]');
    let offset = 0;
    let queryId = 0;

    async function load(reset = false) {
      const id = ++queryId;
      if (reset) { offset = 0; list.replaceChildren(); more.hidden = true; }
      more.disabled = true;
      status.textContent = '';
      try {
        const result = await request(`/api/admin/reviews/${service.value}?offset=${offset}`);
        if (id !== queryId) return;
        list.insertAdjacentHTML('beforeend', result.reviews.map(review => card(review, tr, `
          <button type="button" data-review-id="${escape(review.id)}" data-hidden="${!review.hidden}">
            ${review.hidden ? tr('Unhide', 'Nyahsembunyi') : tr('Hide', 'Sembunyikan')}
          </button>`)).join(''));
        more.hidden = !result.more;
        offset += result.reviews.length;
        if (!offset) status.textContent = tr('No reviews to display.', 'Tiada ulasan untuk dipaparkan.');
      } catch (error) {
        if (id !== queryId) return;
        if (error.status === 401) status.innerHTML = googleLink(tr, 'admin');
        else status.textContent = error.status === 403
          ? tr('Admin access required.', 'Akses admin diperlukan.')
          : tr('Reviews are unavailable.', 'Ulasan tidak tersedia.');
      } finally {
        if (id === queryId) more.disabled = false;
      }
    }

    list.onclick = async event => {
      const button = event.target.closest('[data-review-id]');
      if (!button) return;
      const selectedService = service.value;
      button.disabled = true;
      try {
        await request(`/api/admin/reviews/${selectedService}/${encodeURIComponent(button.dataset.reviewId)}`,
          {body: {hidden: button.dataset.hidden === 'true'}});
        if (service.value === selectedService) await load(true);
      } catch {
        if (service.value === selectedService) status.textContent = tr('Could not update visibility.', 'Keterlihatan gagal dikemas kini.');
      } finally {
        button.disabled = false;
      }
    };
    service.onchange = () => load(true);
    more.onclick = () => load();
    load();
  }

  window.jerungReviews = {mountPublic, mountAdmin, hasWhatsAppToken: Boolean(token && new URLSearchParams(location.search).get('page')==='ws')};
})();
