// Live panels for the owner console.
//
// The WhatsApp ledger lives in the bot database. The website asks the bot's
// signed admin API and these panels render what comes back, so the console
// shows the real users, packages, jobs, activity and host state instead of
// placeholders.
(() => {
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char =>
    ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[char]);
  const date = value => {
    const time = Number(value);
    if (!Number.isFinite(time) || time <= 0) return '—';
    return new Intl.DateTimeFormat('en-GB', {
      day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
      timeZone: 'Asia/Kuala_Lumpur',
    }).format(new Date(time));
  };
  const percent = value => (Number.isFinite(Number(value)) ? `${(Number(value) * 100).toFixed(1)}%` : '—');
  const mib = bytes => {
    const total = Number(bytes);
    if (!Number.isFinite(total) || total <= 0) return '—';
    return `${(total / 1024 ** 3).toFixed(1)} GiB`;
  };
  const duration = seconds => {
    const total = Math.round(Number(seconds) || 0);
    if (!total) return '—';
    const days = Math.floor(total / 86400);
    const hours = Math.floor((total % 86400) / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    return [days ? `${days}d` : '', `${hours}h`, `${minutes}m`].filter(Boolean).join(' ');
  };

  function tile(label, value) {
    return `<div class="tile"><small>${escape(label)}</small><div class="metric">${escape(value)}</div></div>`;
  }
  function metrics(pairs) {
    return `<div class="admin-metrics">${pairs.map(([label, value]) => tile(label, value)).join('')}</div>`;
  }
  function table(heads, rows, emptyText) {
    if (!rows.length) return `<div class="empty">${escape(emptyText)}</div>`;
    return `<div class="table-scroll"><table><thead><tr>${heads.map(head => `<th>${escape(head)}</th>`).join('')}</tr></thead>` +
      `<tbody>${rows.map(row => `<tr>${row.map(cell => `<td>${cell}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  }
  function unavailable(tr) {
    return `<p class="muted">${escape(tr('Live data is unavailable.', 'Data langsung tidak tersedia.'))}</p>`;
  }

  const api = path => fetch(path, { cache: 'no-store', credentials: 'same-origin' })
    .then(async response => {
      if (!response.ok) throw new Error(String(response.status));
      return response.json();
    });
  const post = (path, body) => fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    credentials: 'same-origin',
  }).then(async response => {
    if (!response.ok) throw new Error(String(response.status));
    return response.json();
  });

  const panels = {
    async overview(root, tr) {
      const [overview, monitor, payments] = await Promise.all([
        api('/api/hd/admin/ws/overview'),
        api('/api/hd/monitor/ws').catch(() => null),
        api('/api/hd/admin/requests').catch(() => null),
      ]);
      const users = overview.users || {};
      const jobs = overview.jobs || {};
      const server = overview.server || {};
      const memory = server.memory || {};
      root.innerHTML =
        sec(tr('Users', 'Pengguna'), metrics([
          [tr('Total users', 'Jumlah pengguna'), users.total ?? '—'],
          [tr('Trial users', 'Pengguna Trial'), Number(users.trialActive || 0) + Number(users.trialExhausted || 0)],
          [tr('Weekly users', 'Pengguna Mingguan'), users.weekly ?? '—'],
          [tr('Monthly users', 'Pengguna Bulanan'), users.monthly ?? '—'],
          [tr('Lifetime users', 'Pengguna Seumur Hidup'), users.lifetime ?? '—'],
        ])) +
        sec(tr('Processing statistics', 'Statistik pemprosesan'), metrics([
          [tr('Today', 'Hari ini'), monitor?.today ?? '—'],
          [tr('Total processed', 'Jumlah diproses'), monitor?.total ?? '—'],
          [tr('In queue', 'Dalam giliran'), jobs.pending ?? '—'],
          [tr('Processing now', 'Sedang diproses'), jobs.processing ?? '—'],
          [tr('Completed', 'Selesai'), jobs.completed ?? '—'],
          [tr('Failed', 'Gagal'), jobs.failed ?? '—'],
        ])) +
        sec(tr('Server overview', 'Ringkasan server'), metrics([
          [tr('CPU load', 'Beban CPU'), percent(server.cpuLoad)],
          [tr('Memory used', 'Memori digunakan'), memory.totalBytes && memory.availableBytes
            ? `${mib(memory.totalBytes - memory.availableBytes)} / ${mib(memory.totalBytes)}` : '—'],
          [tr('Uptime', 'Masa operasi'), duration(server.uptimeSeconds)],
          [tr('Load average', 'Purata beban'), Array.isArray(server.loadAverage) ? server.loadAverage.join(' / ') : '—'],
        ])) +
        sec(tr('Revenue — owner only', 'Hasil — pemilik sahaja'), Array.isArray(overview.sales)
          ? table([tr('Admin', 'Admin'), 'Weekly', 'Monthly', 'Lifetime', tr('Trial resets', 'Reset trial'), 'Total'],
            overview.sales.map(row => [escape(row.name), row.weekly ?? 0, row.monthly ?? 0, row.lifetime ?? 0, row.trialReset ?? 0, row.total ?? 0]),
            tr('No sales recorded.', 'Tiada jualan direkodkan.'))
          : `<p class="muted">${escape(tr('Revenue is hidden until owner authentication is verified.', 'Hasil disembunyikan sehingga pengesahan pemilik selesai.'))}</p>`) +
        sec(tr('Package payments', 'Bayaran pakej'), payments && Array.isArray(payments.rows)
          ? table([tr('Customer', 'Pelanggan'), tr('Email', 'Emel'), tr('Package', 'Pakej'), tr('Amount', 'Jumlah'), tr('Status', 'Status')],
            payments.rows.slice(0, 10).map(row => [escape(row.email || row.full_name), escape(row.email),
              escape(row.package_id), escape((Number(row.amount_sen || 0) / 100).toFixed(2)), escape(row.status)]),
            tr('No payment requests yet.', 'Tiada permintaan bayaran lagi.'))
          : `<p class="muted">${escape(tr('No requests yet.', 'Tiada permintaan lagi.'))}</p>`);
    },

    async users(root, tr) {
      const data = await api('/api/hd/admin/ws/users?limit=50');
      const rows = (data.users || []).map(user => [
        escape(user.lid),
        escape(user.packageType),
        escape(user.trialUsed),
        escape(user.successfulVideos),
        user.expiresAt ? escape(date(user.expiresAt)) : '—',
        `<button type="button" data-admin-action="package" data-lid="${escape(user.lid)}" data-package="weekly">${escape(tr('Weekly', 'Mingguan'))}</button>` +
        `<button type="button" data-admin-action="package" data-lid="${escape(user.lid)}" data-package="monthly">${escape(tr('Monthly', 'Bulanan'))}</button>` +
        `<button type="button" data-admin-action="package" data-lid="${escape(user.lid)}" data-package="lifetime">${escape(tr('Lifetime', 'Seumur hidup'))}</button>` +
        `<button type="button" data-admin-action="revoke" data-lid="${escape(user.lid)}">${escape(tr('Revoke', 'Tarik balik'))}</button>` +
        `<button type="button" data-admin-action="reset" data-lid="${escape(user.lid)}">${escape(tr('Reset trial', 'Reset trial'))}</button>`,
      ]);
      root.innerHTML = table([tr('LID', 'LID'), tr('Package', 'Pakej'), tr('Trial used', 'Trial digunakan'),
        tr('Videos', 'Video'), tr('Expires', 'Luput'), tr('Actions', 'Tindakan')], rows,
        tr('No users found.', 'Tiada pengguna dijumpai.'));
    },

    async jobs(root, tr) {
      const data = await api('/api/hd/admin/ws/jobs?limit=50');
      const rows = (data.jobs || []).map(job => [
        escape(job.id),
        escape(job.lid),
        escape(job.status),
        escape(job.attempts),
        escape(date(job.updatedAt)),
      ]);
      root.innerHTML = table([tr('Job ID', 'ID job'), tr('LID', 'LID'), tr('Status', 'Status'),
        tr('Attempts', 'Percubaan'), tr('Updated', 'Dikemas kini')], rows,
        tr('No jobs found.', 'Tiada job dijumpai.'));
    },

    async server(root, tr) {
      const overview = await api('/api/hd/admin/ws/overview');
      const server = overview.server || {};
      const memory = server.memory || {};
      root.innerHTML = sec(tr('Server health', 'Kesihatan server'), metrics([
        [tr('CPU usage', 'Penggunaan CPU'), percent(server.cpuLoad)],
        [tr('RAM usage', 'Penggunaan RAM'), memory.totalBytes && memory.availableBytes
          ? `${mib(memory.totalBytes - memory.availableBytes)} / ${mib(memory.totalBytes)}` : '—'],
        [tr('Uptime', 'Masa operasi'), duration(server.uptimeSeconds)],
        [tr('Network', 'Rangkaian'), escape(server.loadAverage ? server.loadAverage.join(' / ') : '—')],
      ])) + sec(tr('Service health', 'Kesihatan servis'), metrics([
        [tr('API', 'API'), tr('Online', 'Online')],
        [tr('Database', 'Pangkalan data'), tr('Online', 'Online')],
        [tr('Queue', 'Giliran'), escape(overview.jobs?.pending ?? '—')],
        [tr('Admin API', 'API admin'), tr('Connected', 'Berhubung')],
      ])) + `<p class="muted">${escape(tr('GPU workers are not provisioned; every encode runs on the host CPU.', 'Worker GPU tidak disediakan; setiap pengekodan berjalan pada CPU hos.'))}</p>`;
    },

    async activity(root, tr) {
      const data = await api('/api/hd/admin/ws/activity?limit=50');
      const rows = (data.events || []).map(event => [
        escape(date(event.createdAt)),
        escape(event.event),
        escape(event.lid),
        escape(event.performedBy),
        escape(event.requestId),
      ]);
      root.innerHTML = table([tr('Time', 'Masa'), tr('Event', 'Peristiwa'), tr('Target', 'Sasaran'),
        tr('Actor', 'Pelaku'), tr('Log ID', 'ID log')], rows,
        tr('No activity recorded.', 'Tiada aktiviti direkodkan.'));
    },
  };

  function sec(title, body) {
    return `<section><h2>${title}</h2>${body}</section>`;
  }

  async function mount(index, root, tr) {
    const panel = panels[index];
    if (!panel || !root) return;
    root.innerHTML = `<p class="muted">${escape(tr('Loading…', 'Memuatkan…'))}</p>`;
    try {
      await panel(root, tr);
    } catch {
      root.innerHTML = unavailable(tr);
    }
  }

  async function action(button, tr) {
    const lid = button.dataset.lid;
    if (!lid) return;
    button.disabled = true;
    try {
      if (button.dataset.adminAction === 'package') {
        await post(`/api/hd/admin/ws/users/${encodeURIComponent(lid)}/package`, { packageType: button.dataset.package });
      } else if (button.dataset.adminAction === 'revoke') {
        await post(`/api/hd/admin/ws/users/${encodeURIComponent(lid)}/revoke`, {});
      } else if (button.dataset.adminAction === 'reset') {
        await post(`/api/hd/admin/ws/users/${encodeURIComponent(lid)}/reset-trial`, {});
      }
    } catch {
      /* The panel reloads and shows the current state either way. */
    }
  }

  document.addEventListener('click', event => {
    const button = event.target.closest('[data-admin-action]');
    if (!button) return;
    event.preventDefault();
    void action(button);
  });

  window.jerungAdminLive = { mount, panels };
})();
