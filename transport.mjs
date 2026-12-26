import {createCipheriv,createDecipheriv,randomBytes,randomUUID,createHash,timingSafeEqual,generateKeyPairSync,createPublicKey,createPrivateKey,diffieHellman,hkdfSync} from 'node:crypto'
import {readFileSync,writeFileSync,renameSync} from 'node:fs'
import {setTimeout as sleep} from 'node:timers/promises'
import {gzipSync,gunzipSync} from 'node:zlib'
export const hash=b=>createHash('sha256').update(b).digest('hex')
export const FRAME=8192,MAX_FRAMES=384
export function key(name){
 const s=process.env[name]
 if(!/^[a-f0-9]{64}$/i.test(s||''))throw Error('Missing 32-byte hex key in '+name)
 return Buffer.from(s,'hex')
}
export function pack(secret,channel,obj){
 const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',secret,iv)
 cipher.setAAD(Buffer.from(channel))
 const data=Buffer.concat([iv,cipher.update(gzipSync(JSON.stringify(obj))),cipher.final(),cipher.getAuthTag()])
 if(data.length>12582912)throw Error('Compressed message exceeds 12 MiB')
 return data.toString('base64')
}
export function unpack(secret,channel,str){
 const data=Buffer.from(str,'base64')
 const cipher=createDecipheriv('aes-256-gcm',secret,data.subarray(0,12))
 cipher.setAAD(Buffer.from(channel));cipher.setAuthTag(data.subarray(-16))
 return JSON.parse(gunzipSync(Buffer.concat([cipher.update(data.subarray(12,-16)),cipher.final()]),{maxOutputLength:64*1024*1024}))
}
// Reassembles multi-frame messages without letting any peer starve the others.
// Single-frame messages never enter the buffer. Each sender may hold a few partial
// messages; when the buffer is full the oldest partial of the busiest sender is evicted.
// Partials expire a fixed time after their first frame, so slow drips cannot keep them alive.
export class Assembler{
 constructor({perSender=4,total=64,maxChars=16*1024*1024,ttlMs=60000,now=Date.now}={}){
  Object.assign(this,{perSender,total,maxChars,ttlMs,now})
  this.sets=new Map();this.chars=0
 }
 drop(k){const s=this.sets.get(k);if(s){this.chars-=s.chars;this.sets.delete(k)}}
 sweep(t=this.now()){for(const [k,s] of this.sets)if(t-s.time>this.ttlMs)this.drop(k)}
 evict(keep){
  const count=new Map()
  for(const s of this.sets.values())count.set(s.from,(count.get(s.from)||0)+1)
  let victim,best
  for(const [k,s] of this.sets){
   if(k===keep)continue
   const c=count.get(s.from)
   if(!best||c>best.c||(c===best.c&&s.time<best.time)){victim=k;best={c,time:s.time}}
  }
  if(victim===undefined)return false
  this.drop(victim);return true
 }
 add(from,f){
  if(f.n===1)return f.i===0?f.body:undefined
  const t=this.now(),k=from+'\u0000'+f.id
  this.sweep(t)
  let s=this.sets.get(k)
  if(!s){
   const mine=[...this.sets].filter(([,v])=>v.from===from).sort((a,b)=>a[1].time-b[1].time)
   while(mine.length>=this.perSender)this.drop(mine.shift()[0])
   while(this.sets.size>=this.total&&this.evict())continue
   s={from,time:t,n:f.n,parts:new Map(),chars:0}
   this.sets.set(k,s)
  }
  if(s.n!==f.n||s.parts.has(f.i))return
  while(this.chars+f.body.length>this.maxChars&&this.evict(k))continue
  if(this.chars+f.body.length>this.maxChars)return
  s.parts.set(f.i,f.body);s.chars+=f.body.length;this.chars+=f.body.length
  if(s.parts.size<s.n)return
  this.drop(k)
  return Array.from({length:s.n},(_,i)=>s.parts.get(i)).join('')
 }
}
// Accepts an Intercom invite or welcome as base64 text, or @path to a file holding it.
export function credential(value,label){
 if(!value)return undefined
 const v=(value.startsWith('@')?readFileSync(value.slice(1),'utf8'):value).trim()
 if(!/^[A-Za-z0-9+/_=-]{16,65536}$/.test(v))throw Error('Invalid '+label+': expected base64 text or @file')
 return v
}
export function validFrame(f){
 return f&&f.v==='sw3'&&Number.isInteger(f.n)&&f.n>=1&&f.n<=MAX_FRAMES&&Number.isInteger(f.i)&&f.i>=0&&f.i<f.n&&typeof f.body==='string'&&f.body.length<=FRAME&&typeof f.id==='string'&&f.id.length===36
}
export async function bridge(config,receive){
 const url=config.bridge||'ws://127.0.0.1:49222',channel=config.channel
 if(!/^ws:\/\/127\.0\.0\.1:\d+$/.test(url)||!process.env.SC_TOKEN||!/^[-a-z0-9_]{4,64}$/.test(channel||''))throw Error('Check local bridge, SC_TOKEN and channel')
 if(config.peer!==undefined&&!/^[a-f0-9]{64}$/i.test(config.peer))throw Error('Provider peer must be a 64-character hex public key')
 const invite=credential(config.invite,'invite'),welcome=credential(config.welcome,'welcome')
 const peer=config.peer?.toLowerCase(),requireVerified=Boolean(config.requireVerified)
 const ws=new WebSocket(url),assembler=new Assembler()
 const sweeper=setInterval(()=>assembler.sweep(),15000);sweeper.unref?.()
 const send=o=>ws.send(JSON.stringify(o))
 let ready=false
 await new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>ws.close(),15000)
  ws.onopen=()=>send({type:'auth',token:process.env.SC_TOKEN})
  ws.onerror=()=>reject(Error('Bridge connection error'))
  ws.onclose=()=>{
   clearTimeout(timer);clearInterval(sweeper)
   if(ready){
    // Answer calls in flight before exiting, so callers learn the outcome is unknown instead of timing out.
    try{config.onClose?.()}catch{}
    setTimeout(()=>process.exit(75),300).unref?.()
    return
   }
   reject(Error('Bridge closed'))
  }
  ws.onmessage=e=>{
   try{
    const x=JSON.parse(e.data)
    if(x.type==='auth_ok')return send({type:'join',channel,...(invite&&{invite}),...(welcome&&{welcome})})
    if(x.type==='joined'){clearTimeout(timer);ready=true;resolve();return}
    if(x.type==='error'){console.error('SC-Bridge command rejected');if(!ready)ws.close();return}
    if(!ready||x.type!=='sidechannel_message'||x.channel!==channel||x.verified===false)return
    if(requireVerified&&x.verified!==true)return
    if(peer&&String(x.from).toLowerCase()!==peer)return
    const f=typeof x.message==='string'?JSON.parse(x.message):x.message
    if(!validFrame(f))return
    const str=assembler.add(String(x.from),f)
    if(str!==undefined)Promise.resolve(receive(str,x.from)).catch(err=>console.error('Delivery failed',err.message))
   }catch{}
  }
 })
 return async str=>{
  const id=randomUUID(),n=Math.ceil(str.length/FRAME)
  if(n>MAX_FRAMES)throw Error('Frame limit exceeded')
  for(let i=0;i<n;i++){
   if(ws.readyState!==1)throw Error('Disconnected')
   send({type:'send',channel,message:{v:'sw3',id,i,n,body:str.slice(i*FRAME,(i+1)*FRAME)},...(invite&&{invite})})
   if(n>1)await sleep(35)
  }
 }
}
// Stable JSON with sorted object keys, so equal arguments always hash and bill the same way.
export function canonical(v){
 if(Array.isArray(v))return v.map(canonical)
 if(v&&typeof v==='object')return Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])]))
 return v
}
export const REQUEST_ARG='swarm_request_id',ID=/^[-a-zA-Z0-9_.]{1,96}$/
// Remembers calls whose outcome is unknown (timeout, lost reply) so an identical retry
// reuses the same request ID. The provider then returns the recorded result instead of
// performing the operation, and charging, a second time.
export class Outcomes{
 constructor({windowMs=15*60000,max=1000,now=Date.now}={}){Object.assign(this,{windowMs,max,now});this.map=new Map()}
 key(name,args){return hash(JSON.stringify([name,canonical(args||{})]))}
 sweep(){const t=this.now();for(const [k,v] of this.map)if(t-v.at>this.windowMs)this.map.delete(k)}
 get(name,args){this.sweep();return this.map.get(this.key(name,args))?.id}
 unknown(name,args,id){this.sweep();if(this.map.size>=this.max)this.map.delete(this.map.keys().next().value);this.map.set(this.key(name,args),{id,at:this.now()})}
 settled(name,args,id){const k=this.key(name,args);if(this.map.get(k)?.id===id)this.map.delete(k)}
}
// Splits an MCP tools/call into forwarded params and the request ID to use.
export function prepareCall(params,outcomes,fresh=randomUUID){
 const args={...(params?.arguments||{})}
 const given=args[REQUEST_ARG];delete args[REQUEST_ARG]
 const meta=params?._meta?.['swarm/requestId']
 for(const v of [meta,given])if(v!==undefined&&(typeof v!=='string'||!ID.test(v)))throw Error('Invalid request ID. Use 1-96 letters, digits, dot, dash or underscore')
 const clean=canonical(args)
 const remembered=outcomes.get(params?.name,clean)
 const id=meta||given||remembered||fresh()
 const forwarded={...params,arguments:clean}
 if(forwarded._meta){forwarded._meta={...forwarded._meta};delete forwarded._meta['swarm/requestId'];if(!Object.keys(forwarded._meta).length)delete forwarded._meta}
 return {id,params:forwarded,explicit:Boolean(meta||given),reused:!meta&&!given&&Boolean(remembered)}
}
export function withRequestArg(tool){
 const s=tool.inputSchema&&typeof tool.inputSchema==='object'?tool.inputSchema:{type:'object'}
 return {...tool,inputSchema:{...s,properties:{...(s.properties||{}),[REQUEST_ARG]:{type:'string',pattern:'^[-a-zA-Z0-9_.]{1,96}$',description:'Optional idempotency key. Choose a new value for each new operation and reuse it only when retrying that same call after an error or timeout. A repeat with the same key returns the recorded result without a second effect or charge.'}}}}
}

// Constant-time comparison for local bearer tokens.
export function sameSecret(a,b){
 const x=Buffer.from(String(a??'')),y=Buffer.from(String(b??''))
 return x.length===y.length&&timingSafeEqual(x,y)
}
// TNK decimal strings to 18-decimal integer units, for comparing a charge with the caller's cap.
export function tnkUnits(s){
 if(typeof s!=='string'||!/^(0|[1-9][0-9]{0,12})(\.[0-9]{1,18})?$/.test(s))throw Error('Expected decimal TNK string')
 const [a,b='']=s.split('.')
 return BigInt(a+b.padEnd(18,'0'))
}
export function overCap(net,max){
 try{return tnkUnits(net)>tnkUnits(max)}catch{return false}
}
// Unknown-outcome memory that survives a client restart when given a file.
export class StoredOutcomes extends Outcomes{
 constructor(file,opts){
  super(opts);this.file=file
  try{for(const [k,v] of Object.entries(JSON.parse(readFileSync(file,'utf8'))))if(v&&ID.test(v.id)&&Number.isFinite(v.at))this.map.set(k,v)}catch{}
  this.sweep()
 }
 save(){
  if(!this.file)return
  try{const tmp=this.file+'.tmp';writeFileSync(tmp,JSON.stringify(Object.fromEntries(this.map)),{mode:0o600});renameSync(tmp,this.file)}catch{}
 }
 unknown(...a){super.unknown(...a);this.save()}
 settled(...a){const n=this.map.size;super.settled(...a);if(this.map.size!==n)this.save()}
}

// Session keys (4.3.0). The account key is used only to open a session: each side makes a one-off
// X25519 key pair, the two halves are exchanged inside messages sealed with the account key, and the
// session key is derived from the shared secret plus the account key. Requests and replies then use
// the session key, which lives in memory only and expires. Recorded traffic cannot be read later with
// the account key alone, because the one-off private halves are thrown away.
// Wire format: 's1.<sid>.<sealed>' for session messages, 's1x.<sid>' asks the client to open a new
// session (unknown or expired sid), and plain base64 for account-key messages (hello, welcome, legacy).
export const SID=/^[a-f0-9]{32}$/
const X25519_SPKI=Buffer.from('302a300506032b656e032100','hex')
export function ephemeral(){
 const {publicKey,privateKey}=generateKeyPairSync('x25519')
 return {privateKey,pub:publicKey.export({format:'der',type:'spki'}).subarray(-32).toString('base64')}
}
export function sessionKey(privateKey,peerPub,account,channel,sid){
 const raw=Buffer.from(String(peerPub||''),'base64')
 if(raw.length!==32||!SID.test(sid||''))throw Error('Invalid session offer')
 let shared
 try{shared=diffieHellman({privateKey,publicKey:createPublicKey({key:Buffer.concat([X25519_SPKI,raw]),format:'der',type:'spki'})})}catch{throw Error('Invalid session offer')}
 if(shared.every(b=>b===0))throw Error('Invalid session offer')
 return Buffer.from(hkdfSync('sha256',shared,account,'swarm-session-v1|'+channel+'|'+sid,32))
}
export function packSession(k,sid,channel,obj){return 's1.'+sid+'.'+pack(k,channel+'|'+sid,obj)}
export function unpackSession(k,sid,channel,body){return unpack(k,channel+'|'+sid,body)}
// Sign-up messages: 'e1.<one-off public key>.<sealed>'. Only the holder of the provider's enrolment key can open them.
const X25519_PKCS8=Buffer.from('302e020100300506032b656e04220420','hex')
export const enrolPrivate=raw=>createPrivateKey({key:Buffer.concat([X25519_PKCS8,raw]),format:'der',type:'pkcs8'})
export const enrolPublic=raw=>createPublicKey(enrolPrivate(raw)).export({format:'der',type:'spki'}).subarray(-32).toString('hex')
function enrolKey(privateKey,peerRaw,oneOffRaw,channel){
 if(peerRaw.length!==32)throw Error('Invalid sign-up key')
 const shared=diffieHellman({privateKey,publicKey:createPublicKey({key:Buffer.concat([X25519_SPKI,peerRaw]),format:'der',type:'spki'})})
 if(shared.every(b=>b===0))throw Error('Invalid sign-up key')
 return Buffer.from(hkdfSync('sha256',shared,oneOffRaw,'swarm-enrol-v1|'+channel,32))
}
export function packEnrol(providerHex,channel,obj){
 const e=ephemeral(),raw=Buffer.from(e.pub,'base64')
 return 'e1.'+raw.toString('hex')+'.'+pack(enrolKey(e.privateKey,Buffer.from(providerHex,'hex'),raw,channel),channel+'|enrol',obj)
}
export function unpackEnrol(privateKey,channel,w){
 const raw=Buffer.from(w.pub,'hex')
 return unpack(enrolKey(privateKey,raw,raw,channel),channel+'|enrol',w.body)
}
export function readWire(str){
 if(typeof str!=='string')return {kind:'bad'}
 if(str.startsWith('e1.')){const pub=str.slice(3,67);return /^[a-f0-9]{64}$/.test(pub)&&str[67]==='.'?{kind:'enrol',pub,body:str.slice(68)}:{kind:'bad'}}
 if(str.startsWith('s1x.')){const sid=str.slice(4);return SID.test(sid)?{kind:'rekey',sid}:{kind:'bad'}}
 if(str.startsWith('s1.')){const sid=str.slice(3,35);return SID.test(sid)&&str[35]==='.'?{kind:'session',sid,body:str.slice(36)}:{kind:'bad'}}
 return {kind:'account',body:str}
}
