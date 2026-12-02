(() => {
  'use strict';

  const $ = (s, r = document) => r.querySelector(s);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const backdrop = $('#mBackdrop');
  const dialog = $('#dialog');
  const body = $('#dBody');
  const fileInput = $('#mFileInput');

  const MAX_MB = 5;
  const SAMPLE_FILE = { name: 'June_Monthly_Statement.pdf', size: 2.1 * 1024 * 1024, sample: true };
  const HINT_UPLOAD = 'By uploading, you authorise Uber for Business to extract transaction line items solely for statement matching. Statement files are stored securely and processed in accordance with our Privacy Policy.';
  const HINT_CONSENT = 'Statement data is strictly used to match transactions against trip records.<br>By continuing, you authorise statement scanning to extract dates, amounts, and merchant details.';

  const ERRORS = {
    size: {
      title: 'File upload size exceeded',
      text: 'We couldn’t upload your file due to size limit. Please try uploading a smaller size file.',
      status: 'Unable to process',
    },
    password: {
      title: 'File has been protected',
      text: 'We couldn’t read your file since it’s password protected. Please unlock and re-upload.',
      status: 'Unable to read',
    },
    type: {
      title: 'Wrong file format',
      text: 'We couldn’t process your file due to unacceptable file format. Please upload a .pdf file.',
      status: 'Unable to process',
    },
    // Column-format problems use the same pattern as the file-format dialog.
    format: {
      title: 'Wrong file format',
      text: 'We couldn’t process your file due to unacceptable file format. Please upload a .pdf file.',
      status: 'Unable to process',
    },
  };

  let run = 0;              // increments to cancel any pending timers/async work
  let timers = [];
  let currentFile = null;
  let lastFocus = null;

  const later = (fn, ms) => { const id = run; timers.push(setTimeout(() => { if (id === run) fn(); }, ms)); };
  const cancelWork = () => { run++; timers.forEach(clearTimeout); timers = []; };

  /* ---------------- open / close ---------------- */
  function open() {
    lastFocus = document.activeElement;
    backdrop.hidden = false;
    showUpload();
  }
  function close() {
    cancelWork();
    backdrop.hidden = true;
    currentFile = null;
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }
  $('#dClose').addEventListener('click', close);
  backdrop.addEventListener('mousedown', (e) => { if (e.target === backdrop) close(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !backdrop.hidden) close(); });

  function render(html, { fixedHeight = false } = {}) {
    body.innerHTML = html;
    dialog.classList.toggle('fixed-h', fixedHeight);
    // replay entrance animation for each step
    dialog.style.animation = 'none'; void dialog.offsetWidth; dialog.style.animation = '';
    const t = $('.d-title', body);
    if (t) t.id = 'dTitle';
  }

  /* ---------------- Step 12: Upload ---------------- */
  function showUpload() {
    cancelWork();
    render(`
      <div class="d-head"><h2 class="d-title">Upload your statement</h2></div>
      <div class="d-content">
        <p class="para-lg">Upload your bank or credit card statement (under ${MAX_MB} MB) to match charges instantly.</p>
        <div class="d-field">
          <p class="label-md">Upload PDF</p>
          <div class="dropzone" id="dropzone">
            <button type="button" class="up-btn label-md" data-act="pick"><img src="assets/upload-20.svg" alt="">Upload</button>
            <p class="dz-text">Drag and upload PDF file under ${MAX_MB} MB.</p>
          </div>
          <p class="hint">${HINT_UPLOAD}</p>
        </div>
      </div>
      <div class="d-dock">
        <div class="trailing">
          <button type="button" class="btn-lg tertiary" data-act="close">Cancel</button>
          <button type="button" class="btn-lg primary" data-act="pick">Reconcile statement</button>
        </div>
      </div>`);

    const dz = $('#dropzone');
    ['dragenter', 'dragover'].forEach((ev) => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.add('drag'); }));
    ['dragleave', 'drop'].forEach((ev) => dz.addEventListener(ev, () => dz.classList.remove('drag')));
    dz.addEventListener('drop', (e) => {
      e.preventDefault();
      const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) handleFile(f);
    });
  }

  /* ---------------- File handling ---------------- */
  function pick() { fileInput.value = ''; fileInput.click(); }
  fileInput.addEventListener('change', () => {
    const f = fileInput.files && fileInput.files[0];
    if (f) handleFile(f);
  });

  async function handleFile(file) {
    cancelWork();
    currentFile = file;
    const id = run;
    const outcome = await decideOutcome(file);
    if (id !== run) return;
    if (outcome === 'success') showReviewing(file);
    else showError(outcome, file);
  }

  /* ---------------- Step 13: Reviewing ---------------- */
  function showReviewing(file) {
    render(`
      <div class="d-head"><h2 class="d-title">Reviewing uploaded statement</h2></div>
      <div class="d-content">
        <p class="para-lg">Automatically reconcile card charges with trip invoices</p>
        <div class="d-field">
          ${fileRow(file, { ok: true })}
          <p class="hint">${HINT_CONSENT}</p>
        </div>
      </div>`);
    later(() => showAnalyzing(file), 1800);
  }

  function fileRow(file, { ok, status = 'Upload successful' }) {
    return `
      <div class="file-row">
        <div class="fr-text">
          <p class="fr-name">${esc(file.name)}</p>
          <p class="fr-status ${ok ? 'ok' : 'err'}"><img src="assets/${ok ? 'circle-check' : 'circle-exclaim'}.svg" alt="">${esc(status)}</p>
        </div>
        <div class="fr-controls">
          ${ok ? '' : '<button type="button" class="sq-btn" data-act="pick" aria-label="Replace file"><img src="assets/arrow-circular.svg" alt=""></button>'}
          <button type="button" class="sq-btn" data-act="remove" aria-label="Remove file"><img src="assets/trash.svg" alt=""></button>
        </div>
      </div>`;
  }

  /* ---------------- Step 14 / 22: Analyzing ---------------- */
  function loaderStyle() {
    const r = document.querySelector('input[name="loader"]:checked');
    return r ? r.value : 'indeterminate';
  }
  function showAnalyzing(file) {
    const DURATION = 3600;
    if (loaderStyle() === 'determinate') {
      render(`
        <div class="d-head"><h2 class="d-title">Analyzing transaction data</h2></div>
        <div class="analyze-det">
          <p class="para-lg">${esc(file.name)}</p>
          <div class="det">
            <div class="track"><div class="fill" id="detFill"></div></div>
            <p class="lbl">Matching charges to trip history...</p>
          </div>
        </div>`, { fixedHeight: true });
      const fill = $('#detFill');
      const start = performance.now();
      const id = run;
      const tick = (now) => {
        if (id !== run || !fill.isConnected) return;
        const p = Math.min(1, (now - start) / DURATION);
        fill.style.width = `${Math.round((1 - Math.pow(1 - p, 2)) * 100)}%`;
        if (p < 1) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    } else {
      render(`
        <div class="d-head"><h2 class="d-title">Analyzing transaction data</h2></div>
        <div class="analyze">
          <p class="para-lg">${esc(file.name)}</p>
          <div class="progress-wrap">
            <div class="progress-msg">
              <p>Taking less than a minute.</p>
              <p class="t">Closing this dialog will cancel statement processing.</p>
            </div>
            <div class="indet">
              <div class="base"></div><div class="bar"></div>
              <p class="lbl">Matching charges to trip history...</p>
            </div>
          </div>
        </div>`, { fixedHeight: true });
    }
    later(() => showTotal(file), DURATION + 300);
  }

  /* ---------------- Step 15: Total transactions ---------------- */
  function showTotal(file) {
    render(`
      <div class="total-head">
        <div>
          <h2 class="d-title">Total transactions</h2>
          <p class="para-lg">Statement processed successfully&nbsp; • 250 transactions • $ 2,000.00</p>
        </div>
        <div class="divider"></div>
      </div>
      <div class="total-body">
        <p>Here is a quick summary of what I found in your file:</p>
        <ul>
          <li><b>Uber for business trips:</b> 38 items | $1,240.00 total (Ready to match)</li>
          <li><b>Uber transactions via personal:</b> 4 items | $65.00 total (Bundling with main trips)</li>
          <li><b>Non-Uber transactions:</b> 115 items | $4,850.00 total (Ignored automatically)</li>
        </ul>
      </div>
      <div class="d-dock">
        <button type="button" class="btn-lg secondary" data-act="help"><img src="assets/ai-assistant-24.svg" alt="">Need help?</button>
        <div class="trailing">
          <button type="button" class="btn-lg tertiary" data-act="close">Cancel</button>
          <button type="button" class="btn-lg primary" data-act="csv">Download .CSV</button>
        </div>
      </div>`);
  }

  /* ---------------- Steps 16 / 19 / 20: Errors ---------------- */
  function showError(kind, file) {
    const e = ERRORS[kind] || ERRORS.type;
    render(`
      <div class="d-head"><h2 class="d-title">${e.title}</h2></div>
      <div class="d-content">
        <p class="para-lg">${e.text}</p>
        <div class="d-field">
          <p class="label-md">Upload PDF</p>
          ${fileRow(file, { ok: false, status: e.status })}
          <p class="hint">${HINT_CONSENT}</p>
        </div>
      </div>
      <div class="d-dock">
        <div class="trailing">
          <button type="button" class="btn-lg tertiary" data-act="close">Cancel</button>
          <button type="button" class="btn-lg primary" data-act="pick">Retry Upload</button>
        </div>
      </div>`);
  }

  /* ---------------- actions ---------------- */
  body.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const act = b.dataset.act;
    if (act === 'pick') pick();
    else if (act === 'close') close();
    else if (act === 'remove') showUpload();
    else if (act === 'csv') window.ChatExperience && window.ChatExperience.downloadCsv(currentFile);
    else if (act === 'help') { close(); window.ChatExperience && window.ChatExperience.open(); }
  });

  /* ---------------- outcome detection ---------------- */
  async function decideOutcome(file) {
    const r = document.querySelector('input[name="outcome"]:checked');
    const forced = r ? r.value : 'auto';
    if (forced !== 'auto') return forced;
    if (file.sample) return 'success';
    const isPdf = /\.pdf$/i.test(file.name) || file.type === 'application/pdf';
    if (!isPdf) return 'type';
    if (file.size > MAX_MB * 1024 * 1024) return 'size';
    try {
      const head = await file.slice(0, Math.min(file.size, 4 * 1024 * 1024)).text();
      const tail = file.size > 4 * 1024 * 1024 ? await file.slice(-256 * 1024).text() : '';
      if (/\/Encrypt\b/.test(head) || /\/Encrypt\b/.test(tail)) return 'password';
    } catch (_) { /* ignore */ }
    return 'success';
  }

  /* ---------------- Prototype controller ---------------- */
  let experience = 'chat';
  try { experience = localStorage.getItem('recon-exp') || 'chat'; } catch (_) { /* ignore */ }

  function setExperience(exp) {
    experience = exp;
    document.body.classList.toggle('exp-modal', exp === 'modal');
    document.querySelectorAll('.seg [data-exp]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.exp === exp)));
    try { localStorage.setItem('recon-exp', exp); } catch (_) { /* ignore */ }
  }
  setExperience(experience);

  document.querySelectorAll('.seg [data-exp]').forEach((b) => b.addEventListener('click', () => {
    if (b.dataset.exp === experience) return;
    setExperience(b.dataset.exp);
    // close whichever experience is showing
    if (!backdrop.hidden) close();
    if (window.ChatExperience) window.ChatExperience.close();
  }));

  // keep the controller tucked to the left of the Ask Assistant tab
  const askTab = $('#askTab');
  const syncAskWidth = () => document.documentElement.style.setProperty('--ask-w', `${askTab.offsetWidth}px`);
  syncAskWidth();
  window.addEventListener('resize', syncAskWidth);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(syncAskWidth);

  const more = $('#protoMore');
  const box = $('#protoBox');
  more.addEventListener('click', () => {
    box.hidden = !box.hidden;
    more.setAttribute('aria-expanded', String(!box.hidden));
  });
  document.addEventListener('mousedown', (e) => {
    if (!box.hidden && !e.target.closest('#proto')) { box.hidden = true; more.setAttribute('aria-expanded', 'false'); }
  });

  $('#reconcileBtn').addEventListener('click', () => {
    if (experience === 'modal') open();
    else window.ChatExperience.open();
  });

  $('#protoSample').addEventListener('click', () => {
    box.hidden = true; more.setAttribute('aria-expanded', 'false');
    if (experience === 'modal') {
      if (backdrop.hidden) open();
      handleFile(SAMPLE_FILE);
    } else {
      window.ChatExperience.sample();
    }
  });
  $('#protoReset').addEventListener('click', () => {
    box.hidden = true; more.setAttribute('aria-expanded', 'false');
    if (experience === 'modal') { if (backdrop.hidden) open(); else showUpload(); }
    else window.ChatExperience.restart();
  });

  window.ModalExperience = { open, close };
})();
