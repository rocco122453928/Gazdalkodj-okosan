const http=require('http'),fs=require('fs'),path=require('path'),crypto=require('crypto');
const {Server}=require('socket.io');
const ITEMS={lakas:['Lakás',150000],konyha:['Konyha',40000],butor:['Bútor',35000],mosogep:['Mosógép',25000]};
const S=['start','Rajt',0],F=(t,v)=>['money',t,v],L=['luck','Szerencsekártya',0],B=i=>['shop',ITEMS[i][0],i];
const BOARD=[S,F('Ösztöndíj',20000),B('lakas'),F('Villanyszámla',-12000),L,B('konyha'),
F('Piaci árusítás',15000),B('butor'),F('Fogorvos',-18000),L,B('mosogep'),F('Prémium',30000),
['skip','Dugó',0],B('lakas'),F('Biztosítás',-10000),L,B('konyha'),F('Lomtalanítási kincs',12000),
B('butor'),F('Kirándulás',-15000),L,B('mosogep'),F('Csőtörés',-22000),F('Kamat',10000)];
const CARDS=[['A nagyi borítékot küldött.',25000],['Kiborult a kávé a laptopra.',-20000],['Megnyerted a tombolát!',40000],['Tilosban parkoltál.',-10000],['Eladtad a régi biciklit.',18000],['A macska levert egy vázát.',-8000]];
const FILE=process.env.DATA_FILE||path.join(__dirname,'data.json');
let rooms={};try{rooms=JSON.parse(fs.readFileSync(FILE))}catch{}
for(const r of Object.values(rooms))r.players.forEach(p=>p.online=false);
const save=()=>fs.writeFileSync(FILE,JSON.stringify(rooms));
const web=http.createServer((q,res)=>{
  if(q.url.split('?')[0]!=='/'){res.writeHead(404);return res.end()}
  res.writeHead(200,{'content-type':'text/html; charset=utf-8'});
  fs.createReadStream(path.join(__dirname,'public/index.html')).pipe(res);
});
const io=new Server(web,{maxHttpBufferSize:4096});
const clean=(s,n)=>String(s??'').trim().slice(0,n);
function send(r){
  r.ts=Date.now();save();
  io.to(r.code).emit('state',{...r,players:r.players.map(({token,...p})=>p),board:BOARD,items:ITEMS});
}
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
io.on('connection',sock=>{
  let r,me;
  const enter=(room,p)=>{r=room;me=p;p.online=true;sock.join(r.code);send(r);return{code:r.code,token:p.token,id:p.id}};
  const on=(ev,fn)=>sock.on(ev,(data,cb)=>{
    const reply=typeof cb==='function'?cb:()=>{};
    try{reply(fn(data||{})||{})}catch(e){reply({error:e.message})}
  });
  const need=(c,m)=>{if(!c)throw Error(m)};
  const mine=()=>{need(r&&r.players.includes(me),'Nem vagy szobában.')};
  const myTurn=()=>{mine();need(r.phase==='play'&&r.players[r.turn]===me,'Nem te következel.')};
  const newPlayer=d=>{
    const name=clean(d.name,16);need(name,'Írd be a neved.');
    const avatar=['🦊','🐼','🐸','🦁','🐙','🦉'].includes(d.avatar)?d.avatar:'🦊';
    return{id:crypto.randomUUID(),token:crypto.randomUUID(),name,avatar,money:150000,pos:0,own:[],skip:false,online:true};
  };
  on('create',d=>{
    need(!r,'Már szobában vagy.');const p=newPlayer(d);
    let code;do code=crypto.randomBytes(3).toString('hex').toUpperCase();while(rooms[code]);
    rooms[code]={code,host:p.id,phase:'lobby',players:[p],turn:0,dice:0,pending:null,winner:null,log:[],chat:[],fx:null};
    return enter(rooms[code],p);
  });
  on('join',d=>{
    need(!r,'Már szobában vagy.');const room=rooms[clean(d.code,6).toUpperCase()];need(room,'Nincs ilyen szoba.');
    need(room.phase==='lobby','A játék már elindult.');need(room.players.length<6,'A szoba megtelt.');
    const p=newPlayer(d);room.players.push(p);return enter(room,p);
  });
  on('resume',d=>{
    const room=rooms[d.code],p=room?.players.find(x=>x.token===d.token);
    need(p,'A mentett játék nem található.');return enter(room,p);
  });
  on('start',()=>{mine();need(r.host===me.id&&r.phase==='lobby','Csak a házigazda indíthat.');need(r.players.length>1,'Legalább 2 játékos kell.');r.phase='play';log(r,'Elindult a játék!');send(r)});
  on('roll',()=>{
    myTurn();need(!r.pending,'Előbb dönts a vásárlásról.');
    r.dice=crypto.randomInt(1,7);const to=me.pos+r.dice;me.pos=to%BOARD.length;
    if(to>=BOARD.length){me.money+=50000;log(r,`${me.name} fizetést kapott: +50000 Ft`)}
    land(r,me);send(r);
  });
  on('buy',d=>{
    myTurn();need(r.pending,'Nincs mit venni.');
    if(d.yes===true){
      const [n,price]=ITEMS[r.pending];me.money-=price;me.own.push(r.pending);
      log(r,`${me.name} megvette: ${n}`,{text:`${me.name}: új ${n.toLowerCase()}!`,amt:-price});
      if(me.own.length===4){r.phase='end';r.winner=me.id;r.pending=null;return send(r)}
    }
    next(r);send(r);
  });
  on('skipOffline',()=>{mine();need(r.phase==='play'&&!r.players[r.turn].online,'A soron lévő játékos itt van.');next(r);send(r)});
  on('again',()=>{
    mine();need(r.host===me.id&&r.phase==='end','Csak a házigazda kezdhet újat.');
    r.players.forEach(p=>Object.assign(p,{money:150000,pos:0,own:[],skip:false}));
    Object.assign(r,{phase:'lobby',turn:0,dice:0,winner:null,pending:null,log:[]});send(r);
  });
  on('chat',d=>{mine();const text=clean(d.text,200);if(text){r.chat=[...r.chat,{name:me.name,text}].slice(-40);send(r)}});
  on('leave',()=>{
    mine();const i=r.players.indexOf(me),was=i===r.turn;r.players.splice(i,1);sock.leave(r.code);
    if(!r.players.length){delete rooms[r.code];save()}else{
      if(r.host===me.id)r.host=r.players[0].id;
      if(i<r.turn)r.turn--;
      if(was){r.pending=null;r.turn%=r.players.length}
      if(r.phase==='play'&&r.players.length<2){r.phase='end';r.winner=r.players[0].id}
      send(r);
    }
    r=me=null;
  });
  sock.on('disconnect',()=>{if(!r||!r.players.includes(me))return;
    me.online=false;send(r)});
});
for(const[c,x]of Object.entries(rooms))if(Date.now()-x.ts>864e5*7)delete rooms[c];
web.listen(process.env.PORT||3000,()=>console.log('http://localhost:'+(process.env.PORT||3000)));
