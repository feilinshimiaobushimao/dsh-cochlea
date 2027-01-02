import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {whisperMel,prompt,timedLines,graph,stuck,readWindow} from '../kiki.js'
import {validate} from '../audio.js'
import {components} from '../models.js'
import {report} from '../timeline.js'

test('400 point acoustic frontend agrees with a separate NumPy rfft and Slaney filterbank',()=>{
  const silent=whisperMel(new Float32Array(32000))
  assert.equal(silent.length,80*3000)
  assert(silent.every(x=>x===-1.5))
  const tone=Float32Array.from({length:16000},(_,i)=>.2*Math.sin(2*Math.PI*440*i/16000))
  const out=whisperMel(tone)
  for(const [k,t,n] of [[0,0,.78430877],[10,44,1.14976794],[11,44,1.23923376],
    [39,0,.22245848],[11,100,1.09395216],[78,110,-.76076624],[79,2999,-.76076624]]){
    assert(Math.abs(out[k*3000+t]-n)<.00001)
  }
  assert.throws(()=>whisperMel(new Float32Array(480001)))
})
test('fixed audio marker schedule preserves all audio tokens, without any user text',()=>{
  for(const count of [1,62,63,124,125,375,749,750]){
    const all=prompt(count)
    const span=all.slice(all.indexOf(151669)+1,all.indexOf(151670))
    assert.equal(span.filter(id=>id===151671).length,count)
    assert.equal(span.filter(id=>id!==151671).map(id=>id-15).join(''),
      Array.from({length:Math.floor(count/62.5)},(_,i)=>(i+1)*5).join(''))
  }
  assert.deepEqual(components('vocals'),['kiki','ast'])
  assert(!components('recommended').includes('kiki'))
  assert.throws(()=>validate({asr:'kiki',mode:'speech'}))
  assert.equal(validate({asr:'kiki',mode:'song'}).asr,'kiki')
})
test('only complete, supported, time-ordered candidates survive, including real later repeats',()=>{
  const text='[0][Instrumental]noise[1.0][1.0][S01]日光[2.0][1.1][S02]日光[2.1]'+
    '[2.5][Singing]日光[3.5][4][Choir]和声[5][5.4]不应出现[6][7]逆序[6.5][8]越界[15][8.1]残句'
  const {rows,rejected}=timedLines(text,0,10,10,[{start:0,end:5,allowed:true},{start:5,end:10,allowed:false}])
  assert.deepEqual(rows.map(r=>r.text),['日光','日光','和声'])
  assert.equal(rows[2].polyphony,true)
  assert.equal(rejected,3)
  assert.deepEqual(timedLines('[0]无证据[3]',0,5,5,[{start:0,end:5,allowed:false}]).rows,[])
})
test('overlapping singing windows give each boundary line one time and one owner',()=>{
  const left=timedLines('[45]短句[49][47]另一句[51]',0,48,54).rows
  const right=timedLines('[3]短句[7][5]另一句[9]',6,48,60).rows
  assert.deepEqual(left.map(r=>r.text),['短句'])
  assert.deepEqual(right.map(r=>r.text),['另一句'])
  const result=report({options:validate({mode:'song',start:48}),rows:right})
  assert.match(result,/\[47s–51s\] 听写 "另一句"/)
})
test('a language prompt returning prose is retried from audio without inventing any time stamps',async()=>{
  const signals=[],notes=[],audio=Float32Array.of(1,2)
  const engine={async transcribe(x,language,max,bracket){
    assert.equal(x,audio)
    signals.push([language,bracket])
    return language?'未对齐原文42ABC':'[2.2]重新识别[5.6]'
  }}
  const opts={task:[44],lead:0,duration:8,total:8,evidence:[{start:1,end:7,sung:true,allowed:true}]}
  const rows=await readWindow(engine,audio,opts,notes)
  assert.deepEqual(signals,[[[44],undefined],[undefined,false]])
  assert.deepEqual(rows,[{text:'重新识别',start:2.2,end:5.6}])
  assert.match(notes[0],/重新辨句/)
  assert(!JSON.stringify({rows,notes}).includes('未对齐原文42ABC'))
  const plain={transcribe:async()=>'没有时间标记'}
  assert.deepEqual(await readWindow(plain,audio,opts,[]),[])
})
test('repetition guards preserve a normal refrain and stop variable-length decoder loops',()=>{
  const ids=[4,8,15,16,23,42,60,58,3,7,9,10,13,5,8,7,1]
  assert(!stuck([...ids,...ids]))
  assert(stuck([...ids,...ids,...ids]))
  assert(stuck(Array(9).fill(20)))
  assert(!stuck([...ids,...ids.slice(0,-1),12,...ids]))
})
test('packaged graphs contain external weight references and cannot be replaced in the cache',async t=>{
  const root=await mkdtemp(join(tmpdir(),'cochlea-graph-'))
  t.after(()=>rm(root,{recursive:true,force:true}))
  for(const id of ['encoder','decoder']){
    const target=await graph(root,id)
    const bytes=await readFile(target)
    assert(bytes.length<200000)
    assert(bytes.includes('model.safetensors'))
    assert.equal(await graph(root,id),target)
    await writeFile(target,Buffer.alloc(bytes.length))
    await assert.rejects(graph(root,id),/不匹配/)
  }
  await assert.rejects(graph(root,'other'),/未知/)
})
