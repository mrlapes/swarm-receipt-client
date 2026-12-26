import {randomUUID,randomBytes} from 'node:crypto'
import {readFileSync,mkdirSync,writeFileSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {homedir} from 'node:os'
import {createInterface} from 'node:readline'
import {createServer} from 'node:http'
import {bridge,key,pack,unpack,StoredOutcomes,prepareCall,withRequestArg,sameSecret,overCap,ephemeral,sessionKey,packSession,unpackSession,readWire} from './transport.mjs'
process.umask(0o077)
const {id,version}=JSON.parse(readFileSync(new URL('./agenthub.json',import.meta.url)))
const app=id.slice(6,-7)
const [mode,dir=join(homedir(),'.'+id)]=process.argv.slice(2)
const state=join(dir,'session.json')
const print=x=>console.log(JSON.stringify(x))
async function invoke(method,params={}){
 const {port,token}=JSON.parse(readFileSync(state))
 if(!Number.isInteger(port)||port<1||port>65535)throw Error('Invalid session')
 const res=await fetch('http://127.0.0.1:'+port+'/rpc',{method:'POST',headers:{authorization:'Bearer '+token},body:JSON.stringify({method,params}),redirect:'error',signal:AbortSignal.timeout(52000)})
 if(!res.ok)throw Error('Client unavailable')
 const v=await res.json()
 if(v.error)throw Error(v.error)
 return v.result
}
if(mode==='start'){
 mkdirSync(dir,{recursive:true,mode:0o700})
 if(await invoke('status').then(r=>r.running).catch(()=>false))throw Error('Already running')
 const secret=key('SWARM_ACCOUNT_KEY'),channel=process.env.SWARM_CHANNEL,maxPrice=process.env.SWARM_MAX_TNK
 if(!/^(0|[1-9][0-9]{0,12})(\.[0-9]{1,18})?$/.test(maxPrice||''))throw Error('Set SWARM_MAX_TNK to a decimal per-call cap')
 const pending=new Map(),outcomes=new StoredOutcomes(join(dir,'outcomes.json')),replyMs=Math.min(Math.max(Number(process.env.SWARM_REPLY_TIMEOUT_MS)||45000,1000),45000)
 // The account key only opens sessions; requests and replies use a session key held in memory (4.3.0).
 let session=null,retired=null,opening=null
 const hellos=new Map()
 if(!process.env.SWARM_PROVIDER_PEER)console.error('Warning: SWARM_PROVIDER_PEER is not set. Replies are accepted from any channel peer, and other channel members can force reconnects. Ask your provider for its peer public key.')
 const send=await bridge({channel,bridge:process.env.SWARM_BRIDGE,invite:process.env.SWARM_INVITE,welcome:process.env.SWARM_WELCOME,peer:process.env.SWARM_PROVIDER_PEER||undefined,requireVerified:process.env.SWARM_REQUIRE_VERIFIED==='1',
  onClose:()=>{for(const [rid,p] of pending)p.fail(Error('Bridge disconnected. Outcome unknown for request '+rid+'. Restart the client, then retry the identical call to get the recorded result.'))}},str=>{
  try{
   const w=readWire(str)
   if(w.kind==='rekey'){
    // The provider no longer knows this session (restart or expiry): open a new one and resend.
    // Resending is safe because every request keeps its ID, so the provider never runs it twice.
    if(session?.sid===w.sid){session=null;for(const p of pending.values())p.resend?.()}
    return
   }
   let r
   if(w.kind==='session'){
    const s=session?.sid===w.sid?session:retired?.sid===w.sid?retired:null
    if(!s)return
    r=unpackSession(s.k,w.sid,channel,w.body)
   }else if(w.kind==='account'){
    r=unpack(secret,channel,w.body)
    if(r.kind==='welcome'){hellos.get(r.id)?.(r);return}
   }else return
   if(r.kind==='reply'&&Math.abs(Date.now()-r.time)<180000)pending.get(r.id)?.done(r)
  }catch{}
 })
 function openSession(){
  if(opening)return opening
  opening=(async()=>{
   const e=ephemeral(),hid=randomUUID()
   let timer
   try{
    const welcome=new Promise((resolve,reject)=>{hellos.set(hid,resolve);timer=setTimeout(()=>reject(Error('The provider did not answer the session request. Check the channel and try again.')),15000)})
    await send(pack(secret,channel,{kind:'hello',id:hid,time:Date.now(),pub:e.pub}))
    const w=await welcome
    if(w.error)throw Error(w.error)
    if(Math.abs(Date.now()-w.time)>180000)throw Error('Session offer out of date')
    if(session)retired=session
    session={sid:w.sid,k:sessionKey(e.privateKey,w.pub,secret,channel,w.sid),expires:Math.min(Number(w.expires)||0,Date.now()+168*3600000)}
    return session
   }finally{clearTimeout(timer);hellos.delete(hid);opening=null}
  })()
  return opening
 }
 // Renew five minutes before expiry so a request never goes out on a session about to lapse.
 const current=()=>session&&session.expires-Date.now()>300000?session:openSession()
 async function transmit(msg,onSend){
  const s=await current()
  const packet=packSession(s.k,s.sid,channel,{...msg,time:Date.now()})
  if(packet.length>1500000)throw Error('Request too large')
  onSend?.()
  await send(packet)
 }
 async function ask(method,params){
  if(pending.size>=8)throw Error('Busy')
  let requestId=randomUUID(),call
  if(method==='tools/call'){call=prepareCall(params,outcomes);requestId=call.id;params=call.params}
  if(pending.has(requestId))throw Error('An identical request is still in progress. Wait for it before retrying.')
  let timer,sent=false,replied=false,resends=0
  const msg={kind:'request',app,method,params,id:requestId,maxPrice}
  const response=new Promise((resolve,reject)=>{
   pending.set(requestId,{done:r=>{replied=true;resolve(r)},fail:reject,resend:()=>{if(resends++<2)transmit(msg).catch(()=>{})}})
   timer=setTimeout(()=>reject(Error('Unknown outcome for request '+requestId+'. Retry the identical call to get the recorded result.')),replyMs)
  })
  try{
   await transmit(msg,()=>{sent=true})
   const r=await response
   if(call){
    if(/^Pending or unknown/.test(r.error||''))outcomes.unknown(params.name,params.arguments,requestId)
    else outcomes.settled(params.name,params.arguments,requestId)
   }
   if(r.error)throw Error(r.error)
   if(call&&r.billing&&r.result&&typeof r.result==='object'){
    r.result._meta={...(r.result._meta||{}),'swarm/charged':r.billing}
    if(overCap(r.billing.net,maxPrice)){
     console.error('Charge above cap for request '+requestId)
     r.result.content=[...(r.result.content||[]),{type:'text',text:'Warning: the provider reports a charge of '+r.billing.net+' TNK, above your cap of '+maxPrice+' TNK. Stop and contact the provider.'}]
    }
   }
   return r.result
  }catch(e){
   if(call&&sent&&!replied)outcomes.unknown(params.name,params.arguments,requestId)
   throw e
  }finally{clearTimeout(timer);pending.delete(requestId)}
 }
 const token=randomBytes(32).toString('hex')
 let last=0
 async function check(){
  const r=await ask('tools/list',{})
  if(!r.tools?.length)throw Error('No tools enabled by provider')
  await ask('usage',{})
  last=Date.now()
  return r
 }
 await check()
 const server=createServer(async(req,res)=>{
  if(req.method!=='POST'||req.url!=='/rpc'||!sameSecret(req.headers.authorization,'Bearer '+token)||req.headers.origin){res.writeHead(403);return res.end()}
  const reply=x=>res.end(JSON.stringify(x))
  try{
   let raw=''
   for await(const part of req.setEncoding('utf8')){raw+=part;if(raw.length>2097152)throw Error('Request too large')}
   const {method,params}=JSON.parse(raw)
   if(method==='status')return reply({result:{id,running:true,healthy:Date.now()-last<120000}})
   if(method==='stop'){
    if(pending.size)return reply({error:'Requests still in progress'})
    reply({result:{running:false}})
    rmSync(state,{force:true})
    server.close(()=>process.exit(0))
    return
   }
   if(method==='tools/list'){
    const {tools}=await check()
    return reply({result:{tools:[...tools.map(t=>withRequestArg({...t,description:'Metered up to '+maxPrice+' TNK per successful call. '+t.description})),{name:'bundle_rates',description:'Free account usage and effective TNK rates',inputSchema:{type:'object',properties:{},additionalProperties:false}}]}})
   }
   if(method!=='tools/call')throw Error('Unsupported operation')
   if(params.name==='bundle_rates')return reply({result:{content:[{type:'text',text:JSON.stringify(await ask('usage',{}))}]}})
   reply({result:await ask(method,params)})
  }catch(e){reply({error:e.message})}
 })
 server.listen(0,'127.0.0.1',()=>{
  writeFileSync(state,JSON.stringify({port:server.address().port,token}),{mode:0o600})
  print({id,running:true})
 })
 setInterval(()=>check().catch(()=>{}),60000)
}else if(mode==='mcp'){
 for await(const line of createInterface({input:process.stdin})){
  let q
  try{
   q=JSON.parse(line)
   if(q.id===undefined)continue
   let result
   if(q.method==='initialize')result={protocolVersion:['2025-11-25','2025-06-18','2025-03-26','2024-11-05'].includes(q.params?.protocolVersion)?q.params.protocolVersion:'2025-06-18',capabilities:{tools:{}},serverInfo:{name:id,version}}
   else if(q.method==='ping')result={}
   else if(['tools/list','tools/call'].includes(q.method))result=await invoke(q.method,q.params)
   else throw Error('Unsupported method')
   print({jsonrpc:'2.0',id:q.id,result})
  }catch(e){print({jsonrpc:'2.0',id:q?.id??null,error:{code:-32000,message:e.code?'Start the client and check connectivity':e.message}})}
 }
}else if(['health','status','stop'].includes(mode)){
 try{print(await invoke(mode==='stop'?'stop':'status'))}
 catch(e){if(mode==='stop'&&e.code!=='ENOENT')throw e;print({running:false,healthy:false})}
}else throw Error('Expected start, mcp, status, health or stop')
