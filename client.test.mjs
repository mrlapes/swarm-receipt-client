import {test} from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {readFileSync} from 'node:fs'
test('initialize and refuse offline calls without a local fallback',()=>{
 const m=JSON.parse(readFileSync(new URL('./agenthub.json',import.meta.url)))
 const input=['initialize','tools/call'].map((method,id)=>JSON.stringify({jsonrpc:'2.0',method,id,params:{name:'list'}})).join('\n')+'\n'
 const [init,call]=execFileSync(process.execPath,['client.mjs','mcp','nonexistent-test-dir'],{cwd:import.meta.dirname,input,encoding:'utf8'}).trim().split('\n').map(s=>JSON.parse(s))
 assert.equal(init.result.serverInfo.name,m.id)
 assert.ok(call.error)
})
