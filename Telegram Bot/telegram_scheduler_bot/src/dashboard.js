const FONTS = '<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link href="https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700;800&display=swap" rel="stylesheet">';

const BASE_CSS = String.raw`
:root{
  --bg:#0b1020; --bg2:#111833; --card:#151d3b; --card2:#1a2447; --line:#27325f;
  --text:#e8ecff; --muted:#8e9acb; --brand:#3b82f6; --brand2:#22d3ee;
  --ok:#22c55e; --warn:#f59e0b; --err:#ef4444; --radius:16px;
}
*{box-sizing:border-box;margin:0;padding:0}
html,body{min-height:100%}
body{font-family:'Cairo',system-ui,sans-serif;background:radial-gradient(1200px 600px at 80% -10%,#1b2a66 0%,transparent 60%),var(--bg);color:var(--text);line-height:1.6}
button,input,textarea,select{font-family:inherit;font-size:15px;color:inherit}
button{cursor:pointer;border:0}
.hidden{display:none!important}
`;

export const LOGIN_HTML = String.raw`<!doctype html>
<html lang="ar" dir="rtl"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>تسجيل الدخول | لوحة التحكم</title>
${FONTS}
<style>${BASE_CSS}
.wrap{min-height:100vh;display:grid;place-items:center;padding:20px}
.box{width:100%;max-width:400px;background:linear-gradient(180deg,var(--card),var(--bg2));border:1px solid var(--line);border-radius:24px;padding:36px 30px;box-shadow:0 30px 80px rgba(0,0,0,.45)}
.logo{width:64px;height:64px;border-radius:20px;background:linear-gradient(135deg,var(--brand),var(--brand2));display:grid;place-items:center;font-size:32px;margin:0 auto 18px}
h1{text-align:center;font-size:22px;font-weight:800}
p.sub{text-align:center;color:var(--muted);margin:6px 0 26px;font-size:14px}
input{width:100%;background:var(--bg);border:1px solid var(--line);border-radius:12px;padding:13px 14px;outline:none;transition:.2s}
input:focus{border-color:var(--brand);box-shadow:0 0 0 3px rgba(59,130,246,.2)}
.btn{width:100%;margin-top:14px;padding:13px;border-radius:12px;font-weight:700;background:linear-gradient(135deg,var(--brand),#2563eb);color:#fff;transition:.2s}
.btn:hover{filter:brightness(1.1)}
.btn:disabled{opacity:.6}
.err{color:#fca5a5;font-size:13px;margin-top:12px;text-align:center;min-height:20px}
</style></head><body>
<div class="wrap"><form class="box" id="f">
<div class="logo">✈️</div>
<h1>لوحة تحكم البوت</h1>
<p class="sub">أدخل كلمة المرور للمتابعة</p>
<input type="password" id="pw" placeholder="كلمة المرور" autocomplete="current-password" autofocus required>
<button class="btn" id="go" type="submit">دخول</button>
<div class="err" id="err"></div>
</form></div>
<script>
document.getElementById('f').addEventListener('submit', async function(e){
  e.preventDefault();
  var b=document.getElementById('go'), er=document.getElementById('err');
  b.disabled=true; er.textContent='';
  try{
    var r=await fetch('/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password:document.getElementById('pw').value})});
    var d=await r.json();
    if(r.ok){ location.reload(); } else { er.textContent=d.error||'فشل الدخول'; }
  }catch(x){ er.textContent='تعذر الاتصال بالخادم'; }
  b.disabled=false;
});
</script></body></html>`;

export const DASHBOARD_HTML = String.raw`<!doctype html>
<html lang="ar" dir="rtl"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>لوحة التحكم | جدولة رسائل تيليجرام</title>
${FONTS}
<style>${BASE_CSS}
.top{position:sticky;top:0;z-index:20;backdrop-filter:blur(14px);background:rgba(11,16,32,.75);border-bottom:1px solid var(--line)}
.top-in{max-width:1180px;margin:auto;padding:14px 20px;display:flex;align-items:center;gap:14px}
.brand{display:flex;align-items:center;gap:12px;font-weight:800;font-size:18px}
.brand i{width:40px;height:40px;border-radius:12px;background:linear-gradient(135deg,var(--brand),var(--brand2));display:grid;place-items:center;font-style:normal;font-size:20px}
.sp{flex:1}
.clock{color:var(--muted);font-size:13px}
.ghost{background:transparent;border:1px solid var(--line);color:var(--muted);padding:8px 14px;border-radius:10px;font-weight:600;transition:.2s}
.ghost:hover{color:var(--text);border-color:var(--brand)}
main{max-width:1180px;margin:auto;padding:24px 20px 60px}
.stats{display:grid;grid-template-columns:repeat(4,1fr);gap:14px;margin-bottom:22px}
.stat{background:linear-gradient(180deg,var(--card),var(--bg2));border:1px solid var(--line);border-radius:var(--radius);padding:18px}
.stat small{color:var(--muted);font-size:13px}
.stat b{display:block;font-size:30px;font-weight:800;margin-top:2px}
.stat.p b{color:var(--brand2)} .stat.s b{color:var(--ok)} .stat.f b{color:var(--err)}
.stat .ch{font-size:15px;direction:ltr;text-align:right;word-break:break-all;margin-top:10px;font-weight:700}
.grid{display:grid;grid-template-columns:400px 1fr;gap:20px;align-items:start}
.card{background:linear-gradient(180deg,var(--card),var(--bg2));border:1px solid var(--line);border-radius:var(--radius);padding:20px}
.card h2{font-size:17px;font-weight:800;margin-bottom:14px;display:flex;align-items:center;gap:8px}
label{display:block;font-size:13px;color:var(--muted);margin:12px 0 5px;font-weight:600}
input,textarea,select{width:100%;background:var(--bg);border:1px solid var(--line);border-radius:12px;padding:11px 13px;outline:none;transition:.2s}
input:focus,textarea:focus,select:focus{border-color:var(--brand);box-shadow:0 0 0 3px rgba(59,130,246,.2)}
textarea{min-height:130px;resize:vertical}
input[type=datetime-local]{direction:ltr;text-align:right;color-scheme:dark}
.row{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.hint{font-size:12px;color:var(--muted);margin-top:5px}
.btn{padding:11px 16px;border-radius:12px;font-weight:700;color:#fff;background:linear-gradient(135deg,var(--brand),#2563eb);transition:.2s}
.btn:hover{filter:brightness(1.12)} .btn:disabled{opacity:.6}
.btn.full{width:100%;margin-top:16px}
.btn.sec{background:var(--card2);border:1px solid var(--line);color:var(--text)}
.btn.sm{padding:6px 11px;font-size:13px;border-radius:9px}
.btn.red{background:rgba(239,68,68,.15);color:#fca5a5;border:1px solid rgba(239,68,68,.35)}
.btn.grn{background:rgba(34,197,94,.14);color:#86efac;border:1px solid rgba(34,197,94,.35)}
.chrow{display:flex;gap:8px}
.chrow input{direction:ltr;text-align:left}
.list{display:flex;flex-direction:column;gap:12px}
.msg{background:var(--bg);border:1px solid var(--line);border-radius:14px;padding:14px 16px;transition:.2s}
.msg:hover{border-color:#3a4a8a}
.msg-h{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.msg-h strong{font-size:15px}
.badge{font-size:11px;font-weight:700;padding:3px 10px;border-radius:99px}
.b-pending{background:rgba(34,211,238,.13);color:var(--brand2)}
.b-sent{background:rgba(34,197,94,.14);color:#86efac}
.b-failed{background:rgba(239,68,68,.15);color:#fca5a5}
.b-rep{background:rgba(245,158,11,.14);color:#fcd34d}
.msg-t{color:#c4cbf0;font-size:14px;margin:8px 0;white-space:pre-wrap;max-height:78px;overflow:hidden;position:relative}
.msg-m{display:flex;gap:16px;flex-wrap:wrap;color:var(--muted);font-size:12.5px}
.msg-e{color:#fca5a5;font-size:12.5px;margin-top:6px}
.msg-a{display:flex;gap:8px;margin-top:12px;flex-wrap:wrap}
.empty{text-align:center;color:var(--muted);padding:40px 10px}
.empty big{display:block;font-size:42px;margin-bottom:8px}
.preview{margin-top:16px;background:#0e1621;border:1px solid var(--line);border-radius:14px;padding:12px}
.preview small{color:var(--muted);font-size:12px;display:block;margin-bottom:8px}
.bubble{background:#182533;border-radius:12px 12px 12px 4px;padding:10px 12px;font-size:14px;white-space:pre-wrap;word-break:break-word;min-height:24px;direction:rtl}
.bubble img{max-width:100%;border-radius:8px;margin-bottom:8px;display:block}
.toast{position:fixed;bottom:22px;left:50%;transform:translateX(-50%) translateY(30px);opacity:0;background:var(--card2);border:1px solid var(--line);padding:12px 20px;border-radius:12px;font-weight:600;z-index:50;transition:.3s;box-shadow:0 10px 40px rgba(0,0,0,.5)}
.toast.show{opacity:1;transform:translateX(-50%) translateY(0)}
.toast.ok{border-color:var(--ok)} .toast.bad{border-color:var(--err)}
@media(max-width:980px){.grid{grid-template-columns:1fr}.stats{grid-template-columns:repeat(2,1fr)}.clock{display:none}}
</style></head><body>

<header class="top"><div class="top-in">
  <div class="brand"><i>✈️</i><span>جدولة رسائل تيليجرام</span></div>
  <div class="sp"></div>
  <div class="clock" id="clock"></div>
  <button class="ghost" id="logout">خروج</button>
</div></header>

<main>
  <section class="stats">
    <div class="stat p"><small>رسائل مجدولة</small><b id="s-p">0</b></div>
    <div class="stat s"><small>تم إرسالها</small><b id="s-s">0</b></div>
    <div class="stat f"><small>فشلت</small><b id="s-f">0</b></div>
    <div class="stat"><small>القناة الحالية</small><div class="ch" id="s-c">غير محددة</div></div>
  </section>

  <div class="grid">
    <aside>
      <div class="card" style="margin-bottom:20px">
        <h2>⚙️ إعدادات القناة</h2>
        <label style="margin-top:0">معرّف القناة</label>
        <div class="chrow">
          <input id="channel" placeholder="@my_channel أو -100123456789">
          <button class="btn sec sm" id="saveCh">حفظ</button>
        </div>
        <div class="hint">يجب أن يكون البوت مشرفاً (Admin) في القناة مع صلاحية نشر الرسائل.</div>
        <button class="btn sec full" id="testBtn" style="margin-top:12px">🔌 اختبار الاتصال</button>
      </div>

      <div class="card">
        <h2 id="formTitle">➕ رسالة جديدة</h2>
        <form id="form">
          <label style="margin-top:0">عنوان داخلي (اختياري)</label>
          <input id="title" maxlength="100" placeholder="مثال: رسالة الصباح">
          <label>نص الرسالة</label>
          <textarea id="text" maxlength="4096" required placeholder="اكتب الرسالة هنا..."></textarea>
          <div class="hint">يدعم: &lt;b&gt;عريض&lt;/b&gt; &lt;i&gt;مائل&lt;/i&gt; &lt;a href="..."&gt;رابط&lt;/a&gt;</div>
          <label>رابط صورة (اختياري)</label>
          <input id="image" type="url" dir="ltr" placeholder="https://example.com/photo.jpg">
          <div class="row">
            <div><label>التاريخ والساعة</label><input id="when" type="datetime-local" required></div>
            <div><label>التكرار</label>
              <select id="repeat">
                <option value="none">مرة واحدة</option>
                <option value="daily">يومياً</option>
                <option value="weekly">أسبوعياً</option>
                <option value="monthly">شهرياً</option>
                <option value="yearly">سنوياً</option>
              </select>
            </div>
          </div>
          <div class="hint">الوقت بتوقيت الرياض (UTC+3). الشهري: إن لم يوجد اليوم في الشهر (مثل 31) يُرسل في آخر يوم منه. السنوي 29 فبراير: يُرسل 28 فبراير في السنوات غير الكبيسة.</div>
          <label style="display:flex;align-items:center;gap:8px;cursor:pointer"><input id="enabled" type="checkbox" checked style="width:auto"> مفعّلة (إلغاء التفعيل يوقف الإرسال دون حذف الرسالة)</label>
          <button class="btn full" id="saveBtn" type="submit">📅 جدولة الرسالة</button>
          <button class="btn sec full hidden" id="cancelEdit" type="button" style="margin-top:8px">إلغاء التعديل</button>
        </form>
        <div class="preview"><small>معاينة</small><div class="bubble" id="pv"></div></div>
      </div>
    </aside>

    <section class="card">
      <h2>🗓️ الرسائل</h2>
      <div class="list" id="list"></div>
    </section>
  </div>
</main>
<div class="toast" id="toast"></div>

<script>
var state = { messages: [], editing: null };
var $ = function(id){ return document.getElementById(id); };

function esc(s){
  return String(s == null ? '' : s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}
function toast(msg, ok){
  var t = $('toast'); t.textContent = msg;
  t.className = 'toast show ' + (ok ? 'ok' : 'bad');
  clearTimeout(toast._t); toast._t = setTimeout(function(){ t.className = 'toast'; }, 3200);
}
async function call(method, url, body){
  var r = await fetch(url, { method: method, headers: {'Content-Type':'application/json'}, body: body ? JSON.stringify(body) : undefined });
  if (r.status === 401) { location.reload(); throw new Error('انتهت الجلسة'); }
  var d = await r.json();
  if (!r.ok) throw new Error(d.error || 'حدث خطأ');
  return d;
}
function fmt(ms){
  if (!ms) return '—';
  return new Date(ms).toLocaleString('ar', { dateStyle:'medium', timeStyle:'short', timeZone:'Asia/Riyadh' });
}
// datetime-local value in Riyadh time (UTC+3, no DST)
function toInput(ms){
  return new Date(ms + 3 * 3600000).toISOString().slice(0,16);
}
function fromInput(v){
  if (!v) return NaN;
  return new Date(v + (v.length === 16 ? ':00' : '') + '+03:00').getTime();
}
function defaultWhen(){ return toInput(Date.now() + 3600000); }

var REP = { none:'', daily:'🔁 يومياً', weekly:'🔁 أسبوعياً', monthly:'🔁 شهرياً', yearly:'🔁 سنوياً' };
var ST = { pending:['قيد الانتظار','b-pending'], sent:['تم الإرسال','b-sent'], failed:['فشل','b-failed'] };

function render(){
  var m = state.messages;
  $('s-p').textContent = m.filter(function(x){return x.status==='pending';}).length;
  $('s-s').textContent = m.reduce(function(a,x){return a + (x.sent_count||0);}, 0);
  $('s-f').textContent = m.filter(function(x){return x.status==='failed';}).length;

  var box = $('list');
  if (!m.length){
    box.innerHTML = '<div class="empty"><big>📭</big>لا توجد رسائل بعد. أضف أول رسالة مجدولة من النموذج.</div>';
    return;
  }
  box.innerHTML = m.map(function(x){
    var st = ST[x.status] || ST.pending;
    var h = '<div class="msg"><div class="msg-h"><strong>' + esc(x.title || 'رسالة #' + x.id) + '</strong>';
    h += '<span class="badge ' + st[1] + '">' + st[0] + '</span>';
    if (x.repeat !== 'none') h += '<span class="badge b-rep">' + (REP[x.repeat] || x.repeat) + '</span>';
    if (x.enabled === 0) h += '<span class="badge b-failed">⏸️ معطّلة</span>';
    if (x.image_url) h += '<span class="badge b-pending">🖼️ صورة</span>';
    h += '</div><div class="msg-t">' + esc(x.text) + '</div>';
    var upcoming = x.status === 'pending' && x.enabled !== 0;
    h += '<div class="msg-m"><span>⏰ ' + (x.repeat !== 'none' && upcoming ? 'الموعد التالي: ' : '') + fmt(x.send_at) + '</span><span>✅ أُرسلت ' + x.sent_count + ' مرة</span>';
    if (x.last_sent_at) h += '<span>آخر إرسال: ' + fmt(x.last_sent_at) + '</span>';
    h += '</div>';
    if (x.last_error) h += '<div class="msg-e">⚠️ ' + esc(x.last_error) + '</div>';
    h += '<div class="msg-a">';
    h += '<button class="btn grn sm" data-act="send" data-id="' + x.id + '">إرسال الآن</button>';
    h += '<button class="btn sec sm" data-act="edit" data-id="' + x.id + '">تعديل</button>';
    h += '<button class="btn red sm" data-act="del" data-id="' + x.id + '">حذف</button>';
    h += '</div></div>';
    return h;
  }).join('');
}

async function load(){
  try{
    var d = await call('GET', '/api/messages');
    state.messages = d.messages;
    $('s-c').textContent = d.channel || 'غير محددة';
    if (document.activeElement !== $('channel')) $('channel').value = d.channel || '';
    render();
  }catch(e){ toast(e.message, false); }
}

function resetForm(){
  state.editing = null;
  $('form').reset();
  $('when').value = defaultWhen();
  $('formTitle').textContent = '➕ رسالة جديدة';
  $('saveBtn').textContent = '📅 جدولة الرسالة';
  $('cancelEdit').classList.add('hidden');
  updatePreview();
}

function updatePreview(){
  var t = $('text').value || 'ستظهر معاينة الرسالة هنا...';
  var img = $('image').value.trim();
  var h = '';
  if (img) h += '<img src="' + esc(img) + '" alt="" onerror="this.style.display=\'none\'">';
  var safe = esc(t)
    .replace(/&lt;b&gt;/g,'<b>').replace(/&lt;\/b&gt;/g,'</b>')
    .replace(/&lt;i&gt;/g,'<i>').replace(/&lt;\/i&gt;/g,'</i>');
  $('pv').innerHTML = h + safe;
}

$('form').addEventListener('submit', async function(e){
  e.preventDefault();
  var when = fromInput($('when').value);
  if (!when) return toast('اختر تاريخاً وساعة صحيحين', false);
  var body = { title: $('title').value, text: $('text').value, image_url: $('image').value, send_at: when, repeat: $('repeat').value, enabled: $('enabled').checked };
  var btn = $('saveBtn'); btn.disabled = true;
  try{
    if (state.editing) await call('PUT', '/api/messages/' + state.editing, body);
    else await call('POST', '/api/messages', body);
    toast(state.editing ? 'تم حفظ التعديل' : 'تمت الجدولة بنجاح', true);
    resetForm(); await load();
  }catch(err){ toast(err.message, false); }
  btn.disabled = false;
});

$('list').addEventListener('click', async function(e){
  var b = e.target.closest('button[data-act]'); if (!b) return;
  var id = Number(b.dataset.id), act = b.dataset.act;
  var msg = state.messages.find(function(x){ return x.id === id; });
  try{
    if (act === 'del'){
      if (!confirm('حذف هذه الرسالة نهائياً؟')) return;
      await call('DELETE', '/api/messages/' + id); toast('تم الحذف', true); await load();
    } else if (act === 'send'){
      if (!confirm('إرسال هذه الرسالة إلى القناة الآن؟')) return;
      b.disabled = true; await call('POST', '/api/messages/' + id + '/send'); toast('تم الإرسال إلى القناة', true); await load();
    } else if (act === 'edit' && msg){
      state.editing = id;
      $('title').value = msg.title || ''; $('text').value = msg.text; $('image').value = msg.image_url || '';
      // monthly/yearly: edit from the original anchor so a day like 31 is not lost
      var calendar = (msg.repeat === 'monthly' || msg.repeat === 'yearly') && msg.anchor_at;
      $('when').value = toInput(calendar ? msg.anchor_at : msg.send_at); $('repeat').value = msg.repeat;
      $('enabled').checked = msg.enabled !== 0;
      $('formTitle').textContent = '✏️ تعديل الرسالة';
      $('saveBtn').textContent = '💾 حفظ التعديل';
      $('cancelEdit').classList.remove('hidden');
      updatePreview(); window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }catch(err){ toast(err.message, false); b.disabled = false; }
});

$('saveCh').addEventListener('click', async function(){
  try{ await call('PUT', '/api/settings', { channel_id: $('channel').value }); toast('تم حفظ القناة', true); load(); }
  catch(e){ toast(e.message, false); }
});
$('testBtn').addEventListener('click', async function(){
  var b = $('testBtn'); b.disabled = true;
  try{ await call('POST', '/api/test'); toast('نجح الاتصال! تحقق من القناة', true); }
  catch(e){ toast(e.message, false); }
  b.disabled = false;
});
$('cancelEdit').addEventListener('click', resetForm);
$('logout').addEventListener('click', async function(){ await fetch('/api/logout'); location.reload(); });
$('text').addEventListener('input', updatePreview);
$('image').addEventListener('input', updatePreview);

function tick(){ $('clock').textContent = new Date().toLocaleString('ar', { dateStyle:'full', timeStyle:'short', timeZone:'Asia/Riyadh' }) + ' (الرياض)'; }
tick(); setInterval(tick, 30000);

resetForm(); load(); setInterval(load, 30000);
</script>
</body></html>`;
