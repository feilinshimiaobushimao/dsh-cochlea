import test from 'node:test'
import assert from 'node:assert/strict'
import {singingSpans,chooseTake,lyric,similarity,sideView,joinBoundary} from '../singing.js'
import {validate} from '../audio.js'
import {spectrum,inverse} from '../separate.js'
import {evidence} from '../pipeline.js'
import {chooseEngine} from '../speech.js'
import {components} from '../models.js'
import {report} from '../timeline.js'

test('choir and sustained singing survive empty speech VAD with corroboration',()=>{
  const raw=new Float32Array(20*16000).fill(.1)
  const singing={start:0,end:10,singing:.17,voice:.17}
  const opera={start:10,end:20,ensemble:.12,voice:.02}
  const weak=raw.map(v=>v*.04)
  const alone=evidence(raw,weak,[singing,opera],[])
  assert(alone[0].sung&&!alone[1].allowed)
  const support=evidence(raw,raw,[singing,opera],[])
  assert(support[1].ensemble&&support[1].sung)
  const rows=singingSpans(raw,[],support)
  assert.equal(rows.length,1)
  assert(rows[0].recovered&&rows[0].ensemble)
  assert.deepEqual([rows[0].start,rows[0].end],[0,20])
  assert.deepEqual(singingSpans(raw,[],[{...opera,allowed:false}]),[])
  assert.deepEqual(singingSpans(new Float32Array(raw.length),[],support),[])
})
test('song regions keep adjacency, cut at a valley and exclude unsupported intervals',()=>{
  const x=new Float32Array(16000*55).fill(.1)
  x.fill(0,23.8*16000,24.1*16000)
  const spans=singingSpans(x,[{start:4,end:6},{start:7,end:8}],[{start:3,end:46,sung:true,allowed:true}])
  assert.equal(spans.length,2)
  assert.equal(spans[0].start,3)
  assert.equal(spans.at(-1).end,46)
  assert(spans[0].end>23.7&&spans[0].end<24.2)
  assert.equal(spans[1].start,spans[0].end)
})
test('consensus chooses only a complete observed candidate and labels disagreements',()=>{
  const original='今天天气很好'
  const out=chooseTake([{text:'无关字幕'},{text:original,primary:true},{text:'今天，天气很好！'}])
  assert.equal(out.text,original)
  assert.match(out.check,/待核/)
  assert.match(chooseTake([{text:'日出'},{text:'黄昏'}]).check,/低可信/)
  assert.match(chooseTake([{text:'小溪'},{text:'小溪'}]).check,/接近/)
  assert.match(chooseTake([{text:''},{text:'小溪'}]).check,/待核/)
  assert.equal(chooseTake([]).text,'')
  assert.equal(similarity('One day!','ONE day'),1)
  assert.equal(lyric('♫ ♪ 今 天 ♪'),'今 天')
  assert.equal(lyric('Thank you for watching!'),'')
  assert.equal(lyric('la '.repeat(20)),'')
  assert.equal(lyric('回家，回家'),'回家，回家')
})
test('seams suppress a duplicate suffix, label other simultaneous voices and keep later refrains',()=>{
  const repeated={start:-.4,end:3.41,text:'窗外有雨'}
  const first=joinBoundary([],[{start:40.03,end:47.43,text:'今天窗外有雨'}],101,44)
  const later={...repeated,start:9,end:14}
  const other={...repeated,text:'我们出发'}
  const joined=joinBoundary(first.next,[repeated,other,later],145,36)
  assert.equal(joined.duplicates,1)
  assert.equal(joined.alternatives,1)
  assert.deepEqual(joined.rows,[{...other,alternative:true},later])
  assert(!joined.next.length)
  const result=report({options:validate({mode:'song',start:145}),rows:joined.rows})
  assert.match(result,/同期备选 "我们出发"/)
  assert.match(result,/154s–159s.*听写 "窗外有雨"/)
})
test('stereo separation transform retains independent mid and side waveforms',()=>{
  const a=Float32Array.from({length:343980},(_,i)=>.2*Math.sin(.045*i))
  const b=Float32Array.from({length:a.length},(_,i)=>.1*Math.sin(.091*i))
  const mag=spectrum(a,b),mid=inverse(mag),side=inverse(mag,0,true)
  for(let j=0;j<a.length;j+=257){
    assert(Math.abs(mid[j]+side[j]-a[j])<.0001)
    assert(Math.abs(mid[j]-side[j]-b[j])<.0001)
  }
  assert.equal(sideView(mid,new Float32Array(mid.length)),undefined)
  assert(sideView(mid,side)?.length===a.length)
})
test('the extra engine is opt-in to install and available automatically for songs',()=>{
  assert(!components('recommended').includes('qwen3-asr'))
  assert(components('vocals').includes('kiki'))
  assert(components('recheck').includes('qwen3-asr'))
  const models={'qwen3-asr':[],sensevoice:[],'whisper-base':[]}
  assert.equal(chooseEngine(models,validate({mode:'speech'})),'sensevoice')
  assert.equal(chooseEngine(models,validate({mode:'song'})),'qwen3-asr')
  assert.equal(chooseEngine(models,validate({mode:'song',asr:'whisper-base'})),'whisper-base')
  const notes=report({options:validate({mode:'song',start:423}),
    rows:[{text:'你好',start:2,end:3,check:'复听分歧大，低可信'}]})
  assert.match(notes,/425s–426s.*听写 "你好"（复听分歧大，低可信）/)
})
