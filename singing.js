import {rms} from './neural.js'

const rate=16000
const clip=(n,a,b)=>Math.max(a,Math.min(n,b))
const overlap=(a,b)=>Math.max(0,Math.min(a.end,b.end)-Math.max(a.start,b.start))
function valley(x,lo,hi,target){
  let best=target,lowest=Infinity
  const from=Math.ceil(lo*50),to=Math.floor(hi*50)
  for(let i=from;i<=to;i++){
    const at=i*rate/50
    const power=rms(x.subarray(at-800,at+800))
    const cost=Math.log(.001+power)+.08*Math.abs(i/50-target)
    if(cost<lowest){lowest=cost;best=i/50}
  }
  return best
}
// A vocal classifier can hear sustained vowels and ensembles that a
// conversation VAD discards. Use that evidence even when VAD is empty.
// Strong speech-only intervals keep their existing turn boundaries.
export function singingSpans(samples,detected,evidence=[]){
  const end=samples.length/rate,regions=[]
  for(const e of evidence){
    if(!e.allowed||!e.sung)continue
    const row={start:clip(e.start,0,end),end:clip(e.end,0,end),sung:true,ensemble:!!e.ensemble}
    if(row.end>row.start)regions.push(row)
  }
  const spans=[...regions,...detected.map(v=>({...v}))].sort((a,b)=>a.start-b.start)
  const groups=[]
  for(const v of spans){
    const prev=groups.at(-1)
    if(prev&&(v.start-prev.end<(prev.sung||v.sung?1.1:.6))){
      prev.end=Math.max(v.end,prev.end)
      prev.sung||=v.sung
      prev.ensemble||=v.ensemble
    }else groups.push({...v})
  }
  const rows=[]
  for(const group of groups){
    // Trim instrumental edges only where there is an actual break. Keep
    // long sustained notes even if their VAD support is sparse.
    const {end,sung,ensemble}=group
    let at=group.start
    const duration=end-at
    if(duration<.32)continue
    const count=Math.ceil(duration/23)
    for(let j=1;j<=count;j++){
      const target=group.start+duration*j/count
      const cut=j===count?end:valley(samples,Math.max(at+6,target-3),Math.min(end-5,target+3),target)
      const row={start:at,end:cut,sung:!!sung,ensemble:!!ensemble}
      row.recovered=!!sung&&!detected.some(v=>overlap(row,v)>.2)
      if(rms(samples.subarray(Math.round(at*rate),Math.round(cut*rate)))>.00045)rows.push(row)
      at=cut
    }
  }
  return rows
}

// Reject common non-vocal labels and decoder loops. Keep ordinary repeated
// lyrics. No text is synthesized or completed from a language model.
export function lyric(text){
  const clean=text.replace(/[♫♪♬♩]+/gu,' ').replace(/\s+/g,' ').trim()
  if(!/[\p{L}\p{N}]/u.test(clean))return ''
  if(/^(?:thanks? (?:you )?for watching|thank you for (?:your attention|watching)|请不吝点赞|字幕由.{0,30}提供|感谢(?:您的?)?观看|谢谢观看|www\.)[.!。！\s]*$/iu.test(clean))return ''
  const flat=normalize(clean)
  if(/(.{1,28})\1{5,}/u.test(flat)||/^[ahouwye嗯啊呀哦哎唔哈哼啦喔噢]{1,18}$/iu.test(flat)&&flat.length<4)return ''
  return clean
}
const normalize=s=>s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'')
// Normalized character edit similarity. This measures agreement of actual
// passes. It is never reported as a probability of a correct transcription.
export function similarity(x,y){
  const a=Array.from(normalize(x)),b=Array.from(normalize(y))
  if(!a.length||!b.length)return 0
  const d=Uint16Array.from({length:b.length+1},(_,i)=>i)
  for(let i=1;i<=a.length;i++){
    let diag=d[0]
    d[0]=i
    for(let j=1;j<=b.length;j++){
      const prior=d[j]
      d[j]=Math.min(prior+1,d[j-1]+1,diag+(a[i-1]!==b[j-1]))
      diag=prior
    }
  }
  return 1-d[b.length]/Math.max(a.length,b.length)
}
// Use both clocks and content. The two decodes may disagree on where
// a line ends. Never suppress a refrain at a different time or silently
// replace either of two conflicting voices with a guessed composite.
export function joinBoundary(previous,rows,start,duration){
  const kept=[],next=[]
  let duplicates=0,alternatives=0
  for(const row of rows){
    const interval={start:row.start+start,end:row.end+start,text:row.text}
    const nearby=previous.filter(p=>overlap(interval,p)>.64*Math.min(p.end-p.start,row.end-row.start))
    let current=row
    if(nearby.length){
      const key=normalize(row.text)
      if(nearby.some(p=>{
        const earlier=normalize(p.text)
        return earlier===key||key.length>=3&&earlier.includes(key)||
          earlier.length>=key.length&&similarity(earlier,key)>.86
      })){duplicates++;continue}
      current={...row,alternative:true}
      alternatives++
    }
    if(row.end>duration-6)next.push(interval)
    kept.push(current)
  }
  return {rows:kept,next,duplicates,alternatives}
}
export function chooseTake(attempts){
  const takes=attempts.filter(t=>t.text)
  if(!takes.length)return {text:'',check:'未辨清'}
  if(takes.length===1)return {...takes[0],check:attempts.length>1?'仅一次辨出，待核':'单次听写，待核'}
  let winner=-Infinity,best
  for(const t of takes){
    const scores=takes.filter(s=>s!==t).map(s=>similarity(t.text,s.text))
    const mean=scores.reduce((s,x)=>s+x,0)/scores.length
    const strength=Math.max(...scores)
    const score=.65*mean+.35*strength+(t.primary ? .018 : 0)
    if(score>winner){best={...t,mean,strength};winner=score}
  }
  const check=best.strength>.8&&best.mean>.62?'多次听写接近':
    best.strength>=.46?'复听有分歧，待核':'复听分歧大，低可信'
  return {...best,check}
}
// Select a less masked view only as another candidate. The stereo difference
// is not a separate performer, and is never labelled as such.
export function sideView(mid,side){
  if(!side||side.length!==mid.length||rms(side)<Math.max(.0005,.09*rms(mid)))return
  let left=0,right=0
  for(let i=1;i<mid.length;i+=2){
    const delta=mid[i]-mid[i-1],d=side[i]-side[i-1]
    left+=(delta+d)**2
    right+=(delta-d)**2
  }
  const sign=left>right?1:-1
  return mid.map((v,i)=>clip(v+sign*side[i],-1,1))
}
