(() => {
  'use strict';

  /* ---------------------------------------------------------------
     Billing page data
  ---------------------------------------------------------------- */
  const statements = [
    ['November 2026', 'USD $200'],
    ['October 2026', 'USD $300'],
    ['September 2026', 'USD $140'],
    ['August 2026', 'USD $80'],
  ];
  const pastPayments = [
    ['Dec. 15 2026', 'USD $50'],
    ['Nov. 15 2023', 'USD $50'],
    ['Oct. 15 2023', 'USD $50'],
    ['Sep. 15 2023', 'USD $50'],
  ];

  const $ = (sel, root = document) => root.querySelector(sel);
  const el = (html) => {
    const t = document.createElement('template');
    t.innerHTML = html.trim();
    return t.content.firstElementChild;
  };
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const statementsTable = $('#statementsTable');
  statements.forEach(([date, amount]) => {
    statementsTable.appendChild(el(`
      <div class="tr para-md">
        <div class="td first">${date}</div>
        <div class="td flex1">${amount}</div>
        <div class="td flex1"></div>
        <div class="btn-cell">
          <button class="pill-btn tertiary label-sm download-btn" data-menu>Download<img src="assets/chevron-down.svg" alt=""></button>
        </div>
      </div>`));
  });

  const pastTable = $('#pastTable');
  pastPayments.forEach(([date, amount]) => {
    pastTable.appendChild(el(`
      <div class="tr para-md">
        <div class="td first">${date}</div>
        <div class="td flex1"><span class="pm"><span class="pm-card"><img src="assets/mastercard-mark.svg" alt="Mastercard"></span><span class="para-sm"> ****7493</span></span></div>
        <div class="td flex1">${amount}</div>
        <div class="td w100"><span class="tag-settled label-sm">Settled</span></div>
      </div>`));
  });

  // Download dropdown
  document.addEventListener('click', (e) => {
    const open = $('.menu');
    const trigger = e.target.closest('[data-menu]');
    if (open && !e.target.closest('.menu')) open.remove();
    if (trigger && (!open || open.parentElement !== trigger.parentElement)) {
      const menu = el(`<div class="menu label-sm" role="menu">
        <button role="menuitem">Download PDF</button>
        <button role="menuitem">Download CSV</button>
      </div>`);
      menu.addEventListener('click', () => menu.remove());
      trigger.parentElement.appendChild(menu);
    }
  });

  /* ---------------------------------------------------------------
     Assistant panel
  ---------------------------------------------------------------- */
  const panel = $('#panel');
  const overlay = $('#overlay');
  const thread = $('#thread');
  const fileInput = $('#fileInput');
  const composer = $('#composer');
  const composerInput = $('#composerInput');

  const SPARKLE = `<svg viewBox="0 0 16 16" aria-hidden="true"><path fill="#5F3FCC" d="M7 1.5c.5 3.4 2.1 5 5.5 5.5-3.4.5-5 2.1-5.5 5.5-.5-3.4-2.1-5-5.5-5.5 3.4-.5 5-2.1 5.5-5.5Z"/><path fill="#5F3FCC" d="M13 9.5c.2 1.3.8 1.9 2.1 2.1-1.3.2-1.9.8-2.1 2.1-.2-1.3-.8-1.9-2.1-2.1 1.3-.2 1.9-.8 2.1-2.1Z"/></svg>`;
  const GREETING = 'Hi, I want to reconcile my payments and Uber trips.';
  const SAMPLE_FILE = { name: 'June_monthly_statement.pdf', size: 2.4 * 1024 * 1024, sample: true };

  let started = false;
  let timers = [];
  let activeUpload = null; // { chip, cancelled }
  let lastFile = null;
  let pendingUploadTarget = null;

  const later = (fn, ms) => { const t = setTimeout(fn, ms); timers.push(t); return t; };
  const clearTimers = () => { timers.forEach(clearTimeout); timers = []; };
  const scrollDown = () => {
    const go = () => thread.scrollTo({ top: thread.scrollHeight, behavior: 'smooth' });
    requestAnimationFrame(() => requestAnimationFrame(go));
    setTimeout(go, 320);
  };

  function openPanel() {
    panel.classList.add('open');
    overlay.classList.add('open');
    panel.setAttribute('aria-hidden', 'false');
    if (!started) startFlow(GREETING);
    else scrollDown();
  }
  function closePanel() {
    panel.classList.remove('open');
    overlay.classList.remove('open');
    panel.setAttribute('aria-hidden', 'true');
  }
  function resetChat() {
    clearTimers();
    thread.innerHTML = '';
    started = false;
    activeUpload = null;
    lastFile = null;
  }

  $('#askTab').addEventListener('click', openPanel);
  $('#closePanel').addEventListener('click', closePanel);
  overlay.addEventListener('click', closePanel);
  $('#endChat').addEventListener('click', () => { closePanel(); resetChat(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && panel.classList.contains('open')) closePanel(); });

  /* ---------- message builders ---------- */
  function addOutgoing(text) {
    const node = el(`<div class="msg-out"><div class="bubble-out para-md">${esc(text)}</div></div>`);
    thread.appendChild(node);
    scrollDown();
    return node;
  }
  function addFetching(text, kind = 'thinking') {
    const node = el(`<div class="msg-fetch"><span class="ai-mark">${SPARKLE}</span><span class="fetch-text ${kind}">${esc(text)}</span></div>`);
    thread.appendChild(node);
    scrollDown();
    return node;
  }
  function addAI(html) {
    const node = el(`<div class="msg-ai"><div class="text">${html}</div></div>`);
    thread.appendChild(node);
    scrollDown();
    return node;
  }
  function uploadChip() {
    const chip = el(`<button class="chip label-md" type="button">
      <span class="lead"><img src="assets/upload.svg" alt=""></span>
      <span class="label">Upload statement</span>
    </button>`);
    chip.addEventListener('click', () => pickFile(chip));
    return chip;
  }
  function fileChip(name) {
    return el(`<div class="chip label-md" role="group" aria-label="${esc(name)}">
      <span class="lead"><img src="assets/document.svg" alt=""></span>
      <span class="label">${esc(name)}</span>
      <button class="trail" type="button" aria-label="Remove file"><img src="assets/x-16.svg" alt=""></button>
    </div>`);
  }
  function respond(html, { withUpload = false, delay = 1100 } = {}) {
    const f = addFetching('Thinking...');
    later(() => {
      f.remove();
      const msg = addAI(html);
      if (withUpload) msg.appendChild(uploadChip());
      scrollDown();
    }, delay);
  }

  /* ---------- flow ---------- */
  const INTRO = `
    <p>Let’s get that monthly statement sorted out so you don’t have to scan it line by line.</p>
    <p>I'll automatically pull out the Uber charges, match them to the right trips and travellers, and get your invoices ready.</p>
    <p><b>Please make sure your file meets these requirements:</b></p>
    <ul>
      <li><b>File format: </b>PDF only</li>
      <li><b>File size:</b> 10 MB maximum</li>
      <li><b>Date range:</b> Maximum 2 months history</li>
    </ul>`;

  function startFlow(text) {
    started = true;
    addOutgoing(text);
    respond(INTRO, { withUpload: true, delay: 1600 });
  }

  function pickFile(target) {
    pendingUploadTarget = target;
    fileInput.value = '';
    fileInput.click();
  }

  fileInput.addEventListener('change', () => {
    const f = fileInput.files && fileInput.files[0];
    if (f && pendingUploadTarget) beginUpload(pendingUploadTarget, f);
  });

  function findUploadTarget() {
    const chips = [...thread.querySelectorAll('button.chip')].filter((c) => c.textContent.includes('Upload statement'));
    return chips[chips.length - 1] || null;
  }
  function ensureUploadTarget() {
    let target = findUploadTarget();
    if (!target) {
      const msg = addAI('<p>Sure — upload another statement and I’ll reconcile it for you.</p>');
      target = uploadChip();
      msg.appendChild(target);
    }
    return target;
  }

  function beginUpload(target, file) {
    if (activeUpload) return;
    lastFile = file;
    const chip = fileChip(file.name);
    target.replaceWith(chip);
    scrollDown();
    const upload = { chip, cancelled: false, done: false };
    activeUpload = upload;

    const lead = $('.lead img', chip);
    chip.querySelector('.trail').addEventListener('click', () => {
      if (!upload.done) cancelUpload(upload);
      else removeFile(chip);
    });

    // Step 4 → 6: file attached, then uploading
    later(() => {
      if (upload.cancelled) return;
      lead.src = 'assets/burst.svg';
      lead.classList.add('spin');
    }, 500);

    const outcomeP = decideOutcome(file);
    later(async () => {
      if (upload.cancelled) return;
      const outcome = await outcomeP;
      if (upload.cancelled) return;
      lead.classList.remove('spin');
      lead.src = 'assets/document.svg';
      upload.done = true;
      activeUpload = null;
      if (outcome === 'success') analyse(file);
      else showError(outcome, file);
    }, 2600);
  }

  function cancelUpload(upload) {
    upload.cancelled = true;
    upload.done = true;
    activeUpload = null;
    const lead = $('.lead img', upload.chip);
    lead.classList.remove('spin');
    lead.src = 'assets/document.svg';
    addOutgoing('Cancel upload');
    respond(`
      <p>Upload cancelled. No problem at all.</p>
      <p>Whenever you’re ready, you can upload the correct document here. I will then extract the transactions and match them to your Uber for Business trips.</p>`,
      { withUpload: true, delay: 900 });
  }

  function removeFile(chip) {
    const up = uploadChip();
    chip.replaceWith(up);
  }

  function analyse(file) {
    // Step 7: analysed status
    const status = addFetching('The file has been analyzed. Give me a moment to structure it...', 'status');
    later(() => {
      status.remove();
      // Step 8: summary
      const msg = addAI(`
        <p>I've successfully parsed your statement. I scanned the line items and found out the transaction types based on the merchant types.</p>
        <p>Here is a quick summary of what I found in your file:</p>
        <ul class="spaced">
          <li><b>Uber for Business Trips:</b> 38 items | $1,240.00 total (Ready to match)</li>
          <li><b>Potential Split Charges / Tips:</b> 4 items | $65.00 total (Bundling with main trips)</li>
          <li><b>Unrecognised Uber Charges:</b> 2 items | $45.00 total (Flagging for your review)</li>
          <li><b>Non-Uber Transactions:</b> 115 items | $4,850.00 total (Ignored automatically)</li>
        </ul>`);
      const dl = el(`<button class="chip label-md" type="button">
        <span class="lead"><img src="assets/document.svg" alt=""></span>
        <span class="label">Download .CSV</span>
      </button>`);
      dl.addEventListener('click', () => downloadCsv(file));
      msg.appendChild(dl);
      scrollDown();
    }, 2400);
  }

  function showError(kind, file) {
    const ext = (file.name.split('.').pop() || '').toLowerCase();
    const copy = {
      type: `
        <p>It looks like you uploaded ${/^(jpe?g|png|gif|heic|webp)$/.test(ext) ? 'an image file' : 'a file'} (.${esc(ext || 'jpg')}).<br>I need an actual credit card statement document to do my matching magic.</p>
        <p>Could you please upload the file in the below stated format?</p>
        <p><b>PDF format:</b> Your standard digital bank or credit card statement.</p>
        <p>Once you upload the right file format, I'll get right back to auto-matching those charges for you!</p>`,
      size: `
        <p>It looks like the uploaded file exceeds the 10 MB limit. To help me process your credit card statement, please upload a smaller file. You can try:</p>
        <ul class="spaced">
          <li><b>Compressing the PDF:</b> Use a PDF compression tool to reduce the file size.</li>
          <li><b>Splitting the statement:</b> Upload a shorter date range (up to 02 months).</li>
        </ul>`,
      password: `
        <p>It looks like the PDF seems to be locked or encrypted by your bank. Because of security restrictions on password-protected files, I can't look inside to scan and match your transactions.</p>
        <p>To get around this, you can try:</p>
        <ul class="spaced">
          <li><b>Removing the password</b> from the PDF and uploading it again.</li>
          <li><b>Downloading an unencrypted version</b> directly from your bank portal and then upload.</li>
        </ul>`,
      format: `
        <p>I couldn't process your statement because the column formatting isn't matching up.<br>To automatically identify and match your Uber charges, your file needs to clearly include these key details for each transaction:</p>
        <ul class="spaced">
          <li><b>Date &amp; Time:</b> Transaction timestamp</li>
          <li><b>Amount:</b> Transaction charge value</li>
          <li><b>Merchant Details:</b> Merchant name, ID, or description (e.g., "Uber* Trip")</li>
        </ul>
        <p>Please check that your PDF statement includes these readable columns, or upload a standard CSV export straight from your bank.</p>`,
    }[kind];
    respond(copy, { withUpload: true, delay: 700 });
  }

  /* ---------- outcome detection ---------- */
  function selectedOutcome() {
    const r = document.querySelector('input[name="outcome"]:checked');
    return r ? r.value : 'auto';
  }
  async function decideOutcome(file) {
    const forced = selectedOutcome();
    if (forced !== 'auto') return forced;
    if (file.sample) return 'success';
    const isPdf = /\.pdf$/i.test(file.name) || file.type === 'application/pdf';
    if (!isPdf) return 'type';
    if (file.size > 10 * 1024 * 1024) return 'size';
    try {
      const head = await file.slice(0, Math.min(file.size, 4 * 1024 * 1024)).text();
      const tail = file.size > 4 * 1024 * 1024 ? await file.slice(-256 * 1024).text() : '';
      if (/\/Encrypt\b/.test(head) || /\/Encrypt\b/.test(tail)) return 'password';
    } catch (_) { /* ignore */ }
    return 'success';
  }

  function downloadCsv(file) {
    const rows = [
      ['Category', 'Items', 'Total (USD)', 'Status'],
      ['Uber for Business Trips', 38, '1240.00', 'Ready to match'],
      ['Potential Split Charges / Tips', 4, '65.00', 'Bundling with main trips'],
      ['Unrecognised Uber Charges', 2, '45.00', 'Flagging for your review'],
      ['Non-Uber Transactions', 115, '4850.00', 'Ignored automatically'],
    ];
    const csv = rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = (file && file.name ? file.name.replace(/\.[^.]+$/, '') : 'statement') + '_reconciled.csv';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 0);
  }

  /* ---------- composer ---------- */
  composer.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = composerInput.value.trim();
    if (!text) return;
    composerInput.value = '';
    if (!started) { startFlow(text); return; }
    addOutgoing(text);
    respond('<p>I can help you reconcile your monthly statement against your Uber for Business trips. Upload your statement and I’ll take it from there.</p>', { withUpload: true });
  });
  $('#attachBtn').addEventListener('click', () => {
    if (!started) { startFlow(GREETING); later(() => pickFile(findUploadTarget()), 1700); return; }
    pickFile(ensureUploadTarget());
  });

  /* ---------- API for the prototype controller (modal.js) ---------- */
  window.ChatExperience = {
    open: openPanel,
    close: closePanel,
    restart() { resetChat(); openPanel(); },
    sample() {
      if (!panel.classList.contains('open')) openPanel();
      const go = () => {
        const target = findUploadTarget();
        if (target) beginUpload(target, SAMPLE_FILE);
        else if (!activeUpload) beginUpload(ensureUploadTarget(), SAMPLE_FILE);
      };
      if (!findUploadTarget() && thread.querySelector('.msg-fetch')) later(go, 1700); else go();
    },
    downloadCsv,
  };
})();
