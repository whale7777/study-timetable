"use strict";
// 서버와 맞춰 쓰는 버전. 서버는 이 숫자보다 낮은 앱 요청을 거부한다 (구 버전 차단)
const TT_VER = 2; window.TT_VER = TT_VER;
/* ============ 기본 데이터 ============ */
const DAYS = ["월","화","수","목","금","토","일"];
const FIXED = ["학원","운동","저녁","학교"];          // 공부가 아닌 고정 일정
const SUBJECTS = ["수학","물리","화학","생물","지구과학","자율"];
const TT_SET = {};                                     // 설정 창 다시 그리기 (앱 코드에서도 부름)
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
let view = "day";
let selDay = dow(studyDay());
let editing = false;
let scrolledOnce = false;

// 선 아이콘 (stroke = currentColor)
const svg = p => `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
const ICON = {
  bell:   svg('<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>'),
  bellX:  svg('<path d="M6 16V11a6 6 0 0 1 9.5-4.9M18 11v5l1.5 2H8"/><path d="M10 20.5a2 2 0 0 0 4 0"/><path d="M4 4l16 16"/>'),
  target: svg('<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4"/><circle cx="12" cy="12" r=".6" fill="currentColor"/>'),
  pen:    svg('<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>'),
  gear:   svg('<circle cx="12" cy="12" r="3"/><path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M5.6 18.4l1.8-1.8M16.6 7.4l1.8-1.8"/>'),
  check:  `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>`,
};
$("btnGoal").innerHTML = ICON.target; $("btnEdit").innerHTML = ICON.pen; $("btnSet").innerHTML = ICON.gear;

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
  const realNow = new Date(now);

  $("hdDate").textContent = `${realNow.getMonth()+1}월 ${realNow.getDate()}일`;
  $("hdDow").textContent = `${DAYS[dow(realNow)]}요일`;
  $("weekInfo").textContent = `${md(wk[0])} – ${md(wk[6])}`;

  // 지금 / 다음
    if(cur){
    const left = Math.max(0, cur.end - now), mm = Math.floor(left/60000), ss = Math.floor(left/1000)%60;
    $("nowVal").innerHTML = `<i class="dot" style="background:${ink(cur.slot.s)}"></i>${esc(cur.slot.s)}${cur.t === "study" ? "" : ` <span class="brk">휴식</span>`}`;
    $("nowSub").innerHTML = `<span class="mono">${fmt(cur.a)}–${fmt(cur.b)}</span> · <span class="mono">${mm}:${pad(ss)}</span> 남음`;
    $("nowBar").style.width = (100*(now-cur.ms)/(cur.end-cur.ms)).toFixed(1)+"%";
  }else if(fixedNow){
    $("nowVal").textContent = fixedNow.s;
    $("nowSub").innerHTML = `<span class="mono">${fmt(fixedNow.end)}</span>까지`;
    $("nowBar").style.width = "0";
  }else{
    $("nowVal").textContent = "쉬는 시간";
    $("nowSub").textContent = "지금은 교시가 없어";
    $("nowBar").style.width = "0";
  }
  if(next){
    const mins = Math.round((next.ms-now)/60000);
    $("nextVal").innerHTML = `<i class="dot" style="background:${ink(next.slot.s)}"></i>${esc(next.slot.s)}`;
    $("nextSub").innerHTML = `${next.slot.d === dow(today) && dateKey(next.slot.day) === dateKey(today) ? "" : DAYS[next.slot.d] + " "}<span class="mono">${fmt(next.a)}</span> · ${mins>=60 ? Math.floor(mins/60)+"시간 "+(mins%60)+"분" : mins+"분"} 뒤`;
  }else{ $("nextVal").textContent = "-"; $("nextSub").textContent = ""; }
  const curG = cur && gm[dateKey(cur.slot.day)+"|"+cur.slot.r];
  const nextG = next && gm[dateKey(next.slot.day)+"|"+next.slot.r];
  $("nowGoal").hidden = !curG; if(curG){ $("nowGoal").textContent = curG.t; $("nowGoal").classList.toggle("gd", !!curG.done); }
  $("nextGoal").hidden = !nextG; if(nextG) $("nextGoal").textContent = nextG.t;

  $("btnAlarm").innerHTML = set.alarm ? ICON.bell : ICON.bellX;
  $("btnAlarm").classList.toggle("on", set.alarm);
  $("btnAlarm").setAttribute("aria-label", set.alarm ? "알람 켜짐" : "알람 꺼짐");
  $("btnEdit").classList.toggle("on", editing);
  $("editHint").hidden = !editing;
  document.body.classList.toggle("editing", editing);

  $("tabWeek").classList.toggle("on", view==="week");
  $("tabDay").classList.toggle("on", view==="day");
  $("weekView").hidden = view!=="week";
  $("dayView").hidden = view!=="day";

  // 주간 표
  let h = "<thead><tr><th class='t'></th>" + wk.map((dt,i)=>`<th class="${i===td?'today':''}"><span>${DAYS[i]}</span><b>${dt.getDate()}</b></th>`).join("") + "</tr></thead><tbody>";
  ROW_TIMES.forEach((rt, r) => {
    h += `<tr><td class="t">${rt.label.replace("시","")}</td>`;
    wk.forEach((dt, d) => {
      const x = slotOf(dt, r), k = dateKey(dt)+"|"+r, isOvr = k in ovr;
      const isCur = cur && cur.slot.r===r && dateKey(cur.slot.day)===dateKey(dt);
      const g = x && !x.fixed && gm[k];
      const isDone = x && !x.fixed && (APP ? done[k] : g && g.done);
      const cls = [d===td?"today":"", isOvr?"ovr":""].join(" ");
      let inner = "";
      if(x && x.fixed){
        inner = (r>0 && subjectAt(dt, r-1)===x.s) ? `<div class="ev fx cont"></div>` : `<div class="ev fx">${esc(x.s)}</div>`;
      }else if(x){
        inner = `<div class="ev ${isCur?'cur':''} ${isDone?'done':''}" style="--f:${color(x.s)};--k:${ink(x.s)}"><b>${esc(x.s)}</b><span class="mono">${fmt(x.a)}</span>${g?`<span class="g">${esc(g.t)}</span>`:""}</div>`;
      }
      h += `<td class="${cls}" data-d="${d}" data-r="${r}">${inner}</td>`;
    });
    h += "</tr>";
  });
  $("grid").innerHTML = h + "</tbody>";

  // 하루 보기
  $("dayBtns").innerHTML = wk.map((dt,i)=>`<button class="${i===selDay?'on':''} ${i===td?'today':''}" data-d="${i}"><span>${DAYS[i]}</span><b>${dt.getDate()}</b></button>`).join("");
  const day = wk[selDay], t0 = day.getTime(), isToday = selDay === td;
  let dh = "", lineDone = !isToday;
  const nowLine = () => `<div class="nowline"><span class="mono">${fmt((now - t0)/60000)}</span></div>`;
  for(let r=0; r<ROW_TIMES.length; r++){
    const x = slotOf(day, r); if(!x) continue;
    if(x.fixed && r>0 && subjectAt(day, r-1)===x.s) continue;
    const end = x.fixed ? mergedFixedEnd(day, r) : x.b;
    const isCur = cur && cur.slot.r===r && dateKey(cur.slot.day)===dateKey(day);
    if(!lineDone && !isCur && t0 + x.a*60000 > now){ dh += nowLine(); lineDone = true; }
    if(isCur) lineDone = true;
    const isPast = !isCur && t0 + end*60000 < now;
    const k = dateKey(day)+"|"+r, isOvr = k in ovr;
    const g = !x.fixed && gm[k];
    const isDone = !x.fixed && (APP ? !!done[k] : !!(g && g.done));
    const chk = x.fixed ? "" :
      (APP ? `<button type="button" class="chk ${isDone?'on':''}" data-chk="${k}" aria-label="완료">${ICON.check}</button>`
           : g ? `<button type="button" class="chk ${g.done?'on':''}" data-goal="${k}" aria-label="목표 완료">${ICON.check}</button>` : "") || `<span></span>`;
    const prog = isCur ? `<i class="prog" style="width:${(100*(now-cur.ms)/(cur.end-cur.ms)).toFixed(1)}%"></i>` : "";
    dh += `<div class="item ${x.fixed?'fx':''} ${isCur?'cur':''} ${isPast&&!isDone?'past':''} ${isOvr?'ovr':''} ${isDone?'done':''}" data-d="${selDay}" data-r="${r}">
      <div class="tm mono">${fmt(x.a)}<small>${fmt(end)}</small></div>
      <div class="blk" style="--f:${x.fixed?'transparent':color(x.s)};--k:${x.fixed?'var(--sub)':ink(x.s)}">${prog}
        <div class="bh"><b>${esc(x.s)}</b>${x.fixed?"":`<span class="ph">${set.mode==="pomo"?"25·5·25·5":"50·10"}</span>`}</div>
        ${g?`<div class="bg">${esc(g.t)}</div>`:""}
      </div>${chk}</div>`;
  }
  if(!lineDone) dh += nowLine();
  $("dayList").innerHTML = dh || `<div class="muted pad">이날은 교시가 없어</div>`;
  if(view === "day" && !scrolledOnce){
    const c = document.querySelector("#dayList .cur, #dayList .nowline");
    if(c){ scrolledOnce = true; setTimeout(() => c.scrollIntoView({block:"center"}), 50); }
  }

  // 이번 주 합계
  const cnt = {}, fin = {}; let total = 0, totalDone = 0;
  wk.forEach(dt => slotsOfDay(dt).forEach(x => {
    if(x.fixed) return;
    const k = dateKey(dt)+"|"+x.r;
    cnt[x.s]=(cnt[x.s]||0)+1; total++;
    if(APP ? done[k] : (gm[k] && gm[k].done)){ fin[x.s]=(fin[x.s]||0)+1; totalDone++; }
  }));
  const names = [...SUBJECTS, ...Object.keys(cnt).filter(s=>!SUBJECTS.includes(s))].filter(s => cnt[s]);
  $("totals").innerHTML = `<div class="tot-h"><span>이번 주</span><b class="mono">${APP ? `${totalDone}/${total}` : total}</b><span>교시</span></div>`
    + `<div class="tot-l">` + names.map(s=>`<span><i class="dot" style="background:${ink(s)}"></i>${esc(s)} <b class="mono">${APP ? `${fin[s]||0}/` : ""}${cnt[s]}</b></span>`).join("") + `</div>`;
}
// 과목 색: 칸 바탕(f) + 글자·점(k)
const PALETTE = {수학:["#e3ebfa","#2754b8"],물리:["#fbe5dc","#b2431c"],화학:["#efe4f6","#7a3aa0"],생물:["#e0f1e6","#25744a"],
                 지구과학:["#f5eccb","#8a6a0c"],자율:["#ececec","#4a4a4a"]};
function hue(s){ let h = 0; for(const ch of s) h = (h*31 + ch.charCodeAt(0)) % 360; return h; }
function color(s){ return PALETTE[s] ? PALETTE[s][0] : FIXED.includes(s) ? "#f2f2f2" : `hsl(${hue(s)} 55% 92%)`; }
function ink(s){ return PALETTE[s] ? PALETTE[s][1] : FIXED.includes(s) ? "#8a8a8a" : `hsl(${hue(s)} 50% 35%)`; }
function esc(s){ return String(s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])); }

/* ============ 편집 ============ */
let edTarget = null, edPick = null;
function openEdit(d, r){
  const day = weekDates(studyDay())[d], k = dateKey(day)+"|"+r;
  edTarget = {d, r, day, k};
  const curS = subjectAt(day, r), baseS = base[r][d];
  edPick = curS;
  const rt = ROW_TIMES[r];
  $("edTitle").textContent = `${DAYS[d]} ${md(day)} · ${rt.label}`;
  $("edInfo").textContent = (k in ovr) ? `매주 원래 칸: ${baseS || "빈칸"}` : "";
  $("edOnceLabel").textContent = `이번 주만`;
  $("edCustom").value = "";
  $("edRevert").hidden = !(k in ovr);
  document.querySelector('input[name=scope][value=once]').checked = true;
  drawChips();
  $("dlgEdit").showModal();
}
function drawChips(){
  const opts = [...SUBJECTS, "학원","운동","저녁", ""];
  if(edPick && !opts.includes(edPick)) opts.splice(SUBJECTS.length, 0, edPick);
  $("edChips").innerHTML = opts.map(s => `<button type="button" data-s="${esc(s)}" class="${s===edPick?'on':''}" style="--f:${s?color(s):'#fff'};--k:${s?ink(s):'var(--sub)'}">${s?esc(s):"비우기"}</button>`).join("");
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

/* ============ 설정 (목록 → 항목별 화면) ============ */
function goPane(name){
  document.querySelectorAll("#dlgSet .pane").forEach(p => { p.hidden = p.dataset.pane !== name; });
  drawSet();
  if(window.ttOnPane) window.ttOnPane(name);
}
function drawSet(){
  $("vMode").textContent = set.mode === "pomo" ? "뽀모도로" : "50 + 10";
  $("vAlarm").textContent = set.alarm ? "켜짐" : "꺼짐";
  document.querySelectorAll("#dlgSet [data-mode]").forEach(b => b.classList.toggle("on", b.dataset.mode === set.mode));
  $("stOn").checked = set.alarm; $("stStudy").checked = set.study; $("stBreak").checked = set.brk; $("stVib").checked = set.vib;
  document.querySelectorAll("#stPre [data-pre]").forEach(b => b.classList.toggle("on", +b.dataset.pre === set.pre));
  $("alarmWhen").classList.toggle("off", !set.alarm);
}
TT_SET.drawSet = drawSet;
$("btnSet").onclick = () => { goPane("main"); $("dlgSet").showModal(); };
$("dlgSet").addEventListener("click", e => {
  const go = e.target.closest("[data-go]"); if(go){ goPane(go.dataset.go); return; }
  if(e.target.closest("[data-back]")){ goPane("main"); return; }
  if(e.target.closest("[data-close]")){ $("dlgSet").close(); return; }
  const m = e.target.closest("[data-mode]");
  if(m){ set.mode = m.dataset.mode; save(); render(); scheduleNative(); drawSet(); return; }
  const p = e.target.closest("[data-pre]");
  if(p){ set.pre = +p.dataset.pre; save(); scheduleNative(); drawSet(); }
});
$("stOn").onchange = e => { if(e.target.checked !== set.alarm) $("btnAlarm").click(); };
$("stStudy").onchange = e => { set.study = e.target.checked; save(); scheduleNative(); };
$("stBreak").onchange = e => { set.brk = e.target.checked; save(); scheduleNative(); };
$("stVib").onchange = e => { set.vib = e.target.checked; save(); scheduleNative(); };
$("stTest").onclick = async () => {
  unlockAudio();
  const LN = nativeLN();
  if(LN){
    try{
      const perm = await LN.requestPermissions();
      if(perm.display !== "granted"){ toast("알림 권한을 허용해줘"); return; }
      if(!channelMade){ await LN.createChannel({id:"tt-alarm", name:"교시 알람", importance:5, visibility:1, vibration:true}); channelMade = true; }
      await LN.schedule({notifications:[{id:999, title:"공부 교시표", body:"알람 테스트야 (5초 뒤 울림)", channelId:"tt-alarm", schedule:{at:new Date(Date.now()+5000), allowWhileIdle:true}}]});
      toast("5초 뒤에 알림이 와. 화면 꺼도 돼");
    }catch(e){ toast("알림 예약 실패: "+e.message); }
  }else fire("알람 테스트야", true);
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
    return `<div class="list-h"><i class="dot" style="background:${ink(s)}"></i>${esc(s)}<span class="muted">남은 ${left.length} · 끝낸 ${all.length-left.length}</span></div><div class="list">` +
      (left.map(g => `<div class="li gl-item"><span class="gl-when mono">${where[g.id] ? slotLabel(where[g.id]) : "교시 없음"}</span><span class="gl-t">${esc(g.t)}</span><button type="button" class="x" data-del="${g.id}" aria-label="지우기">×</button></div>`).join("") || `<div class="li muted">남은 목표 없음</div>`) + `</div>`;
  }).join("") : `<div class="empty">아직 넣은 목표가 없어</div>`;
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
// 창 바깥(어두운 부분) 누르면 닫기
document.querySelectorAll("dialog.sheet").forEach(d => d.addEventListener("click", e => { if(e.target === d) d.close(); }));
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
        if(set.study) ev.push({ms:p.ms, msg:`${x.s} 공부 시작${nth} · ${fmt(p.a)}~${fmt(p.b)}`});
        if(set.pre && i===0) ev.push({ms:p.ms - set.pre*60000, msg:`${set.pre}분 뒤 ${x.s} 교시 시작`});
      }else if(set.brk){
        ev.push({ms:p.ms, msg:`휴식 ${Math.round((p.end-p.ms)/60000)}분 · ${fmt(p.b)}에 다시 시작`});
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
  render(); scheduleNative(); drawSet();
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
  getData: () => ({base, ovr, set, done, goals, lock: window.ttLockData ? window.ttLockData() : undefined}),
  apply(d){                                            // 서버에서 받은 설정 적용
    if(Array.isArray(d.base) && d.base.length === DEFAULT.length) base = d.base;
    if(d.ovr && typeof d.ovr === "object") ovr = d.ovr;
    if(d.set && typeof d.set === "object") set = Object.assign(set, d.set);
    if(d.done && typeof d.done === "object") done = d.done;
    if(Array.isArray(d.goals)) goals = d.goals;
    if(d.lock && window.ttApplyLock) window.ttApplyLock(d.lock);   // 잠금 설정 (앱: 잠금 켜진 폰은 느슨해지는 변경을 보류)
    store.set("tt.base", base); store.set("tt.ovr", ovr); store.set("tt.set", set); store.set("tt.done", done); store.set("tt.goals", goals);
    render(); scheduleNative(); if(window.ttAfterApply) window.ttAfterApply();
  },
  curState, fmt, render, goPane, drawSet, ICON, goalOf: k => goalMap()[k] || null, dateKey, toast, scheduleNative, unlockAudio,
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
