/* 공부 잠금 해제 코드 발급 흐름 (웹 전용). 서버(tt_unlock_step / tt_unlock_issue)가 순서·대기 시간을 다시 확인한다. */
const SB = supabase.createClient("https://zzvmssovcmaovraebssk.supabase.co", "sb_publishable_OD5J8kRqcpV_ehz_xXaSmA_abKZSzFt",
  {auth: {persistSession: true, storage: window.sessionStorage, storageKey: "tt-unlock"}});
const $ = id => document.getElementById(id);
const BASE = location.pathname.replace(/unlock\/.*$/, "unlock/");
const token = () => sessionStorage.getItem("tt.flow") || "";
const ERR = {flow_invalid:"처음부터 다시 해야 합니다.", flow_expired:"20분이 지나 처음부터 다시 해야 합니다.", flow_order:"단계를 건너뛸 수 없습니다.",
  flow_too_fast:"너무 빠릅니다. 글을 끝까지 읽어 주십시오.", flow_answer:"문장이 정확하지 않습니다. 한 글자도 다르면 안 됩니다.", login_required:"로그인이 풀렸습니다. 처음부터 다시 해 주십시오.",
  extreme_mode:"익스트림 잠금이라 해제 코드가 없습니다. 부모님 앱에서만 풀 수 있습니다."};
const errMsg = e => { const k = Object.keys(ERR).find(k => (e && e.message || "").includes(k)); return k ? ERR[k] : "실패했습니다: " + (e && e.message); };

// 복사·선택·우클릭·끌기 막기
["copy","cut","contextmenu","selectstart","dragstart"].forEach(ev => document.addEventListener(ev, e => { if(e.target.tagName !== "INPUT") e.preventDefault(); }));
document.addEventListener("keydown", e => { if((e.ctrlKey || e.metaKey) && /^[acsxp]$/i.test(e.key) && e.target.tagName !== "INPUT") e.preventDefault(); });

function steps(n){ return `<div class="steps">${[1,2,3,4,5,6].map(i => `<i class="${i<=n?'on':''}"></i>`).join("")}</div><div class="stepno">${n} / 6</div>`; }

async function needLogin(){
  const {data} = await SB.auth.getSession();
  if(!data.session){ location.replace(BASE); return false; }
  return true;
}
async function step(n, answer){
  const {data, error} = await SB.rpc("tt_unlock_step", {p_step: n, p_token: n === 1 ? null : token(), p_answer: answer || null});
  if(error) throw error;
  sessionStorage.setItem("tt.flow", data);
}
async function giveUp(){
  try{ await SB.rpc("tt_unlock_cancel"); }catch{}
  sessionStorage.removeItem("tt.flow");
  sessionStorage.setItem("tt.gaveup", "1");
  location.replace(BASE);
}
// 버튼을 n초 뒤에 누를 수 있게
function waitBtn(btn, sec, label){
  btn.disabled = true;
  const end = Date.now() + sec*1000;
  const t = setInterval(() => {
    const l = Math.ceil((end - Date.now())/1000);
    if(l <= 0){ clearInterval(t); btn.disabled = false; btn.textContent = label; return; }
    btn.textContent = `${label} (${l}초)`;
  }, 200);
}

/* 꾹 누르기: 손가락이 조금 움직이거나 브라우저가 길게 누르기 메뉴를 띄워도 끊기지 않게
   터치 이벤트로 직접 셈 (pointercancel·pointerleave에 의존하지 않음) */
function holdable(el, on, off){
  let down = false;
  const start = e => { e.preventDefault(); if(!down){ down = true; on(); } };
  const end = e => { if(e.type.startsWith("touch") && e.targetTouches && e.targetTouches.length) return; if(down){ down = false; off(); } };
  el.style.touchAction = "none";
  el.addEventListener("touchstart", start, {passive:false});
  el.addEventListener("touchend", end); el.addEventListener("touchcancel", end);
  el.addEventListener("touchmove", e => e.preventDefault(), {passive:false});
  el.addEventListener("mousedown", start); window.addEventListener("mouseup", end);
  el.addEventListener("contextmenu", e => e.preventDefault());
  return () => down;
}
// 버튼을 ms 동안 계속 누르면 done
function holdFor(btn, bar, ms, done){
  let t0 = 0, raf = 0;
  const tick = () => { const p = Math.min(1, (Date.now()-t0)/ms); bar.style.width = (p*100)+"%"; if(p >= 1){ cancelAnimationFrame(raf); bar.style.width = "0"; done(); } else raf = requestAnimationFrame(tick); };
  holdable(btn, () => { t0 = Date.now(); raf = requestAnimationFrame(tick); }, () => { cancelAnimationFrame(raf); bar.style.width = "0"; });
}
