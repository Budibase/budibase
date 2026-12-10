const STORE_KEY = 'nazratkhana_personnel_v1';
const QUEUE_KEY = 'nazratkhana_sync_queue_v1';
let extraDocumentNumber = 12;

const form = document.querySelector('#registrationForm');
const list = document.querySelector('#recordsList');
const status = document.querySelector('#statusMessage');

function records() { try { return JSON.parse(localStorage.getItem(STORE_KEY) || '[]'); } catch { return []; } }
function saveRecords(items) { localStorage.setItem(STORE_KEY, JSON.stringify(items)); }
function queue() { try { return JSON.parse(localStorage.getItem(QUEUE_KEY) || '[]'); } catch { return []; } }
function saveQueue(items) { localStorage.setItem(QUEUE_KEY, JSON.stringify(items)); }

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    if (!file) return resolve(null);
    const reader = new FileReader();
    reader.onload = () => resolve({ name:file.name, type:file.type, size:file.size, data:reader.result });
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

async function formToRecord() {
  const data = new FormData(form);
  const record = { id: crypto.randomUUID ? crypto.randomUUID() : String(Date.now()), createdAt: new Date().toISOString(), documents:{} };
  for (const [key, value] of data.entries()) {
    if (!key.startsWith('extraDocumentName_') && typeof value === 'string') record[key] = value;
  }
  for (const input of form.querySelectorAll('input[type="file"]')) {
    const file = input.files[0];
    const key = input.dataset.document;
    if (file) record.documents[key] = await fileToBase64(file);
  }
  for (const input of form.querySelectorAll('.extra-document input[type="text"]')) {
    if (input.value.trim()) record.documents[input.dataset.extraName] = { name: input.value.trim(), fileKey: input.dataset.extraName };
  }
  for (const input of form.querySelectorAll('.extra-document input[type="file"]')) {
    const file = input.files[0];
    if (file) record.documents[input.dataset.extraFile] = await fileToBase64(file);
  }
  return record;
}

form.addEventListener('submit', async event => {
  event.preventEvent ? event.preventEvent() : event.preventDefault();
  if (!form.checkValidity()) { form.reportValidity(); return; }
  const record = await formToRecord();
  const items = records(); items.unshift(record); saveRecords(items);
  const pending = queue(); pending.push(record); saveQueue(pending);
  form.reset(); document.querySelectorAll('.extra-document').forEach(el => el.remove()); extraDocumentNumber = 12;
  status.textContent = 'ثبت په بریالیتوب سره خوندي شو. همغږي وخت کې به لیږل شي.';
  render();
});

function render() {
  const items = records();
  list.innerHTML = items.length ? items.map(record => `
    <article class="record">
      <div><strong>${escapeHtml(record.firstName || '')} ${escapeHtml(record.fatherName || '')}</strong><br>
      ${escapeHtml(record.personnelType || '')} • ${escapeHtml(record.position || '')} • ${escapeHtml(record.phone || '')}</div>
      <button type="button" data-delete="${record.id}">پاکول</button>
    </article>`).join('') : '<p>لا تر اوسه هیڅ ثبت نشته.</p>';
}

function escapeHtml(value) { const div = document.createElement('div'); div.textContent = value; return div.innerHTML; }

list.addEventListener('click', event => {
  const id = event.target.dataset.delete;
  if (!id) return;
  if (confirm('ایا غواړئ دا ثبت پاک کړئ؟')) {
    saveRecords(records().filter(record => record.id !== id));
    saveQueue(queue().filter(record => record.id !== id));
    render();
  }
});

document.querySelector('#resetBtn').addEventListener('click', () => setTimeout(() => document.querySelectorAll('.extra-document').forEach(el => el.remove()), 0));

document.querySelector('#addDocument').addEventListener('click', () => {
  extraDocumentNumber += 1;
  const n = extraDocumentNumber;
  const wrap = document.createElement('div');
  wrap.className = 'extra-document grid';
  wrap.innerHTML = `<label>${n}. د اسناد نوم<input type="text" data-extra-name="d${n}"></label><label>فایل<input type="file" data-extra-file="d${n}"></label>`;
  document.querySelector('#documentUploads').appendChild(wrap);
});

document.querySelector('#exportBtn').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify(records(), null, 2)], { type:'application/json' });
  const url = URL.createObjectURL(blob); const a = document.createElement('a');
  a.href = url; a.download = 'nazratkhana-personnel.json'; a.click(); URL.revokeObjectURL(url);
});

async function syncRecords() {
  const pending = queue();
  if (!pending.length) { status.textContent = 'د همغږي لپاره نوی معلومات نشته.'; return; }
  const endpoint = localStorage.getItem('nazratkhana_sync_endpoint');
  if (!endpoint) { status.textContent = 'د همغږي لینک ندی تنظیم شوی. دغه معلومات فعلاً په اصلي کمپیوټر کې خوندي دي.'; return; }
  if (!navigator.onLine) { status.textContent = 'انټرنېټ نشته؛ همغږي وروسته ترسره کېږي.'; return; }
  try {
    const response = await fetch(endpoint, { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(pending) });
    if (!response.ok) throw new Error('sync failed');
    saveQueue([]); status.textContent = 'ټول معلومات همغږي شول.';
  } catch { status.textContent = 'همغږي ناکامه شوه؛ معلومات د وروسته هڅې لپاره پاتې دي.'; }
}

document.querySelector('#syncBtn').addEventListener('click', syncRecords);
window.addEventListener('online', syncRecords);

if ('serviceWorker' in navigator) navigator.serviceWorker.register('./service-worker.js').catch(() => {});
render();
