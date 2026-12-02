"use strict";

const { readFileSync } = require("node:fs");
const { createHash, randomBytes, randomInt, timingSafeEqual } = require("node:crypto");
const questions = require("./questions");
const token = () => randomBytes(24).toString("hex");

module.exports = function createQuizHandler(password, classroom) {
  const teacherKey = classroom?.teacherKey ?? token();
  let classCode;
  const digest = value => createHash("sha256").update(value).digest();
  const durations = [20, 30, 45, 60];
  const assets = new Map([
    ...["/","/teacher","/student","/projection"].map(route=>[route,["index.html","text/html"]]),
    ["/style.css",["style.css","text/css"]],["/app.js",["app.js","text/javascript"]]
  ]);
  let room = createRoom();

  function createRoom() {
    return { code: randomBytes(4).toString("hex").toUpperCase(), phase:"deck",
      played:new Set(), players:new Map(), round:null, showRanking:false, recentAnswers:[] };
  }

  function shuffle() {
    const indexes = [0,1,2,3];
    for (let i=indexes.length-1;i>0;i--) {
      const j=randomInt(i+1);
      [indexes[i],indexes[j]]=[indexes[j],indexes[i]];
    }
    return indexes;
  }

  function ranking() {
    const sorted=[...room.players.values()].sort((a,b)=>b.points-a.points||a.name.localeCompare(b.name,"fr"));
    let previous, rank=0;
    return sorted.map(({name,points},i)=>{
      if(previous!==points)rank=i+1;
      previous=points;
      return {rank,name,points};
    });
  }

  function expire(now) {
    if(room.phase==="open" && now>=room.round.deadline)room.phase="closed";
  }

  function snapshot(role, player, now) {
    expire(now);
    const round=room.round;
    const info={phase:room.phase, serverNow:now, total:room.players.size, cards:questions.length,
      played:[...room.played], showRanking:room.showRanking};
    if(role==="teacher"||role==="projection")info.code=room.code;
    if(role==="teacher"||(role==="projection"&&room.showRanking))info.ranking=ranking();
    if(player)info.me={name:player.name,points:player.points};
    if(!round)return info;
    const [topic,question,options,correct,explanation]=questions[round.index];
    const current={id:round.id, number:round.index+1, topic, count:round.votes.size, deadline:round.deadline};
    if(role==="teacher"||room.phase!=="preview")Object.assign(current,{question,options:round.order.map(i=>options[i])});
    if(player) {
      const vote=round.votes.get(player.id);
      current.answered=Boolean(vote);
      if(vote&&room.phase==="result")current.earned=vote.points;
    }
    if(room.phase==="result")Object.assign(current,{
      answer:round.order.indexOf(correct),explanation,
      distribution:[0,1,2,3].map(i=>[...round.votes.values()].filter(vote=>vote.option===i).length)
    });
    return {...info, round:current};
  }

  function advance(action,data,now) {
    expire(now);
    if(action==="reset")room=createRoom();
    else if(action==="draw"&&room.phase==="deck"){
      if(!Number.isInteger(data.card)||!questions[data.card-1]||room.played.has(data.card))throw Error("Carte indisponible.");
      const index=data.card-1;
      const correct=questions[index][3];
      const order=shuffle();
      const last=room.recentAnswers.at(-1);
      if(room.recentAnswers.length===2 && room.recentAnswers.every(position=>position===last) && order[last]===correct){
        // Move the correct answer to one of the other three positions.
        const alternative=(last+1+randomInt(3))%order.length;
        [order[last],order[alternative]]=[order[alternative],order[last]];
      }
      room.recentAnswers=[...room.recentAnswers.slice(-1),order.indexOf(correct)];
      room.round={id:token(),index,order,votes:new Map(),deadline:null};
      room.phase="preview";
      room.showRanking=false;
    } else if(action==="start"&&room.phase==="preview"&&durations.includes(data.seconds)){
      room.round.started=now;
      room.round.deadline=now+data.seconds*1000;
      room.phase="open";
    } else if(action==="close"&&room.phase==="open")room.phase="closed";
    else if(action==="reveal"&&room.phase==="closed"){
      for(const [id,vote] of room.round.votes)room.players.get(id).points+=vote.points;
      room.played.add(room.round.index+1);
      room.phase="result";
    } else if(action==="deck"&&room.phase==="result"){
      room.round=null;room.phase="deck";room.showRanking=false;
    } else if(action==="ranking"&&["deck","result"].includes(room.phase))room.showRanking=Boolean(data.value);
    else throw Error("Cette commande est indisponible à cette étape.");
  }

  function reply(res,status,body,type="application/json") {
    res.writeHead(status,{"Content-Type":type+"; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer"});
    res.end(type==="application/json"?JSON.stringify(body):body);
  }

  async function json(req) {
    if(!req.headers["content-type"]?.startsWith("application/json"))throw Error("Format de requête incorrect.");
    req.setEncoding("utf8");
    let body="";
    for await(const part of req){body+=part;if(body.length>4000)throw Error("Requête trop longue.");}
    return JSON.parse(body);
  }

  return async function handleQuiz(req,res){
    try{
      const prefix = classroom ? "/quiz/atelier" : "/quiz";
      const path = new URL(req.url,"http://localhost").pathname.slice(prefix.length) || "/";
      if (classroom) {
        const session = classroom.session();
        if (session.phase !== 4) return reply(res,409,{error:"Le quiz est fermé."});
        if (classCode !== session.code) {
          room = createRoom();
          classCode = session.code;
        }
        for (const student of session.students) {
          if (!room.players.has(student.token)) {
            room.players.set(student.token,{id:student.token,name:student.name,points:0});
          }
        }
        room.code = session.code;
        if (path === "/api/join" || path === "/api/login") return reply(res,404,{error:"Passez par DISC LIVE."});
      }
      const method=req.method;
      const bearer=req.headers.authorization?.replace(/^Bearer /,"");
      if(method==="GET"&&path==="/health")return reply(res,200,{ok:true});
      if(method==="GET"&&assets.has(path)){
        const [file,type]=assets.get(path);
        return reply(res,200,readFileSync(__dirname+"/"+file),type);
      }
      if(method==="POST"&&path==="/api/login"){
        const {password:attempt}=await json(req);
        if(typeof attempt!=="string"||!timingSafeEqual(digest(attempt),digest(password)))return reply(res,401,{error:"Mot de passe incorrect."});
        return reply(res,200,{token:teacherKey});
      }
      if(path==="/api/teacher"){
        if(bearer!==teacherKey)return reply(res,401,{error:"Connexion enseignant requise."});
        if(method==="POST"){const data=await json(req);advance(data.action,data,Date.now());}
        if(method==="GET"||method==="POST")return reply(res,200,snapshot("teacher",null,Date.now()));
      }
      if(path==="/api/projection"&&method==="GET")return reply(res,200,snapshot("projection",null,Date.now()));
      if(path==="/api/join"&&method==="POST"){
        const data=await json(req);
        if(String(data.code||"").trim().toUpperCase()!==room.code)return reply(res,404,{error:"Code de séance incorrect ou expiré."});
        const name=typeof data.name==="string"?data.name.normalize("NFC").trim().replace(/ +/g," "):"";
        if(!name||name.length>36||!/^\p{L}[\p{L}\p{M} .’'-]*$/u.test(name))throw Error("Saisissez un prénom valide.");
        if(room.players.size>=150)throw Error("La salle est complète.");
        if([...room.players.values()].some(p=>p.name.toLocaleLowerCase("fr")===name.toLocaleLowerCase("fr")))throw Error("Ce prénom existe déjà. Ajoutez une initiale.");
        const credential=token();
        const player={id:credential,name,points:0};
        room.players.set(credential,player);
        return reply(res,200,{token:credential,state:snapshot("student",player,Date.now())});
      }
      if(path==="/api/student"){
        const data=method==="POST"?await json(req):null;
        const player=room.players.get(bearer);
        if(!player)return reply(res,401,{error:"Rejoignez la partie avec le nouveau code."});
        const now=Date.now();
        expire(now);
        if(method==="POST"){
          const round=room.round;
          if(!round||round.id!==data.round)throw Error("Cette question a changé.");
          if(!round.votes.has(player.id)){
            if(room.phase!=="open")throw Error("Le temps est écoulé.");
            if(!Number.isInteger(data.option)||data.option<0||data.option>3)throw Error("Choix invalide.");
            const correct=round.order[data.option]===questions[round.index][3];
            const bonus=Math.round(500*Math.max(0,round.deadline-now)/(round.deadline-round.started));
            round.votes.set(player.id,{option:data.option,points:correct?1000+bonus:0});
          }
        }
        if(method==="GET"||method==="POST")return reply(res,200,snapshot("student",player,now));
      }
      return reply(res,404,{error:"Page introuvable."});
    }catch(error){
      if(!res.headersSent&&!res.destroyed)reply(res,400,{error:error.message});
    }
  };
};
