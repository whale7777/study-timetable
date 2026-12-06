"use strict";
// 서버와 맞춰 쓰는 버전. 서버는 이 숫자보다 낮은 앱 요청을 거부한다 (구 버전 차단)
const TT_VER = 3; window.TT_VER = TT_VER;
/* ============ 기본 데이터 ============ */
const DAYS = ["월","화","수","목","금","토","일"];
const FIXED = ["학원","운동","저녁","학교","취침"];          // 공부가 아닌 고정 일정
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
// 공부 기록 (타이머로 잰 것): {id: {s:과목, a:시작ms, b:끝ms}} — 기기끼리 합쳐짐
let studyLog = store.get("tt.log", {});
if(!studyLog || typeof studyLog !== "object" || Array.isArray(studyLog)) studyLog = {};
// 시간표 형태별 데이터: baseFull = 하루 전체 1시간 칸, free = 요일별 자유 일정 [{id,s,a,b}], ovrFree = 날짜별 이번 주만
let baseFull = store.get("tt.baseFull", null);
let free = store.get("tt.free", null);
let ovrFree = store.get("tt.ovrFree", {});
const save = () => {
  store.set("tt.base", base); store.set("tt.ovr", ovr); store.set("tt.set", set); store.set("tt.done", done);
  store.set("tt.goals", goals); store.set("tt.baseFull", baseFull); store.set("tt.free", free); store.set("tt.ovrFree", ovrFree);
  store.set("tt.subjects", subjects); store.set("tt.log", studyLog);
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
// 03시 전 새벽은 전날. 03시 ~ 다음 첫 교시(밤 칸)도 전날 밤으로 침
const dayCut = () => 180;
function studyDay(now = new Date()){
  let day = midnight(now);
  const m = now.getHours()*60 + now.getMinutes();
  if(m < dayCut()) return addDays(day, -1);
  try{ if(m < nightEnd(addDays(day, -1))) day = addDays(day, -1); }catch(e){}
  return day;
}
function weekDates(day){ const mon = addDays(day, -dow(day)); return DAYS.map((_,i)=>addDays(mon,i)); }

// 오래된 '이번 주만' 기록 정리
(function cleanOvr(){
  const cut = dateKey(addDays(studyDay(), -14));
  for(const k of Object.keys(ovr)) if(k.split("|")[0] < cut) delete ovr[k];
  for(const k of Object.keys(ovrFree)) if(k < cut) delete ovrFree[k];
  const cut2 = dateKey(addDays(studyDay(), -56));
  for(const k of Object.keys(done)) if(k.split("|")[0] < cut2) delete done[k];
  goals = goals.filter(g => !g.done || g.done.split("|")[0] >= cut2);
  store.set("tt.ovr", ovr); store.set("tt.done", done); store.set("tt.goals", goals); store.set("tt.ovrFree", ovrFree);
})();

/* ============ 시간표 형태 ============ */
// school: 학교 시간은 비움(처음 시간표) · full: 하루 전체 1시간 칸(방학용) · free: 요일별 자유 일정
const LAYOUTS = {school:"학교 시간 비우기", full:"하루 전체 1시간 칸", free:"자유 일정"};
const FULL_TIMES = Array.from({length:21}, (_, i) => i + 6).map(h => ({label: pad(h%24) + "시", hour: h}));   // 06시 ~ 다음날 02시
const layout = () => LAYOUTS[set.layout] ? set.layout : "school";
/* 과목 목록: {n:이름, c:색, k:"study"(공부)|"fixed"(일정), lock:공부 잠금 여부} — 사용자가 추가·수정 */
const SWATCH = {blue:["#e3ebfa","#2754b8"], orange:["#fbe5dc","#b2431c"], purple:["#efe4f6","#7a3aa0"], green:["#e0f1e6","#25744a"],
  yellow:["#f5eccb","#8a6a0c"], gray:["#ececec","#4a4a4a"], red:["#fbe1e1","#b4232a"], teal:["#dcf1ef","#1d6f68"],
  pink:["#fbe3ef","#a3336c"], brown:["#efe6dc","#6e4b2a"], navy:["#e1e5f2","#283a73"], plain:["#f2f2f2","#8a8a8a"]};
const DEFAULT_SUBJECTS = [
  {n:"수학",c:"blue",k:"study",lock:true},{n:"물리",c:"orange",k:"study",lock:true},{n:"화학",c:"purple",k:"study",lock:true},
  {n:"생물",c:"green",k:"study",lock:true},{n:"지구과학",c:"yellow",k:"study",lock:true},{n:"자율",c:"gray",k:"study",lock:true},
  {n:"학원",c:"plain",k:"fixed",lock:false},{n:"운동",c:"plain",k:"fixed",lock:false},{n:"저녁",c:"plain",k:"fixed",lock:false},{n:"학교",c:"plain",k:"fixed",lock:false},
  {n:"취침",c:"navy",k:"fixed",lock:false}];
let subjects = store.get("tt.subjects", null);
if(!Array.isArray(subjects) || !subjects.length) subjects = clone(DEFAULT_SUBJECTS);
if(!localStorage.getItem("tt.sleepSubj")){     // 예전 목록엔 '취침'이 없음 → 한 번만 넣어 줌
  if(!subjects.some(x => x.n === "취침")) subjects.push({n:"취침",c:"navy",k:"fixed",lock:false});
  localStorage.setItem("tt.sleepSubj", "1"); store.set("tt.subjects", subjects);
}
const subj = s => subjects.find(x => x.n === s) || null;
// 목록에 없는 이름(직접 입력)은 공부·잠금으로 봄. 단 예전 고정 일정 이름은 일정
const isStudy = s => !!s && (subj(s) ? subj(s).k === "study" : !FIXED.includes(s));
const locks = s => isStudy(s) && (subj(s) ? subj(s).lock !== false : true);

// 하루 전체 칸 처음값: 평일 낮은 '학교', 저녁·밤은 지금 시간표 그대로, 주말 아침 칸은 9시로
function defaultFull(){
  const g = FULL_TIMES.map(() => Array(7).fill(""));
  FULL_TIMES.forEach((rt, r) => { for(let d=0; d<5; d++) if(rt.hour >= 8 && rt.hour < (d === 2 ? 15 : 17)) g[r][d] = "학교"; });
  ROW_TIMES.forEach((rt, i) => {
    const r = rt.hour != null ? FULL_TIMES.findIndex(x => x.hour === rt.hour) : FULL_TIMES.findIndex(x => x.hour === 9);
    if(r >= 0) for(let d=0; d<7; d++) if(base[i][d]) g[r][d] = base[i][d];
  });
  return g;
}
// 자유 일정 처음값: 지금(학교 시간 비우기) 시간표를 시간 그대로 옮김
function defaultFree(){
  return DAYS.map((_, d) => {
    const out = [];
    ROW_TIMES.forEach((rt, r) => {
      const s = base[r][d]; if(!s) return;
      const a = rt.start != null ? rt.start : rt.hour*60 + ((isStudy(s) && LATE[d] && rt.hour >= 22) ? 10 : 0);
      const last = out[out.length-1];
      if(!isStudy(s) && last && last.s === s && last.b === (rt.start ?? rt.hour*60)){ last.b += 60; return; }
      out.push({id: Math.random().toString(36).slice(2, 8), s, a, b: isStudy(s) ? a + 50 : a + 60});
    });
    return out;
  });
}
if(Array.isArray(baseFull) && baseFull.length > FULL_TIMES.length) baseFull = baseFull.slice(0, FULL_TIMES.length);   // 잠깐 있던 26줄 → 21줄
if(!Array.isArray(baseFull) || baseFull.length !== FULL_TIMES.length) baseFull = null;
if(!Array.isArray(free) || free.length !== 7) free = null;
function ensureLayoutData(){
  if(!baseFull) baseFull = defaultFull();
  if(!free) free = defaultFree();
}
ensureLayoutData();

/* ============ 교시 계산 ============ */
const gridRows = () => layout() === "full" ? FULL_TIMES : ROW_TIMES;
const gridBase = () => layout() === "full" ? baseFull : base;
// 칸 키: 처음 시간표는 예전과 같은 "날짜|r" (완료·목표 기록 유지), 나머지는 형태별 접두어
const gkey = (day, r) => dateKey(day) + "|" + (layout() === "full" ? "f" + r : r);
function subjectAt(day, r){
  const k = gkey(day, r);
  return (k in ovr) ? ovr[k] : ((gridBase()[r] || [])[dow(day)] || "");
}
function studyPhases(a){
  return set.mode === "pomo"
    ? [{t:"study",a,b:a+25},{t:"break",a:a+25,b:a+30},{t:"study",a:a+30,b:a+55},{t:"break",a:a+55,b:a+60}]
    : [{t:"study",a,b:a+50},{t:"break",a:a+50,b:a+60}];
}
// 1시간 칸 하나 (학교 시간 비우기 / 하루 전체)
function slotOf(day, r){
  const s = subjectAt(day, r);
  if(!s) return null;
  const d = dow(day), rt = gridRows()[r], key = gkey(day, r);
  const t = rt.start != null ? rt.start : rt.hour*60;
  if(!isStudy(s)) return {s, r, d, key, a: t, b: t + 60, phases: [], fixed: true};
  const a = rt.start != null ? rt.start : rt.hour*60 + ((LATE[d] && rt.hour >= 22) ? 10 : 0);
  return {s, r, d, key, a, b: set.mode === "pomo" ? a+55 : a+50, phases: studyPhases(a), fixed: false};
}
function freeList(day){ const k = dateKey(day); return (k in ovrFree) ? ovrFree[k] : ((free && free[dow(day)]) || []); }
// 그날 교시 목록 (시간 순). 이어지는 고정 일정(학원 18~22 등)은 하나로 합침
/* 밤 칸: 03시부터 다음 날 첫 교시 전까지 1시간 칸. 처음엔 전부 '취침'(잠금 없음), 칸마다 바꿀 수 있음
   매주 칸 = set.night[요일][i] (i=0 → 03시), 이번 주만 = ovr["날짜|n" + i] */
const NIGHT_H0 = 3, NIGHT_N = 6;            // 03시 ~ 08시
const nkey = (day, i) => dateKey(day) + "|n" + i;
const nightBase = (d, i) => { const n = set.night && set.night[d]; return n && n[i] != null ? n[i] : "취침"; };
function nightSubj(day, i){ const k = nkey(day, i); return (k in ovr) ? ovr[k] : nightBase(dow(day), i); }
// 밤 칸이 끝나는 시각(다음 날 기준 분): 다음 날 첫 교시 시작, 없으면 08시. 04~09시 사이 (학교 가는 날 오전까지 늘어나지 않게)
function nightEnd(day){
  const first = slotsOfDay(addDays(day, 1), true)[0];
  const e = first ? first.a : 480;
  return Math.max(240, Math.min(540, e));
}
function nightRows(day){
  const main = slotsOfDay(day, true), last = main.length ? main[main.length-1].b : 0;
  const end = 1440 + nightEnd(day), out = [];
  for(let i=0; i<NIGHT_N; i++){
    let a = 1440 + (NIGHT_H0 + i)*60, b = Math.min(a + 60, end);
    a = Math.max(a, last);
    if(b - a >= 5) out.push({i, a, b, h: NIGHT_H0 + i});
  }
  return out;
}
function slotsOfDay(day, mainOnly){
  const out = [], t0 = day.getTime();
  if(!mainOnly){
    const res = slotsOfDay(day, true);
    res.forEach(x => out.push(x));
    let prev = null;
    nightRows(day).forEach(n => {
      const s = nightSubj(day, n.i);
      if(!s){ prev = null; return; }
      if(!isStudy(s)){
        if(prev && prev.s === s && prev.b === n.a){ prev.b = n.b; return; }
        prev = {s, d: dow(day), key: nkey(day, n.i), ni: n.i, a: n.a, b: n.b, phases: [], fixed: true, night: true, day, ms: t0 + n.a*60000};
        out.push(prev); return;
      }
      prev = null;
      const ph = studyPhases(n.a).filter(p => p.a < n.b).map(p => Object.assign(p, {b: Math.min(p.b, n.b)}));
      const x = {s, d: dow(day), key: nkey(day, n.i), ni: n.i, a: n.a, b: Math.min(n.b, ph.length ? ph[0].b : n.b), phases: ph, fixed: false, night: true, day, ms: t0 + n.a*60000};
      ph.forEach(p => { p.ms = t0 + p.a*60000; p.end = t0 + p.b*60000; p.slot = x; });
      out.push(x);
    });
    return out;
  }
  const add = x => {
    x.day = day; x.ms = t0 + x.a*60000;
    x.phases.forEach(p => { p.ms = t0 + p.a*60000; p.end = t0 + p.b*60000; p.slot = x; });
    out.push(x);
  };
  if(layout() === "free"){
    freeList(day).filter(p => p.s && p.b > p.a).slice().sort((x, y) => x.a - y.a).forEach(p => {
      const fixed = !isStudy(p.s);
      add({s: p.s, id: p.id, d: dow(day), key: dateKey(day) + "|p" + p.id, a: p.a, b: p.b, fixed,
           phases: fixed ? [] : [{t:"study", a: p.a, b: p.b}]});
    });
    return out;
  }
  const rows = gridRows();
  for(let r=0; r<rows.length; r++){
    const x = slotOf(day, r); if(!x) continue;
    if(x.fixed){
      if(r > 0 && subjectAt(day, r-1) === x.s) continue;
      for(let k=r+1; k<rows.length && subjectAt(day, k) === x.s; k++) x.b = slotOf(day, k).b;
    }
    add(x);
  }
  return out;
}
const slotByKey = (day, k) => slotsOfDay(day).find(x => x.key === k) || null;

/* 밤 칸 그리기: 평소엔 얇은 막대 + '자세히 보기'만, 누르면 1시간 칸이 펼쳐짐 */
let nightOpen = localStorage.getItem("tt.nightOpen") === "1";
const fxCol = s => { const x = subj(s); return x && x.c !== "plain" && SWATCH[x.c]; };
function nightBar(label){
  return `<div class="nbar ${nightOpen ? "open" : ""}"><i></i><button type="button" data-nt>${nightOpen ? "접기" : "자세히 보기"}</button>${label ? `<span class="mono">${label}</span>` : ""}<i></i></div>`;
}
function nightGrid(wk, td, cur, gm){
  const rows = wk.map(dt => nightRows(dt));
  const range = rows.flat();
  if(!range.length) return "";
  let h = `<tr class="nbar-tr"><td colspan="8">${nightBar("03시 ~ 첫 교시")}</td></tr>`;
  if(!nightOpen) return h;
  for(let i=0; i<NIGHT_N; i++){
    if(!rows.some(r => r.some(n => n.i === i))) continue;
    h += `<tr class="nrow"><td class="t">${pad(NIGHT_H0 + i)}</td>`;
    wk.forEach((dt, d) => {
      const n = rows[d].find(n => n.i === i);
      if(!n){ h += `<td class="na ${d===td?'today':''}"></td>`; return; }
      const k = nkey(dt, i), s0 = nightSubj(dt, i), isOvr = k in ovr;
      let inner = "";
      if(s0 && !isStudy(s0)){
        const c = fxCol(s0);
        inner = (n.i > 0 && rows[d].some(m => m.i === i-1) && nightSubj(dt, i-1) === s0) ? `<div class="ev fx cont ${c?'col':''}" ${c?`style="--f:${c[0]};--k:${c[1]}"`:""}></div>`
          : `<div class="ev fx ${c?'col':''}" ${c?`style="--f:${c[0]};--k:${c[1]}"`:""}>${esc(s0)}</div>`;
      }else if(s0){
        const g = gm[k], isCur = cur && cur.slot.key === k, isDone = APP ? done[k] : g && g.done;
        inner = `<div class="ev ${isCur?'cur':''} ${isDone?'done':''}" style="--f:${color(s0)};--k:${ink(s0)}"><b>${esc(s0)}</b><span class="mono">${fmt(n.a)}</span>${g?`<span class="g">${esc(g.t)}</span>`:""}</div>`;
      }
      h += `<td class="${d===td?'today':''} ${isOvr?'ovr':''}" data-d="${d}" data-n="${i}">${inner}</td>`;
    });
    h += "</tr>";
  }
  return h;
}
function nightDay(day, d, cur, gm, now){
  const rows = nightRows(day);
  if(!rows.length) return "";
  const t0 = day.getTime();
  let h = nightBar(`${fmt(rows[0].a)} – ${fmt(rows[rows.length-1].b)}`);
  if(!nightOpen) return h;
  for(const n of rows){
    const k = nkey(day, n.i), s0 = nightSubj(day, n.i), isOvr = k in ovr;
    const fixed = !s0 || !isStudy(s0);
    const isCur = now >= t0 + n.a*60000 && now < t0 + n.b*60000;
    const isPast = !isCur && t0 + n.b*60000 < now;
    const g = !fixed && gm[k], isDone = !fixed && (APP ? !!done[k] : !!(g && g.done));
    const c = fixed && s0 && fxCol(s0);
    const chk = fixed ? `<span></span>` :
      (APP ? `<button type="button" class="chk ${isDone?'on':''}" data-chk="${k}" aria-label="완료">${ICON.check}</button>`
           : g ? `<button type="button" class="chk ${g.done?'on':''}" data-goal="${k}" aria-label="목표 완료">${ICON.check}</button>` : `<span></span>`);
    const prog = isCur ? `<i class="prog" style="width:${(100*(now - t0 - n.a*60000)/((n.b-n.a)*60000)).toFixed(1)}%"></i>` : "";
    const f = fixed ? (c ? c[0] : "transparent") : color(s0), kk = fixed ? (c ? c[1] : "var(--sub)") : ink(s0);
    const ph = !s0 ? "" : fixed ? (s0 === "취침" ? "잠금 해제" : "") : (set.mode==="pomo" ? "25·5·25·5" : "50·10");
    h += `<div class="item night ${fixed?'fx':''} ${c?'col':''} ${isCur?'cur':''} ${isPast&&!isDone?'past':''} ${isOvr?'ovr':''} ${isDone?'done':''}" data-d="${d}" data-n="${n.i}" data-k="${k}">
      <div class="tm mono">${fmt(n.a)}<small>${fmt(n.b)}</small></div>
      <div class="blk" style="--f:${f};--k:${kk}">${prog}
        <div class="bh"><b>${s0 ? esc(s0) : "빈칸"}</b>${ph?`<span class="ph">${ph}</span>`:""}</div>
        ${g?`<div class="bg">${esc(g.t)}</div>`:""}
      </div>${chk}</div>`;
  }
  return h;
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
      const k = x.key;
      if(m[k] || done[k] || x.ms + (x.b - x.a)*60000 <= now) continue;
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
  const [ds] = k.split("|"), [y, mo, d] = ds.split("-").map(Number), day = new Date(y, mo-1, d);
  const x = slotByKey(day, k), real = addDays(day, x ? Math.floor(x.a/1440) : 0);   // 자정 넘은 교시는 실제 날짜로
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
    for(const dd of [today, addDays(today, -1), addDays(today, 1)]){
      const x = slotsOfDay(dd).find(x => x.fixed && now >= x.ms && now < dd.getTime() + x.b*60000);
      if(x){ fixedNow = {s: x.s, end: x.b}; break; }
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
    $("nowVal").innerHTML = esc(fixedNow.s) + (fixedNow.s === "취침" ? ` <span class="brk">잠금 해제</span>` : "");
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
  const curG = cur && gm[cur.slot.key];
  const nextG = next && gm[next.slot.key];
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

  // 주간 표: 1시간 칸 형태는 표, 자유 일정은 시간 축 달력
  const FREE = layout() === "free";
  $("grid").hidden = FREE; $("freeWeek").hidden = !FREE;
  const head = wk.map((dt,i)=>`<span class="${i===td?'today':''}" data-d="${i}"><span>${DAYS[i]}</span><b>${dt.getDate()}</b></span>`).join("");
  if(!FREE){
    const rows = gridRows();
    let h = "<thead><tr><th class='t'></th>" + wk.map((dt,i)=>`<th class="${i===td?'today':''}"><span>${DAYS[i]}</span><b>${dt.getDate()}</b></th>`).join("") + "</tr></thead><tbody>";
    rows.forEach((rt, r) => {
      h += `<tr><td class="t">${rt.label.replace("시","")}</td>`;
      wk.forEach((dt, d) => {
        const x = slotOf(dt, r), k = gkey(dt, r), isOvr = k in ovr;
        const isCur = cur && cur.slot.key === k;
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
    h += nightGrid(wk, td, cur, gm);
    $("grid").innerHTML = h + "</tbody>";
  }else{
    const days = wk.map(dt => slotsOfDay(dt));
    const all = days.flat();
    const lo = Math.floor(Math.min(9*60, ...all.map(x => x.a)) / 60) * 60;
    const hi = Math.ceil(Math.max(22*60, ...all.map(x => x.b)) / 60) * 60;
    const K = 0.8, H = (hi - lo) * K;
    let hours = "";
    for(let m = lo; m < hi; m += 60) hours += `<span style="top:${(m-lo)*K}px">${pad(Math.floor(m/60)%24)}</span>`;
    const cols = days.map((list, d) => `<div class="fw-col ${d===td?'today':''}" data-d="${d}" style="height:${H}px">` + list.map(x => {
        const g = !x.fixed && gm[x.key], isDone = !x.fixed && (APP ? done[x.key] : g && g.done);
        const isCur = cur && cur.slot.key === x.key;
        const top = (x.a - lo) * K, ht = Math.max(16, (x.b - x.a) * K - 2);
        return `<div class="ev ${x.fixed?'fx':''} ${isCur?'cur':''} ${isDone?'done':''} ${(dateKey(wk[d]) in ovrFree)?'ovrd':''}" data-d="${d}" data-k="${x.key}" style="top:${top}px;height:${ht}px;--f:${color(x.s)};--k:${ink(x.s)}"><b>${esc(x.s)}</b>${ht > 26 ? `<span class="mono">${fmt(x.a)}</span>` : ""}${g && ht > 40 ? `<span class="g">${esc(g.t)}</span>` : ""}</div>`;
      }).join("") + (d === td && now >= wk[d].getTime() + lo*60000 && now < wk[d].getTime() + hi*60000 ? `<i class="fw-now" style="top:${((now - wk[d].getTime())/60000 - lo)*K}px"></i>` : "") + `</div>`).join("");
    $("freeWeek").innerHTML = `<div class="fw-head"><span></span>${head}</div><div class="fw-body"><div class="fw-hours" style="height:${H}px">${hours}</div>${cols}</div>`;
  }

  // 하루 보기
  $("dayBtns").innerHTML = wk.map((dt,i)=>`<button class="${i===selDay?'on':''} ${i===td?'today':''}" data-d="${i}"><span>${DAYS[i]}</span><b>${dt.getDate()}</b></button>`).join("");
  const day = wk[selDay], t0 = day.getTime(), isToday = selDay === td;
  let dh = "", lineDone = !isToday;
  const nowLine = () => `<div class="nowline"><span class="mono">${fmt(Math.floor((now - t0)/60000))}</span></div>`;
  const dayOvr = FREE && (dateKey(day) in ovrFree);
  for(const x of slotsOfDay(day, true)){
    const end = x.b, k = x.key;
    const isCur = cur && cur.slot.key === k;
    if(!lineDone && !isCur && t0 + x.a*60000 > now){ dh += nowLine(); lineDone = true; }
    if(isCur) lineDone = true;
    const isPast = !isCur && t0 + end*60000 < now;
    const isOvr = FREE ? dayOvr : (k in ovr);
    const g = !x.fixed && gm[k];
    const isDone = !x.fixed && (APP ? !!done[k] : !!(g && g.done));
    const chk = x.fixed ? "" :
      (APP ? `<button type="button" class="chk ${isDone?'on':''}" data-chk="${k}" aria-label="완료">${ICON.check}</button>`
           : g ? `<button type="button" class="chk ${g.done?'on':''}" data-goal="${k}" aria-label="목표 완료">${ICON.check}</button>` : "") || `<span></span>`;
    const prog = isCur ? `<i class="prog" style="width:${(100*(now-cur.ms)/(cur.end-cur.ms)).toFixed(1)}%"></i>` : "";
    const ph = x.fixed ? "" : FREE ? `${x.b - x.a}분` : (set.mode==="pomo" ? "25·5·25·5" : "50·10");
    dh += `<div class="item ${x.fixed?'fx':''} ${isCur?'cur':''} ${isPast&&!isDone?'past':''} ${isOvr?'ovr':''} ${isDone?'done':''}" data-d="${selDay}" ${x.r != null ? `data-r="${x.r}"` : ""} data-k="${k}">
      <div class="tm mono">${fmt(x.a)}<small>${fmt(end)}</small></div>
      <div class="blk" style="--f:${x.fixed?'transparent':color(x.s)};--k:${x.fixed?'var(--sub)':ink(x.s)}">${prog}
        <div class="bh"><b>${esc(x.s)}</b>${ph?`<span class="ph">${ph}</span>`:""}</div>
        ${g?`<div class="bg">${esc(g.t)}</div>`:""}
      </div>${chk}</div>`;
  }
  if(!lineDone) dh += nowLine();
  dh += nightDay(day, selDay, cur, gm, now);
  if(FREE && editing) dh += `<button type="button" class="ghost wide-add" data-dayedit="${selDay}">${DAYS[selDay]}요일 일정 고치기</button>`;
  $("dayList").innerHTML = dh || `<div class="muted pad">이날은 교시가 없어</div>`;
  if(view === "day" && !scrolledOnce){
    const c = document.querySelector("#dayList .cur, #dayList .nowline");
    if(c){ scrolledOnce = true; setTimeout(() => c.scrollIntoView({block:"center"}), 50); }
  }

  // 이번 주 합계
  const cnt = {}, fin = {}; let total = 0, totalDone = 0;
  wk.forEach(dt => slotsOfDay(dt).forEach(x => {
    if(x.fixed) return;
    const k = x.key;
    cnt[x.s]=(cnt[x.s]||0)+1; total++;
    if(APP ? done[k] : (gm[k] && gm[k].done)){ fin[x.s]=(fin[x.s]||0)+1; totalDone++; }
  }));
  const order = subjects.map(x => x.n);
  const names = [...order, ...Object.keys(cnt).filter(s => !order.includes(s))].filter(s => cnt[s]);
  if(TT_SET.extra) TT_SET.extra();
  const todayMin = slotsOfDay(today).flatMap(x => x.phases).filter(p => p.t === "study").reduce((m, p) => m + (p.b - p.a), 0);
  const todayLeft = slotsOfDay(today).flatMap(x => x.phases).filter(p => p.t === "study" && p.end > now).reduce((m, p) => m + Math.min(p.b - p.a, (p.end - Math.max(now, p.ms)) / 60000), 0);
  const hm = m => `${Math.floor(m/60) ? Math.floor(m/60) + "시간 " : ""}${Math.round(m%60)}분`;
  const realMin = loggedMin(today.getTime() + dayCut()*60000, today.getTime() + (1440 + dayCut())*60000) / 60000;
  drawTimer();
  const dGoal = goalOfDay(dateKey(today));
  $("totals").innerHTML = `<div class="tot-day">오늘 잰 공부 <b class="mono">${hm(realMin)}</b>${dGoal ? ` / 목표 <b class="mono">${hm(dGoal)}</b> <button type="button" class="txt" id="goalEdit">바꾸기</button>` : ` · 계획 <b class="mono">${hm(todayMin)}</b> <button type="button" class="txt" id="goalEdit">목표 정하기</button>`}${todayLeft > 0 ? ` (남은 계획 ${hm(todayLeft)})` : ""}</div><div class="tot-h"><span>이번 주</span><b class="mono">${APP ? `${totalDone}/${total}` : total}</b><span>교시</span></div>`
    + `<div class="tot-l">` + names.map(s=>`<span><i class="dot" style="background:${ink(s)}"></i>${esc(s)} <b class="mono">${APP ? `${fin[s]||0}/` : ""}${cnt[s]}</b></span>`).join("") + `</div>`;
}
document.addEventListener("click", e => { if(e.target.id === "goalEdit") askDayGoal(true); });
// 과목 색: 칸 바탕(f) + 글자·점(k)
const PALETTE = {수학:["#e3ebfa","#2754b8"],물리:["#fbe5dc","#b2431c"],화학:["#efe4f6","#7a3aa0"],생물:["#e0f1e6","#25744a"],
                 지구과학:["#f5eccb","#8a6a0c"],자율:["#ececec","#4a4a4a"]};
function hue(s){ let h = 0; for(const ch of s) h = (h*31 + ch.charCodeAt(0)) % 360; return h; }
function color(s){ const x = subj(s); if(x && SWATCH[x.c]) return SWATCH[x.c][0]; return PALETTE[s] ? PALETTE[s][0] : FIXED.includes(s) ? "#f2f2f2" : `hsl(${hue(s)} 55% 92%)`; }
function ink(s){ const x = subj(s); if(x && SWATCH[x.c]) return SWATCH[x.c][1]; return PALETTE[s] ? PALETTE[s][1] : FIXED.includes(s) ? "#8a8a8a" : `hsl(${hue(s)} 50% 35%)`; }
function esc(s){ return String(s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])); }

function applyTimetable(d){
  if(!d) return;
  if(Array.isArray(d.base) && d.base.length === DEFAULT.length) base = d.base;
  if(d.ovr && typeof d.ovr === "object") ovr = d.ovr;
  if(d.set && typeof d.set === "object") set = Object.assign({}, set, d.set);
  if(Array.isArray(d.baseFull) && d.baseFull.length >= FULL_TIMES.length) baseFull = d.baseFull.slice(0, FULL_TIMES.length);
  if(Array.isArray(d.free) && d.free.length === 7) free = d.free;
  if(d.ovrFree && typeof d.ovrFree === "object") ovrFree = d.ovrFree;
  if(Array.isArray(d.subjects) && d.subjects.length) subjects = d.subjects;
}
const pickTimetable = d => ({base: d.base, ovr: d.ovr, set: d.set, baseFull: d.baseFull, free: d.free, ovrFree: d.ovrFree, subjects: d.subjects});

/* ============ 잠금 중 시간표 고치기: 공부 잠금 시간이 줄면 해제 코드 ============ */
// 앞으로 6일 동안 잠기는 구간 [[시작ms, 끝ms]] (앱 잠금 서비스가 쓰는 것과 같은 규칙)
function lockCover(){
  const now = Date.now(), brk = localStorage.getItem("tt.lockBreak") !== "0";
  const out = [];
  const end = now + 6*86400000;            // 계산 범위(어제~7일 뒤) 안쪽만 비교해서 끝자락 차이로 헛경보가 안 나게
  TT.phases(now, end).forEach(p => {
    if(!locks(p.s) || (p.t !== "study" && !brk)) return;
    p = Object.assign({}, p, {end: Math.min(p.end, end)});
    const a = Math.max(p.ms, now), last = out[out.length-1];
    if(last && a <= last[1] + 1000) last[1] = Math.max(last[1], p.end); else out.push([a, p.end]);
  });
  return out;
}
// 전에 잠기던 시간 중 1분이라도 안 잠기게 되면 true
function loosens(before, after){
  for(const [a, b] of before){
    let cur = a;
    for(const [c, d] of after){
      if(d <= cur || c >= b) continue;
      if(c - cur >= 60000) return true;       // 이 사이가 안 잠김
      cur = Math.max(cur, d);
      if(cur >= b) break;
    }
    if(b - cur >= 60000) return true;
  }
  return false;
}
const TT_STATE = () => JSON.stringify({base, ovr, baseFull, free, ovrFree, set, subjects});
function restoreState(j){ const o = JSON.parse(j); base = o.base; ovr = o.ovr; baseFull = o.baseFull; free = o.free; ovrFree = o.ovrFree; set = o.set; subjects = o.subjects; }
const lockOn = () => !!(window.ttLockGuard && window.ttLockGuard.on());
// mutate(): 상태를 바꾸는 함수 (다시 실행해도 같은 결과여야 함). 잠금 시간이 줄면 되돌리고 코드를 물음
function guarded(title, mutate, done){
  const commit = () => { localStorage.removeItem("tt.ttPending"); save(); render(); scheduleNative(); if(done) done(); };
  if(!lockOn()){ mutate(); commit(); return true; }
  const snap = TT_STATE(), before = lockCover();
  mutate();
  if(!loosens(before, lockCover())){ commit(); return true; }
  restoreState(snap); render();
  window.ttLockGuard.ask(title + " (공부 잠금 시간이 줄어서 해제 코드 필요)", () => { mutate(); commit(); });
  return false;
}

/* ============ 편집 ============ */
let edTarget = null, edPick = null;
function openEdit(d, r, n){
  const day = weekDates(studyDay())[d], night = n != null;
  const k = night ? nkey(day, n) : gkey(day, r);
  const label = night ? `${pad(NIGHT_H0 + n)}시 (밤)` : gridRows()[r].label;
  edTarget = {d, r, n, day, k, label, night,
    setBase: v => { if(night){ if(!Array.isArray(set.night) || set.night.length !== 7) set.night = DAYS.map(() => Array(NIGHT_N).fill("취침")); set.night[d][n] = v; } else gridBase()[r][d] = v; },
    getBase: () => night ? nightBase(d, n) : gridBase()[r][d]};
  const curS = night ? nightSubj(day, n) : subjectAt(day, r), baseS = edTarget.getBase();
  edPick = curS;
  $("edTitle").textContent = `${DAYS[d]} ${md(day)} · ${label}`;
  $("edInfo").textContent = (k in ovr) ? `매주 원래 칸: ${baseS || "빈칸"}` : "";
  $("edOnceLabel").textContent = `이번 주만`;
  $("edCustom").value = "";
  $("edRevert").hidden = !(k in ovr);
  document.querySelector('input[name=scope][value=once]').checked = true;
  drawChips();
  $("dlgEdit").showModal();
}
function drawChips(){
  const opts = [...subjects.filter(x => x.k === "study").map(x => x.n), ...subjects.filter(x => x.k !== "study").map(x => x.n), ""];
  if(edPick && !opts.includes(edPick)) opts.unshift(edPick);
  $("edChips").innerHTML = opts.map(s => `<button type="button" data-s="${esc(s)}" class="${s===edPick?'on':''}" style="--f:${s?color(s):'#fff'};--k:${s?ink(s):'var(--sub)'}">${s?esc(s):"비우기"}</button>`).join("");
}
$("edChips").addEventListener("click", e => {
  const b = e.target.closest("button"); if(!b) return;
  edPick = b.dataset.s; $("edCustom").value = ""; drawChips();
});
$("edCustom").addEventListener("input", e => { const v = e.target.value.trim(); if(v){ edPick = v; drawChips(); } });
$("dlgEdit").addEventListener("close", () => {
  const act = $("dlgEdit").returnValue; if(!edTarget) return;
  const {d, k, label, setBase, getBase} = edTarget;
  edTarget = null;
  if(act === "save"){
    const scope = document.querySelector('input[name=scope]:checked').value, pick = edPick;
    guarded("시간표 바꾸기", () => {
      if(scope === "perm"){ setBase(pick); delete ovr[k]; }
      else { if(pick === getBase()) delete ovr[k]; else ovr[k] = pick; }
    }, () => toast(scope === "perm" ? `매주 ${DAYS[d]} ${label} → ${pick||"빈칸"}` : `이번 주만 → ${pick||"빈칸"}`));
  }else if(act === "revert"){ guarded("원래대로 돌리기", () => { delete ovr[k]; }, () => toast("원래대로 돌렸어")); }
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
  if(e.target.closest("[data-nt]")){ nightOpen = !nightOpen; localStorage.setItem("tt.nightOpen", nightOpen ? "1" : "0"); render(); return; }
  const de = e.target.closest("[data-dayedit]");
  if(de){ openDayEdit(+de.dataset.dayedit); return; }
  if(!editing) return;
  const ne = e.target.closest("[data-n]");
  if(ne){ openEdit(+ne.dataset.d, null, +ne.dataset.n); return; }
  if(layout() === "free"){ const el = e.target.closest("[data-d]"); if(el) openDayEdit(+el.dataset.d); return; }
  const el = e.target.closest("[data-r]"); if(!el) return;
  openEdit(+el.dataset.d, +el.dataset.r);
}
$("grid").addEventListener("click", onCell);
$("freeWeek").addEventListener("click", onCell);
$("dayList").addEventListener("click", onCell);
$("btnEdit").onclick = () => { editing = !editing; render(); };
$("editDone").onclick = () => { editing = false; render(); };

/* ============ 자유 일정: 하루 일정 고치기 ============ */
let deDay = 0, deList = [];
const hm2min = v => { const [h, m] = String(v || "0:0").split(":").map(Number); let t = h*60 + (m || 0); if(t < dayCut()) t += 1440; return t; };   // 취침 시작 전 새벽은 전날 밤으로
const min2hm = t => pad(Math.floor(t/60) % 24) + ":" + pad(t % 60);
function openDayEdit(d){
  deDay = d;
  const day = weekDates(studyDay())[d];
  deList = clone(freeList(day)).sort((a, b) => a.a - b.a);
  $("deTitle").textContent = `${DAYS[d]}요일 ${md(day)} 일정`;
  $("deInfo").textContent = (dateKey(day) in ovrFree) ? "이번 주만 바꾼 일정이야" : "";
  $("deRevert").hidden = !(dateKey(day) in ovrFree);
  document.querySelector('input[name=deScope][value=perm]').checked = true;
  drawDayEdit(); $("dlgDay").showModal();
}
function drawDayEdit(){
  const opts = subjects.map(x => x.n);
  $("deList").innerHTML = deList.map((p, i) => `<div class="de-row" data-i="${i}">
      <input class="field de-s" list="deSubs" value="${esc(p.s)}" maxlength="8" placeholder="과목">
      <input class="field de-t" type="time" value="${min2hm(p.a)}" data-f="a">
      <span class="de-dash">–</span>
      <input class="field de-t" type="time" value="${min2hm(p.b)}" data-f="b">
      <button type="button" class="x" data-del="${i}" aria-label="지우기">×</button></div>`).join("")
    + `<datalist id="deSubs">${opts.map(o => `<option value="${o}">`).join("")}</datalist>`
    || `<div class="empty">일정이 없어. 아래에서 추가해 줘</div>`;
  const bad = dayProblems();
  $("deErr").textContent = bad;
}
function readDayEdit(){
  document.querySelectorAll("#deList .de-row").forEach(row => {
    const p = deList[+row.dataset.i];
    p.s = row.querySelector(".de-s").value.trim();
    const [ia, ib] = row.querySelectorAll(".de-t");
    p.a = hm2min(ia.value); p.b = hm2min(ib.value);
    if(p.b <= p.a) p.b += 1440;          // 끝이 시작보다 이르면 다음날로
  });
}
function dayProblems(){
  const l = deList.filter(p => p.s).slice().sort((a, b) => a.a - b.a);
  for(let i=1; i<l.length; i++) if(l[i].a < l[i-1].b) return `${l[i-1].s}·${l[i].s} 시간이 겹쳐`;
  if(deList.some(p => !p.s)) return "과목 이름이 빈 칸이 있어";
  if(deList.some(p => p.b - p.a > 12*60)) return "한 교시가 12시간을 넘을 수 없어";
  return "";
}
$("deList").addEventListener("change", () => { readDayEdit(); $("deErr").textContent = dayProblems(); });
$("deList").addEventListener("click", e => { const b = e.target.closest("[data-del]"); if(!b) return; readDayEdit(); deList.splice(+b.dataset.del, 1); drawDayEdit(); });
$("deAdd").onclick = () => {
  readDayEdit();
  const last = deList.slice().sort((a, b) => b.b - a.b)[0];
  const a = last ? last.b + 10 : 19*60;
  deList.push({id: Math.random().toString(36).slice(2, 8), s: "", a, b: a + 50});
  drawDayEdit();
  const ins = document.querySelectorAll("#deList .de-s"); ins[ins.length-1].focus();
};
$("deSave").onclick = () => {
  readDayEdit();
  const bad = dayProblems(); if(bad){ $("deErr").textContent = bad; return; }
  const list = deList.filter(p => p.s).sort((a, b) => a.a - b.a);
  const day = weekDates(studyDay())[deDay], dd = deDay;
  const perm = document.querySelector('input[name=deScope]:checked').value === "perm";
  $("dlgDay").close();
  guarded("일정 바꾸기", () => {
    if(perm){ free[dd] = clone(list); delete ovrFree[dateKey(day)]; }
    else ovrFree[dateKey(day)] = clone(list);
  }, () => toast(perm ? `매주 ${DAYS[dd]}요일 일정을 바꿨어` : `이번 주 ${DAYS[dd]}요일만 바꿨어`));
};
$("deRevert").onclick = () => {
  const k = dateKey(weekDates(studyDay())[deDay]);
  $("dlgDay").close();
  guarded("원래대로 돌리기", () => { delete ovrFree[k]; }, () => toast("원래대로 돌렸어"));
};
$("deCancel").onclick = () => $("dlgDay").close();


/* ============ 보기 전환 ============ */
$("tabWeek").onclick = () => { view = "week"; render(); };
$("tabDay").onclick = () => { view = "day"; render(); };
$("dayBtns").addEventListener("click", e => { const b = e.target.closest("button"); if(b){ selDay = +b.dataset.d; render(); } });

/* ============ 설정 (목록 → 항목별 화면) ============ */
function goPane(name){
  if(name === "backup") setTimeout(drawHistory, 0);
  document.querySelectorAll("#dlgSet .pane").forEach(p => { p.hidden = p.dataset.pane !== name; });
  drawSet();
  if(window.ttOnPane) window.ttOnPane(name);
}
function drawSet(){
  $("vMode").textContent = layout() === "free" ? "자유 일정은 정한 시간대로" : set.mode === "pomo" ? "뽀모도로" : "50 + 10";
  $("vLayout").textContent = LAYOUTS[layout()];
  $("vMotto").textContent = [(set.motto || "").trim() ? "문구" : "", ddays().length ? `D-day ${ddays().length}` : ""].filter(Boolean).join(" · ");
  $("rowFocus").hidden = !APP;
  $("vFocus").textContent = FONTS[fcfg().font].l.replace(/ \(.*\)/, "") + ` · ${fcfg().size}%`;
  drawMotto(); drawFocusSet();
  if(!$("dlgSet").querySelector('[data-pane="backup"]').hidden) drawHistory();
  sbReset();
  document.querySelectorAll("#dlgSet [data-layout]").forEach(b => b.classList.toggle("on", b.dataset.layout === layout()));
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
  const lb = e.target.closest("[data-layout]");
  if(lb){
    const L = lb.dataset.layout; scrolledOnce = false;
    guarded("시간표 형태 바꾸기", () => { set.layout = L; ensureLayoutData(); }, () => { drawSet(); toast(`시간표 형태: ${LAYOUTS[L]}`); });
    drawSet(); return;
  }
  const m = e.target.closest("[data-mode]");
  if(m){ const M = m.dataset.mode; guarded("교시 방식 바꾸기", () => { set.mode = M; }, drawSet); drawSet(); return; }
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
/* 위험한 동작: '초기화' 입력 + 5초 누르기 */
function dangerConfirm(title, info, onOk){
  $("dgTitle").textContent = title; $("dgInfo").textContent = info; $("dgWord").value = ""; $("dgHold").disabled = true; $("dgBar").style.width = "0";
  $("dlgDanger").showModal();
  let t0 = 0, raf = 0;
  const stop = () => { cancelAnimationFrame(raf); $("dgBar").style.width = "0"; };
  const tick = () => {
    const p = Math.min(1, (Date.now() - t0) / 5000); $("dgBar").style.width = (p*100) + "%";
    if(p >= 1){ stop(); $("dlgDanger").close(); onOk(); } else raf = requestAnimationFrame(tick);
  };
  $("dgWord").oninput = () => { $("dgHold").disabled = $("dgWord").value.trim() !== "초기화"; };
  $("dgHold").onpointerdown = e => { if($("dgHold").disabled) return; e.preventDefault(); t0 = Date.now(); raf = requestAnimationFrame(tick); };
  ["onpointerup", "onpointerleave", "onpointercancel"].forEach(k => $("dgHold")[k] = stop);
  $("dgCancel").onclick = () => { stop(); $("dlgDanger").close(); };
}
$("stClearOnce").onclick = () => dangerConfirm("이번 주만 바꾼 칸 지우기", "이번 주만 바꾼 칸이 전부 원래대로 돌아가.",
  () => guarded("이번 주만 바꾼 칸 지우기", () => { ovr = {}; ovrFree = {}; }, () => toast("지웠어")));
$("stReset").onclick = () => dangerConfirm("처음 시간표로 되돌리기", "세 형태의 시간표, 매주 바꾼 것, 이번 주만 바꾼 것이 모두 처음 상태로 돌아가. 목표·과목·설정은 그대로야.",
  () => guarded("처음 시간표로 되돌리기", () => { base = clone(DEFAULT); ovr = {}; baseFull = null; free = null; ovrFree = {}; ensureLayoutData(); }, () => toast("처음 시간표로 돌렸어. 실수였으면 설정 › 내보내기·불러오기에서 이전 버전으로 되돌릴 수 있어")));

/* ============ 다짐 문구 · D-day · 집중 화면 글꼴 ============ */
// 집중 화면 글꼴: 타이머용(숫자) / 과목·글씨용(한글)
const FONTS = {
  plex:{l:"IBM Plex Mono", f:"'IBM Plex Mono', monospace", g:null},
  roboto:{l:"Roboto Mono", f:"'Roboto Mono', monospace", g:"Roboto+Mono:wght@300..700"},
  jet:{l:"JetBrains Mono", f:"'JetBrains Mono', monospace", g:"JetBrains+Mono:wght@300..800"},
  space:{l:"Space Mono", f:"'Space Mono', monospace", g:"Space+Mono:wght@400;700"},
  share:{l:"Share Tech Mono", f:"'Share Tech Mono', monospace", g:"Share+Tech+Mono"},
  vt:{l:"VT323 (픽셀)", f:"'VT323', monospace", g:"VT323"},
  press:{l:"Press Start (게임)", f:"'Press Start 2P', monospace", g:"Press+Start+2P"},
  orbit:{l:"Orbitron (디지털)", f:"'Orbitron', sans-serif", g:"Orbitron:wght@400..900"},
  oswald:{l:"Oswald", f:"'Oswald', sans-serif", g:"Oswald:wght@300..700"},
  bebas:{l:"Bebas Neue", f:"'Bebas Neue', sans-serif", g:"Bebas+Neue"},
  anton:{l:"Anton", f:"'Anton', sans-serif", g:"Anton"},
  archivo:{l:"Archivo Black", f:"'Archivo Black', sans-serif", g:"Archivo+Black"},
  inter:{l:"Inter Tight", f:"'Inter Tight', sans-serif", g:"Inter+Tight:wght@200..900"},
  playfair:{l:"Playfair (세리프)", f:"'Playfair Display', serif", g:"Playfair+Display:wght@400..900"},
  sansKR:{l:"Plex Sans KR", f:"'IBM Plex Sans KR', sans-serif", g:null, kr:true},
  bhs:{l:"검은고딕", f:"'Black Han Sans', sans-serif", g:"Black+Han+Sans", kr:true},
  dohyeon:{l:"도현", f:"'Do Hyeon', sans-serif", g:"Do+Hyeon", kr:true},
  jua:{l:"주아", f:"'Jua', sans-serif", g:"Jua", kr:true},
  gugi:{l:"구기", f:"'Gugi', sans-serif", g:"Gugi", kr:true},
  gowun:{l:"고운바탕", f:"'Gowun Batang', serif", g:"Gowun+Batang:wght@400;700", kr:true},
  notoserif:{l:"본명조", f:"'Noto Serif KR', serif", g:"Noto+Serif+KR:wght@300..900", kr:true},
  nanumm:{l:"나눔명조", f:"'Nanum Myeongjo', serif", g:"Nanum+Myeongjo:wght@400;700;800", kr:true},
  gaegu:{l:"개구 (손글씨)", f:"'Gaegu', cursive", g:"Gaegu:wght@400;700", kr:true},
  pen:{l:"나눔펜 (손글씨)", f:"'Nanum Pen Script', cursive", g:"Nanum+Pen+Script", kr:true},
  system:{l:"폰 기본", f:"system-ui, sans-serif", g:null, kr:true},
};
const FOCUS_DEF = {type:"digits", font:"plex", subFont:"sansKR", size:22, weight:500, track:0, fmt:"left", secs:true,
  bg:"#151515", fg:"#ffffff", accent:"#e1401f", barH:3,
  show:{label:true, subj:true, goal:true, bar:true, next:true, dday:true, motto:true, clock:false}};
const FOCUS_PRESETS = [
  {n:"검정", bg:"#151515", fg:"#ffffff", accent:"#e1401f"}, {n:"흰색", bg:"#ffffff", fg:"#151515", accent:"#e1401f"},
  {n:"남색", bg:"#14213d", fg:"#f1f1f1", accent:"#fca311"}, {n:"칠판", bg:"#1f3b2d", fg:"#f2efe4", accent:"#f2efe4"},
  {n:"종이", bg:"#f4efe3", fg:"#2b2620", accent:"#a0522d"}, {n:"진회색", bg:"#2a2a2e", fg:"#e8e8ea", accent:"#6aa8ff"},
  {n:"자정", bg:"#000000", fg:"#d0d0d0", accent:"#ffffff"}, {n:"버건디", bg:"#3b0d16", fg:"#f6e7ea", accent:"#ffb4c0"},
];
/* 집중 화면 유형: 숫자 / 링 / 타임 타이머(원판) / 넘김 시계 / 큰 막대 / 점(1분=1점) / 글로 */
const FOCUS_TYPES = {digits:"숫자", ring:"링", disc:"원판 타이머", flip:"넘김 시계", bar:"큰 막대", dots:"점", words:"글로"};
// 타이머 크기 대비 차지하는 높이·폭 (화면 안에 들어가게 크기를 줄이는 데 씀)
const VIS_H = {digits:1.1, ring:2.45, disc:2.8, flip:1.35, bar:1.0, dots:1.5, words:.8};
const visW = (t, chars) => ({ring:2.45, disc:2.3, dots:2.4, words:4.2, flip:chars * .9}[t] || chars * .62);
function focusVis(type, o){         // o = {left, total, text}  (ms)
  const frac = o.total > 0 ? Math.min(1, Math.max(0, 1 - o.left / o.total)) : 0;
  if(type === "ring"){
    const C = 2 * Math.PI * 45;
    return `<div class="v-ring"><svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="45" class="trk"/><circle cx="50" cy="50" r="45" class="prg" stroke-dasharray="${C.toFixed(1)}" stroke-dashoffset="${(C * frac).toFixed(1)}"/></svg><b>${o.text}</b></div>`;
  }
  if(type === "disc"){
    const m = Math.min(60, o.left / 60000), a = m / 60 * 2 * Math.PI;
    const x = 50 - 40 * Math.sin(a), y = 50 - 40 * Math.cos(a);
    const sector = m <= 0 ? "" : m >= 60 ? `<circle cx="50" cy="50" r="40" class="sec"/>` : `<path class="sec" d="M50 50 L50 10 A40 40 0 ${a > Math.PI ? 1 : 0} 0 ${x.toFixed(2)} ${y.toFixed(2)} Z"/>`;
    const ticks = Array.from({length: 60}, (_, i) => { const t = i / 60 * 2 * Math.PI, r1 = i % 5 ? 43 : 41.5;
      return `<line x1="${(50 - r1*Math.sin(t)).toFixed(2)}" y1="${(50 - r1*Math.cos(t)).toFixed(2)}" x2="${(50 - 45*Math.sin(t)).toFixed(2)}" y2="${(50 - 45*Math.cos(t)).toFixed(2)}" class="${i % 5 ? "tk" : "tk5"}"/>`; }).join("");
    const nums = Array.from({length: 12}, (_, i) => { const t = i / 12 * 2 * Math.PI; return `<text x="${(50 - 48.5*Math.sin(t)).toFixed(1)}" y="${(51.6 - 48.5*Math.cos(t)).toFixed(1)}">${i * 5}</text>`; }).join("");
    return `<div class="v-disc"><svg viewBox="-4 -4 108 108"><circle cx="50" cy="50" r="45" class="face"/>${sector}${ticks}${nums}<circle cx="50" cy="50" r="3" class="hub"/></svg></div>`;
  }
  if(type === "flip") return `<div class="v-flip">${[...o.text].map(c => /\d/.test(c) ? `<span>${c}</span>` : `<i>${c}</i>`).join("")}</div>`;
  if(type === "bar") return `<div class="v-bar"><i style="width:${(frac * 100).toFixed(1)}%"></i><b>${o.text}</b></div>`;
  if(type === "dots"){
    const n = Math.max(1, Math.min(90, Math.round(o.total / 60000))), done = Math.min(n, Math.floor((o.total - o.left) / 60000));
    return `<div class="v-dots" style="--cols:${Math.min(10, n)}">${Array.from({length: n}, (_, i) => `<i class="${i < done ? "on" : ""}"></i>`).join("")}</div>`;
  }
  if(type === "words"){
    const m = Math.ceil(o.left / 60000);
    return `<div class="v-words">${!o.total ? "쉬는 시간" : m <= 1 ? "곧 끝나" : m >= 60 ? `${Math.floor(m/60)}시간 ${m%60 ? m%60 + "분 " : ""}남았어` : `${m}분 남았어`}</div>`;
  }
  return "";
}
TT_SET.focusVis = focusVis;
function fcfg(){
  const f = Object.assign({}, FOCUS_DEF, set.focus || {});
  f.show = Object.assign({}, FOCUS_DEF.show, (set.focus && set.focus.show) || {});
  // 예전 설정(글꼴·크기·밝게) 옮기기
  if(!set.focus){
    if(set.focusFont && FONTS[set.focusFont]) f.font = set.focusFont;
    if(set.focusSize) f.size = {m:18, l:24, xl:30}[set.focusSize] || 22;
    if(set.focusTheme === "light"){ f.bg = "#ffffff"; f.fg = "#151515"; }
  }
  if(!FONTS[f.font]) f.font = "plex";
  if(!FOCUS_TYPES[f.type]) f.type = "digits";
  if(!FONTS[f.subFont]) f.subFont = "sansKR";
  return f;
}
function setF(patch){ const f = fcfg(); set.focus = Object.assign(f, patch, {show: Object.assign({}, f.show, patch.show || {})}); save(); drawFocusSet(); }
const loadedFonts = new Set();
function loadFont(k){
  const F = FONTS[k]; if(!F || !F.g || loadedFonts.has(k)) return;
  loadedFonts.add(k);
  const l = document.createElement("link"); l.rel = "stylesheet";
  l.href = `https://fonts.googleapis.com/css2?family=${F.g}&display=swap`; document.head.appendChild(l);
}
const isLight = hex => { const n = parseInt(String(hex).slice(1), 16); return ((n>>16&255)*299 + (n>>8&255)*587 + (n&255)*114) / 1000 > 150; };
function applyFocusStyle(){
  const f = fcfg();
  loadFont(f.font); loadFont(f.subFont);
  const r = document.documentElement.style;
  r.setProperty("--fc-font", FONTS[f.font].f);
  r.setProperty("--fc-sub-font", FONTS[f.subFont].f);
  // 화면 폭에 비례. 글자 수에 맞춰 옆으로 안 넘치게, 세로는 화면 높이의 46%까지
  const chars = f.fmt === "clock" ? (f.secs ? 8 : 5) : (f.secs ? 5 : 2);
  const wCap = (92 / visW(f.type, chars)).toFixed(1);
  Object.keys(FOCUS_TYPES).forEach(t => document.body.classList.toggle("fv-" + t, t === f.type));
  r.setProperty("--fc-size", `min(${f.size}vw, ${wCap}vw, ${focusHCap(f).toFixed(1)}vh)`);
  r.setProperty("--fc-weight", f.weight);
  r.setProperty("--fc-track", (f.track / 100) + "em");
  r.setProperty("--fc-bg", f.bg); r.setProperty("--fc-fg", f.fg); r.setProperty("--fc-accent", f.accent);
  r.setProperty("--fc-bar-h", f.barH + "px");
  Object.keys(FOCUS_DEF.show).forEach(k => document.body.classList.toggle("fh-" + k, !f.show[k]));
  document.body.classList.toggle("focus-light", isLight(f.bg));
}
// 보이는 줄이 많을수록 타이머를 줄여서 화면 높이(86%) 안에 다 들어가게 (타이머 높이 대비 각 줄 높이)
function focusHCap(f){
  const add = {label:.2, subj:.42, goal:.24, bar:.12, next:.26, dday:.18, motto:.34};
  const sum = (VIS_H[f.type] || 1.1) + Object.keys(add).reduce((t, k) => t + (f.show[k] ? add[k] : 0), 0);
  return 86 / sum;
}
// 집중 화면 시간 글자 (app-native가 부름)
TT_SET.focusTime = (cur, now) => {
  const f = fcfg(), two = n => String(n).padStart(2, "0");
  if(f.fmt === "clock" || !cur){
    const d = new Date(now);
    return cur || f.fmt === "clock" ? `${two(d.getHours())}:${two(d.getMinutes())}${f.secs ? ":" + two(d.getSeconds()) : ""}` : "--:--";
  }
  const ms = f.fmt === "elapsed" ? Math.max(0, now - cur.ms) : Math.max(0, cur.end - now);
  const h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, sc = Math.floor(ms / 1000) % 60;
  return (h ? h + ":" + two(m) : two(Math.floor(ms / 60000))) + (f.secs ? ":" + two(sc) : "");
};
const ddays = () => (Array.isArray(set.ddays) ? set.ddays : []);
function ddLeft(date){ const [y, m, d] = String(date).split("-").map(Number); return Math.round((new Date(y, m-1, d) - midnight(new Date())) / 86400000); }
const ddText = n => n === 0 ? "D-DAY" : n > 0 ? `D-${n}` : `D+${-n}`;
function upcomingDdays(){ return ddays().map(x => ({...x, n: ddLeft(x.date)})).filter(x => x.n >= 0).sort((a, b) => a.n - b.n); }
TT_SET.extra = () => {
  const mt = (set.motto || "").trim(), up = upcomingDdays().slice(0, 3);
  $("mottoLine").hidden = !mt; $("mottoLine").textContent = mt;
  $("ddays").innerHTML = up.map(x => `<span class="dd ${x.n <= 7 ? "near" : ""}"><b class="mono">${ddText(x.n)}</b>${esc(x.name)}</span>`).join("");
  $("extra").hidden = !mt && !up.length;
};
function drawMotto(){
  $("mtText").value = set.motto || "";
  $("ddList").innerHTML = ddays().slice().sort((a, b) => a.date < b.date ? -1 : 1).map(x => `<div class="li"><span>${esc(x.name)}<small>${x.date}</small></span><em class="mono">${ddText(ddLeft(x.date))}</em><button type="button" class="x" data-dddel="${x.id}" aria-label="지우기">×</button></div>`).join("")
    || `<div class="li muted">아직 없어</div>`;
}
$("mtText").addEventListener("change", e => { set.motto = e.target.value.trim().slice(0, 60); save(); render(); scheduleNative(); drawSet(); });
$("ddAdd").onclick = () => {
  const name = $("ddName").value.trim(), date = $("ddDate").value;
  if(!name || !date){ toast("이름과 날짜를 넣어 줘"); return; }
  set.ddays = [...ddays(), {id: Math.random().toString(36).slice(2, 8), name, date}];
  $("ddName").value = ""; $("ddDate").value = ""; save(); render(); drawMotto(); drawSet();
};
$("ddList").addEventListener("click", e => {
  const b = e.target.closest("[data-dddel]"); if(!b) return;
  set.ddays = ddays().filter(x => x.id !== b.dataset.dddel); save(); render(); drawMotto(); drawSet();
});
function drawFocusSet(){
  const f = fcfg();
  Object.keys(FONTS).forEach(loadFont);
  const btn = (k, F, sel, sample) => `<button type="button" class="${k === sel ? "on" : ""}" data-k="${k}"><b style="font-family:${F.f}">${sample}</b><small>${F.l}</small></button>`;
  $("fcFonts").innerHTML = Object.entries(FONTS).map(([k, F]) => btn(k, F, f.font, "27:06")).join("");
  $("fcSubFonts").innerHTML = Object.entries(FONTS).filter(([, F]) => F.kr).map(([k, F]) => btn(k, F, f.subFont, "수학 공부 중")).join("");
  $("fcSize").value = f.size;
  { // 이 화면에서 실제로 되는 크기 (넘치지 않게 줄어든 경우 알려 줌)
    const chars = f.fmt === "clock" ? (f.secs ? 8 : 5) : (f.secs ? 5 : 2);
    const eff = Math.min(f.size, 92 / visW(f.type, chars), focusHCap(f) * innerHeight / innerWidth);
    $("fcSizeV").textContent = eff < f.size - 0.5 ? `${f.size}% → 이 화면에선 ${Math.round(eff)}%가 최대 (보일 것을 줄이면 더 커져)` : `${f.size}%`;
  }
  $("fcWeight").value = f.weight; $("fcWeightV").textContent = f.weight;
  $("fcTrack").value = f.track; $("fcTrackV").textContent = f.track;
  $("fcBar").value = f.barH; $("fcBarV").textContent = `${f.barH}px`;
  $("fcSecs").checked = f.secs;
  document.querySelectorAll("#fcFmt [data-v]").forEach(b => b.classList.toggle("on", b.dataset.v === f.fmt));
  $("fcType").innerHTML = Object.entries(FOCUS_TYPES).map(([k, n]) => `<button type="button" data-type="${k}" class="${k === f.type ? "on" : ""}">${n}</button>`).join("");
  $("fcBg").value = f.bg; $("fcFg").value = f.fg; $("fcAccent").value = f.accent;
  $("fcPresets").innerHTML = FOCUS_PRESETS.map((p, i) => `<button type="button" data-p="${i}" style="background:${p.bg};color:${p.fg};border-color:${p.accent}" class="${p.bg === f.bg && p.fg === f.fg ? "on" : ""}">${p.n}</button>`).join("");
  document.querySelectorAll("#fcShow [data-show]").forEach(c => c.checked = !!f.show[c.dataset.show]);
  applyFocusStyle();
  // 미리보기: 패드 가로(16:10) 화면을 줄여서 보여 줌
  const pv = $("fcPreview"), w = pv.clientWidth || 340, h = w * 10 / 16;
  const chars = f.fmt === "clock" ? (f.secs ? 8 : 5) : (f.secs ? 5 : 2);
  const vw = w / 100, vh = h / 100, size = Math.min(f.size * vw, 92 / visW(f.type, chars) * vw, focusHCap(f) * vh);
  pv.style.height = h + "px"; pv.style.background = f.bg; pv.style.color = f.fg;
  pv.style.setProperty("--pv", size + "px");
  const show = (cls, on) => pv.querySelector(cls).style.display = on ? "" : "none";
  show(".p-label", f.show.label); show(".p-subj", f.show.subj); show(".p-goal", f.show.goal); show(".p-bar", f.show.bar);
  show(".p-next", f.show.next); show(".p-dday", f.show.dday); show(".p-motto", f.show.motto); show(".p-clock", f.show.clock);
  $("pvTime").textContent = f.fmt === "clock" ? (f.secs ? "02:32:41" : "02:32") : f.fmt === "elapsed" ? (f.secs ? "22:54" : "22") : (f.secs ? "27:06" : "27");
  pv.className = "fc-preview pt-" + f.type;
  $("pvVis").innerHTML = focusVis(f.type, {left: 27*60000 + 6000, total: 50*60000, text: $("pvTime").textContent});
}
$("fcFonts").addEventListener("click", e => { const b = e.target.closest("[data-k]"); if(b) setF({font: b.dataset.k}); });
$("fcSubFonts").addEventListener("click", e => { const b = e.target.closest("[data-k]"); if(b) setF({subFont: b.dataset.k}); });
$("fcSize").addEventListener("input", e => setF({size: +e.target.value}));
$("fcWeight").addEventListener("input", e => setF({weight: +e.target.value}));
$("fcTrack").addEventListener("input", e => setF({track: +e.target.value}));
$("fcBar").addEventListener("input", e => setF({barH: +e.target.value}));
$("fcSecs").addEventListener("change", e => setF({secs: e.target.checked}));
$("fcFmt").addEventListener("click", e => { const b = e.target.closest("[data-v]"); if(b) setF({fmt: b.dataset.v}); });
$("fcType").addEventListener("click", e => { const b = e.target.closest("[data-type]"); if(b) setF({type: b.dataset.type}); });
$("fcPresets").addEventListener("click", e => { const b = e.target.closest("[data-p]"); if(!b) return; const p = FOCUS_PRESETS[+b.dataset.p]; setF({bg: p.bg, fg: p.fg, accent: p.accent}); });
[["fcBg","bg"],["fcFg","fg"],["fcAccent","accent"]].forEach(([id, k]) => $(id).addEventListener("input", e => setF({[k]: e.target.value})));
$("fcShow").addEventListener("change", e => { const c = e.target.closest("[data-show]"); if(c) setF({show: {[c.dataset.show]: c.checked}}); });
$("fcReset").onclick = () => { set.focus = JSON.parse(JSON.stringify(FOCUS_DEF)); save(); drawFocusSet(); };

applyFocusStyle();   // 시작할 때 집중 화면 모양 적용

/* ============ 과목 관리 ============ */
let sbEdit = null, sbKind = "study", sbColor = "blue";
function drawSubjects(){
  $("vSubj").textContent = `${subjects.length}개`;
  $("sbList").innerHTML = subjects.map((x, i) => `<div class="li sb-row" data-i="${i}">
      <i class="sb-dot" style="background:${SWATCH[x.c] ? SWATCH[x.c][0] : color(x.n)};border-color:${ink(x.n)}"></i>
      <span class="sb-n">${esc(x.n)}<small>${x.k === "study" ? (x.lock !== false ? "공부 · 잠금" : "공부 · 잠금 안 함") : "일정"}</small></span>
      <button type="button" class="txt" data-sbedit="${i}">수정</button>
      <button type="button" class="x" data-sbdel="${i}" aria-label="지우기">×</button></div>`).join("");
  $("sbColors").innerHTML = Object.keys(SWATCH).map(c => `<button type="button" class="${c === sbColor ? "on" : ""}" data-c="${c}" style="background:${SWATCH[c][0]};color:${SWATCH[c][1]}" aria-label="${c}">가</button>`).join("");
  document.querySelectorAll("#sbKind [data-k]").forEach(b => b.classList.toggle("on", b.dataset.k === sbKind));
  $("sbLockRow").hidden = sbKind !== "study";
  $("sbFormH").textContent = sbEdit ? `${sbEdit} 수정` : "과목 추가";
  $("sbSave").textContent = sbEdit ? "저장" : "추가";
  $("sbCancel").hidden = !sbEdit;
  $("sbName").disabled = !!sbEdit;
}
function sbReset(){ sbEdit = null; sbKind = "study"; sbColor = "blue"; $("sbName").value = ""; $("sbLock").checked = true; drawSubjects(); }
$("sbList").addEventListener("click", e => {
  const ed = e.target.closest("[data-sbedit]");
  if(ed){
    const x = subjects[+ed.dataset.sbedit];
    sbEdit = x.n; sbKind = x.k; sbColor = SWATCH[x.c] ? x.c : "blue";
    $("sbName").value = x.n; $("sbLock").checked = x.lock !== false; drawSubjects();
    $("sbName").scrollIntoView({block:"center"}); return;
  }
  const del = e.target.closest("[data-sbdel]");
  if(del){
    const x = subjects[+del.dataset.sbdel];
    if(!confirm(`${x.n} 과목을 목록에서 지울까? (시간표에 이미 넣은 칸은 그대로 남아)`)) return;
    guarded("과목 지우기", () => { subjects = subjects.filter(y => y.n !== x.n); }, () => { sbReset(); toast(`${x.n} 지웠어`); });
  }
});
$("sbKind").addEventListener("click", e => { const b = e.target.closest("[data-k]"); if(b){ sbKind = b.dataset.k; drawSubjects(); } });
$("sbColors").addEventListener("click", e => { const b = e.target.closest("[data-c]"); if(b){ sbColor = b.dataset.c; drawSubjects(); } });
$("sbCancel").onclick = sbReset;
$("sbSave").onclick = () => {
  const n = sbEdit || $("sbName").value.trim();
  if(!n){ toast("과목 이름을 넣어 줘"); return; }
  if(!sbEdit && subj(n)){ toast("이미 있는 과목이야"); return; }
  const item = {n, c: sbColor, k: sbKind, lock: sbKind === "study" && $("sbLock").checked};
  guarded(sbEdit ? "과목 바꾸기" : "과목 추가", () => {
    const i = subjects.findIndex(y => y.n === n);
    if(i >= 0) subjects[i] = Object.assign({}, item); else subjects.push(Object.assign({}, item));
  }, () => { toast(sbEdit ? `${n} 바꿨어` : `${n} 추가했어`); sbReset(); });
};
window.addEventListener("load", () => {});

/* ============ 설정 내보내기 / 불러오기 (기기 잠금 켜짐 여부는 빼고 전부) ============ */
const BK_FORMAT = "study-timetable-settings";
function exportData(){
  const d = TT.getData();
  if(d.lock) delete d.lock.usage;                         // 오늘 쓴 해제 시간은 기기 기록이라 뺌
  return {format: BK_FORMAT, version: 1, exported: new Date().toISOString(), data: d};
}
$("bkExport").onclick = async () => {
  const txt = JSON.stringify(exportData(), null, 1);
  const t = new Date(), name = `교시표-설정-${t.getFullYear()}${pad(t.getMonth()+1)}${pad(t.getDate())}-${pad(t.getHours())}${pad(t.getMinutes())}.json`;
  const SL = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.StudyLock;
  if(SL){
    try{ const r = await SL.saveDownload({name, text: txt}); if(r.ok){ toast(`다운로드 폴더에 저장했어: ${name}`); return; } }catch{}
    try{ await navigator.clipboard.writeText(txt); toast("파일 저장이 안 돼서 클립보드에 복사했어"); }catch{ toast("저장 실패"); }
    return;
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([txt], {type: "application/json"}));
  a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  toast("내보냈어");
};
function importText(txt){
  let o;
  try{ o = JSON.parse(txt); }catch{ toast("JSON 형식이 아니야"); return; }
  if(!o || o.format !== BK_FORMAT || !o.data || typeof o.data !== "object"){ toast("교시표 설정 파일이 아니야"); return; }
  const when = o.exported ? new Date(o.exported).toLocaleString("ko-KR") : "";
  if(!confirm(`${when ? when + "에 내보낸 " : ""}설정으로 지금 설정을 덮어쓸까?\n(공부 잠금 켜짐 여부는 그대로. 잠금이 켜져 있으면 잠금을 느슨하게 하는 설정은 보류돼)`)) return;
  const d = o.data;
  if(d.lock) delete d.lock.usage;
  guarded("설정 불러오기", () => applyTimetable(d), () => { TT.apply(Object.assign({}, d, {base:undefined, ovr:undefined, baseFull:undefined, free:undefined, ovrFree:undefined, set:undefined, subjects:undefined}), true); drawSet(); toast("불러왔어"); });
}
$("bkFile").onchange = e => {
  const f = e.target.files && e.target.files[0]; if(!f) return;
  if(f.size > 500000){ toast("파일이 너무 커"); e.target.value = ""; return; }
  const rd = new FileReader();
  rd.onload = () => { importText(String(rd.result)); e.target.value = ""; };
  rd.readAsText(f);
};
$("bkImport").onclick = () => $("bkFile").click();
// 계정에 자동 보관된 이전 버전 (앱에서 로그인했을 때)
async function drawHistory(){
  $("histBox").hidden = !window.ttHistory;
  if(!window.ttHistory) return;
  const list = await window.ttHistory();
  if(!list){ $("histList").innerHTML = `<div class="li muted">로그인하면 보여</div>`; return; }
  const L = {school:"학교 시간 비우기", full:"하루 전체", free:"자유 일정"};
  $("histList").innerHTML = list.slice(0, 30).map(h => `<div class="li"><span>${new Date(h.at).toLocaleString("ko-KR", {month:"numeric", day:"numeric", hour:"2-digit", minute:"2-digit"})}<small>${L[h.layout] || h.layout} · 목표 ${h.goals}개</small></span><button type="button" class="txt" data-hist="${h.id}">되돌리기</button></div>`).join("")
    || `<div class="li muted">아직 보관된 버전이 없어 (바뀔 때마다 쌓여)</div>`;
}
$("histList").addEventListener("click", async e => {
  const b = e.target.closest("[data-hist]"); if(!b) return;
  const d = await window.ttHistoryGet(+b.dataset.hist);
  if(!d){ toast("불러오기 실패"); return; }
  importText(JSON.stringify({format: BK_FORMAT, version: 1, exported: null, data: d}));
});
$("bkPasteGo").onclick = () => { const v = $("bkPaste").value.trim(); if(!v){ toast("붙여넣은 내용이 없어"); return; } importText(v); $("bkPaste").value = ""; };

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
$("glClearDone").onclick = () => dangerConfirm("끝낸 목표 기록 지우기", "끝낸 목표 기록이 지워져. 남은 목표는 그대로야.",
  () => { goals = goals.filter(g => !g.done); save(); render(); drawGoals(); });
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
/* ============ 안드로이드 뒤로가기 ============
   열린 창을 하나씩 닫음. 닫을 게 없으면 false → 앱이 뒤로(백그라운드)
   (네이티브 MainActivity가 뒤로 버튼을 누르면 window.ttBack()을 부름) */
window.ttBack = () => {
  const lockDlg = document.getElementById("dlgLock");
  const opened = [...document.querySelectorAll("dialog[open]")].filter(d => d !== lockDlg);
  const top = opened[opened.length - 1];
  if(top){
    if(top.id === "dlgSet"){
      const pane = [...top.querySelectorAll(".pane")].find(p => !p.hidden);
      if(pane && pane.dataset.pane !== "main"){ goPane(pane.dataset.pane === "data" ? "backup" : "main"); return true; }
    }
    top.close("cancel"); return true;
  }
  const f = document.getElementById("focus");
  if(f && !f.hidden){ const x = document.getElementById("focusX"); if(x) x.click(); else f.hidden = true; return true; }
  if(editing){ editing = false; render(); return true; }
  return false;
};

/* ============ 공부 타이머 · 기록 ============
   교시가 아니라 직접 누른 시간만 공부로 셈. 켜 둔 동안은 tt.timer(이 기기)에, 끄면 기록(studyLog)에 들어감 */
var timer = store.get("tt.timer", null);              // {a: 시작ms, s: 과목}
var MS_H = 3600000;
function loggedMin(from, to){                          // [from, to) 안에 든 공부 ms (켜져 있는 것 포함)
  let ms = 0;
  for(const x of Object.values(studyLog)) if(x && x.b > from && x.a < to) ms += Math.min(x.b, to) - Math.max(x.a, from);
  if(timer && timer.a < to){ const b = Math.min(Date.now(), to); if(b > from) ms += b - Math.max(timer.a, from); }
  return ms;
}
function hms(ms){ const t = Math.max(0, Math.floor(ms/1000)); return `${pad(Math.floor(t/3600))}:${pad(Math.floor(t/60)%60)}:${pad(t%60)}`; }
function hmText(ms){ const m = Math.round(ms/60000); return m >= 60 ? `${Math.floor(m/60)}시간${m%60 ? " " + m%60 + "분" : ""}` : `${m}분`; }
function guessSubject(){
  const c = curState(Date.now());
  const s = c.cur && c.cur.slot && !c.cur.slot.fixed ? c.cur.slot.s : (c.next && c.next.slot && !c.next.slot.fixed ? c.next.slot.s : null);
  return s || localStorage.getItem("tt.timerLast") || (subjects.find(x => x.k === "study") || {n:"공부"}).n;
}
function weekStartMs(d = studyDay()){ return weekDates(d)[0].getTime() + dayCut()*60000; }
function drawTimer(){
  const on = !!timer;
  $("tmr").classList.toggle("on", on);
  $("tmrGo").innerHTML = `<i></i>${on ? "그만" : "공부 시작"}`;
  $("tmrSubj").textContent = on ? timer.s : "";
  $("tmrSubj").hidden = !on;
  $("tmrT").textContent = on ? hms(Date.now() - timer.a) : "";
  $("tmr").classList.toggle("lk", on && timer.lockUntil > Date.now());
  $("tmrT").hidden = !on;
  const ws = weekStartMs();
  $("tmrWk").innerHTML = `이번 주 <b>${hmText(loggedMin(ws, ws + 7*86400000))}</b> ›`;
}
// 숫자 고르기 창 (분 단위)
function pickMinutes({title, info, val, min = 10, max = 900, fmt = m => hmText(m*60000)}){
  return new Promise(res => {
    let v = val;
    const draw = () => { $("pkVal").textContent = fmt(v); $("pkOk").textContent = "정하기"; };
    $("pkTitle").textContent = title; $("pkInfo").textContent = info || "";
    $("pkStep").onclick = e => { const b = e.target.closest("[data-d]"); if(b){ v = Math.max(min, Math.min(max, v + +b.dataset.d)); draw(); } };
    $("dlgPick").onclose = () => res($("dlgPick").returnValue === "ok" ? v : null);
    $("dlgPick").returnValue = ""; draw(); $("dlgPick").showModal();
  });
}
async function startTimer(s){
  // 집중 잠금: 정한 시간 동안은 교시가 아니어도 잠김 (일찍 끄려면 미션/코드)
  let lockMin = 0;
  if(APP && set.timerLock){
    lockMin = await pickMinutes({title: "얼마 동안 집중?", info: "이 시간 동안은 허용한 앱만 열려. 일찍 끄려면 미션을 해야 해.", val: +localStorage.getItem("tt.timerLockMin") || 50, min: 10, max: 240});
    if(lockMin == null) return;
    localStorage.setItem("tt.timerLockMin", lockMin);
  }
  timer = {a: Date.now(), s: s || guessSubject(), lockUntil: lockMin ? Date.now() + lockMin*60000 : 0};
  store.set("tt.timer", timer); localStorage.setItem("tt.timerLast", timer.s);
  drawTimer(); render(); scheduleNative(); toast(lockMin ? `${timer.s} 집중 ${lockMin}분 · 잠금 시작` : `${timer.s} 공부 시작`);
}
function stopTimer(force){
  if(!timer) return;
  if(!force && timer.lockUntil > Date.now() && window.ttLockGuard){
    window.ttLockGuard.ask(`집중 잠금 ${hmText(timer.lockUntil - Date.now())} 일찍 끝내기`, () => stopTimer(true));
    return;
  }
  const b = Date.now(), len = b - timer.a;
  if(len >= 60000){
    if(len > 6*MS_H && !confirm(`${hmText(len)} 동안 켜져 있었어. 끄는 걸 잊은 거면 '취소'를 눌러 버려. 그대로 기록할까?`)){ timer = null; store.set("tt.timer", null); drawTimer(); return; }
    studyLog[gid()] = {s: timer.s, a: timer.a, b};
    // 120일보다 오래된 기록은 정리 (동기화 크기)
    const cut = b - 120*86400000;
    for(const [k, x] of Object.entries(studyLog)) if(!x || x.b < cut) delete studyLog[k];
    toast(`${timer.s} ${hmText(len)} 기록했어`);
  }else toast("1분이 안 돼서 기록 안 했어");
  timer = null; store.set("tt.timer", null);
  save(); drawTimer(); render(); scheduleNative();
}
$("tmrGo").onclick = () => timer ? stopTimer() : startTimer();
$("tmrSubj").onclick = () => {
  const names = subjects.filter(x => x.k === "study").map(x => x.n);
  $("tsChips").innerHTML = names.map(n => `<button value="${esc(n)}" class="chip ${timer && timer.s === n ? "on" : ""}" style="--f:${color(n)};--k:${ink(n)}">${esc(n)}</button>`).join("");
  $("dlgTmrSubj").showModal();
};
$("dlgTmrSubj").addEventListener("close", () => {
  const v = $("dlgTmrSubj").returnValue;
  if(timer && v && v !== "cancel"){ timer.s = v; store.set("tt.timer", timer); localStorage.setItem("tt.timerLast", v); drawTimer(); }
});
setInterval(() => { if(timer && !document.hidden) $("tmrT").textContent = hms(Date.now() - timer.a); }, 1000);

/* 오늘 목표 시간: 하루 처음 열 때 한 번 물어봄 */
const dayGoals = () => (set.dayGoal && typeof set.dayGoal === "object" ? set.dayGoal : {});
const goalOfDay = dk => dayGoals()[dk] || 0;
async function askDayGoal(force){
  const dk = dateKey(studyDay());
  if(!force && (goalOfDay(dk) || localStorage.getItem("tt.goalAsked") === dk || new Date().getHours() < 5)) return;
  localStorage.setItem("tt.goalAsked", dk);
  const plan = Math.round(plannedMin(studyDay()) / 10) * 10;
  const last = Object.values(dayGoals()).slice(-1)[0];
  const v = await pickMinutes({title: "오늘 몇 시간 공부할래?", info: `시간표 계획은 ${hmText(plan*60000)}. 공부 타이머로 잰 시간이랑 비교해 줄게.`, val: goalOfDay(dk) || last || plan || 240, min: 30, max: 900});
  if(v == null) return;
  const g = Object.assign({}, dayGoals(), {[dk]: v});
  const cut = dateKey(addDays(studyDay(), -120));
  for(const k of Object.keys(g)) if(k < cut) delete g[k];
  set.dayGoal = g; save(); render();
}
setTimeout(() => { if(!document.hidden) askDayGoal(); }, 1500);
document.addEventListener("visibilitychange", () => { if(!document.hidden) setTimeout(askDayGoal, 800); });

/* 잠깐 해제·느슨하게 바꾸기 기록 (기기끼리 합쳐짐): {id: {at, k:"quick"|"loosen", m:분, r:이유}} */
window.ttLogUnlock = (k, m, title) => {
  const r = window.__lastReason || ""; window.__lastReason = "";
  const log = Object.assign({}, set.ulog || {});
  log[gid()] = {at: Date.now(), k, m: m || 0, r: r.slice(0, 120), t: String(title || "").slice(0, 40)};
  const cut = Date.now() - 120*86400000;
  for(const [id, x] of Object.entries(log)) if(!x || x.at < cut) delete log[id];
  set.ulog = log; save();
};

/* 주별 통계 */
var stWeek = 0;                                        // 0 = 이번 주, -1 = 지난주 …
$("tmrWk").onclick = () => { stWeek = 0; drawStats(); $("dlgStats").showModal(); };
$("stClose").onclick = () => $("dlgStats").close();
$("stPrev").onclick = () => { stWeek--; drawStats(); };
$("stNext").onclick = () => { if(stWeek < 0){ stWeek++; drawStats(); } };
function plannedMin(day){ return slotsOfDay(day).flatMap(x => x.phases).filter(p => p.t === "study").reduce((m, p) => m + (p.b - p.a), 0); }
function goalMs(dt){ const g = goalOfDay(dateKey(dt)); return (g || plannedMin(dt)) * 60000; }
function drawStats(){
  const base = addDays(studyDay(), stWeek*7), wk = weekDates(base), ws = weekStartMs(base), we = ws + 7*86400000;
  $("stRange").textContent = `${md(wk[0])} – ${md(wk[6])}`;
  setTimeout(() => drawAppStats(ws, we), 0);
  $("stNext").disabled = stWeek >= 0; $("stNext").style.visibility = stWeek >= 0 ? "hidden" : "";
  const days = wk.map((dt, i) => ({dt, ms: loggedMin(ws + i*86400000, ws + (i+1)*86400000), plan: goalMs(dt)}));
  const total = days.reduce((m, x) => m + x.ms, 0), plan = days.reduce((m, x) => m + x.plan, 0);
  const prev = loggedMin(ws - 7*86400000, ws), diff = total - prev;
  // 요일별 막대 (잰 시간, 계획은 테두리)
  const max = Math.max(MS_H, ...days.map(x => Math.max(x.ms, x.plan)));
  const W = 340, H = 150, bw = 30, gap = (W - 7*bw)/7, yH = h => (h/max)*(H-24);
  const todayKey = dateKey(studyDay());
  let bars = days.map((x, i) => {
    const X = gap/2 + i*(bw+gap), ph = yH(x.plan), ah = yH(x.ms), isT = dateKey(x.dt) === todayKey;
    return `${x.plan ? `<rect x="${X}" y="${H-20-ph}" width="${bw}" height="${ph}" fill="none" stroke="#c8c8c8" stroke-dasharray="3 3"/>` : ""}
      <rect x="${X+4}" y="${H-20-ah}" width="${bw-8}" height="${ah}" fill="${isT ? "#e1401f" : "#151515"}" rx="1.5"/>
      ${x.ms >= 60000 ? `<text x="${X+bw/2}" y="${H-24-ah}" text-anchor="middle">${(x.ms/MS_H).toFixed(1)}</text>` : ""}
      <text x="${X+bw/2}" y="${H-4}" text-anchor="middle" ${isT ? 'style="fill:#151515"' : ""}>${DAYS[i]}</text>`;
  }).join("");
  // 최근 8주 합계
  const weeks = Array.from({length: 8}, (_, i) => { const s0 = ws - (7-i)*7*86400000; return {s0, ms: loggedMin(s0, s0 + 7*86400000)}; });
  weeks[7].ms = total;
  const wmax = Math.max(MS_H, ...weeks.map(w => w.ms)), W2 = 340, H2 = 90;
  const pts = weeks.map((w, i) => [10 + i*(W2-20)/7, H2 - 18 - (w.ms/wmax)*(H2-30)]);
  const line = `<polyline points="${pts.map(p => p.join(",")).join(" ")}" fill="none" stroke="#151515" stroke-width="1.5"/>`
    + pts.map((p, i) => `<circle cx="${p[0]}" cy="${p[1]}" r="${i === 7 ? 3.5 : 2.5}" fill="${i === 7 ? "#e1401f" : "#151515"}"/>`).join("")
    + weeks.map((w, i) => `<text x="${pts[i][0]}" y="${H2-2}" text-anchor="middle">${i === 7 ? "이번" : md(new Date(w.s0))}</text>`).join("");
  // 과목별
  const bySub = {};
  for(const x of Object.values(studyLog)) if(x && x.b > ws && x.a < we) bySub[x.s] = (bySub[x.s] || 0) + Math.min(x.b, we) - Math.max(x.a, ws);
  if(timer && timer.a < we && Date.now() > ws) bySub[timer.s] = (bySub[timer.s] || 0) + Math.min(Date.now(), we) - Math.max(timer.a, ws);
  const subs = Object.entries(bySub).sort((a, b) => b[1] - a[1]), smax = Math.max(1, ...subs.map(x => x[1]));
  const sessions = Object.entries(studyLog).filter(([k, x]) => x && x.b > ws && x.a < we).sort((a, b) => b[1].a - a[1].a);
  const pct = plan ? Math.round(total/plan*100) : null;
  $("stBody").innerHTML = `
    <div class="st-big"><b>${hmText(total)}</b><span>${plan ? `계획 ${hmText(plan)}의 ${pct}%` : ""}${prev || total ? ` · 지난주보다 ${diff >= 0 ? "+" : "−"}${hmText(Math.abs(diff))}` : ""}</span></div>
    ${statTip(total, plan, ws)}
    <div class="st-h"><span>요일별 (시간)</span><span>점선 = 목표 (안 정한 날은 시간표 계획)</span></div>
    <svg class="st-chart" viewBox="0 0 ${W} ${H}">${bars}</svg>
    <div class="st-h"><span>과목별</span></div>
    ${subs.length ? `<div class="st-sub">${subs.map(([s, ms]) => `<span>${esc(s)}</span><i style="width:${Math.max(2, ms/smax*100)}%;background:${ink(s)}"></i><em>${hmText(ms)}</em>`).join("")}</div>` : `<div class="st-empty">이 주엔 잰 공부가 없어</div>`}
    <div class="st-h"><span>최근 8주</span></div>
    <svg class="st-chart" viewBox="0 0 ${W2} ${H2}">${line}</svg>
    ${unlockStats(ws, we)}
    <div id="stApps"></div>
    <div class="st-h"><span>이번 주 돌아보기</span><span>기기끼리 같이 저장돼</span></div>
    <textarea class="field st-retro" id="stRetro" placeholder="뭐가 잘 됐고, 뭐가 안 됐어? 다음 주엔 뭘 바꿀래?">${esc((set.retro || {})[dateKey(wk[0])] || "")}</textarea>
    <div class="st-h"><span>기록 ${sessions.length}개</span><span>잘못 잰 건 지울 수 있어</span></div>
    <div class="list st-log">${sessions.slice(0, 50).map(([k, x]) => { const a = new Date(x.a), b = new Date(x.b);
      return `<div class="li"><span>${esc(x.s)} · ${hmText(x.b - x.a)}<small>${DAYS[(a.getDay()+6)%7]} ${pad(a.getHours())}:${pad(a.getMinutes())}–${pad(b.getHours())}:${pad(b.getMinutes())}</small></span><button type="button" class="txt" data-stdel="${k}">지우기</button></div>`; }).join("")}</div>`;
}
// 잠깐 해제·느슨하게 바꾼 기록
function unlockStats(ws, we){
  const xs = Object.values(set.ulog || {}).filter(x => x && x.at >= ws && x.at < we).sort((a, b) => b.at - a.at);
  const q = xs.filter(x => x.k === "quick"), l = xs.filter(x => x.k !== "quick");
  const rs = xs.filter(x => x.r).slice(0, 5);
  return `<div class="st-h"><span>잠금 푼 기록</span></div>
    <div class="st-apps"><span>잠깐 해제</span><em>${q.length}번 · ${q.reduce((m, x) => m + (x.m || 0), 0)}분</em><span>느슨하게 바꾸기</span><em>${l.length}번</em></div>
    ${rs.length ? `<div class="list st-log">${rs.map(x => { const d = new Date(x.at); return `<div class="li"><span>${esc(x.r)}<small>${DAYS[(d.getDay()+6)%7]} ${pad(d.getHours())}:${pad(d.getMinutes())} · ${x.k === "quick" ? `잠깐 해제 ${x.m}분` : esc(x.t || "느슨하게 바꾸기")}</small></span></div>`; }).join("")}</div>` : ""}`;
}
// 단계 제안: 많이 풀면 올리기, 2주 연속 잘 지키면 내려 보기 (스스로 줄여 가기)
function statTip(total, plan, ws){
  if(!APP || stWeek !== 0 || !TT.lockLevel) return "";
  const lv = TT.lockLevel(), wk = 7*86400000;
  const unl = (a, b) => Object.values(set.ulog || {}).filter(x => x && x.at >= a && x.at < b).length;
  const rate = (a) => { let t = 0, p = 0; weekDates(new Date(a + 86400000)).forEach((dt, i) => { t += loggedMin(a + i*86400000, a + (i+1)*86400000); p += goalMs(dt); }); return p ? t / p : 0; };
  if(lv === "weak" && unl(ws, ws + wk) >= 7)
    return `<div class="st-tip"><span>이번 주에 ${unl(ws, ws + wk)}번 풀었어. 잠금을 강하게로 올려 볼래?</span><button type="button" class="ghost" data-lv="strong">올리기</button></div>`;
  if(lv === "strong" && rate(ws - wk) >= .8 && rate(ws - 2*wk) >= .8 && unl(ws - 2*wk, ws) <= 4)
    return `<div class="st-tip"><span>2주 연속 목표의 80% 넘게 지켰고 거의 안 풀었어. 약하게로 낮춰 봐도 될 것 같아</span><button type="button" class="ghost" data-lv="weak">낮추기</button></div>`;
  return "";
}
// 이 기기 앱 사용 기록 (교시표 앱 안에만 있음)
async function drawAppStats(ws, we){
  const SLp = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.StudyLock;
  if(!APP || !SLp || !$("stApps")) return;
  let u; try{ u = await SLp.usage({days: Math.min(21, Math.ceil((Date.now() - ws) / 86400000) + 1)}); }catch{ return; }
  if(!u || !u.usage || !$("stApps")) return;
  const skip = k => k === u.self || (u.launchers || {})[k];
  const per = {}, blk = {};
  for(const [d, o] of Object.entries(u.usage)){ const t = new Date(d + "T12:00").getTime(); if(t < ws || t >= we) continue; for(const [k, ms] of Object.entries(o)) if(!skip(k)) per[k] = (per[k] || 0) + ms; }
  for(const [d, o] of Object.entries(u.blocked || {})){ const t = new Date(d + "T12:00").getTime(); if(t < ws || t >= we) continue; for(const [k, n] of Object.entries(o)) blk[k] = (blk[k] || 0) + n; }
  let night = 0;
  for(const [d, h] of Object.entries(u.hours || {})){ const t = new Date(d + "T12:00").getTime(); if(t < ws || t >= we + 86400000) continue; for(let i = 0; i < 6; i++) night += +h[i] || 0; }
  const tot = Object.values(per).reduce((a, b) => a + b, 0);
  const top = Object.entries(per).sort((a, b) => b[1] - a[1]).slice(0, 6), tb = Object.entries(blk).sort((a, b) => b[1] - a[1]).slice(0, 4);
  const nm = k => esc((u.names || {})[k] || k);
  $("stApps").innerHTML = `<div class="st-h"><span>이 기기 폰 사용 (공부 앱 포함)</span><span>${hmText(tot)}</span></div>
    ${top.length ? `<div class="st-apps">${top.map(([k, ms]) => `<span>${nm(k)}</span><em>${hmText(ms)}</em>`).join("")}</div>` : `<div class="st-empty">기록이 아직 없어 (3.2부터 모아)</div>`}
    <div class="st-apps" style="margin-top:8px"><span>새벽 0~6시 사용</span><em>${hmText(night)}</em></div>
    ${tb.length ? `<div class="st-h"><span>막혔는데 열려고 한 앱</span></div><div class="st-apps">${tb.map(([k, n]) => `<span>${nm(k)}</span><em>${n}번</em>`).join("")}</div>` : ""}`;
}
$("stBody").addEventListener("change", e => {
  if(e.target.id !== "stRetro") return;
  const k = dateKey(weekDates(addDays(studyDay(), stWeek*7))[0]);
  set.retro = Object.assign({}, set.retro || {}, {[k]: e.target.value.trim().slice(0, 1000)}); save();
});
$("stBody").addEventListener("click", e => {
  const lv = e.target.closest("[data-lv]"); if(lv && window.ttSetLevel){ $("dlgStats").close(); window.ttSetLevel(lv.dataset.lv); return; }
  const b = e.target.closest("[data-stdel]"); if(!b) return;
  if(!confirm("이 기록을 지울까?")) return;
  delete studyLog[b.dataset.stdel]; save(); drawStats(); drawTimer(); render();
});

window.TT = {
  getData: () => ({base, ovr, set, done, goals, baseFull, free, ovrFree, subjects, log: studyLog, lock: window.ttLockData ? window.ttLockData() : undefined}),
  // 동기화로 올릴 내용: 이 기기에서 보류 중인 시간표가 있으면 그걸로 (서버·다른 기기를 옛 시간표로 되돌리지 않게)
  syncData(){
    const d = TT.getData(), p = JSON.parse(localStorage.getItem("tt.ttPending") || "null");
    if(p) for(const k of Object.keys(p)) if(p[k] !== undefined) d[k] = k === "set" ? Object.assign({}, d.set, p.set) : p[k];
    return d;
  },
  apply(d, noGuard){                                   // 서버에서 받은 설정 적용
    // 시간표 부분: 잠금 켜진 폰에서 잠금 시간이 줄어드는 변경이면 보류 (해제 코드로 적용)
    if(!noGuard && lockOn()){
      const snap = TT_STATE(), before = lockCover();
      applyTimetable(d);
      if(loosens(before, lockCover())){
        restoreState(snap);
        localStorage.setItem("tt.ttPending", JSON.stringify(pickTimetable(d)));
        const at = window.__ttRemoteAt;
        // 다른 기기에서 해제 코드를 넣고 바꾼 거면 바로 적용, 아니면 보류
        (window.ttGrantCheck ? window.ttGrantCheck(at) : Promise.resolve(false)).then(ok => {
          if(ok){ TT.applyPendingTimetable(); toast("다른 기기에서 해제 코드로 바꾼 시간표를 적용했어"); }
          else toast("다른 기기에서 바꾼 시간표가 공부 잠금 시간을 줄여서 이 기기에선 보류했어 (설정 › 공부 잠금)");
        });
      }
    }else applyTimetable(d);
    if(d.done && typeof d.done === "object") done = d.done;
    if(Array.isArray(d.goals)) goals = d.goals;
    if(d.log && typeof d.log === "object" && !Array.isArray(d.log)){ studyLog = d.log; store.set("tt.log", studyLog); }
    store.set("tt.baseFull", baseFull); store.set("tt.free", free); store.set("tt.ovrFree", ovrFree); store.set("tt.subjects", subjects);
    if(d.lock && window.ttApplyLock) window.ttApplyLock(d.lock);   // 잠금 설정 (앱: 잠금 켜진 폰은 느슨해지는 변경을 보류)
    store.set("tt.base", base); store.set("tt.ovr", ovr); store.set("tt.set", set); store.set("tt.done", done); store.set("tt.goals", goals);
    applyFocusStyle(); render(); scheduleNative(); if(window.ttAfterApply) window.ttAfterApply();
  },
  curState, fmt, render, goPane, drawSet, ICON, goalOf: k => goalMap()[k] || null, dateKey, layout, toast, scheduleNative, unlockAudio,
  locks: s => locks(s),
  lockLevel: () => ["weak","strong","extreme"].includes(set.lockLevel) ? set.lockLevel : "weak",
  setLockLevel(v){ set.lockLevel = v; save(); render(); },
  setSet(patch){ Object.assign(set, patch); save(); render(); },
  pickMinutes: o => pickMinutes(o),
  // 공부 타이머 집중 잠금 구간 (잠금 서비스에 같이 넘김)
  timerWindow: () => timer && timer.lockUntil > Date.now() ? {s: timer.a, e: timer.lockUntil, t: "집중 · " + timer.s} : null,
  motto: () => (set.motto || "").trim(),
  focusTime: (cur, now) => TT_SET.focusTime(cur, now),
  focusType: () => fcfg().type,
  focusVis: (t, o) => focusVis(t, o),
  nextDday: () => { const x = upcomingDdays()[0]; return x ? `${x.name} ${ddText(x.n)}` : ""; },
  // 보류된 시간표(다른 기기에서 잠금을 줄이는 변경)를 적용 — 해제 코드 확인 뒤 부름
  applyPendingTimetable(){ const p = JSON.parse(localStorage.getItem("tt.ttPending") || "null"); if(p){ applyTimetable(p); localStorage.removeItem("tt.ttPending"); save(); render(); scheduleNative(); } },
  dropPendingTimetable(){ localStorage.removeItem("tt.ttPending"); },
  hasPendingTimetable: () => !!localStorage.getItem("tt.ttPending"),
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
