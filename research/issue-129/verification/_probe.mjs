import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
const DIR='D:/A_Whats_DSH/dsh-flash-presets/research/issue-129/data/clean29';
const RUNS='D:/lib/dsh-bench-v1.3.1/runs';
const files=fs.readdirSync(DIR).filter(f=>f.startsWith('results_'));
const map=new Map();
for(const f of files){for(const line of fs.readFileSync(path.join(DIR,f),'utf8').split(/\r?\n/)){if(!line.trim().startsWith('{'))continue;const o=JSON.parse(line);map.set(o.rid,{arm:o.arm,task_id:o.task_id,rep:o.rep});}}
function walk(dir){const out=[];const st=[dir];while(st.length){const d=st.pop();for(const e of fs.readdirSync(d,{withFileTypes:true})){const p=path.join(d,e.name);if(e.isDirectory())st.push(p);else if(/\.jsonl($|\.zstd$|\.zst$)/i.test(e.name))out.push(p);}}return out.sort();}
function lines(fp){const b=fs.readFileSync(fp);const t=/\.(zstd|zst)$/i.test(fp)?zlib.zstdDecompressSync(b).toString('utf8'):b.toString('utf8');return t.split(/\r?\n/).filter(l=>l.trim().startsWith('{'));}
const hits=[];
for(const [rid,meta] of map){
  if(meta.arm!=='A-original')continue;
  const sdir=path.join(RUNS,'_logs',rid,'session');
  for(const fp of walk(sdir)){
    const results=new Map();
    const calls=[];
    for(const line of lines(fp)){
      let o;try{o=JSON.parse(line);}catch(e){continue;}
      const d=o.data||{};
      if(o.type==='tool/result'){const msg=d.message||{};const cid=msg.toolCallId||msg.callId||msg.id;const content=msg.content;results.set(String(cid),{isError:msg.isError,content});}
      if(o.type==='tool/ptc-dispatch'){results.set(String(d.subCallId),{isError:d.isError,content:d.content});}
      if(o.type==='tool/call'||o.type==='tool/ptc-dispatch-start'){let a=d.arguments;if(typeof a==='string'){try{a=JSON.parse(a);}catch(e){a=null;}}if(a&&a.run_in_background===true)calls.push({name:d.name,callId:String(d.callId||d.subCallId),args:a});}
    }
    for(const c of calls){const res=results.get(c.callId);hits.push({rid,arm:meta.arm,task_id:meta.task_id,rep:meta.rep,callId:c.callId,name:c.name,cmd:(c.args.command||'').slice(0,120),isError:res?res.isError:'NO-RESULT',snippet:JSON.stringify(res&&res.content).slice(0,400),file:fp.replace(/\\/g,'/')});}
  }
}
console.log('A-arm run_in_background calls:',hits.length);
console.log(JSON.stringify(hits,null,1));