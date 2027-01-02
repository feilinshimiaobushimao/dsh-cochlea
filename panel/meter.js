// A silent sink keeps the graph scheduled without playing shared sound twice.
class Capture extends AudioWorkletProcessor{
  constructor(){
    super()
    this.block=new Int16Array(16384)
    this.index=0
  }
  process(inputs){
    const channels=inputs[0]
    if(!channels?.length)return true
    for(let j=0;j<channels[0].length;j++){
      let x=0
      for(const c of channels)x+=c[j]
      x/=channels.length
      this.block[this.index++]=Math.round(Math.min(1,Math.max(-1,x))*32767)
      const side=channels.length===2?(channels[0][j]-channels[1][j])*.5:0
      this.block[this.index++]=Math.round(Math.min(1,Math.max(-1,side))*32767)
      if(this.index===this.block.length){
        this.port.postMessage(this.block,[this.block.buffer])
        this.block=new Int16Array(16384)
        this.index=0
      }
    }
    return true
  }
}
registerProcessor('cochlea-capture',Capture)
