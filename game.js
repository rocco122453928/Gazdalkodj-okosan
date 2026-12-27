const crypto=require('crypto');
const ITEMS={lakas:['Lakás',150000],konyha:['Konyha',40000],butor:['Bútor',35000],mosogep:['Mosógép',25000]};
const S=['start','Rajt',0],F=(t,v)=>['money',t,v],L=['luck','Szerencsekártya',0],B=i=>['shop',ITEMS[i][0],i];
const BOARD=[S,F('Ösztöndíj',20000),B('lakas'),F('Villanyszámla',-12000),L,B('konyha'),
F('Piaci árusítás',15000),B('butor'),F('Fogorvos',-18000),L,B('mosogep'),F('Prémium',30000),
['skip','Dugó',0],B('lakas'),F('Biztosítás',-10000),L,B('konyha'),F('Lomtalanítási kincs',12000),
B('butor'),F('Kirándulás',-15000),L,B('mosogep'),F('Csőtörés',-22000),F('Kamat',10000)];
const CARDS=[['A nagyi borítékot küldött.',25000],['Kiborult a kávé a laptopra.',-20000],['Megnyerted a tombolát!',40000],['Tilosban parkoltál.',-10000],['Eladtad a régi biciklit.',18000],['A macska levert egy vázát.',-8000]];
const clean=(s,n)=>String(s??'').trim().slice(0,n);
const log=(r,m,fx)=>{r.log=[...r.log,m].slice(-30);if(fx)r.fx={id:(r.fx?.id||0)+1,...fx}};
function next(r){
  r.pending=null;
  for(let i=0;i<r.players.length*2;i++){
    r.turn=(r.turn+1)%r.players.length;
    const p=r.players[r.turn];
    if(p.skip){p.skip=false;log(r,`${p.name} kimarad egy körből.`)}else return;
  }
}
function land(r,p){
  const [type,title,v]=BOARD[p.pos];
  if(type==='money'||type==='luck'){
    const [text,amt]=type==='luck'?CARDS[crypto.randomInt(CARDS.length)]:[title,v];
    p.money=Math.max(0,p.money+amt);
    log(r,`${p.name}: ${text} ${amt>0?'+':''}${amt} Ft`,{text,amt});
  }else if(type==='skip'){p.skip=true;log(r,`${p.name} dugóba került.`,{text:'Dugó! Egy kör kimarad.',amt:0})}
  else if(type==='shop'&&!p.own.includes(v)&&(v==='lakas'||p.own.includes('lakas'))&&p.money>=ITEMS[v][1]){r.pending=v;return}
  next(r);
}

const URL_=process.env.KV_REST_API_URL||process.env.UPSTASH_REDIS_REST_URL;
const TOK=process.env.KV_REST_API_TOKEN||process.env.UPSTASH_REDIS_REST_TOKEN;
async function redis(...cmd){
  if(!URL_||!TOK)throw Error('Nincs adatbázis: kösd be az Upstash Redist, majd telepítsd újra (Redeploy).');
  const j=await(await fetch(URL_,{method:'POST',headers:{authorization:'Bearer '+TOK},body:JSON.stringify(cmd)})).json();
  if(j.error)throw Error(j.error);return j.result;
}
const need=(c,m)=>{if(!c)throw Error(m)};
const fresh={money:150000,pos:0,own:[],skip:false};
const newPlayer=d=>{
  const name=clean(d.name,16);need(name,'Írd be a neved.');
  const avatar=['🦊','🐼','🐸','🦁','🐙','🦉'].includes(d.avatar)?d.avatar:'🦊';
  return{id:crypto.randomUUID(),token:crypto.randomUUID(),name,avatar,...fresh,own:[],seen:Date.now()};
};
const online=p=>Date.now()-p.seen<12000;
function act(r,me,ev,d){
  const host=r.host===me.id,turn=()=>need(r.phase==='play'&&r.players[r.turn]===me,'Nem te következel.');
  if(ev==='start'){need(host&&r.phase==='lobby','Csak a házigazda indíthat.');need(r.players.length>1,'Legalább 2 játékos kell.');r.phase='play';log(r,'Elindult a játék!')}
  if(ev==='roll'){turn();need(!r.pending,'Előbb dönts a vásárlásról.');r.dice=crypto.randomInt(1,7);const to=me.pos+r.dice;me.pos=to%BOARD.length;
    if(to>=BOARD.length){me.money+=50000;log(r,`${me.name} fizetést kapott: +50000 Ft`)}land(r,me)}
  if(ev==='buy'){turn();need(r.pending,'Nincs mit venni.');
    if(d.yes===true){const[n,price]=ITEMS[r.pending];me.money-=price;me.own.push(r.pending);log(r,`${me.name} megvette: ${n}`,{text:`${me.name}: új ${n.toLowerCase()}!`,amt:-price});
      if(me.own.length===4){r.phase='end';r.winner=me.id;r.pending=null;return}}
    next(r)}
  if(ev==='skipOffline'){need(r.phase==='play'&&!online(r.players[r.turn]),'A soron lévő játékos itt van.');next(r)}
  if(ev==='again'){need(host&&r.phase==='end','Csak a házigazda kezdhet újat.');r.players.forEach(p=>Object.assign(p,fresh,{own:[]}));Object.assign(r,{phase:'lobby',turn:0,dice:0,winner:null,pending:null,log:[]})}
  if(ev==='chat'){const text=clean(d.text,200);if(text)r.chat=[...r.chat,{name:me.name,text}].slice(-40)}
  if(ev==='leave'){const i=r.players.indexOf(me),was=i===r.turn;r.players.splice(i,1);if(!r.players.length)return;
    if(host)r.host=r.players[0].id;if(i<r.turn)r.turn--;if(was){r.pending=null;r.turn%=r.players.length}
    if(r.phase==='play'&&r.players.length<2){r.phase='end';r.winner=r.players[0].id}}
}
const view=r=>({...r,players:r.players.map(({token,seen,...p})=>({...p,online:online({seen})})),board:BOARD,items:ITEMS});
module.exports=async(req,res)=>{
  let key,lock=false;const owner=crypto.randomUUID();
  try{
    need(req.method==='POST','Csak POST.');
    const{ev,data:d={},cred}=req.body||{};
    const code=ev==='create'?crypto.randomBytes(3).toString('hex').toUpperCase():clean(ev==='join'?d.code:ev==='resume'?d.code:cred?.code,6).toUpperCase();
    need(/^[0-9A-F]{6}$/.test(code),'Nincs ilyen szoba.');key='room:'+code;
    for(let i=0;i<30&&!lock;i++){lock=await redis('SET','lock:'+code,owner,'NX','PX',5000)==='OK';if(!lock)await new Promise(f=>setTimeout(f,100))}
    need(lock,'A szoba foglalt, próbáld újra.');
    let r=JSON.parse(await redis('GET',key)),me,dirty=ev!=='poll';
    if(ev==='create'){need(!r,'Próbáld újra.');me=newPlayer(d);r={code,host:me.id,phase:'lobby',players:[me],turn:0,dice:0,pending:null,winner:null,log:[],chat:[],fx:null,rev:0}}
    else{need(r,'Nincs ilyen szoba.');
      if(ev==='join'){need(r.phase==='lobby','A játék már elindult.');need(r.players.length<6,'A szoba megtelt.');me=newPlayer(d);r.players.push(me)}
      else{const t=ev==='resume'?d.token:cred?.token;me=r.players.find(p=>p.token===t);need(me,'A mentett játék nem található.');act(r,me,ev,d)}}
    const stale=Date.now()-me.seen>4000;me.seen=Date.now();
    if(dirty||stale){r.rev++;await redis('SET',key,JSON.stringify(r),'EX',604800)}
    res.json({code,token:me.token,id:me.id,state:view(r)});
  }catch(e){res.json({error:e.message})}
  finally{if(lock)await redis('DEL','lock:'+key.slice(5)).catch(()=>{})}
};
