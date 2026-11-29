"use strict";
/* 공부 잠금 (앱 전용, 로그인한 사람만, 선택 기능)
   - 공부 시간엔 전화·메시지만 쓸 수 있고 다른 앱은 교시표 잠금 화면으로 돌아옴 (접근성 서비스)
   - 끄거나 이번 교시를 풀려면 다른 기기에서 받은 해제 코드(28자)가 필요 */
(function(){
const C = window.Capacitor;
const SL = C && C.isNativePlatform && C.isNativePlatform() && C.Plugins && C.Plugins.StudyLock;
const TT = window.TT, sb = window.ttSb;
const $ = id => document.getElementById(id);
const PC_URL = "https://whale7777.github.io/study-timetable/unlock.html";

let device = localStorage.getItem("tt.device");
if(!device){
  device = "and-" + Array.from(crypto.getRandomValues(new Uint8Array(12)), b => b.toString(16).padStart(2,"0")).join("");
  localStorage.setItem("tt.device", device);
}
let st = {serviceOn:false, enabled:false, lockedUntil:0, label:""};
const lockBreak = () => localStorage.getItem("tt.lockBreak") === "1";
window.ttLockIsOn = () => st.enabled;

/* ---------- 화면 ---------- */
$("stClearOnce").previousElementSibling.insertAdjacentHTML("beforebegin", `
  <h3>📵 공부 잠금</h3>
  <div id="lkBox" class="lk-box"></div>
  <div id="mdBox" class="lk-box" hidden>
    <h3>🌙 갤럭시 모드</h3>
    <div class="muted">잠금이 걸리면 '모드 및 루틴'에서 고른 모드를 대신 눌러서 켜줘. 공부 시간 동안 계속 켜둬.</div>
    <label class="row-in" style="margin-top:6px">모드 이름 <input id="mdName" placeholder="예: 공부" maxlength="30"></label>
    <div class="muted">모드 및 루틴 → 모드 탭에 보이는 이름 그대로 써줘 (띄어쓰기까지)</div>
    <label class="opt"><input type="checkbox" id="mdKeep"> 공부 잠금 동안 이 모드 켜두기</label>
    <label class="opt"><input type="checkbox" id="mdOff"> 잠금 끝나면 모드 끄기</label>
    <label class="opt"><input type="checkbox" id="mdShade"> 잠금 중 알림창·빠른 설정 막기 (거기서 모드를 못 끄게)</label>
    <div style="display:flex;gap:6px">
      <button type="button" class="ghost" id="mdTestOn" style="flex:1">지금 켜보기</button>
      <button type="button" class="ghost" id="mdTestOff" style="flex:1">지금 꺼보기</button>
    </div>
    <details><summary class="muted">동작 기록</summary><pre id="mdLog" class="md-log"></pre></details>
  </div>`);
document.body.insertAdjacentHTML("beforeend", `
<dialog id="dlgLock" class="lock-dlg">
  <div class="lock">
    <div class="lock-ic">📵</div>
    <div class="lock-sub">공부 시간이야</div>
    <div class="lock-subj" id="lkSubj"></div>
    <div class="lock-time" id="lkTime"></div>
    <div class="lock-btns">
      <button type="button" id="lkCall">📞 전화</button>
      <button type="button" id="lkSms">💬 메시지</button>
    </div>
    <details class="lock-code">
      <summary>해제 코드 입력</summary>
      <div class="muted lock-help">다른 기기에서 PyNest 계정으로 로그인하고 <b>해제 코드 받기</b>를 누르면 코드가 나와. 이 교시만 풀려.<br>PC: ${PC_URL.replace("https://","")}</div>
      <input id="lkCode" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="28자 코드">
      <button type="button" id="lkGo" class="primary">풀기</button>
      <div id="lkErr" class="lock-err"></div>
    </details>
  </div>
</dialog>
<dialog id="dlgCode">
  <form method="dialog" class="dlg">
    <h2 id="cdTitle"></h2>
    <div class="muted" id="cdInfo"></div>
    <div id="cdBody"></div>
    <div class="lock-err" id="cdErr"></div>
    <div class="dlg-btns" id="cdBtns"></div>
  </form>
</dialog>`);

/* ---------- 네이티브 상태 ---------- */
async function refresh(){
  if(!SL) return;
  try{ st = await SL.status(); }catch{ return; }
  drawBox();
  if(st.lockedUntil > 0) showLock(); else hideLock();
}
window.ttLockKick = refresh;

// 잠글 시간 목록을 서비스에 넘김 (앞으로 8일)
let pushT = null;
function pushWindows(){
  if(!SL) return;
  clearTimeout(pushT);
  pushT = setTimeout(async () => {
    const now = Date.now(), ws = [];
    TT.phases(now - 3600000, now + 8*86400000).forEach(p => {
      if(p.t !== "study" && !lockBreak()) return;
      const last = ws[ws.length-1];
      if(last && p.ms <= last.e + 1000) { last.e = Math.max(last.e, p.end); if(p.t === "study" && last.t.indexOf(p.s) < 0) last.t += "·" + p.s; }
      else ws.push({s:p.ms, e:p.end, t:p.s});
    });
    try{ await SL.setWindows({windows: JSON.stringify(ws)}); }catch{}
    refresh();
  }, 300);
}
window.ttScheduleChanged = pushWindows;

/* ---------- 설정 창의 잠금 칸 ---------- */
function drawBox(){
  const box = $("lkBox"); if(!box) return;
  const user = window.ttUser();
  if(!SL){ box.innerHTML = `<div class="muted">안드로이드 앱에서만 돼</div>`; $("mdBox").hidden = true; return; }
  $("mdBox").hidden = !user;
  if(!user){ box.innerHTML = `<div class="muted">PyNest 계정으로 로그인한 사람만 쓸 수 있어 (☁️ 버튼)</div>`; return; }
  drawMode();
  if(st.enabled){
    box.innerHTML = `
      <div class="lk-on">켜짐 · 공부 시간엔 전화·메시지만 돼</div>
      ${st.serviceOn ? "" : `<div class="lock-err">접근성 권한이 꺼져 있어서 지금은 안 잠겨. 다시 켜줘.
        <button type="button" class="ghost" id="lkFix">접근성 설정 열기</button></div>`}
      <label class="opt"><input type="checkbox" id="lkBrk" ${lockBreak()?"checked":""}> 휴식 시간에도 잠그기</label>
      <button type="button" class="ghost danger" id="lkOff">잠금 끄기 (해제 코드 필요)</button>`;
    $("lkOff").onclick = () => askCode(true);
    $("lkBrk").onchange = e => {
      if(!e.target.checked){ e.target.checked = true; TT.toast("휴식 잠금을 빼려면 잠금을 껐다 다시 켜줘"); return; }
      localStorage.setItem("tt.lockBreak", "1"); pushWindows();
    };
    if($("lkFix")) $("lkFix").onclick = () => SL.openAccessibility();
  }else{
    box.innerHTML = `
      <div class="muted">공부 시간 동안 전화·메시지 말고는 아무것도 못 열게 막아. 끄려면 다른 기기에서 받은 해제 코드가 있어야 해.</div>
      <label class="opt"><input type="checkbox" id="lkBrk" ${lockBreak()?"checked":""}> 휴식 시간에도 잠그기</label>
      <button type="button" class="ghost" id="lkOn">📵 공부 잠금 켜기</button>
      <button type="button" class="ghost" id="lkIssue">🔑 다른 폰 잠금 해제 코드 받기</button>`;
    $("lkBrk").onchange = e => localStorage.setItem("tt.lockBreak", e.target.checked ? "1" : "0");
    $("lkOn").onclick = turnOn;
    $("lkIssue").onclick = issueCode;
  }
}
$("btnSet").addEventListener("click", () => { drawBox(); refresh(); });
window.ttOnLogin.push(() => refresh());

/* ---------- 갤럭시 모드 ---------- */
async function drawMode(){
  let m; try{ m = await SL.getMode(); }catch{ return; }
  if(document.activeElement !== $("mdName")) $("mdName").value = m.name;
  $("mdKeep").checked = m.keep; $("mdOff").checked = m.offAfter; $("mdShade").checked = m.blockShade;
  $("mdLog").textContent = m.log || "아직 기록 없음";
  if(!m.hasRoutines && !$("mdHint")) $("mdLog").insertAdjacentHTML("beforebegin", `<div id="mdHint" class="muted">모드 및 루틴 앱 아이콘이 없어서 설정 앱을 거쳐서 들어갈게 (조금 느려)</div>`);
}
async function saveMode(){
  const name = $("mdName").value.trim();
  if($("mdKeep").checked && !name){ $("mdKeep").checked = false; TT.toast("모드 이름부터 써줘"); }
  await SL.setMode({name, keep:$("mdKeep").checked, offAfter:$("mdOff").checked, blockShade:$("mdShade").checked});
}
["mdName","mdKeep","mdOff","mdShade"].forEach(id => $(id).addEventListener("change", saveMode));
async function testMode(on){
  await saveMode();
  if(!$("mdName").value.trim()){ TT.toast("모드 이름부터 써줘"); return; }
  st = await SL.status();
  if(!st.serviceOn){ guide(); return; }
  try{ await SL.testMode({on}); TT.toast(on ? "모드 켜는 중… 잠깐 화면이 넘어갔다 돌아와" : "모드 끄는 중…"); }
  catch(e){ TT.toast(e.message || "실패"); }
}
$("mdTestOn").onclick = () => testMode(true);
$("mdTestOff").onclick = () => testMode(false);
document.addEventListener("visibilitychange", () => { if(!document.hidden && $("dlgSet").open) drawMode(); });

/* ---------- 켜기 ---------- */
let waitingService = false;
async function turnOn(){
  st = await SL.status();
  if(!st.serviceOn){ guide(); return; }
  if(!confirm("공부 잠금을 켤까?\n\n· 공부 교시 동안 전화·메시지만 쓸 수 있어\n· 끄거나 풀려면 다른 기기에서 받은 해제 코드가 필요해\n· 잠금 중에는 설정 앱도 막혀")) return;
  const {error} = await sb.rpc("tt_lock_register", {p_device: device});
  if(error){ TT.toast("서버 연결 실패: " + error.message); return; }
  await SL.setEnabled({enabled: true});
  pushWindows();
  $("dlgSet").close();
  TT.toast("공부 잠금 켰어. 다음 공부 교시부터 잠겨");
}
function guide(){
  cdShow("접근성 권한이 필요해", "다른 앱을 막고 갤럭시 모드를 대신 켜려면 이 권한이 있어야 해. 지금 열린 앱 이름이랑 모드 화면 버튼만 보고, 저장하거나 보내는 건 없어.",
    `<ol class="lk-steps">
      <li><b>접근성 설정 열기</b> → <b>설치된 앱</b> → <b>공부 잠금</b> → 켜기</li>
      <li>"제한된 설정"이라고 막히면: <b>앱 정보 열기</b> → 오른쪽 위 ⋮ → <b>제한된 설정 허용</b> 후 1번 다시</li>
      <li>다 하고 돌아오면 자동으로 이어서 켜줄게</li>
    </ol>`,
    [["앱 정보 열기", () => SL.openAppInfo(), "ghost"], ["접근성 설정 열기", () => { waitingService = true; SL.openAccessibility(); }, "primary"]]);
}
document.addEventListener("visibilitychange", async () => {
  if(document.hidden) return;
  pushWindows();
  if(waitingService){
    st = await SL.status();
    if(st.serviceOn){ waitingService = false; if($("dlgCode").open) $("dlgCode").close(); turnOn(); }
  }
});

/* ---------- 해제 코드 받기 (다른 폰용) ---------- */
async function issueCode(){
  const {data, error} = await sb.rpc("tt_unlock_issue", {p_device: device});
  if(error){
    TT.toast(/same_device/.test(error.message) ? "잠긴 폰에서는 코드를 받을 수 없어. 다른 기기에서 받아" : "코드 받기 실패: " + error.message);
    return;
  }
  const until = Date.now() + 10*60000;
  cdShow("해제 코드", "잠긴 폰에 그대로 입력해 (대소문자·기호 구분). 10분 동안만 돼.",
    `<div class="code-big">${esc(data.replace(/(.{4})(?!$)/g, "$1 "))}</div><div class="muted" id="cdLeft"></div>`,
    [["복사", () => { navigator.clipboard && navigator.clipboard.writeText(data); TT.toast("복사했어"); }, "ghost"]]);
  const t = setInterval(() => {
    const left = until - Date.now();
    if(!$("dlgCode").open || left <= 0){ clearInterval(t); if($("cdLeft")) $("cdLeft").textContent = "만료됐어"; return; }
    $("cdLeft").textContent = `${Math.floor(left/60000)}분 ${String(Math.floor(left/1000)%60).padStart(2,"0")}초 남음`;
  }, 500);
}

/* ---------- 코드 입력 (끄기) ---------- */
function askCode(off){
  cdShow(off ? "공부 잠금 끄기" : "잠금 풀기", "다른 기기에서 받은 28자 해제 코드를 입력해",
    `<input id="cdIn" class="code-in" autocomplete="off" autocapitalize="none" spellcheck="false">`,
    [["확인", async () => {
      const r = await verify($("cdIn").value, off);
      if(r === "ok"){ await SL.setEnabled({enabled:false}); $("dlgCode").close(); $("dlgSet").close(); TT.toast("공부 잠금 껐어"); refresh(); }
      else $("cdErr").textContent = errMsg(r);
    }, "primary"]], true);
}
async function verify(code, off){
  const c = (code || "").replace(/[\s\-]/g, "");
  if(c.length !== 28) return "len";
  const {data, error} = await sb.rpc("tt_unlock_verify", {p_code: c, p_off: !!off});
  if(error) return "net";
  return data;
}
const errMsg = r => ({len:"코드는 28자야 (띄어쓰기는 빼도 돼)", wrong:"코드가 틀렸어", expired:"코드가 만료됐어. 다시 받아",
  none:"받은 코드가 없어. 다른 기기에서 먼저 받아", too_many:"5번 틀려서 이 코드는 막혔어. 새로 받아", net:"인터넷 연결을 확인해줘"}[r] || "실패: " + r);

/* ---------- 공용 작은 창 ---------- */
function cdShow(title, info, body, btns, keepOpen){
  $("cdTitle").textContent = title; $("cdInfo").textContent = info; $("cdBody").innerHTML = body; $("cdErr").textContent = "";
  $("cdBtns").innerHTML = `<span class="sp"></span><button value="close" class="ghost">닫기</button>`;
  btns.forEach(([label, fn, cls]) => {
    const b = document.createElement("button"); b.type = "button"; b.className = cls; b.textContent = label;
    b.onclick = fn; $("cdBtns").appendChild(b);
  });
  if(!$("dlgCode").open) $("dlgCode").showModal();
}
const esc = s => String(s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));

/* ---------- 잠금 화면 ---------- */
let lockTimer = null;
function showLock(){
  const d = $("dlgLock");
  document.querySelectorAll("dialog[open]").forEach(x => { if(x !== d) x.close(); });
  if(!d.open){ d.showModal(); $("lkErr").textContent = ""; }
  $("lkSubj").textContent = st.label || "";
  const left = Math.max(0, st.lockedUntil - Date.now());
  const h = Math.floor(left/3600000), m = Math.floor(left/60000)%60, s = Math.floor(left/1000)%60;
  $("lkTime").textContent = `${h ? h + ":" : ""}${String(m).padStart(2,"0")}:${String(s).padStart(2,"0")} 남음`;
}
function hideLock(){ if($("dlgLock").open) $("dlgLock").close(); }
$("dlgLock").addEventListener("cancel", e => e.preventDefault());       // 뒤로가기로 못 닫게
$("lkCall").onclick = () => SL.openDialer();
$("lkSms").onclick = () => SL.openMessages();
$("lkGo").onclick = async () => {
  $("lkErr").textContent = "확인 중…";
  const r = await verify($("lkCode").value, false);
  if(r === "ok"){
    await SL.setUnlockedUntil({until: st.lockedUntil});
    $("lkCode").value = ""; $("lkErr").textContent = "";
    TT.toast("이번 교시 잠금을 풀었어"); refresh();
  }else $("lkErr").textContent = errMsg(r);
};

if(SL){
  pushWindows();
  lockTimer = setInterval(() => { if(!document.hidden) refresh(); }, 1000);
}
})();
