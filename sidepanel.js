// Side panel: live Chart.js rendering of last 24h skew
(() => {
  const WINDOW_MS = 24 * 60 * 60 * 1000; // 24h
  const DB_NAME = 'bs-skew-charts';
  const DB_VERSION = 1;
  const STORE = 'samples';
  const EPS = 1e-6; // treat |value| < EPS as zero/noise

  function openDB() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) {
          const store = db.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true });
          store.createIndex('by_ts', 'ts', { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function loadSince(tsMin) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const out = [];
      const toDeleteIds = [];
      const tx = db.transaction(STORE, 'readonly');
      const idx = tx.objectStore(STORE).index('by_ts');
      const range = IDBKeyRange.lowerBound(tsMin);
      idx.openCursor(range).onsuccess = (ev) => {
        const cur = ev.target.result;
        if (cur) {
          const rec = cur.value || {};
          const { id, ts, value } = rec;
          if (Number.isFinite(ts) && Number.isFinite(value)) {
            if (Math.abs(value) >= EPS) {
              out.push({ x: ts, y: value });
            } else {
              // Track zero-like values to optionally clean later
              toDeleteIds.push(id);
            }
          }
          cur.continue();
        } else {
          // Optionally: clean spurious zeros (disabled by default). Uncomment to enable cleanup.
          // if (toDeleteIds.length) {
          //   const wtx = db.transaction(STORE, 'readwrite');
          //   toDeleteIds.forEach(id => wtx.objectStore(STORE).delete(id));
          // }
          resolve(out);
        }
      };
      tx.onerror = () => reject(tx.error);
    });
  }

  function makeChart(ctx, seedData) {
    return new Chart(ctx, {
      type: 'line',
      data: {
        datasets: [{
          label: 'Skew',
          data: seedData,
          borderColor: '#60a5fa',
          backgroundColor: 'rgba(96,165,250,0.15)',
          borderWidth: 1.5,
          pointRadius: 0,
          pointHoverRadius: 2,
          tension: 0,
          spanGaps: true,
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        interaction: { mode: 'nearest', intersect: false },
        normalized: true,
        plugins: {
          legend: { display: true, labels: { color: '#cbd5e1' } },
          tooltip: {
            callbacks: {
              title: (items) => {
                const x = items?.[0]?.parsed?.x;
                return x ? new Date(x).toLocaleString() : '';
              }
            }
          },
          decimation: { enabled: true, algorithm: 'min-max' }
        },
        scales: {
          x: {
            type: 'linear',
            ticks: {
              color: '#94a3b8',
              callback: (val) => new Date(val).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
            },
            grid: { color: 'rgba(148,163,184,0.1)' },
            title: { display: true, text: 'Time', color: '#94a3b8' }
          },
          y: {
            ticks: { color: '#94a3b8' },
            grid: { color: 'rgba(148,163,184,0.08)' },
            title: { display: true, text: 'Skew', color: '#94a3b8' }
          }
        }
      }
    });
  }

  function pruneToWindow(chart) {
    const cutoff = Date.now() - WINDOW_MS;
    const data = chart.data.datasets[0].data;
    let i = 0;
    while (i < data.length && data[i].x < cutoff) i++;
    if (i > 0) data.splice(0, i);
  }

  async function main() {
    if (!window.Chart) {
      const el = document.getElementById('chart');
      el.replaceWith(Object.assign(document.createElement('div'), {
        textContent: 'Chart.js failed to load.',
        style: 'padding:10px;color:#fca5a5'
      }));
      return;
    }

    const ctx = document.getElementById('chart').getContext('2d');
    const since = Date.now() - WINDOW_MS;
    const seed = await loadSince(since);
    const chart = makeChart(ctx, seed);

    const bc = new BroadcastChannel('bs-stream');
    bc.onmessage = (ev) => {
      const s = ev.data || {};
      const ts = Number.isFinite(s.ts) ? s.ts : Date.now();
      const val = s.value;
      if (!Number.isFinite(val)) return;
      if (Math.abs(val) < EPS) return; // ignore spurious zeros/tiny values

      const ds = chart.data.datasets[0].data;
      if (ds.length === 0 || ts >= ds[ds.length - 1].x) {
        ds.push({ x: ts, y: val });
      } else {
        let idx = ds.findIndex(p => p.x > ts);
        if (idx === -1) ds.push({ x: ts, y: val });
        else ds.splice(idx, 0, { x: ts, y: val });
      }
      pruneToWindow(chart);
      chart.update('none');
    };

    setInterval(() => {
      pruneToWindow(chart);
      chart.update('none');
    }, 60000);
  }

  main().catch(console.error);
})();
