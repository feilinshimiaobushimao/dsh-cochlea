import {assert,validate} from './audio.js'
import {Journey} from './journey.js'

// Collect derived cues while a user has explicitly enabled continuous listening.
// Only one inference can be in flight. Queue times, never additional raw audio.
export class Follow {
  constructor(ring,mode,signal,analyze,busy=()=>false,settings={}){
    this.ring=ring
    this.mode=mode
    this.signal=signal
    this.analyze=analyze
    this.busy=busy
    this.cursor=0
    this.journey=new Journey(mode)
    this.parts=this.journey.parts
    this.settings=settings
    this.song=mode==='song'||mode==='all'
    // Singing benefits from a longer phrase and up to six seconds on
    // either side. Audio outside the core never reaches the music encoder.
    this.chunk=this.song?48:24
    this.gap=false
    this.reading=false
    this.error=''
    this.pending=null
    this.crossing=[]
    signal.addEventListener('abort',()=>{this.crossing=[];this.journey.clear()},{once:true})
  }
  get now(){return this.ring.count/this.ring.rate}
  status(){
    return {mode:this.mode,start:this.parts[0]?.start??this.cursor,end:this.cursor,
      parts:this.journey.total,computing:!!this.pending,tail:Math.max(0,this.now-this.cursor),gap:this.gap,error:this.error}
  }
  pump(){
    if(this.signal.aborted||this.reading||this.pending||this.error||this.busy())return
    if(this.now-this.cursor>=this.chunk+(this.song?6:0))this.take(this.cursor+this.chunk,this.signal,true).catch(()=>{
      // A read on demand may retry after memory pressure or a busy host.
      if(!this.signal.aborted)this.error='分段分析暂停，请点「回顾跟听」重试。'
    })
  }
  async take(end,signal=this.signal,background=false){
    const oldest=Math.max(0,(this.ring.count-this.ring.data.length)/this.ring.rate)
    if(this.cursor<oldest){
      this.journey.gap(this.cursor,oldest)
      this.cursor=oldest
      this.gap=true
      this.crossing=[]
      end=Math.min(end,oldest+this.chunk)
      if(end<=oldest)return
    }
    const start=this.cursor
    if(end<=start)return
    // When an ASR pass falls behind, spend one pass on the musical arc
    // rather than silently discarding an entire part from the ring buffer.
    const budget=background&&this.song?Math.floor(1000*Math.min(65,
      this.ring.data.length/this.ring.rate-(this.now-end)-12)):undefined
    const late=budget!==undefined&&(this.now-start>=72||budget<12000)
    const fragment=this.ring.piece(start,end,true,true)
    if(this.song&&!late){
      fragment.previous=this.crossing
      const a=Math.max(start-6,oldest),b=Math.min(end+6,this.now)
      if(start-a>1/this.ring.rate)fragment.before=this.ring.piece(a,start,true,true).data
      if(b-end>1/this.ring.rate)fragment.after=this.ring.piece(end,b,true,true).data
    }
    const mode=late?'music':this.mode
    const options={...validate({...(late?{}:this.settings),source:'live',mode}),start,seconds:end-start,
      collect:true,image:false,semanticBudget:late?undefined:budget}
    this.pending=this.analyze(fragment,options,signal)
    try{
      const result=await this.pending
      signal.throwIfAborted()
      assert(result.frames?.length,'无法汇总本段听感。')
      const notes=late?'为赶上播放，本段仅保留音乐听感，未听写人声。':result.notes
      this.journey.append({start,end,quiet:result.quiet,frames:result.frames,notes})
      this.crossing=result.crossing??[]
      this.cursor=end
    }finally{this.pending=null}
  }
  async read({image,rhythm,detail,signal:caller}){
    const signal=caller?AbortSignal.any([caller,this.signal]):this.signal
    signal.throwIfAborted()
    assert(!this.reading,'已在回顾跟听，请稍候。')
    this.reading=true
    try{
      const target=this.now
      if(this.pending)await this.pending
      signal.throwIfAborted()
      this.error=''
      assert(target>=2,'连续跟听还不足两秒。')
      while(target-this.cursor>0.00001){
        await this.take(Math.min(target,this.cursor+this.chunk),signal)
        signal.throwIfAborted()
      }
      assert(this.parts.length,'连续跟听还不足两秒。')
      assert(this.parts.some(p=>!p.quiet),'跟听区间近静音，请确认音源允许共享声音。')
      const view=this.journey.render({image,rhythm,detail,source:'follow'})
      if(this.mode!=='music'&&this.parts.length===1)view.notes='连续跟听 · '+(view.notes??'')
      return {...view,signal:this.signal}
    }finally{this.reading=false}
  }
}
