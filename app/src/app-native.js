"use strict";
/* 공부 교시표 앱(APK) 전용: PyNest 계정 로그인 + 설정 동기화(Supabase) + 집중 화면
   웹 버전에는 들어가지 않는다. (웹은 브라우저에만 저장) */
(function(){
const SUPABASE_URL = "https://zzvmssovcmaovraebssk.supabase.co";
const SUPABASE_KEY = "sb_publishable_OD5J8kRqcpV_ehz_xXaSmA_abKZSzFt";
const emailOf = id => `${id.trim().toLowerCase()}@pyclass.site`;   // PyNest와 같은 규칙

const $ = id => document.getElementById(id);
const TT = window.TT;
const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: {persistSession: true, autoRefreshToken: true, storageKey: "tt-auth"}
});
let user = null, uname = "";

/* ---------- 화면 붙이기 ---------- */
$("setMain").insertAdjacentHTML("afterbegin",
  `<button type="button" class="li nav" id="btnAcc"><span>PyNest 계정</span><em id="accVal">로그인</em></button>`);
document.body.insertAdjacentHTML("beforeend", `
<dialog id="dlgAcc" class="sheet">
  <form method="dialog" class="dlg" id="accForm">
    <div class="sh-head"><h2>PyNest 계정</h2><button value="cancel" class="txt">닫기</button></div>
    <div id="accOut">
      <p class="muted">로그인하면 시간표·목표·완료 기록이 계정에 저장돼서 어느 폰에서든 똑같아져.</p>
      <input id="accId" class="field" placeholder="ID" autocomplete="username" autocapitalize="none" spellcheck="false">
      <input id="accPw" class="field" type="password" placeholder="비밀번호" autocomplete="current-password">
      <div class="lock-err" id="accErr"></div>
      <div class="dlg-btns"><span class="sp"></span><button type="button" class="primary" id="accLogin">로그인</button></div>
    </div>
    <div id="accIn" hidden>
      <div class="list">
        <div class="li"><span>로그인한 계정</span><em id="accName"></em></div>
        <div class="li"><span>동기화</span><em id="accSync"></em></div>
      </div>
      <div class="list">
        <button type="button" class="li act" id="accNow">지금 동기화</button>
        <button type="button" class="li act danger" id="accLogout">로그아웃</button>
      </div>
    </div>
  </form>
</dialog>
<div id="focus" class="focus" hidden>
  <button class="focus-x" id="focusX">닫기</button>
  <div class="focus-sub" id="fSub"></div>
  <div class="focus-subj" id="fSubj"></div>
  <div class="focus-goal" id="fGoal"></div>
  <div class="focus-time" id="fTime"></div>
  <div class="focus-bar"><i id="fBar"></i></div>
  <div class="focus-next" id="fNext"></div>
</div>`);

// 설정 창에 '정확한 알람' 항목 추가
$("stTest").insertAdjacentHTML("afterend",
  `<button type="button" id="stExact" class="li act"><span>정확한 시간에 울리게 허용<small>안드로이드 설정이 열려</small></span></button>`);
$("stExact").onclick = async () => {
  const LN = window.Capacitor && window.Capacitor.Plugins.LocalNotifications;
  if(!LN) return;
  try{
    const r = await LN.checkExactNotificationSetting();
    if(r.exact_alarm === "granted"){ TT.toast("이미 허용돼 있어"); return; }
    await LN.changeExactNotificationSetting();
  }catch(e){ TT.toast("이 폰에선 따로 설정할 필요 없어"); }
};

/* ---------- 동기화 ---------- */
const lsGet = k => localStorage.getItem(k);
const lsSet = (k, v) => localStorage.setItem(k, v);
const localTs = () => +(lsGet("tt.ts") || 0);
let pushTimer = null, lastSync = 0, syncMsg = "";

function setStatus(msg){
  syncMsg = msg;
  const b = $("btnAcc");
  $("accVal").textContent = user ? uname : "로그인";
  b.title = msg;
  b.classList.toggle("warn", !!user && /실패|오프라인/.test(msg));
  if($("accSync")) $("accSync").textContent = msg;
}

// 앱에서 무엇이든 바뀌면 (app.js의 save()가 부름)
window.ttOnSave = () => {
  lsSet("tt.ts", String(Date.now()));
  lsSet("tt.dirty", "1");
  clearTimeout(pushTimer);
  pushTimer = setTimeout(push, 1200);
};

async function push(){
  if(!user) return;
  const data = Object.assign({}, TT.getData(), {_ts: localTs() || Date.now()});
  const {error} = await sb.from("tt_settings").upsert({user_id: user.id, data, updated_at: new Date().toISOString()});
  if(error){ setStatus("저장 실패 (오프라인?) · 다시 연결되면 올라가"); return false; }
  lsSet("tt.dirty", "0"); lastSync = Date.now();
  setStatus(`동기화됨 · ${TT.fmt(new Date().getHours()*60+new Date().getMinutes())}`);
  return true;
}

let pulling = false;
async function pull(){
  if(!user || pulling) return;
  pulling = true;
  try{
    const {data, error} = await sb.from("tt_settings").select("data").eq("user_id", user.id).maybeSingle();
    if(error){ setStatus("불러오기 실패 (오프라인?)"); return; }
    if(!data){ await push(); return; }                          // 서버에 아직 없음 → 이 폰 설정을 올림
    const rts = +(data.data && data.data._ts) || 0;
    const dirty = lsGet("tt.dirty") === "1";
    if(dirty && localTs() >= rts){ await push(); return; }      // 이 폰에서 더 최근에 바꿈
    if(rts !== localTs()){                                      // 다른 기기에서 바꾼 게 더 최신
      TT.apply(data.data);
      lsSet("tt.ts", String(rts)); lsSet("tt.dirty", "0");
    }
    lastSync = Date.now();
    setStatus(`동기화됨 · ${TT.fmt(new Date().getHours()*60+new Date().getMinutes())}`);
  }finally{ pulling = false; }
}

async function onSession(session){
  const was = user && user.id;
  user = session ? session.user : null;
  uname = user ? ((user.user_metadata && user.user_metadata.username) || (user.email||"").split("@")[0]) : "";
  setStatus(user ? "동기화 중…" : "로그인하면 다른 폰과 설정이 같아져");
  if(user && user.id !== was){
    // 다른 계정으로 바뀌었으면 이 폰 기록을 그 계정 걸로 덮어쓰지 않게 서버 우선
    if(was) lsSet("tt.dirty", "0");
    await pull();
  }
}
sb.auth.onAuthStateChange((_e, session) => { setTimeout(() => onSession(session), 0); });

document.addEventListener("visibilitychange", () => { if(!document.hidden){ pull(); TT.scheduleNative(); } });
window.addEventListener("online", () => { if(lsGet("tt.dirty") === "1") push(); else pull(); });
setInterval(() => { if(!document.hidden) (lsGet("tt.dirty")==="1" ? push() : pull()); }, 60000);

/* ---------- 계정 창 ---------- */
$("btnAcc").onclick = () => {
  $("accOut").hidden = !!user; $("accIn").hidden = !user;
  $("accErr").textContent = "";
  if(user){ $("accName").textContent = uname; $("accSync").textContent = syncMsg; }
  $("dlgAcc").showModal();
};
async function doLogin(){
  const id = $("accId").value.trim(), pw = $("accPw").value;
  if(!id || !pw){ $("accErr").textContent = "ID랑 비밀번호를 넣어줘"; return; }
  $("accLogin").disabled = true; $("accErr").textContent = "로그인 중…";
  const {error} = await sb.auth.signInWithPassword({email: emailOf(id), password: pw});
  $("accLogin").disabled = false;
  if(error){
    $("accErr").textContent = /Invalid login/i.test(error.message) ? "ID나 비밀번호가 틀렸어" : "로그인 실패: " + error.message;
    return;
  }
  $("accPw").value = "";
  $("dlgAcc").close();
  TT.toast("로그인했어. 설정을 맞추는 중…");
}
$("accLogin").onclick = doLogin;
$("accPw").addEventListener("keydown", e => { if(e.key === "Enter"){ e.preventDefault(); doLogin(); } });
$("accNow").onclick = async () => { $("accSync").textContent = "동기화 중…"; (lsGet("tt.dirty")==="1") ? await push() : await pull(); };
$("accLogout").onclick = async () => {
  if(window.ttLockIsOn && window.ttLockIsOn()){ TT.toast("공부 잠금을 먼저 꺼줘 (해제 코드 필요)"); return; }
  if(!confirm("로그아웃할까? 이 폰의 시간표는 그대로 남아")) return;
  await sb.auth.signOut();
  $("dlgAcc").close(); TT.toast("로그아웃했어");
};

/* ---------- 집중 화면 (지금 카드 누르기) ---------- */
let wake = null, focusTimer = null;
function drawFocus(){
  const {now, cur, next} = TT.curState();
  if(cur){
    const left = Math.max(0, cur.end - now);
    $("fSub").textContent = cur.t === "study" ? "공부 중" : "휴식";
    $("fSubj").textContent = cur.slot.s;
    const g = TT.goalOf(TT.dateKey(cur.slot.day)+"|"+cur.slot.r);
    $("fGoal").textContent = g ? g.t : "";
    $("fTime").textContent = `${String(Math.floor(left/60000)).padStart(2,"0")}:${String(Math.floor(left/1000)%60).padStart(2,"0")}`;
    $("fBar").style.width = (100*(now-cur.ms)/(cur.end-cur.ms)).toFixed(1)+"%";
    $("focus").classList.toggle("brk", cur.t !== "study");
  }else{
    $("fGoal").textContent = "";
    $("fSub").textContent = "지금은 교시가 없어"; $("fSubj").textContent = "자유 시간"; $("fTime").textContent = "--:--"; $("fBar").style.width = "0";
    $("focus").classList.remove("brk");
  }
  $("fNext").textContent = next ? `다음: ${next.slot.s} ${TT.fmt(next.a)}` : "";
}
document.querySelector(".now-main").addEventListener("click", async () => {
  $("focus").hidden = false; drawFocus();
  try{ window.Capacitor.Plugins.StudyLock.statusBar({light:false}); }catch{}
  focusTimer = setInterval(drawFocus, 500);
  try{ wake = await navigator.wakeLock.request("screen"); }catch{}
});
$("focusX").onclick = () => {
  $("focus").hidden = true; clearInterval(focusTimer);
  try{ window.Capacitor.Plugins.StudyLock.statusBar({light:true}); }catch{}
  try{ wake && wake.release(); }catch{} wake = null;
};
document.querySelector(".now-main").title = "누르면 집중 화면";
document.querySelector(".now-main .label").textContent = "지금 · 눌러서 집중 화면";

setStatus("로그인하면 다른 폰과 설정이 같아져");
window.ttSb = sb;
window.ttUser = () => user;
window.ttOnLogin = [];
sb.auth.onAuthStateChange(() => setTimeout(() => window.ttOnLogin.forEach(f => f()), 50));
})();
