"use strict";
const app=document.querySelector("#app");
const notice=document.querySelector("#status");
const role=location.pathname.slice("/quiz/".length)||"home";
const embedded = new URLSearchParams(location.search).has("atelier") && window.parent !== window;
const key=embedded ? "disc-live-"+role : "management-cartes-"+role;
if (embedded) document.body.classList.add("embedded");
const letters="ABCD";
let state=null,auth="",duration=30,inFlight=false,mutating=false,revision=0,offset=0,noticeTimer;
try{auth=sessionStorage.getItem(key)||"";}catch{}
const e=text=>String(text??"").replace(/[&<>"']/g,char=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[char]);
const button=(text,action,value="",kind="")=>`<button type="button" class="btn ${kind}" data-action="${action}" data-value="${e(value)}">${e(text)}</button>`;
const panel=(content,classes="")=>`<section class="panel ${classes}">${content}</section>`;
const number=value=>new Intl.NumberFormat("fr-FR").format(value);

function setAuth(value){auth=value;try{sessionStorage.setItem(key,value);}catch{}}
function status(text){notice.textContent=text;clearTimeout(noticeTimer);noticeTimer=setTimeout(()=>{notice.textContent="";},6500);}
async function api(route,data){
  const headers=auth?{Authorization:"Bearer "+auth}:{};
  if(data)headers["Content-Type"]="application/json";
  const begin=Date.now();
  const response=await fetch((embedded?"/quiz/atelier/api/":"/quiz/api/")+route,{method:data?"POST":"GET",headers,
    body:data?JSON.stringify(data):undefined,signal:AbortSignal.timeout(7000)});
  const body=await response.json();
  if(!response.ok)throw Object.assign(Error(body.error),{status:response.status});
  const payload=body.state||body;
  if(payload.serverNow)offset=payload.serverNow-(begin+Date.now())/2;
  return body;
}
async function change(work){
  if(mutating)return;
  revision++;
  mutating=true;
  try{await work();render();}
  catch(error){status(error.message);}
  finally{mutating=false;}
}
function home(){
  return `<section class="hero"><div><p class="eyebrow">Quiz de révision</p><h1>Adapter son<br><span>management</span></h1>
    <p>Révisez l’adaptation du management à la personne et au contexte, puis les repères du DISC.</p>
    <div class="row"><a class="btn primary" href="/quiz/teacher">Ouvrir l’espace enseignant</a><a class="btn" href="/quiz/student">Rejoindre le jeu</a></div>
    </div><div class="hero-cards" aria-hidden="true"><i>?</i><i>?</i><i>?</i></div></section>`;
}
function login(){
  return panel(`<h1>Espace enseignant</h1><form id="login"><label for="password">Mot de passe enseignant</label><input id="password" name="password" type="password" autocomplete="current-password" required><button class="btn primary">Se connecter</button></form>`,"narrow");
}
function join(){
  const code=new URLSearchParams(location.search).get("code")||"";
  return panel(`<h1>Rejoindre le jeu</h1><form id="join"><label for="code">Code de séance</label><input id="code" name="code" maxlength="8" value="${e(code)}" required>
  <label for="name">Prénom</label><input id="name" name="name" maxlength="36" autocomplete="given-name" required><button class="btn primary">Rejoindre</button></form>`,"narrow");
}
function deck(interactive){
  return panel(`<h1>Choisissez une carte</h1><p>${state.played.length} / ${state.cards} cartes jouées</p>
    <div class="deck">${Array.from({length:state.cards},(_,i)=>{
      const n=i+1,played=state.played.includes(n);
      return interactive&&!played?button(n,"draw",n,"tile"):`<div class="tile ${played?"played":""}">${n}${played?'<small>Jouée</small>':""}</div>`;
    }).join("")}</div>`);
}
function rankingRows(entries,previousRanks=new Map()){
  return entries.map(({name,rank,points})=>{
    const previous=previousRanks.get(name);
    const change=previous===undefined?0:previous-rank;
    const movement=change===0?"":`<small class="rank-movement ${change>0?"rank-up":"rank-down"}"
      aria-label="${Math.abs(change)} place(s) ${change>0?"gagnée(s)":"perdue(s)"}">${change>0?"↑":"↓"} ${Math.abs(change)}</small>`;
    return `<li data-player="${e(name)}"><strong>${rank}</strong><span>${e(name)} ${movement}</span><b>${number(points)} pts</b></li>`;
  }).join("");
}
function ranking(){
  return panel(`<h2>Classement complet</h2>
    ${state.ranking?.length?`<ol class="ranking">${rankingRows(state.ranking)}</ol>`:"<p>Aucun participant inscrit.</p>"}`);
}
function animateProjectedRanking(){
  const list=app.querySelector(".ranking");
  if(!list||!state.showRanking)return;
  const storageKey=(embedded?"disc-live":"management-cartes")+"-projected-ranking";
  let previous;
  try{
    previous=JSON.parse(sessionStorage.getItem(storageKey));
    sessionStorage.setItem(storageKey,JSON.stringify({code:state.code,entries:state.ranking}));
  }catch{}
  if(previous?.code!==state.code||!Array.isArray(previous.entries))return;
  const oldRanks=new Map(previous.entries.map(p=>[p.name,p.rank]));
  const positions=new Map();
  const reduceMotion=matchMedia("(prefers-reduced-motion: reduce)").matches;
  if(!reduceMotion){
    list.innerHTML=rankingRows(previous.entries);
    for(const row of list.children)positions.set(row.dataset.player,row.getBoundingClientRect());
  }
  list.innerHTML=rankingRows(state.ranking,oldRanks);
  for(const row of list.children){
    const before=positions.get(row.dataset.player);
    if(!before)continue;
    const after=row.getBoundingClientRect();
    const x=before.left-after.left;
    const y=before.top-after.top;
    if(x||y)row.animate([{transform:`translate(${x}px,${y}px)`,zIndex:1},{transform:"translate(0,0)",zIndex:1}],
      {duration:850,easing:"cubic-bezier(.2,.7,.25,1)"});
  }
}
function timer(){
  return `<div class="clock"><strong id="remaining">—</strong><span>secondes</span></div>`;
}
function question(interactive=false){
  const r=state.round;
  const revealed=state.phase==="result";
  return panel(`<div class="row question-head"><p class="eyebrow">Carte ${r.number} · ${e(r.topic)}</p>${state.phase==="open"?timer():""}</div>
    <h1 class="question">${e(r.question)}</h1><div class="answers">${r.options.map((label,i)=>{
      const body=`<span class="letter">${letters[i]}</span><span>${e(label)}${revealed?`<small>${r.distribution[i]} réponse(s)${r.answer===i?" · Bonne réponse":""}</small>`:""}</span>`;
      return interactive?`<button type="button" class="choice" data-action="vote" data-value="${i}">${body}</button>`:
        `<div class="choice ${revealed&&r.answer===i?"correct":""}">${body}</div>`;
    }).join("")}</div>
    ${role!=="student"||revealed?`<p class="count">${r.count} réponse(s) · ${state.total} inscrit(s)</p>`:""}
    ${revealed?`<div class="explanation"><h2>Pourquoi cette réponse ?</h2><p>${e(r.explanation)}</p></div>`:""}
  `,state.phase==="preview"?"flip":"");
}
function teacher(){
  if(!state)return login();
  const controls={
    deck:"",
    preview:`<label for="duration">Temps de réponse</label> <select id="duration">${[20,30,45,60].map(sec=>`<option ${duration===sec?"selected":""}>${sec}</option>`).join("")}</select> ${button("Top départ","start","","primary")}`,
    open:button("Fermer le vote","close"),
    closed:button("Révéler la bonne réponse","reveal","","primary"),
    result:button("Choisir la carte suivante","deck","","primary")
  };
  const rank=["deck","result"].includes(state.phase)?button(state.showRanking?"Masquer le classement projeté":"Projeter le classement complet","ranking"):"";
  const access = `<section class="access panel"><div><p class="eyebrow">Code de séance</p><strong>${e(state.code)}</strong></div>
  <a class="btn" href="/quiz/student?code=${e(state.code)}" target="_blank" rel="noopener">Lien étudiant</a>${button("Copier le lien","copy")}
  <a class="btn" href="/quiz/projection" target="_blank" rel="noopener">Ouvrir la projection</a>
  <span class="muted">${state.total} inscrit(s)</span></section>`;
  return `${embedded?'':access}
  ${controls[state.phase]||rank?panel(`<div class="row">${controls[state.phase]}${rank}</div>`):""}
  ${state.phase==="deck"?deck(true):question()}
  <details ${state.showRanking?"open":""}><summary>Consulter le classement</summary>${ranking()}</details>
  <div class="row footer-controls">${embedded?"":button("Nouvelle séance","reset")}</div>`;
}
function projection(){
  if(!state)return panel("<h1>Connexion à la séance…</h1>");
  if(state.showRanking)return ranking();
  if(state.phase==="deck")return `<p class="join-code">Rejoindre le jeu · ${e(state.code)}</p>${deck(false)}`;
  if(state.phase==="preview")return panel(`<p class="eyebrow">Carte ${state.round.number}</p><h1>${e(state.round.topic)}</h1><p>Préparez-vous. La question apparaît au top départ.</p>`,"flip");
  return question();
}
function student(){
  if(!state)return join();
  const heading=`<div class="access panel"><strong>${e(state.me.name)}</strong><b>${number(state.me.points)} pts</b></div>`;
  if(state.phase==="deck")return heading+panel("<h1>Choix de la carte</h1><p>Regardez la projection. La prochaine carte sera choisie en classe.</p>");
  if(state.phase==="preview")return heading+panel(`<p class="eyebrow">Carte ${state.round.number}</p><h1>${e(state.round.topic)}</h1><p>En attente du top départ.</p>`);
  if(state.phase==="result"){
    const earned=state.round.earned;
    return heading+panel(`<h2>${earned===undefined?"Tour terminé":earned?"+"+number(earned)+" points":"0 point"}</h2>`)+question();
  }
  if(state.round.answered)return heading+panel("<h1>Réponse enregistrée</h1><p>La correction et les points s’afficheront quand l’enseignant les révélera.</p>");
  if(state.phase==="closed")return heading+panel("<h1>Temps écoulé</h1><p>Attends la correction.</p>");
  return heading+question(true);
}
function tick(){
  const display=document.querySelector("#remaining");
  if(!display||!state?.round?.deadline)return;
  display.textContent=Math.max(0,Math.ceil((state.round.deadline-Date.now()-offset)/1000));
}
function render(){
  document.body.classList.toggle("project",role==="projection");
  const rankingOpen=app.querySelector("details")?.open;
  app.innerHTML=({home,teacher,student,projection}[role]||home)();
  if(role==="projection")animateProjectedRanking();
  if(rankingOpen&&app.querySelector("details"))app.querySelector("details").open=true;
  tick();
}
function stamp(value){
  const {serverNow,...visible}=value;
  if(role==="student"&&visible.phase!=="result"){
    delete visible.total;
    if(visible.round){
      const {count,...round}=visible.round;
      visible.round=round;
    }
  }
  return JSON.stringify(visible);
}
async function poll(){
  if(inFlight||mutating||role==="home"||(!auth&&role!=="projection"))return;
  const current=revision;
  inFlight=true;
  try{
    const next=await api(role);
    if(current===revision&&(!state||stamp(next)!==stamp(state))){state=next;render();}
  }catch(error){
    if(current===revision&&error.status===401){setAuth("");state=null;render();status(error.message);}
  }finally{inFlight=false;}
}
app.addEventListener("click",event=>{
  const control=event.target.closest("[data-action]");
  if(!control)return;
  const {action,value}=control.dataset;
  if(action==="copy"){
    navigator.clipboard.writeText(location.origin+"/quiz/student?code="+state.code).then(()=>status("Lien copié.")).catch(()=>status("Copiez l’adresse du lien étudiant."));
    return;
  }
  if(action==="reset"&&!confirm("Commencer une nouvelle séance et effacer le classement actuel ?"))return;
  change(async()=>{
    state=action==="vote"?await api("student",{round:state.round.id,option:Number(value)}):
      await api("teacher",{action,card:Number(value),seconds:duration,value:!state.showRanking});
  });
});
app.addEventListener("change",event=>{if(event.target.id==="duration")duration=Number(event.target.value);});
app.addEventListener("submit",event=>{
  event.preventDefault();
  const data=Object.fromEntries(new FormData(event.target));
  change(async()=>{
    if(event.target.id==="login"){setAuth((await api("login",data)).token);state=await api("teacher");}
    else if(event.target.id==="join"){const result=await api("join",data);setAuth(result.token);state=result.state;}
  });
});
render();poll();setInterval(poll,600);setInterval(tick,120);

if (embedded) new ResizeObserver(() => {
  window.parent.postMessage({quizHeight: Math.ceil(app.getBoundingClientRect().bottom + 10)},location.origin);
}).observe(app);
