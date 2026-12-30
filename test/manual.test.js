import test from 'node:test'
import assert from 'node:assert/strict'
import {apply,tool} from '../index.js'
import {manualCommand} from '../manual.js'

const signal=new AbortController().signal
const attachment={type:'file',attachment:{name:'test.flac',attachmentId:'ref',bytes:77}}
test('command is optional, kept out of the strict image-only setup',()=>{
  const names=[]
  const ctx={tools:{register:d=>names.push(d.name)},commands:{register:d=>names.push(d.name)}}
  apply(ctx)
  assert.deepEqual(names,['cochlea_listen','cochlea'])
  names.length=0
  apply(ctx,{channel:'image'})
  assert.deepEqual(names,['cochlea_listen'])
  names.length=0
  apply({...ctx,commands:{register(){throw Error('not supported')}}})
  assert.deepEqual(names,['cochlea_listen'])
})
test('help, ambiguous input and unsupported files do not start inference',async()=>{
  let attempts=0
  const cmd=manualCommand({execute(){++attempts;throw Error('unexpected')}})
  assert.equal((await cmd.handler({signal})).kind,'success')
  for(const args of [{attachments:[attachment,attachment]},{attachments:[{type:'image'}]},
    {attachments:[attachment],rawInput:'test.wav'},{attachments:[{type:'file',attachment:{name:'x.txt'}}]}]){
    assert.equal((await cmd.handler({...args,signal})).kind,'error')
  }
  assert.equal(attempts,0)
})
test('manual uploads stay independent of previous messages and include a human notice',async()=>{
  const ctx={attachments:{async *readFileStream(ref){assert.equal(ref,attachment.attachment);yield new Uint8Array(77)}}}
  const cmd=manualCommand(tool(ctx,{inbox:false},async(_src,opts)=>{
    assert.equal(opts.image,false)
    return {duration:7,symbols:'⟦ 🟧++ ⟧'}
  }))
  const out=await cmd.handler({attachments:[attachment],signal})
  assert.equal(out.kind,'success')
  assert.match(out.text,/文本 token/)
  assert.match(out.text,/⟦ 🟧\+\+ ⟧$/u)
  assert.equal((await cmd.handler({rawInput:'../x.wav',signal})).kind,'error')
})
test('a command cannot pick up an unsubmitted historical upload',async()=>{
  const cmd=manualCommand(tool({},{inbox:false}))
  const agent={session:{deriveMessages(){throw Error('must not inspect agent history')}}}
  const r=await cmd.handler({rawInput:'test.flac',agent,signal})
  assert.equal(r.kind,'error')
  assert.match(r.text,/上传/)
})
