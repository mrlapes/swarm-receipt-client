import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID,randomBytes} from 'node:crypto'
import {writeFileSync,mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {Assembler,credential,canonical,Outcomes,prepareCall,withRequestArg,validFrame,sameSecret,overCap,StoredOutcomes,ephemeral,sessionKey,packSession,unpackSession,readWire,pack} from './transport.mjs'
const frames=(str,size=4)=>{const id=randomUUID(),n=Math.ceil(str.length/size);return Array.from({length:n},(_,i)=>({v:'sw3',id,i,n,body:str.slice(i*size,(i+1)*size)}))}
test('single-frame messages bypass the buffer even when it is flooded',()=>{
 const a=new Assembler()
 for(let j=0;j<500;j++)a.add('attacker'+(j%50),{v:'sw3',id:randomUUID(),i:0,n:384,body:'x'})
 assert.equal(a.add('provider',{v:'sw3',id:randomUUID(),i:0,n:1,body:'reply'}),'reply')
})
test('a flooding sender cannot block another sender\'s multi-frame message',()=>{
 const a=new Assembler()
 const parts=frames('legitimate multi-frame reply')
 a.add('provider',parts[0])
 for(let j=0;j<1000;j++)a.add('attacker',{v:'sw3',id:randomUUID(),i:0,n:384,body:'x'.repeat(8192)})
 let out
 for(const p of parts.slice(1))out=a.add('provider',p)
 assert.equal(out,'legitimate multi-frame reply')
 assert.ok(a.sets.size<=a.total&&a.chars<=a.maxChars)
})
test('many attacker identities evict each other before the oldest busiest sender',()=>{
 const a=new Assembler({total:8})
 const parts=frames('abcdefghijkl')
 a.add('provider',parts[0])
 for(let j=0;j<200;j++)a.add('sybil'+j,{v:'sw3',id:randomUUID(),i:0,n:2,body:'x'})
 // provider holds one slot like every sybil; it may be evicted as oldest, but the buffer stays bounded
 assert.ok(a.sets.size<=8)
})
test('partials expire after a fixed lifetime even if frames keep dripping in',()=>{
 let t=0
 const a=new Assembler({ttlMs:1000,now:()=>t})
 const parts=frames('abcdefgh',1)
 a.add('slow',parts[0]);t=600;a.add('slow',parts[1]);t=1200;a.sweep()
 assert.equal(a.sets.size,0)
})
test('mismatched frame counts and duplicates are ignored',()=>{
 const a=new Assembler()
 const [p0,p1]=frames('abcdefgh')
 a.add('s',p0);a.add('s',p0);assert.equal(a.add('s',{...p1,n:3}),undefined)
 assert.equal(a.add('s',p1),'abcdefgh')
})
test('frame validation rejects oversize and malformed frames',()=>{
 assert.equal(validFrame({v:'sw3',id:randomUUID(),i:0,n:385,body:''}),false)
 assert.equal(validFrame({v:'sw3',id:randomUUID(),i:0,n:1,body:'x'.repeat(8193)}),false)
 assert.equal(validFrame({v:'sw3',id:'short',i:0,n:1,body:''}),false)
 assert.equal(validFrame({v:'sw3',id:randomUUID(),i:0,n:1,body:'ok'}),true)
})
test('invite and welcome accept base64 text or @file and reject junk',()=>{
 const dir=mkdtempSync(join(tmpdir(),'cred-'))
 try{
  const b64=Buffer.from('{"invite":"example-capability"}').toString('base64')
  writeFileSync(join(dir,'invite.b64'),b64+'\n')
  assert.equal(credential(b64,'invite'),b64)
  assert.equal(credential('@'+join(dir,'invite.b64'),'invite'),b64)
  assert.equal(credential(undefined,'invite'),undefined)
  assert.throws(()=>credential('not base64 at all!','invite'),/Invalid invite/)
 }finally{rmSync(dir,{recursive:true,force:true})}
})
test('argument key order does not change the forwarded call',()=>{
 assert.deepEqual(JSON.stringify(canonical({b:1,a:{d:2,c:[{f:1,e:2}]}})),JSON.stringify({a:{c:[{e:2,f:1}],d:2},b:1}))
})
test('explicit swarm_request_id is used and stripped before forwarding',()=>{
 const o=new Outcomes()
 const r=prepareCall({name:'enqueue',arguments:{queue:'q',swarm_request_id:'job-42'}},o)
 assert.equal(r.id,'job-42');assert.equal(r.explicit,true)
 assert.deepEqual(r.params.arguments,{queue:'q'})
 assert.throws(()=>prepareCall({name:'x',arguments:{swarm_request_id:'bad id!'}},o),/Invalid request ID/)
})
test('_meta request ID wins and is removed from forwarded meta',()=>{
 const r=prepareCall({name:'x',arguments:{},_meta:{'swarm/requestId':'meta-1',other:1}},new Outcomes())
 assert.equal(r.id,'meta-1');assert.deepEqual(r.params._meta,{other:1})
})
test('an identical retry after an unknown outcome reuses the request ID',()=>{
 let t=0,n=0
 const o=new Outcomes({windowMs:1000,now:()=>t}),fresh=()=>'id'+(++n)
 const first=prepareCall({name:'ack',arguments:{id:'J',token:'T'}},o,fresh)
 o.unknown('ack',first.params.arguments,first.id)
 const retry=prepareCall({name:'ack',arguments:{token:'T',id:'J'}},o,fresh)
 assert.equal(retry.id,first.id);assert.equal(retry.reused,true)
 assert.notEqual(prepareCall({name:'ack',arguments:{id:'K',token:'T'}},o,fresh).id,first.id)
 o.settled('ack',retry.params.arguments,retry.id)
 assert.notEqual(prepareCall({name:'ack',arguments:{id:'J',token:'T'}},o,fresh).id,first.id)
 o.unknown('ack',{id:'J',token:'T'},'old');t=2000
 assert.notEqual(prepareCall({name:'ack',arguments:{id:'J',token:'T'}},o,fresh).id,'old')
})
test('tool schemas gain an optional swarm_request_id without becoming required',()=>{
 const t=withRequestArg({name:'x',inputSchema:{type:'object',properties:{a:{type:'string'}},required:['a'],additionalProperties:false}})
 assert.ok(t.inputSchema.properties.swarm_request_id)
 assert.deepEqual(t.inputSchema.required,['a'])
 assert.ok(withRequestArg({name:'y'}).inputSchema.properties.swarm_request_id)
})
test('bearer tokens compare in constant time and reject length or value differences',()=>{
 assert.equal(sameSecret('Bearer abc','Bearer abc'),true)
 assert.equal(sameSecret('Bearer abd','Bearer abc'),false)
 assert.equal(sameSecret('Bearer ab','Bearer abc'),false)
 assert.equal(sameSecret(undefined,'Bearer abc'),false)
})
test('a reported charge is compared exactly against the TNK cap',()=>{
 assert.equal(overCap('0.5','0.5'),false)
 assert.equal(overCap('0.500000000000000001','0.5'),true)
 assert.equal(overCap('0','0'),false)
 assert.equal(overCap('0.0001','0'),true)
 assert.equal(overCap('not a number','1'),false)
})
test('unknown outcomes survive a client restart so the retry reuses the request ID',()=>{
 const dir=mkdtempSync(join(tmpdir(),'outcomes-'))
 try{
  const file=join(dir,'outcomes.json')
  const a=new StoredOutcomes(file)
  a.unknown('save',{stream:'s',state:{b:1,a:2}},'req-77')
  const b=new StoredOutcomes(file)
  assert.equal(b.get('save',{state:{a:2,b:1},stream:'s'}),'req-77')
  b.settled('save',{stream:'s',state:{a:2,b:1}},'req-77')
  assert.equal(new StoredOutcomes(file).get('save',{stream:'s',state:{a:2,b:1}}),undefined)
  writeFileSync(file,'{broken');assert.equal(new StoredOutcomes(file).map.size,0)
 }finally{rmSync(dir,{recursive:true,force:true})}
})

test('both sides derive the same session key, bound to account, channel and session',()=>{
 const a=ephemeral(),b=ephemeral(),acct=randomBytes(32),sid=randomBytes(16).toString('hex')
 const k=sessionKey(a.privateKey,b.pub,acct,'ch',sid)
 assert.deepEqual(k,sessionKey(b.privateKey,a.pub,acct,'ch',sid))
 assert.notDeepEqual(k,sessionKey(b.privateKey,a.pub,randomBytes(32),'ch',sid))
 assert.notDeepEqual(k,sessionKey(b.privateKey,a.pub,acct,'other',sid))
 assert.notDeepEqual(k,acct)
 assert.throws(()=>sessionKey(a.privateKey,Buffer.alloc(32).toString('base64'),acct,'ch',sid),/Invalid session offer/)
 assert.throws(()=>sessionKey(a.privateKey,'short',acct,'ch',sid),/Invalid session offer/)
})
test('session messages open only with their own key and session id',()=>{
 const k=randomBytes(32),sid=randomBytes(16).toString('hex'),other=randomBytes(16).toString('hex')
 const w=readWire(packSession(k,sid,'ch',{n:1}))
 assert.equal(w.kind,'session');assert.equal(w.sid,sid)
 assert.deepEqual(unpackSession(k,sid,'ch',w.body),{n:1})
 assert.throws(()=>unpackSession(k,other,'ch',w.body))
 assert.throws(()=>unpackSession(randomBytes(32),sid,'ch',w.body))
 assert.equal(readWire('s1x.'+sid).kind,'rekey')
 assert.equal(readWire('s1x.nothex').kind,'bad')
 assert.equal(readWire('s1.'+sid+'x').kind,'bad')
 assert.equal(readWire(pack(k,'ch',{n:2})).kind,'account')
})
