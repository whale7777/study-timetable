"use strict";
/* ============ 기본 데이터 ============ */
const DAYS = ["월","화","수","목","금","토","일"];
const FIXED = ["학원","운동","저녁","학교"];          // 공부가 아닌 고정 일정
const SUBJECTS = ["수학","물리","화학","생물","지구과학","자율"];
const COLORS = {수학:"#dbe8fb",물리:"#fde2d6",생물:"#dff3df",화학:"#f6e3f5",지구과학:"#fdf3c7",자율:"#e9e6ff",
                학원:"#eeeeee",운동:"#eeeeee",저녁:"#f3f1ea",학교:"#eeeeee"};
// 행 = 시간대. hour: 그날 0시 기준 시(24 이상 = 다음날 새벽)
const ROW_TIMES = [
  {label:"08:30", start:8*60+30},
  ...[17,18,19,20,21,22,23,24,25,26].map(h=>({label:String(h%24).padStart(2,"0")+"시", hour:h}))
];
// DEFAULT[r][d]  (d: 0=월 … 6=일)
const DEFAULT = [
  ["",    "",    "",    "",    "",    "수학","물리"],
  ["운동","물리","저녁","수학","운동","학원","학원"],
  ["운동","학원","물리","학원","운동","학원","학원"],
  ["저녁","학원","수학","학원","저녁","학원","학원"],
  ["수학","학원","생물","학원","물리","학원","학원"],
  ["물리","학원","수학","학원","수학","학원","학원"],
  ["수학","수학","물리","물리","물리","물리","수학"],
  ["물리","물리","수학","수학","수학","수학","물리"],
  ["수학","수학","물리","물리","물리","물리","수학"],
  ["생물","화학","화학","생물","화학","생물","지구과학"],
  ["자율","자율","자율","자율","자율","수학","자율"],
];
const LATE = [false,true,false,true,false,true,true]; // 학원 끝나고 :10 시작하는 요일 (22시 이후 행)

/* ============ 저장 ============ */
const store = {
  get(k, d){ try{ const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; }catch{ return d; } },
  set(k, v){ try{ localStorage.setItem(k, JSON.stringify(v)); }catch{} }
};
const clone = x => JSON.parse(JSON.stringify(x));
let base = store.get("tt.base", null);
if(!Array.isArray(base) || base.length !== DEFAULT.length) base = clone(DEFAULT);
let ovr = store.get("tt.ovr", {});                     // "YYYY-MM-DD|r" -> 과목 (이번 주만)
let set = Object.assign({mode:"std", alarm:false, study:true, brk:true, pre:0, vib:true}, store.get("tt.set", {}));
const APP = !!window.TT_APP;                          // APK 앱에서만 켜지는 기능 (공부 완료 체크 등)
let done = store.get("tt.done", {});                   // "YYYY-MM-DD|r" -> 1 (그 교시 공부 완료)
// 교시 목표: 과목별로 순서대로 쌓아 두면 다가오는 그 과목 교시에 하나씩 붙는다
// [{id, s:과목, t:목표, done:null | "YYYY-MM-DD|r"(끝낸 교시)}]
let goals = store.get("tt.goals", []);
if(!Array.isArray(goals)) goals = [];
const save = () => {
  store.set("tt.base", base); store.set("tt.ovr", ovr); store.set("tt.set", set); store.set("tt.done", done);
  store.set("tt.goals", goals);
  if(window.ttOnSave) window.ttOnSave();               // 앱: 서버 동기화
};

/* ============ 날짜 도우미 ============ */
const pad = n => String(n).padStart(2,"0");
const dateKey = dt => `${dt.getFullYear()}-${pad(dt.getMonth()+1)}-${pad(dt.getDate())}`;
const addDays = (dt, n) => { const x = new Date(dt); x.setDate(x.getDate()+n); return x; };
const midnight = dt => new Date(dt.getFullYear(), dt.getMonth(), dt.getDate());
const dow = dt => (dt.getDay()+6)%7;
const fmt = m => { m = ((m%1440)+1440)%1440; return pad(Math.floor(m/60))+":"+pad(m%60); };
const md = dt => `${dt.getMonth()+1}/${dt.getDate()}`;

// 새벽 3시 전이면 전날 칸으로 본다
function studyDay(now = new Date()){
  let day = midnight(now);
  if(now.getHours() < 3) day = addDays(day, -1);
  return day;
}
function weekDates(day){ const mon = addDays(day, -dow(day)); return DAYS.map((_,i)=>addDays(mon,i)); }

// 오래된 '이번 주만' 기록 정리
(function cleanOvr(){
  const cut = dateKey(addDays(studyDay(), -14));
  for(const k of Object.keys(ovr)) if(k.split("|")[0] < cut) delete ovr[k];
  const cut2 = dateKey(addDays(studyDay(), -56));
  for(const k of Object.keys(done)) if(k.split("|")[0] < cut2) delete done[k];
  goals = goals.filter(g => !g.done || g.done.split("|")[0] >= cut2);
  store.set("tt.ovr", ovr); store.set("tt.done", done); store.set("tt.goals", goals);
})();

/* ============ 교시 계산 ============ */
const isStudy = s => !!s && !FIXED.includes(s);
function subjectAt(day, r){
  const k = dateKey(day)+"|"+r;
  return (k in ovr) ? ovr[k] : base[r][dow(day)];
}
// 한 칸의 시간(분, 그날 0시 기준)과 공부/휴식 구간
function slotOf(day, r){
  const s = subjectAt(day, r);
  if(!s) return null;
  const d = dow(day), rt = ROW_TIMES[r];
  let a;
  if(rt.start != null) a = rt.start;
  else a = rt.hour*60 + ((isStudy(s) && LATE[d] && rt.hour >= 22) ? 10 : 0);
  if(!isStudy(s)) return {s, r, d, a: rt.start ?? rt.hour*60, b:(rt.start ?? rt.hour*60)+60, phases:[], fixed:true};
  const phases = set.mode === "pomo"
    ? [{t:"study",a,b:a+25},{t:"break",a:a+25,b:a+30},{t:"study",a:a+30,b:a+55},{t:"break",a:a+55,b:a+60}]
    : [{t:"study",a,b:a+50},{t:"break",a:a+50,b:a+60}];
  const studyEnd = set.mode === "pomo" ? a+55 : a+50;
  return {s, r, d, a, b:studyEnd, phases, fixed:false};
}
function slotsOfDay(day){
  const out = [], t0 = day.getTime();
  for(let r=0; r<ROW_TIMES.length; r++){
    const x = slotOf(day, r); if(!x) continue;
    x.day = day; x.ms = t0 + x.a*60000;
    x.phases.forEach(p => { p.ms = t0 + p.a*60000; p.end = t0 + p.b*60000; p.slot = x; });
    out.push(x);
  }
  return out;
}
// 고정 일정이 이어지면 하나로 (학원 18~22 같은 것)
function mergedFixedEnd(day, r){
  const s = subjectAt(day, r); let end = slotOf(day, r).b;
  for(let k=r+1; k<ROW_TIMES.length && subjectAt(day,k)===s; k++) end = slotOf(day,k).b;
  return end;
}

/* ============ 교시 목표 ============ */
// 칸 키("YYYY-MM-DD|r") -> 목표. 끝낸 목표는 끝낸 칸에 그대로, 남은 목표는
// 아직 안 끝난 그 과목 교시에 순서대로 붙는다 (지난 교시를 못 하면 자동으로 다음 교시로 밀림)
function goalMap(){
  const m = {}, q = {};
  goals.forEach(g => { if(g.done) m[g.done] = g; else (q[g.s] = q[g.s] || []).push(g); });
  if(!Object.keys(q).length) return m;
  const now = Date.now(), today = studyDay();
  for(let i=-1; i<=35; i++){
    for(const x of slotsOfDay(addDays(today, i))){
      if(x.fixed || !q[x.s] || !q[x.s].length) continue;
      const k = dateKey(x.day)+"|"+x.r;
      if(m[k] || done[k] || x.ms + 3600000 <= now) continue;
      m[k] = q[x.s].shift();
    }
  }
  return m;
}
function parseGoals(txt){
  const out = [];
  for(let line of String(txt).split(/\r?\n/)){
    line = line.replace(/^\s*(?:[-*•]\s*)?(?:\[[ xX]?\]\s*)?(?:\d+[.)]\s*)?/, "").trim();
    const i = line.indexOf("|"); if(i < 0) continue;
    const s = line.slice(0, i).trim(), t = line.slice(i+1).trim();
    if(s && t && s.length <= 8) out.push({s, t: t.slice(0, 80)});
  }
  return out;
}
const gid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
function slotLabel(k){
  const [ds, r] = k.split("|"), [y, mo, d] = ds.split("-").map(Number), day = new Date(y, mo-1, d);
  const x = slotOf(day, +r), real = addDays(day, x ? Math.floor(x.a/1440) : 0);   // 자정 넘은 교시는 실제 날짜로
  return `${md(real)}(${DAYS[dow(real)]})` + (x ? ` ${fmt(x.a)}` : "");
}

/* ============ 화면 ============ */
const $ = id => document.getElementById(id);
let view = window.innerWidth < 640 ? "day" : "week";
let selDay = dow(studyDay());
let editing = false;
let scrolledOnce = false;

function curState(){
  const now = Date.now(), today = studyDay();
  const phases = [-1,0,1,2].flatMap(i => slotsOfDay(addDays(today,i))).flatMap(x => x.phases);
  const cur = phases.find(p => now >= p.ms && now < p.end) || null;
  const next = phases.filter(p => p.t==="study" && p.ms > now).sort((a,b)=>a.ms-b.ms)[0] || null;
  // 고정 일정(학원·운동·저녁) 중인지
  let fixedNow = null;
  if(!cur){
    const day = midnight(new Date(now)), m = (now - day.getTime())/60000;
    for(const dd of [day, addDays(day,-1)]){
      const off = (day - dd)/86400000*1440;
      for(let r=0; r<ROW_TIMES.length; r++){
        const x = slotOf(dd, r);
        if(x && x.fixed && m+off >= x.a && m+off < x.b){ fixedNow = {s:x.s, end:mergedFixedEnd(dd, r)}; break; }
      }
      if(fixedNow) break;
    }
  }
  return {now, today, cur, next, fixedNow};
}

function render(){
  const {now, today, cur, next, fixedNow} = curState();
  const wk = weekDates(today), td = dow(today);
  const gm = goalMap();

  $("modeLabel").textContent = set.mode === "pomo" ? "뽀모도로 · 25분 + 5분 × 2" : "기본 · 50분 공부 + 10분 휴식";
  $("weekInfo").textContent = `${md(wk[0])} ~ ${md(wk[6])}`;

  // 지금 / 다음
  if(cur){
    const left = Math.max(0, cur.end - now), mm = Math.floor(left/60000), ss = Math.floor(left/1000)%60;
    $("nowVal").textContent = cur.t === "study" ? `${cur.slot.s} 공부 중` : `휴식 (${cur.slot.s} 교시)`;
    $("nowSub").textContent = `${fmt(cur.a)}~${fmt(cur.b)} · ${mm}분 ${pad(ss)}초 남음`;
    $("nowBar").style.width = (100*(now-cur.ms)/(cur.end-cur.ms)).toFixed(1)+"%";
  }else if(fixedNow){
    $("nowVal").textContent = fixedNow.s;
    $("nowSub").textContent = `${fmt(fixedNow.end)}까지`;
    $("nowBar").style.width = "0";
  }else{
    $("nowVal").textContent = "자유 시간";
    $("nowSub").textContent = "지금은 교시가 없어";
    $("nowBar").style.width = "0";
  }
  if(next){
    const mins = Math.round((next.ms-now)/60000);
    $("nextVal").textContent = next.slot.s;
    $("nextSub").textContent = `${DAYS[next.slot.d]} ${fmt(next.a)} 시작 · ${mins>=60 ? Math.floor(mins/60)+"시간 "+(mins%60)+"분" : mins+"분"} 후`;
  }else{ $("nextVal").textContent = "-"; $("nextSub").textContent = ""; }
  const curG = cur && gm[dateKey(cur.slot.day)+"|"+cur.slot.r];
  const nextG = next && gm[dateKey(next.slot.day)+"|"+next.slot.r];
  $("nowGoal").hidden = !curG; if(curG) $("nowGoal").textContent = `🎯 ${curG.t}${curG.done ? " ✓" : ""}`;
  $("nextGoal").hidden = !nextG; if(nextG) $("nextGoal").textContent = `🎯 ${nextG.t}`;

  $("btnAlarm").className = "alarm-btn" + (set.alarm ? " on" : "");
  $("btnAlarm").textContent = set.alarm ? "🔔 알람 켜짐" : "🔕 알람 꺼짐";
  $("btnAlarm").title = set.alarm ? "알람 끄기" : "알람 켜기";
  $("btnEdit").classList.toggle("on", editing);
  $("editHint").hidden = !editing;
  document.body.classList.toggle("editing", editing);

  $("tabWeek").classList.toggle("on", view==="week");
  $("tabDay").classList.toggle("on", view==="day");
  $("weekView").hidden = view!=="week";
  $("dayView").hidden = view!=="day";

  // 주간 표
  let h = "<tr><th></th>" + wk.map((dt,i)=>`<th class="${i===td?'today':''}">${DAYS[i]}<small>${md(dt)}</small></th>`).join("") + "</tr>";
  ROW_TIMES.forEach((rt, r) => {
    h += `<tr><td class="t">${rt.label}</td>`;
    wk.forEach((dt, d) => {
      const x = slotOf(dt, r), isOvr = (dateKey(dt)+"|"+r) in ovr;
      const isCur = cur && cur.slot.r===r && dateKey(cur.slot.day)===dateKey(dt);
      const isDone = APP && x && !x.fixed && done[dateKey(dt)+"|"+r];
      const cls = [d===td?"today":"", x&&x.fixed?"fixed":"", isCur?"cur":"", isOvr?"ovr":"", isDone?"done":""].join(" ");
      const bg = x ? `style="background:${color(x.s)}"` : "";
      const g = x && !x.fixed && gm[dateKey(dt)+"|"+r];
      const inner = x ? `${isDone?"✓ ":""}${esc(x.s)}${x.fixed?"":`<small>${fmt(x.a)}~${fmt(x.b)}</small>`}${g?`<small class="g ${g.done?'gd':''}">🎯 ${esc(g.t)}</small>`:""}` : "";
      h += `<td class="${cls}" ${bg} data-d="${d}" data-r="${r}"><div class="c">${inner}</div></td>`;
    });
    h += "</tr>";
  });
  $("grid").innerHTML = h;

  // 하루 보기
  $("dayBtns").innerHTML = wk.map((dt,i)=>`<button class="${i===selDay?'on':''}" data-d="${i}">${DAYS[i]}<small>${md(dt)}</small></button>`).join("");
  const day = wk[selDay];
  let dh = "";
  for(let r=0; r<ROW_TIMES.length; r++){
    const x = slotOf(day, r); if(!x) continue;
    if(x.fixed && r>0 && subjectAt(day, r-1)===x.s) continue;
    const end = x.fixed ? mergedFixedEnd(day, r) : x.b;
    const isCur = cur && cur.slot.r===r && dateKey(cur.slot.day)===dateKey(day);
    const t0 = day.getTime(), isPast = !isCur && t0 + end*60000 < now;
    const isOvr = (dateKey(day)+"|"+r) in ovr;
    const ph = x.fixed ? "" : (set.mode==="pomo" ? "25+5+25+5" : "50+10");
    const isDone = APP && !x.fixed && done[dateKey(day)+"|"+r];
    const gk = dateKey(day)+"|"+r, g = !x.fixed && gm[gk];
    const chk = (APP && !x.fixed) ? `<button type="button" class="chk ${isDone?'on':''}" data-chk="${gk}" aria-label="완료">${isDone?"✓":""}</button>`
              : g ? `<button type="button" class="chk ${g.done?'on':''}" data-goal="${gk}" aria-label="목표 완료">${g.done?"✓":""}</button>` : "";
    const gl = g ? `<div class="gl ${g.done?'gd':''}">🎯 ${esc(g.t)}</div>` : "";
    dh += `<div class="row ${isCur?'cur':''} ${isPast&&!isDone&&!(g&&g.done)?'past':''} ${isOvr?'ovr':''} ${isDone?'done':''}" data-d="${selDay}" data-r="${r}">
      <span class="tm">${fmt(x.a)}~${fmt(end)}</span><span class="sb" style="background:${color(x.s)}">${esc(x.s)}</span><span class="ph">${ph}</span>${chk}${gl}</div>`;
  }
  $("dayList").innerHTML = dh || `<div class="muted">이날은 교시가 없어</div>`;
  if(view === "day" && !scrolledOnce){
    const c = document.querySelector("#dayList .row.cur") || document.querySelector("#dayList .row:not(.past)");
    if(c){ scrolledOnce = true; setTimeout(() => c.scrollIntoView({block:"center"}), 50); }
  }

  // 이번 주 합계
  const cnt = {}, fin = {}; let total = 0, totalDone = 0;
  wk.forEach(dt => slotsOfDay(dt).forEach(x => {
    if(x.fixed) return;
    cnt[x.s]=(cnt[x.s]||0)+1; total++;
    if(done[dateKey(dt)+"|"+x.r]){ fin[x.s]=(fin[x.s]||0)+1; totalDone++; }
  }));
  const names = [...SUBJECTS, ...Object.keys(cnt).filter(s=>!SUBJECTS.includes(s))];
  $("totals").innerHTML = names.filter(s=>cnt[s]||SUBJECTS.includes(s))
    .map(s=>`<span style="background:${color(s)}">${esc(s)} ${APP ? `${fin[s]||0}/` : ""}${cnt[s]||0}</span>`).join("")
    + `<span style="background:#f1f1f1">이번 주 ${APP ? `${totalDone}/${total}교시 완료 (${total?Math.round(100*totalDone/total):0}%)` : `${total}교시`}</span>`;
}
function color(s){
  if(COLORS[s]) return COLORS[s];
  let h = 0; for(const ch of s) h = (h*31 + ch.charCodeAt(0)) % 360;
  return `hsl(${h} 70% 90%)`;
}
function esc(s){ return String(s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])); }

/* ============ 편집 ============ */
let edTarget = null, edPick = null;
function openEdit(d, r){
  const day = weekDates(studyDay())[d], k = dateKey(day)+"|"+r;
  edTarget = {d, r, day, k};
  const curS = subjectAt(day, r), baseS = base[r][d];
  edPick = curS;
  const rt = ROW_TIMES[r];
  $("edTitle").textContent = `${DAYS[d]}요일 ${rt.label}`;
  $("edInfo").textContent = `지금: ${curS || "빈칸"}` + ((k in ovr) ? ` · 원래(매주): ${baseS || "빈칸"}` : "");
  $("edOnceLabel").textContent = `이번 주만 (${md(day)} ${DAYS[d]})`;
  $("edCustom").value = "";
  $("edRevert").hidden = !(k in ovr);
  document.querySelector('input[name=scope][value=once]').checked = true;
  drawChips();
  $("dlgEdit").showModal();
}
function drawChips(){
  const opts = [...SUBJECTS, "학원","운동","저녁", ""];
  if(edPick && !opts.includes(edPick)) opts.splice(SUBJECTS.length, 0, edPick);
  $("edChips").innerHTML = opts.map(s => `<button type="button" data-s="${esc(s)}" class="${s===edPick?'on':''}" style="background:${s?color(s):'#fff'}">${s?esc(s):"빈칸"}</button>`).join("");
}
$("edChips").addEventListener("click", e => {
  const b = e.target.closest("button"); if(!b) return;
  edPick = b.dataset.s; $("edCustom").value = ""; drawChips();
});
$("edCustom").addEventListener("input", e => { const v = e.target.value.trim(); if(v){ edPick = v; drawChips(); } });
$("dlgEdit").addEventListener("close", () => {
  const act = $("dlgEdit").returnValue; if(!edTarget) return;
  const {d, r, k} = edTarget;
  if(act === "save"){
    const scope = document.querySelector('input[name=scope]:checked').value;
    if(scope === "perm"){ base[r][d] = edPick; delete ovr[k]; }
    else { if(edPick === base[r][d]) delete ovr[k]; else ovr[k] = edPick; }
    toast(scope === "perm" ? `매주 ${DAYS[d]} ${ROW_TIMES[r].label} → ${edPick||"빈칸"}` : `이번 주만 → ${edPick||"빈칸"}`);
  }else if(act === "revert"){ delete ovr[k]; toast("원래대로 돌렸어"); }
  edTarget = null; save(); render(); scheduleNative();
});
function onCell(e){
  const c = e.target.closest("[data-chk]");
  if(c && APP){
    const k = c.dataset.chk, g = goalMap()[k];
    if(done[k]){ delete done[k]; if(g && g.done === k) g.done = null; }
    else { done[k] = 1; if(g && !g.done) g.done = k; }   // 교시 완료 = 그 교시 목표도 완료
    save(); render(); return;
  }
  const gc = e.target.closest("[data-goal]");
  if(gc){
    const k = gc.dataset.goal, g = goalMap()[k];
    if(g){ g.done = g.done ? null : k; save(); render(); }
    return;
  }
  if(!editing) return;
  const el = e.target.closest("[data-r]"); if(!el) return;
  openEdit(+el.dataset.d, +el.dataset.r);
}
$("grid").addEventListener("click", onCell);
$("dayList").addEventListener("click", onCell);
$("btnEdit").onclick = () => { editing = !editing; render(); };
$("editDone").onclick = () => { editing = false; render(); };

/* ============ 보기 전환 ============ */
$("tabWeek").onclick = () => { view = "week"; render(); };
$("tabDay").onclick = () => { view = "day"; render(); };
$("dayBtns").addEventListener("click", e => { const b = e.target.closest("button"); if(b){ selDay = +b.dataset.d; render(); } });

/* ============ 설정 ============ */
$("btnSet").onclick = () => {
  document.querySelector(`input[name=mode][value=${set.mode}]`).checked = true;
  $("stStudy").checked = set.study; $("stBreak").checked = set.brk;
  $("stPre").value = String(set.pre); $("stVib").checked = set.vib;
  $("dlgSet").showModal();
};
$("dlgSet").addEventListener("change", () => {
  set.mode = document.querySelector("input[name=mode]:checked").value;
  set.study = $("stStudy").checked; set.brk = $("stBreak").checked;
  set.pre = +$("stPre").value; set.vib = $("stVib").checked;
  save(); render(); scheduleNative();
});
$("stTest").onclick = async () => {
  unlockAudio();
  const LN = nativeLN();
  if(LN){
    try{
      const perm = await LN.requestPermissions();
      if(perm.display !== "granted"){ toast("알림 권한을 허용해줘"); return; }
      if(!channelMade){ await LN.createChannel({id:"tt-alarm", name:"교시 알람", importance:5, visibility:1, vibration:true}); channelMade = true; }
      await LN.schedule({notifications:[{id:999, title:"공부 교시표", body:"🔔 알람 테스트야! (5초 뒤 울림)", channelId:"tt-alarm", schedule:{at:new Date(Date.now()+5000), allowWhileIdle:true}}]});
      toast("5초 뒤에 알림이 와. 화면 꺼도 돼");
    }catch(e){ toast("알림 예약 실패: "+e.message); }
  }else fire("🔔 알람 테스트야!", true);
};
$("stClearOnce").onclick = () => { if(confirm("이번 주만 바꾼 칸을 전부 지울까?")){ ovr = {}; save(); render(); scheduleNative(); toast("지웠어"); } };
$("stReset").onclick = () => { if(confirm("매주 시간표를 처음 상태로 되돌릴까? (이번 주만 바꾼 것도 지워져)")){ base = clone(DEFAULT); ovr = {}; save(); render(); scheduleNative(); toast("처음 시간표로 돌렸어"); } };

/* ============ 목표 창 ============ */
function drawGoals(){
  const gm = goalMap(), where = {};
  for(const [k, g] of Object.entries(gm)) if(!g.done) where[g.id] = k;
  const subs = [...new Set(goals.map(g => g.s))];
  $("glList").innerHTML = subs.length ? subs.map(s => {
    const all = goals.filter(g => g.s === s), left = all.filter(g => !g.done);
    return `<div class="gl-sub"><b style="background:${color(s)}">${esc(s)}</b> <span class="muted">남은 ${left.length} · 끝낸 ${all.length-left.length}</span></div>` +
      left.map(g => `<div class="gl-item"><span class="gl-when">${where[g.id] ? slotLabel(where[g.id]) : "교시 없음"}</span><span class="gl-t">${esc(g.t)}</span><button type="button" class="gl-x" data-del="${g.id}" aria-label="지우기">✕</button></div>`).join("");
  }).join("") : `<div class="muted" style="margin:10px 0">아직 넣은 목표가 없어</div>`;
}
$("btnGoal").onclick = () => { drawGoals(); $("dlgGoals").showModal(); };
$("glList").addEventListener("click", e => {
  const b = e.target.closest("[data-del]"); if(!b) return;
  goals = goals.filter(g => g.id !== b.dataset.del); save(); render(); drawGoals();
});
$("glPaste").onclick = async () => {
  try{ $("glIn").value = await navigator.clipboard.readText(); }catch{ toast("붙여넣기가 막혀 있어. 칸을 길게 눌러 붙여넣어 줘"); }
};
$("glAdd").onclick = () => {
  const list = parseGoals($("glIn").value);
  if(!list.length){ toast("'과목 | 목표' 줄을 못 찾았어"); return; }
  const subs = [...new Set(list.map(g => g.s))];
  if(document.querySelector("input[name=glMode]:checked").value === "replace")
    goals = goals.filter(g => g.done || !subs.includes(g.s));
  list.forEach(g => goals.push({id: gid(), s: g.s, t: g.t, done: null}));
  $("glIn").value = ""; save(); render(); drawGoals();
  toast(subs.map(s => `${s} ${list.filter(g => g.s === s).length}개`).join(", ") + " 넣었어");
};
$("glClearDone").onclick = () => {
  if(confirm("끝낸 목표 기록을 지울까? (남은 목표는 그대로야)")){ goals = goals.filter(g => !g.done); save(); render(); drawGoals(); }
};

/* ============ 알람 ============ */
let audioCtx = null;
function unlockAudio(){
  try{
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if(audioCtx.state === "suspended") audioCtx.resume();
  }catch{}
}
function beep(){
  if(!audioCtx) return;
  const t = audioCtx.currentTime;
  [0, 0.35, 0.7].forEach((o, i) => {
    const osc = audioCtx.createOscillator(), g = audioCtx.createGain();
    osc.type = "sine"; osc.frequency.value = i===2 ? 1046 : 880;
    g.gain.setValueAtTime(0.0001, t+o); g.gain.exponentialRampToValueAtTime(0.4, t+o+0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t+o+0.28);
    osc.connect(g).connect(audioCtx.destination); osc.start(t+o); osc.stop(t+o+0.3);
  });
}
let swReg = null;
async function notify(msg){
  if(!("Notification" in window) || Notification.permission !== "granted") return;
  try{
    if(swReg) await swReg.showNotification("공부 교시표", {body: msg, icon:"icons/icon-192.png", tag:"tt", renotify:true, vibrate:[300,150,300]});
    else new Notification("공부 교시표", {body: msg, icon:"icons/icon-192.png"});
  }catch{}
}
function fire(msg, force){
  if(!set.alarm && !force) return;
  beep();
  if(set.vib && navigator.vibrate) navigator.vibrate([300,150,300,150,300]);
  notify(msg);
  toast(msg, true);
}
// 다가오는 알람 목록 (ms, 문구)
function upcomingEvents(fromMs, toMs){
  const today = studyDay(), ev = [];
  [-1,0,1,2].flatMap(i => slotsOfDay(addDays(today,i))).forEach(x => {
    x.phases.forEach((p, i) => {
      if(p.t === "study"){
        const nth = x.phases.filter(q=>q.t==="study").length > 1 ? ` (${i===0?"1":"2"}세트)` : "";
        if(set.study) ev.push({ms:p.ms, msg:`📖 ${x.s} 공부 시작${nth} · ${fmt(p.a)}~${fmt(p.b)}`});
        if(set.pre && i===0) ev.push({ms:p.ms - set.pre*60000, msg:`⏰ ${set.pre}분 뒤 ${x.s} 교시 시작`});
      }else if(set.brk){
        ev.push({ms:p.ms, msg:`☕ 휴식 ${Math.round((p.end-p.ms)/60000)}분 · ${fmt(p.b)}에 다시 시작`});
      }
    });
  });
  return ev.filter(e => e.ms > fromMs && e.ms <= toMs).sort((a,b)=>a.ms-b.ms);
}
let lastTick = Date.now();
function tick(){
  const now = Date.now();
  // 너무 오래 멈춰 있었으면(화면 꺼짐 등) 지난 알람은 2분 이내 것만 울림
  const from = Math.max(lastTick, now - 120000);
  // 앱(APK)에서는 기기 알림이 대신 울리므로 화면 알람은 끈다 (중복 방지)
  if(set.alarm && !nativeLN()) upcomingEvents(from, now).slice(-1).forEach(e => fire(e.msg));
  lastTick = now;
  render();
}
$("btnAlarm").onclick = async () => {
  unlockAudio();
  set.alarm = !set.alarm; save();
  if(set.alarm){
    if("Notification" in window && Notification.permission === "default"){ try{ await Notification.requestPermission(); }catch{} }
    toast(nativeLN() ? "알람 켰어. 화면이 꺼져도 울려" : "알람 켰어. 이 화면을 켜 둬야 확실하게 울려");
  }else toast("알람 껐어");
  render(); scheduleNative();
};
// 앱 시작 때 오디오 잠금 해제 (첫 터치)
document.addEventListener("pointerdown", unlockAudio, {once:true});

/* ============ APK(Capacitor)용: 기기 알림 예약 ============ */
// Capacitor로 감싸서 APK를 만들면 @capacitor/local-notifications 로 화면이 꺼져도 울리게 예약한다.
function nativeLN(){
  const C = window.Capacitor;
  return (C && C.isNativePlatform && C.isNativePlatform() && C.Plugins && C.Plugins.LocalNotifications) || null;
}
let nativeBusy = null, channelMade = false;
function scheduleNative(){
  if(window.ttScheduleChanged) window.ttScheduleChanged();
  const LN = nativeLN(); if(!LN) return;
  // 여러 번 연달아 불려도 마지막 한 번만 반영되게 이어 붙임
  nativeBusy = (nativeBusy || Promise.resolve()).then(async () => {
    try{
      const pend = await LN.getPending();
      if(pend.notifications.length) await LN.cancel({notifications: pend.notifications.map(n=>({id:n.id}))});
      if(!set.alarm) return;
      const perm = await LN.requestPermissions();
      if(perm.display !== "granted") return;
      if(!channelMade){
        await LN.createChannel({id:"tt-alarm", name:"교시 알람", description:"공부·휴식 시작 알림", importance:5, visibility:1, vibration:!!set.vib, lights:true});
        channelMade = true;
      }
      const now = Date.now();
      const list = upcomingEvents(now, now + 48*3600000).slice(0, 60)
        .map((e, i) => ({id: 1000+i, title:"공부 교시표", body:e.msg, channelId:"tt-alarm",
                         schedule:{at:new Date(e.ms), allowWhileIdle:true}}));
      if(list.length) await LN.schedule({notifications: list});
    }catch(err){ console.warn("native schedule", err); }
  });
}

/* ============ 토스트 ============ */
let toastTimer = null;
function toast(msg, sticky){
  const t = $("toast");
  t.innerHTML = `<span>${esc(msg)}</span>` + (sticky ? `<button type="button">확인</button>` : "");
  t.hidden = false;
  clearTimeout(toastTimer);
  if(sticky) t.querySelector("button").onclick = () => { t.hidden = true; };
  toastTimer = setTimeout(() => { t.hidden = true; }, sticky ? 60000 : 2200);
}

/* ============ 앱(APK)에서 쓰는 연결고리 ============ */
window.TT = {
  getData: () => ({base, ovr, set, done, goals}),
  apply(d){                                            // 서버에서 받은 설정 적용
    if(Array.isArray(d.base) && d.base.length === DEFAULT.length) base = d.base;
    if(d.ovr && typeof d.ovr === "object") ovr = d.ovr;
    if(d.set && typeof d.set === "object") set = Object.assign(set, d.set);
    if(d.done && typeof d.done === "object") done = d.done;
    if(Array.isArray(d.goals)) goals = d.goals;
    store.set("tt.base", base); store.set("tt.ovr", ovr); store.set("tt.set", set); store.set("tt.done", done); store.set("tt.goals", goals);
    render(); scheduleNative(); if(window.ttAfterApply) window.ttAfterApply();
  },
  curState, fmt, render, goalOf: k => goalMap()[k] || null, dateKey, toast, scheduleNative, unlockAudio,
  // 잠금용: 기간 안의 공부/휴식 구간 [{t, ms, end, s}]
  phases(fromMs, toMs){
    const today = studyDay();
    return [-1,0,1,2,3,4,5,6,7].flatMap(i => slotsOfDay(addDays(today,i))).flatMap(x => x.phases)
      .filter(p => p.end > fromMs && p.ms < toMs).map(p => ({t:p.t, ms:p.ms, end:p.end, s:p.slot.s}))
      .sort((a,b) => a.ms - b.ms);
  },
};

/* ============ 시작 ============ */
if(!APP && "serviceWorker" in navigator && location.protocol.startsWith("http")){
  navigator.serviceWorker.register("sw.js").then(r => { swReg = r; }).catch(()=>{});
}
render();
scheduleNative();
setInterval(tick, 1000);
// 다음날로 넘어가면 기기 알림 다시 예약
setInterval(scheduleNative, 6*3600000);
