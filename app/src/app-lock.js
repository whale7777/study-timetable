"use strict";
/* 공부 잠금 (앱 전용, 로그인한 사람만, 선택 기능)
   - 공부 시간에 허용하지 않은 앱을 켜면 그 위에 차단 화면이 덮이고 소리가 멈춤 (접근성 서비스)
   - 홈 화면·전화·메시지·내가 고른 앱은 쓸 수 있음
   - 하루 '잠깐 해제' 시간 안에서만 잠깐 풀 수 있음
   - 끄기 / 이번 교시 통째로 풀기 / 규칙 느슨하게 바꾸기는 다른 기기에서 받은 해제 코드(28자)가 필요 */
(function(){
const C = window.Capacitor;
const SL = C && C.isNativePlatform && C.isNativePlatform() && C.Plugins && C.Plugins.StudyLock;
const TT = window.TT, sb = window.ttSb;
const $ = id => document.getElementById(id);
const PC_URL = "https://whale7777.github.io/study-timetable/unlock/";
const PARENT_URL = "https://whale7777.github.io/study-timetable/parent/";
const STEPS = [-10, -5, -1, 1, 5, 10];
// −10 −5 −1 [값] +1 +5 +10 한 줄
const stepper = (id, val, unit) => `<div class="stepper" id="${id}">${STEPS.slice(0,3).map(d => `<button type="button" data-step="${d}">−${-d}</button>`).join("")}
  <b class="mono" data-val>${val}${unit}</b>${STEPS.slice(3).map(d => `<button type="button" data-step="${d}">+${d}</button>`).join("")}</div>`;

let device = localStorage.getItem("tt.device");
if(!device){
  device = "and-" + Array.from(crypto.getRandomValues(new Uint8Array(12)), b => b.toString(16).padStart(2,"0")).join("");
  localStorage.setItem("tt.device", device);
}
let st = {serviceOn:false, enabled:false, lockedUntil:0, windowEnd:0, quickUntil:0, label:"", allowanceMin:0, remainingMs:0, allowApps:[]};
let appCache = null;            // 설치된 앱 목록 [{pkg,label,icon}]
const lockBreak = () => localStorage.getItem("tt.lockBreak") === "1";
window.ttLockIsOn = () => st.enabled;
const mmss = ms => { ms = Math.max(0, ms); const m = Math.floor(ms/60000), s = Math.floor(ms/1000)%60; return `${m}:${String(s).padStart(2,"0")}`; };
const esc = s => String(s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));

/* ---------- 화면 붙이기 ---------- */
document.querySelector('#setMain [data-go="data"]').insertAdjacentHTML("beforebegin",
  `<button type="button" class="li" data-go="lock"><span>공부 잠금</span><em id="vLock"></em></button>`);
document.querySelector("#dlgSet .dlg").insertAdjacentHTML("beforeend", `
  <section class="pane" data-pane="lock" hidden>
    <div class="sh-head"><button type="button" class="back" data-back>설정</button><h2>공부 잠금</h2></div>
    <div id="lkBox"></div>
  </section>`);
window.ttOnPane = name => { if(name === "lock"){ allowPick = null; drawBox(); } if(name === "main") drawVal(); };
function drawVal(){ if($("vLock")) $("vLock").textContent = !SL ? "" : st.enabled ? (st.owner ? "켜짐 · 회색" : "켜짐") : "꺼짐"; }
document.querySelector("main").insertAdjacentHTML("afterbegin", `
  <div id="lockBar" class="lock-bar" hidden>
    <div><b id="lbTitle"></b><span id="lbTime" class="mono"></span><small id="lbSub"></small></div>
    <button type="button" id="lbOpen">풀기</button>
  </div>
  <div id="quickBar" class="quick-bar" hidden>
    <span>잠깐 해제 중 · <b id="qbLeft" class="mono"></b> 남음</span>
    <button type="button" id="qbRelock">다시 잠그기</button>
  </div>`);
document.body.insertAdjacentHTML("beforeend", `
<dialog id="dlgLock" class="sheet">
  <div class="dlg">
    <div class="sh-head"><h2 id="lkSubj">공부 시간</h2><button type="button" class="txt" id="lkClose">닫기</button></div>
    <div class="lock-time mono" id="lkTime"></div>
    <p class="muted">교시표는 잠금 중에도 쓸 수 있어. 다른 앱은 허용한 것만 열려.</p>
    <div class="lock-quick" id="lkQuick"></div>
    <details class="lock-code" id="lkCodeBox">
      <summary>해제 코드로 이번 교시 풀기</summary>
      <div class="muted lock-help">해제 코드는 다른 기기의 인터넷 브라우저에서만 받을 수 있어 (앱에선 안 돼).<br>${PC_URL.replace("https://","")}</div>
      <input id="lkCode" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="28자 코드">
      <button type="button" id="lkGo" class="primary">풀기</button>
      <div id="lkErr" class="lock-err"></div>
    </details>
  </div>
</dialog>
<dialog id="dlgCode" class="sheet">
  <form method="dialog" class="dlg">
    <h2 id="cdTitle"></h2>
    <div class="muted" id="cdInfo"></div>
    <div id="cdBody"></div>
    <div class="lock-err" id="cdErr"></div>
    <div class="dlg-btns" id="cdBtns"></div>
  </form>
</dialog>
<dialog id="dlgApps" class="sheet tall">
  <form method="dialog" class="dlg">
    <h2>잠금 중 쓸 수 있는 앱</h2>
    <div class="muted">홈 화면·전화·메시지는 원래 돼. 여기서 고른 앱도 공부 시간에 그냥 열려.</div>
    <input id="apSearch" class="ap-search" placeholder="앱 이름 검색">
    <div id="apList" class="ap-list"><div class="muted">불러오는 중…</div></div>
    <div class="lock-err" id="apErr"></div>
    <div class="dlg-btns"><span class="muted" id="apCount"></span><span class="sp"></span>
      <button value="cancel" class="txt">취소</button><button type="button" class="primary" id="apSave">저장</button></div>
  </form>
</dialog>`);

/* ---------- 잠금 설정 동기화 (잠금 켜짐 여부·기기 소유자는 폰마다 따로) ---------- */
let stLoaded = false;
const changed = () => { if(window.ttOnSave) window.ttOnSave(); };   // 이 폰에서 바꾼 것 → 계정에 올림
window.ttLockData = () => !stLoaded ? undefined : {
  allowApps: st.allowApps || [], allowanceMin: st.allowanceMin, quickPick, lockBreak: lockBreak(),
  usage: {day: st.usedDay, ms: st.usedMs}
};
const getPending = () => { try{ return JSON.parse(localStorage.getItem("tt.lockPending") || "null"); }catch{ return null; } };
const setPending = p => { if(p && Object.keys(p).length) localStorage.setItem("tt.lockPending", JSON.stringify(p)); else localStorage.removeItem("tt.lockPending"); };
// 다른 기기에서 온 잠금 설정. 이 폰 잠금이 켜져 있으면 조이는 변경만 바로, 느슨하게 하는 변경은 해제 코드 받고 적용
window.ttApplyLock = async L => {
  if(!SL || !L) return;
  let cur; try{ cur = await SL.status(); }catch{ return; }
  const pend = {};
  const remote = [...new Set(L.allowApps || [])], local = new Set(cur.allowApps || []);
  const added = remote.filter(p => !local.has(p));
  const same = remote.length === local.size && !added.length;
  if(!same){
    if(!cur.enabled || !added.length) await SL.setAllowApps({apps: JSON.stringify(remote)});
    else{
      const keep = remote.filter(p => local.has(p));
      if(keep.length !== local.size) await SL.setAllowApps({apps: JSON.stringify(keep)});
      pend.allowApps = remote;
    }
  }
  if(typeof L.allowanceMin === "number" && L.allowanceMin !== cur.allowanceMin){
    if(!cur.enabled || L.allowanceMin < cur.allowanceMin) await SL.setAllowance({minutes: L.allowanceMin});
    else pend.allowanceMin = L.allowanceMin;
  }
  if(typeof L.lockBreak === "boolean" && L.lockBreak !== lockBreak()){
    if(!cur.enabled || L.lockBreak) localStorage.setItem("tt.lockBreak", L.lockBreak ? "1" : "0");
    else pend.lockBreak = false;
  }
  if(L.quickPick > 0){ quickPick = L.quickPick; localStorage.setItem("tt.quickPick", quickPick); SL.quickPick({minutes: quickPick}).catch(()=>{}); }
  if(L.usage && L.usage.ms) await SL.mergeUsage({day: L.usage.day, ms: L.usage.ms}).catch(()=>{});
  setPending(pend);
  pushWindows(); refresh();
  if(Object.keys(pend).length) TT.toast("다른 기기에서 잠금을 느슨하게 바꿨어. 설정 › 공부 잠금에서 해제 코드로 적용할 수 있어");
};
async function applyPending(){
  const p = getPending(); if(!p) return;
  if(p.allowApps) await SL.setAllowApps({apps: JSON.stringify(p.allowApps)});
  if(typeof p.allowanceMin === "number") await SL.setAllowance({minutes: p.allowanceMin});
  if(p.lockBreak === false) localStorage.setItem("tt.lockBreak", "0");
  setPending(null); pushWindows(); await refresh(); changed();
}

/* ---------- 네이티브 상태 ---------- */
async function refresh(){
  if(!SL) return;
  try{ st = await SL.status(); stLoaded = true; }catch{ return; }
  if(st.lockedUntil > 0) showLock(); else hideLock();
  // 잠깐 해제 중 표시
  const q = st.quickUntil - Date.now();
  $("quickBar").hidden = !(q > 0);
  if(q > 0) $("qbLeft").textContent = mmss(q);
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
      if(last && p.ms <= last.e + 1000){ last.e = Math.max(last.e, p.end); if(p.t === "study" && last.t.indexOf(p.s) < 0) last.t += "·" + p.s; }
      else ws.push({s:p.ms, e:p.end, t:p.s});
    });
    try{ await SL.setWindows({windows: JSON.stringify(ws)}); }catch{}
    refresh();
  }, 300);
}
window.ttScheduleChanged = pushWindows;

/* ---------- 설정 창의 잠금 칸 ---------- */
async function drawBox(){
  const box = $("lkBox"); if(!box) return;
  const user = window.ttUser();
  if(!SL){ box.innerHTML = `<p class="muted">안드로이드 앱에서만 돼</p>`; return; }
  if(!user){ box.innerHTML = `<p class="muted">PyNest 계정으로 로그인한 사람만 쓸 수 있어. 설정의 PyNest 계정에서 로그인해 줘.</p>`; return; }
  try{ st = await SL.status(); }catch{}
  drawVal();
  const remMin = Math.floor(st.remainingMs/60000);
  const nApps = (st.allowApps || []).length;
  if(allowPick === null) allowPick = st.allowanceMin;
  box.innerHTML = `
    <p class="muted">${st.enabled ? "켜져 있어. 공부 교시엔 허용한 앱만 열려. 앱을 더 허용하거나 해제 시간을 늘리려면 해제 코드가 필요해 (줄이는 건 그냥 돼)."
      : "공부 교시에 허용하지 않은 앱을 켜면 차단 화면이 덮이고 소리가 멈춰. 끄려면 다른 기기에서 받은 해제 코드가 필요해."}</p>
    ${(() => { const p = getPending(); if(!p) return "";
        const parts = [p.allowApps ? `허용 앱 ${p.allowApps.length}개로` : "", typeof p.allowanceMin === "number" ? `하루 해제 ${p.allowanceMin}분으로` : "", p.lockBreak === false ? "휴식 잠금 끄기" : ""].filter(Boolean);
        return `<div class="warn"><span>다른 기기에서 바꾼 설정 보류 중: ${parts.join(" · ")}</span></div>
          <div class="dlg-btns" style="margin:-6px 0 14px"><button type="button" class="txt" id="lkPendNo">무시</button><span class="sp"></span><button type="button" class="ghost" id="lkPendYes">해제 코드로 적용</button></div>`; })()}
    ${st.enabled && !st.serviceOn ? `<div class="warn"><span>접근성 권한이 꺼져 있어서 지금은 안 막혀</span><button type="button" class="txt" id="lkFix">설정 열기</button></div>` : ""}
    <div class="list">
      <button type="button" class="li nav" id="lkApps"><span>잠금 중 쓸 수 있는 앱<small>홈·전화·메시지는 원래 돼</small></span><em>${nApps ? nApps + "개" : "없음"}</em></button>
      <div class="li col"><span>하루 잠깐 해제 시간<small>${st.allowanceMin ? `오늘 ${remMin}분 남음 · 새벽 3시에 다시 채워져` : "0분이면 잠깐 해제를 안 써"}</small></span>
        ${stepper("lkAllowStep", allowPick, "분")}
        <button type="button" class="primary" id="lkAllowSave" ${allowPick === st.allowanceMin ? "hidden" : ""}>${allowPick}분으로 바꾸기</button></div>
      <label class="li"><span>휴식 시간에도 잠그기</span><input type="checkbox" class="sw" id="lkBrk" ${lockBreak()?"checked":""}></label>
    </div>
    ${remoteLocked() || st.remoteMode === "unlock" ? `<div class="warn"><span>${st.remoteMode === "total" ? "부모님이 완전 봉쇄 중" : st.remoteMode === "lock" ? "부모님이 잠금 중" : "부모님이 풀어 줌"} · ${new Date(st.remoteUntil).toLocaleTimeString("ko-KR",{hour:"2-digit",minute:"2-digit"})}까지</span></div>` : ""}
    <div class="list-h">부모님 연결</div>
    <div class="list">
      <div class="li"><span>연결된 부모님<small>부모님은 코드 없이 잠그기·풀기·설정 바꾸기를 할 수 있어</small></span><em>${st.parents || 0}명</em></div>
      <button type="button" class="li act" id="lkPair"><span>부모님 연결 코드 만들기<small>부모님 폰에서 ${PARENT_URL.replace("https://","")} 열고 입력</small></span></button>
      ${st.parents ? `<button type="button" class="li act danger" id="lkUnpair"><span>연결 모두 끊기<small>해제 코드 필요</small></span></button>` : ""}
    </div>
    <div class="list-h">아이콘 회색 잠금</div>
    <div class="list">
      ${st.owner ? `<div class="li"><span>켜짐<small>잠금 시간엔 막힌 앱 아이콘이 회색이 되고 안 열려. 잠금을 켜 둔 동안 교시표 앱은 못 지워</small></span></div>
        <button type="button" class="li act danger" id="lkOwnerOff"><span>기기 소유자 내려놓기<small>${st.enabled ? "해제 코드 필요 · " : ""}회색 잠금을 끄고 앱을 지울 수 있게 돼</small></span></button>`
      : `<button type="button" class="li nav" id="lkOwnerHow"><span>패밀리 링크처럼 쓰기<small>PC에서 한 번 설정해야 해</small></span><em>꺼짐</em></button>`}
    </div>
    <div class="list">
      ${st.enabled ? `<button type="button" class="li act danger" id="lkOff"><span>잠금 끄기<small>해제 코드 필요</small></span></button>` :
        `<button type="button" class="li act" id="lkOn">공부 잠금 켜기</button>`}
    </div>
    <p class="muted pad">해제 코드는 다른 기기의 인터넷 브라우저에서만 받을 수 있어: ${PC_URL.replace("https://","")}</p>
    <div>
    </div>`;
  if($("lkFix")) $("lkFix").onclick = () => SL.openAccessibility();
  $("lkApps").onclick = openApps;
  $("lkAllowStep").onclick = e => {
    const b = e.target.closest("[data-step]"); if(!b) return;
    allowPick = Math.max(0, Math.min(600, allowPick + +b.dataset.step));
    $("lkAllowStep").querySelector("[data-val]").textContent = allowPick + "분";
    $("lkAllowSave").hidden = allowPick === st.allowanceMin;
    $("lkAllowSave").textContent = `${allowPick}분으로 바꾸기`;
  };
  $("lkAllowSave").onclick = () => changeAllowance(allowPick);
  $("lkBrk").onchange = e => {
    if(st.enabled && !e.target.checked){ e.target.checked = true; askCode("휴식 잠금 빼기", false, () => { localStorage.setItem("tt.lockBreak","0"); pushWindows(); changed(); drawBox(); }); return; }
    localStorage.setItem("tt.lockBreak", e.target.checked ? "1" : "0"); pushWindows(); changed();
  };
  if($("lkOff")) $("lkOff").onclick = () => askCode("공부 잠금 끄기", true, async () => { await SL.setEnabled({enabled:false}); $("dlgSet").close(); TT.toast("공부 잠금 껐어"); refresh(); });
  if($("lkOn")) $("lkOn").onclick = turnOn;
  $("lkPair").onclick = makePair;
  if($("lkUnpair")) $("lkUnpair").onclick = () => askCode("부모님 연결 끊기", false, async () => {
    const {error} = await sb.rpc("tt_child_unlink"); if(error){ TT.toast("실패: " + error.message); return; }
    await SL.pollNow(); TT.toast("부모님 연결을 모두 끊었어"); setTimeout(drawBox, 1500);
  });
  if($("lkPendYes")) $("lkPendYes").onclick = () => askCode("다른 기기 설정 적용", false, async () => { await applyPending(); TT.toast("적용했어"); drawBox(); });
  if($("lkPendNo")) $("lkPendNo").onclick = () => { setPending(null); changed(); drawBox(); };
  if($("lkOwnerHow")) $("lkOwnerHow").onclick = ownerHow;
  if($("lkOwnerOff")) $("lkOwnerOff").onclick = () => {
    const go = async () => { await SL.releaseOwner(); TT.toast("기기 소유자를 내려놨어. 회색 잠금은 꺼졌어"); drawBox(); };
    if(st.enabled) askCode("기기 소유자 내려놓기", false, go);
    else if(confirm("기기 소유자를 내려놓을까? 다시 켜려면 PC 설정을 처음부터 다시 해야 해")) go();
  };
}
$("btnSet").addEventListener("click", () => { refresh().then(drawVal); });
window.ttOnLogin.push(() => refresh());

/* ---------- 하루 잠깐 해제 시간 ---------- */
let allowPick = null;           // 설정에서 고르는 중인 하루 해제 시간
async function changeAllowance(min){
  const apply = async () => { await SL.setAllowance({minutes:min}); allowPick = null; await refresh(); changed(); TT.toast(min ? `하루 ${min}분으로 정했어` : "잠깐 해제 안 씀"); drawBox(); };
  if(st.enabled && min > st.allowanceMin){ askCode("해제 시간 늘리기", false, apply); return; }
  apply();
}

/* ---------- 허용 앱 고르기 ---------- */
let apPicked = new Set();
async function openApps(){
  apPicked = new Set(st.allowApps || []);
  $("apErr").textContent = ""; $("apSearch").value = "";
  $("dlgApps").showModal();
  if(!appCache){
    try{ appCache = (await SL.listApps()).apps.sort((a,b) => a.label.localeCompare(b.label, "ko")); }
    catch(e){ $("apList").innerHTML = `<div class="lock-err">${esc(e.message || "앱 목록을 못 읽었어")}</div>`; return; }
  }
  drawApps();
}
function drawApps(){
  const q = $("apSearch").value.trim().toLowerCase();
  const list = appCache.filter(a => !q || a.label.toLowerCase().includes(q));
  // 고른 앱을 위로
  list.sort((a,b) => (apPicked.has(b.pkg) - apPicked.has(a.pkg)) || a.label.localeCompare(b.label, "ko"));
  $("apList").innerHTML = list.map(a => `<label class="ap-item"><input type="checkbox" data-pkg="${esc(a.pkg)}" ${apPicked.has(a.pkg)?"checked":""}>
      ${a.icon ? `<img src="${a.icon}" alt="">` : `<span class="ap-noicon"></span>`}<span>${esc(a.label)}</span></label>`).join("") || `<div class="muted">없어</div>`;
  $("apCount").textContent = `${apPicked.size}개 고름`;
}
$("apSearch").addEventListener("input", drawApps);
$("apList").addEventListener("change", e => {
  const p = e.target.dataset.pkg; if(!p) return;
  if(e.target.checked) apPicked.add(p); else apPicked.delete(p);
  $("apCount").textContent = `${apPicked.size}개 고름`;
});
$("apSave").onclick = () => {
  const before = new Set(st.allowApps || []);
  const added = [...apPicked].some(p => !before.has(p));
  const save = async () => {
    await SL.setAllowApps({apps: JSON.stringify([...apPicked])});
    await refresh(); changed();
    if($("dlgApps").open) $("dlgApps").close();
    TT.toast(`잠금 중 쓸 수 있는 앱 ${apPicked.size}개`);
    drawBox();
  };
  if(st.enabled && added){ $("dlgApps").close(); askCode("허용 앱 추가", false, save); return; }
  save();
};

/* ---------- 켜기 ---------- */
let waitingService = false;
async function turnOn(){
  st = await SL.status();
  if(!st.serviceOn){ guide(); return; }
  if(!confirm("공부 잠금을 켤까?\n\n· 공부 교시 동안 허용한 앱만 열려 (홈·전화·메시지 포함)\n· 하루 잠깐 해제 시간 안에서만 잠깐 풀 수 있어\n· 끄거나 규칙을 느슨하게 바꾸려면 다른 기기에서 받은 해제 코드가 필요해\n· 잠금 중에는 설정 앱도 막혀")) return;
  const {error} = await sb.rpc("tt_lock_register", {p_device: device});
  if(error){ TT.toast("서버 연결 실패: " + error.message); return; }
  await SL.setEnabled({enabled: true});
  pushWindows();
  $("dlgSet").close();
  TT.toast("공부 잠금 켰어. 다음 공부 교시부터 막혀");
}
function guide(){
  cdShow("접근성 권한이 필요해", "다른 앱을 막으려면 이 권한이 있어야 해. 지금 열린 앱 이름만 보고, 저장하거나 보내는 건 없어.",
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

/* ---------- 부모님 연결 ---------- */
async function registerDevice(){
  if(!SL || !window.ttUser()) return;
  try{
    const {key} = await SL.deviceKey();
    const {error} = await sb.rpc("tt_device_register", {p_device_key: key});
    if(!error) await SL.deviceRegistered();
  }catch{}
}
window.ttOnLogin.push(registerDevice);
async function makePair(){
  await registerDevice();
  const {data, error} = await sb.rpc("tt_pair_create");
  if(error){ TT.toast("코드 만들기 실패: " + error.message); return; }
  cdShow("부모님 연결 코드", "부모님 폰에서 아래 주소를 열고 이 코드를 넣으면 연결돼. 10분 동안만 돼.",
    `<div class="code-big" style="text-align:center;letter-spacing:4px">${esc(data.slice(0,4))} ${esc(data.slice(4))}</div>
     <p class="muted">${PARENT_URL.replace("https://","")}</p>
     <p class="muted">연결되면 부모님이 해제 코드 없이 이 폰을 잠그고 풀 수 있어. 끊으려면 해제 코드가 필요해.</p>`,
    [["주소 복사", () => { navigator.clipboard && navigator.clipboard.writeText(PARENT_URL); TT.toast("복사했어"); }, "ghost"]]);
  // 연결되면 숫자 갱신
  const t = setInterval(async () => { if(!$("dlgCode").open){ clearInterval(t); return; } await SL.pollNow(); }, 5000);
}

/* ---------- 기기 소유자 설정 안내 ---------- */
const OWNER_CMD = "adb shell dpm set-device-owner com.whale7777.timetable/.AdminReceiver";
function ownerHow(){
  cdShow("패밀리 링크처럼 쓰기", "이 앱을 '기기 소유자'로 지정하면 잠금 시간에 막힌 앱이 정지돼서 아이콘이 회색이 돼. PC에서 한 번만 하면 돼.",
    `<ol class="lk-steps">
      <li>폰의 <b>모든 계정에서 잠깐 로그아웃</b> (설정 › 계정 및 백업 › 계정 관리: 구글·삼성 등 전부). 계정이 하나라도 있으면 지정이 안 돼</li>
      <li>보안 폴더나 다른 사용자가 있으면 안 될 수 있어</li>
      <li>개발자 옵션 › <b>USB 디버깅</b> 켜고 PC에 연결</li>
      <li>PC 터미널에서 아래 명령 실행 → <b>Success</b> 나오면 성공</li>
      <li>계정 다시 로그인</li>
    </ol>
    <div class="code-big" style="font-size:13px">${OWNER_CMD}</div>
    <p class="muted">끌 때는 여기서 '기기 소유자 내려놓기'를 눌러야 해. 그 전엔 교시표 앱을 지울 수 없고, 앱이 고장 나면 초기화해야 풀려.</p>`,
    [["명령 복사", () => { navigator.clipboard && navigator.clipboard.writeText(OWNER_CMD); TT.toast("복사했어"); }, "ghost"]]);
}

/* ---------- 코드 입력 ---------- */
function askCode(title, off, onOk){
  cdShow(title, "다른 기기 브라우저에서 받은 28자 해제 코드를 입력해 (" + PC_URL.replace("https://","") + ")",
    `<input id="cdIn" class="code-in" autocomplete="off" autocapitalize="none" spellcheck="false">`,
    [["확인", async () => {
      $("cdErr").textContent = "확인 중…";
      const r = await verify($("cdIn").value, off);
      if(r === "ok"){ $("dlgCode").close(); await onOk(); }
      else $("cdErr").textContent = errMsg(r);
    }, "primary"]]);
}
async function verify(code, off){
  const c = (code || "").replace(/[\s\-]/g, "");
  if(c.length !== 28) return "len";
  const {data, error} = await sb.rpc("tt_unlock_verify", {p_code: c, p_off: !!off});
  if(error) return "net";
  return data;
}
const errMsg = r => ({len:"코드는 28자야 (띄어쓰기는 빼도 돼)", wrong:"코드가 틀렸어", expired:"코드가 만료됐어. 다시 받아",
  none:"받은 코드가 없어. 다른 기기 브라우저에서 먼저 받아", too_many:"5번 틀려서 이 코드는 막혔어. 새로 받아", net:"인터넷 연결을 확인해줘"}[r] || "실패: " + r);

/* ---------- 공용 작은 창 ---------- */
function cdShow(title, info, body, btns){
  $("cdTitle").textContent = title; $("cdInfo").textContent = info; $("cdBody").innerHTML = body; $("cdErr").textContent = "";
  $("cdBtns").innerHTML = `<span class="sp"></span><button value="close" class="ghost">닫기</button>`;
  btns.forEach(([label, fn, cls]) => {
    const b = document.createElement("button"); b.type = "button"; b.className = cls; b.textContent = label;
    b.onclick = fn; $("cdBtns").appendChild(b);
  });
  if(!$("dlgCode").open) $("dlgCode").showModal();
}

/* ---------- 잠금 화면 (교시표 앱 안) ---------- */
let lastQuickMin = -1, quickPick = +(localStorage.getItem("tt.quickPick") || 5);
// 잠금 중이면 교시표 위에 띠만 (교시표는 그대로 쓸 수 있음). 풀기는 띠의 버튼 → 시트
const remoteLocked = () => st.remoteMode === "lock" || st.remoteMode === "total";
function showLock(){
  const left = Math.max(0, st.lockedUntil - Date.now());
  const h = Math.floor(left/3600000), m = Math.floor(left/60000)%60, s = Math.floor(left/1000)%60;
  const tm = `${h ? h + ":" : ""}${String(m).padStart(2,"0")}:${String(s).padStart(2,"0")}`;
  $("lockBar").hidden = false;
  $("lockBar").classList.toggle("remote", remoteLocked());
  $("lbTitle").textContent = st.label || "공부 시간";
  $("lbTime").textContent = tm;
  $("lbSub").textContent = st.remoteMode === "total" ? "부모님 완전 봉쇄 · 교시표와 전화만 돼" : remoteLocked() ? "부모님 잠금 · 부모님만 풀 수 있어" : "다른 앱은 허용한 것만 열려";
  $("lbOpen").hidden = remoteLocked();
  if(!$("dlgLock").open) return;
  if(remoteLocked()){ $("dlgLock").close(); return; }
  $("lkSubj").textContent = st.label || "공부 시간";
  $("lkTime").textContent = tm;
  // 잠깐 해제
  const remMin = Math.floor(st.remainingMs/60000);
  if(remMin !== lastQuickMin || st.allowanceMin === 0){
    lastQuickMin = remMin;
    if(!st.allowanceMin) $("lkQuick").innerHTML = `<div class="lq-t">잠깐 해제는 하루 시간을 정해야 쓸 수 있어</div>`;
    else if(remMin < 1) $("lkQuick").innerHTML = `<div class="lq-t">오늘 잠깐 해제 시간을 다 썼어</div>`;
    else{
      quickPick = Math.max(1, Math.min(remMin, quickPick));
      $("lkQuick").innerHTML = `<div class="lq-t">잠깐 해제 · 오늘 <b>${remMin}분</b> 남음</div>
        ${stepper("lqStep", quickPick, "분")}
        <button type="button" class="lq-go" id="lqGo">${quickPick}분 풀기</button>`;
    }
  }
}
function hideLock(){ $("lockBar").hidden = true; if($("dlgLock").open) $("dlgLock").close(); }
$("lbOpen").onclick = async () => {
  $("lkErr").textContent = ""; lastQuickMin = -1;
  try{ quickPick = (await SL.quickPick({})).minutes || quickPick; }catch{}
  $("dlgLock").showModal(); showLock();
};
$("lkClose").onclick = () => $("dlgLock").close();
$("lkQuick").addEventListener("click", async e => {
  const st_ = e.target.closest("[data-step]");
  if(st_){
    const max = Math.max(1, Math.floor(st.remainingMs/60000));
    quickPick = Math.max(1, Math.min(max, quickPick + +st_.dataset.step));
    localStorage.setItem("tt.quickPick", quickPick); SL.quickPick({minutes: quickPick}).catch(()=>{}); changed();
    $("lqStep").querySelector("[data-val]").textContent = quickPick + "분";
    $("lqGo").textContent = `${quickPick}분 풀기`;
    return;
  }
  if(!e.target.closest("#lqGo")) return;
  const r = await SL.quickUnlock({minutes: quickPick});
  if(r.ok){ TT.toast(`${quickPick}분 동안 풀었어. 오늘 ${Math.floor(r.remainingMs/60000)}분 남음`); await refresh(); changed(); }
  else{ TT.toast("남은 시간이 모자라"); lastQuickMin = -1; refresh(); }
});
$("qbRelock").onclick = async () => { await SL.relock(); TT.toast("다시 잠갔어. 안 쓴 시간은 돌려놨어"); await refresh(); changed(); };
$("lkGo").onclick = async () => {
  $("lkErr").textContent = "확인 중…";
  const r = await verify($("lkCode").value, false);
  if(r === "ok"){
    await SL.setUnlockedUntil({until: st.windowEnd || st.lockedUntil});
    $("lkCode").value = ""; $("lkErr").textContent = "";
    TT.toast("이번 교시 잠금을 풀었어"); refresh();
  }else $("lkErr").textContent = errMsg(r);
};

if(SL){
  pushWindows();
  setInterval(() => { if(!document.hidden) refresh(); }, 1000);
}
})();
