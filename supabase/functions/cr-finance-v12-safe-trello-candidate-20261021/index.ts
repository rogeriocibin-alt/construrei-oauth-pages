import "jsr:@supabase/functions-js/edge-runtime.d.ts";
/* CONSTRU-REI V12 isolated candidate: authorized, idempotent Trello entries.
 * No credentials or bank-balance mutations in the browser.
 * Requires public.cr_finance_v12_claim / finish and RLS-protected ledger.
 */
const SB=(Deno.env.get("SUPABASE_URL")||"https://yspuaamokjbrosytqjpg.supabase.co").replace(/\/$/,"");
const ORIGIN="https://rogeriocibin-alt.github.io";
const NAME="CR-FINANCE-V12-SAFE-TRELLO-INTEGRITY-20261228-R3";
const CORS={"access-control-allow-origin":ORIGIN,"access-control-allow-headers":"content-type,x-cr-session","access-control-allow-methods":"GET,POST,OPTIONS","vary":"Origin","cache-control":"no-store"};
const reply=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{...CORS,"content-type":"application/json; charset=utf-8","x-construrei-build":NAME,"x-content-type-options":"nosniff"}});
function env(k:string){return (Deno.env.get(k)||"").trim()}
function key(){const k=env("SUPABASE_SERVICE_ROLE_KEY");if(k)return k;try{const j=JSON.parse(env("SUPABASE_SECRET_KEYS")||"{}");return String(j.default||j.service_role||Object.values(j)[0]||"")}catch{return ""}}
function headers(k:string){const h:Record<string,string>={"apikey":k,"content-type":"application/json"};if(k.startsWith("eyJ"))h.authorization="Bearer "+k;return h}
async function director(req:Request){
 const token=req.headers.get("x-cr-session")||"";
 if(token.length<12||token.length>400)return false;
 try{
  const r=await fetch(SB+"/functions/v1/central-gestao-api?api=me",{headers:{"x-cr-session":token},signal:AbortSignal.timeout(9000)});
  const x=await r.json();return r.ok&&x?.ok===true&&x.role==="ADMIN_MASTER_ROGERIO";
 }catch{return false}
}
async function rpc(name:string,body:Record<string,unknown>,k:string){
 const r=await fetch(SB+"/rest/v1/rpc/"+name,{method:"POST",headers:headers(k),body:JSON.stringify(body),signal:AbortSignal.timeout(14000)});
 const j=await r.json().catch(()=>({error:"RPC_PARSE_ERROR"}));
 if(!r.ok)throw Error("RPC_"+name+"_"+r.status);
 return j;
}
async function legacy(action:"manual-cora-preview"|"manual-cora-commit",body:Record<string,unknown>,k:string){
 const r=await fetch(SB+"/functions/v1/cr-dashboard-gerencial-v4-manual-cora-candidate-20261007?api="+action,{method:"POST",headers:{"authorization":"Bearer "+k,"apikey":k,"content-type":"application/json"},body:JSON.stringify(body),signal:AbortSignal.timeout(26000)});
 const j=await r.json().catch(()=>({ok:false,error:"LEGACY_PARSE_ERROR"}));
 if(!r.ok||j?.ok!==true)throw Error("LEGACY_"+String(j?.error||r.status).slice(0,90));
 return j;
}
function amount(v:unknown){
 const s=String(v??"").trim().replace(/R\$/ig,"").replace(/\s/g,"");
 if(!/^[0-9][0-9.,]*$/.test(s))return null;
 const n=Number(s.includes(",")?s.replace(/\./g,"").replace(",","."):s);
 const c=Math.round(n*100);
 return Number.isSafeInteger(c)&&c>0&&c<=10000000000?c:null;
}
function clean(body:any){
 const id=String(body?.operation_id||"").trim();
 const caseNo=String(body?.case||"").trim().replace(/\s/g,"");
 const direction=String(body?.direction||"").trim().toUpperCase();
 const date=String(body?.date||"").trim();
 const c=amount(body?.amount);
 const category=String(body?.category||"").trim().slice(0,80);
 const counterparty=String(body?.counterparty||"").trim().slice(0,120);
 const description=String(body?.description||"").trim().slice(0,180);
 const reference=String(body?.reference||"").trim().slice(0,60);
 if(!/^[A-Za-z0-9_-]{12,80}$/.test(id))throw Error("INVALID_OPERATION_ID");
 if(!/^\d{1,5}-?2[456]$/.test(caseNo))throw Error("INVALID_CASE_2024_2026");
 if(!["IN","OUT"].includes(direction))throw Error("INVALID_DIRECTION");
 if(!/^20\d{2}-\d{2}-\d{2}$/.test(date)||Number.isNaN(Date.parse(date+"T12:00:00Z")))throw Error("INVALID_DATE");
 if(!c||!category||(!description&&!reference&&!counterparty))throw Error("MISSING_FINANCIAL_DETAILS");
 return {operation_id:id,case:caseNo,direction,date,amount:String(body.amount),amount_cents:c,category,counterparty,description,reference};
}
async function fingerprint(p:ReturnType<typeof clean>){
 const parts=[p.case.replace(/-/g,""),p.direction,p.date,String(p.amount_cents),p.category.toUpperCase(),p.counterparty.toUpperCase(),p.description.toUpperCase(),p.reference.toUpperCase()];
 const buffer=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(parts.join("|")));
 return Array.from(new Uint8Array(buffer),x=>x.toString(16).padStart(2,"0")).join("");
}
function withMarker(p:ReturnType<typeof clean>){
 const marker="CRV12OP_"+p.operation_id;
 const ref=(p.reference.slice(0,Math.max(0,98-marker.length))+" "+marker).trim();
 return {operation_id:p.operation_id,case:p.case,direction:p.direction,date:p.date,amount:p.amount,category:p.category,counterparty:p.counterparty,description:p.description,reference:ref};
}
/* Keep the marker on the original financial line. Never rewrite the description after releasing the card lock. */
function evidence(desc,p,requireMarker) {
 const norm=s=>String(s??"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/\s+/g," ").trim().toUpperCase();
 const expectedDate=p.date.slice(8,10)+"/"+p.date.slice(5,7);
 const expectedLabel=norm(p.direction==="IN"?"Recebido":p.category);
 const tag="CRV12OP_"+p.operation_id;
 const matches=String(desc??"").split(/\r?\n/).map(s=>s.trim()).filter(line=>{
  const m=line.match(/^(\d{2}\/\d{2})(?:\/(\d{4}))?\s*-\s*R\$\s*([\d.,]+)\s+(.+)$/i);
  if(!m||m[1]!==expectedDate||(m[2]&&m[2]!==p.date.slice(0,4)))return false;
  const n=Number(m[3].includes(",")?m[3].replace(/\./g,"").replace(",","."):m[3]);
  if(Math.round(n*100)!==p.amount_cents)return false;
  const label=norm(m[4]);
  return label===expectedLabel||label.startsWith(expectedLabel+" - ")||(!requireMarker&&label.startsWith(expectedLabel+" "));
 });
 const tagged=matches.filter(line=>line.split(/\s+/).includes(tag));
 const allTags=String(desc??"").split(/\s+/).filter(s=>s===tag).length;
 if(tagged.length===1&&allTags===1)return "VERIFIED_MARKER";
 if(requireMarker||allTags>0)return "REVIEW_REQUIRED";
 const old=matches.filter(line=>!line.includes("CRV12OP_"));
 return old.length===1?"VERIFIED_LEGACY_LINE":"REVIEW_REQUIRED";
}

function shortLink(url:unknown){
 try{const u=new URL(String(url));const p=u.pathname.split("/").filter(Boolean);return u.protocol==="https:"&&u.hostname==="trello.com"&&p[0]==="c"&&/^[A-Za-z0-9]{6,12}$/.test(p[1]||"")?p[1]:null}catch{return null}
}
async function card(short:string,timeout=12000){
 const ak=env("TRELLO_API_KEY"),tk=env("TRELLO_API_TOKEN");
 if(!ak||!tk)throw Error("TRELLO_CREDENTIALS_UNAVAILABLE");
 const u=new URL("https://api.trello.com/1/cards/"+short);
 u.searchParams.set("fields","id,name,desc,shortUrl,idList");
 u.searchParams.set("key",ak);u.searchParams.set("token",tk);
 const r=await fetch(u,{headers:{"accept":"application/json"},signal:AbortSignal.timeout(timeout)});
 if(!r.ok)throw Error("TRELLO_VERIFICATION_"+r.status);
 const j=await r.json();
 if(!/^[0-9a-f]{24}$/.test(String(j.id||"")))throw Error("TRELLO_CARD_ID_INVALID");
 return j;
}

async function verifiedCommitted(rec:any,p:ReturnType<typeof clean>,duplicate:boolean,statusOnly:boolean){
 p={...p,operation_id:rec.operation_id||p.operation_id};
 const short=shortLink(rec?.trello_url);
 if(!short||!rec?.card_id)return reply({ok:false,error:"REVIEW_REQUIRED",status:"REVIEW_REQUIRED",ledger_status:"COMMITTED",detail:"TRELLO_TARGET_UNAVAILABLE",trello_url:rec?.trello_url||null},409);
 try{
  const current=await card(short);
  const integrity=current.id===rec.card_id?evidence(current.desc,p,rec.payload?.integrity_version===2):"REVIEW_REQUIRED";
  if(integrity==="REVIEW_REQUIRED"){
   console.warn(JSON.stringify({event:"FINANCE_TRELLO_INTEGRITY_REVIEW",operation_id:p.operation_id,card_id:rec.card_id}));
   return reply({ok:false,error:"REVIEW_REQUIRED",status:"REVIEW_REQUIRED",ledger_status:"COMMITTED",detail:"TRELLO_MOVEMENT_MISSING_OR_CHANGED",trello_url:rec.trello_url,committed:false},409);
  }
  return reply({ok:true,status:"COMMITTED",committed:true,duplicate,operation_id:p.operation_id,trello_url:rec.trello_url,target:{case:p.case,trello_url:rec.trello_url},integrity,error_code:null});
 }catch{
  return reply({ok:false,error:"TRELLO_VERIFICATION_UNAVAILABLE",status:"VERIFICATION_UNAVAILABLE",ledger_status:"COMMITTED",trello_url:rec.trello_url,committed:false},503);
 }
}


// Match both the exact operation ID and the immutable economic fingerprint. Never bypass unique indexes.
async function ledgerMatch(p:ReturnType<typeof clean>,fp:string,k:string){
 const q=new URLSearchParams({or:"(operation_id.eq."+p.operation_id+",fingerprint.eq."+fp+")",select:"operation_id,status,trello_url,error_code,fingerprint,card_id,payload"});
 const r=await fetch(SB+"/rest/v1/cr_finance_v12_operations?"+q,{headers:headers(k),signal:AbortSignal.timeout(10000)});
 if(!r.ok)throw Error("LEDGER_READ_"+r.status);
 const rows=await r.json();
 if(!Array.isArray(rows))throw Error("LEDGER_INVALID_RESPONSE");
 return rows.find(x=>x.operation_id===p.operation_id)||rows.find(x=>x.fingerprint===fp&&["PENDING","REVIEW_REQUIRED","COMMITTED"].includes(x.status))||null;
}
const normalizeLine=(value:unknown)=>String(value??"").replace(/\s+/g," ").trim();
async function readback(short:string,id:string,p:ReturnType<typeof clean>,expected:string|null){
 // Only reread. No retry of a financial write, even if the first acknowledgement is lost.
 for(let i=0;i<3;i++){
  if(i)await new Promise(resolve=>setTimeout(resolve,i===1?350:850));
  try{
   const c=await card(short,5000);
   if(c.id===id&&evidence(c.desc,p,true)==="VERIFIED_MARKER"&&(!expected||String(c.desc||"").split(/\r?\n/).some(line=>normalizeLine(line)===normalizeLine(expected))))return c;
  }catch{}
 }
 return null;
}

Deno.serve(async(req:Request)=>{
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers:CORS});
 if(req.headers.get("origin")&&req.headers.get("origin")!==ORIGIN)return reply({ok:false,error:"ORIGIN_DENIED"},403);
 const u=new URL(req.url),action=u.searchParams.get("action")||"health";
 if(action==="health"&&req.method==="GET")return reply({ok:true,candidate:true,build:NAME,trello_writes:"DIRECTOR_ONLY",integrity_mode:"LIVE_READBACK_PERSISTENT_MARKER",postcommit_description_rewrite:false});
 if(req.method!=="POST"||!["preview","commit","status"].includes(action))return reply({ok:false,error:"METHOD_NOT_ALLOWED"},405);
 if(!await director(req))return reply({ok:false,error:"DIRECTOR_SESSION_REQUIRED"},401);
 const k=key();if(!k)return reply({ok:false,error:"SERVICE_AUTH_UNAVAILABLE"},503);
 let raw:any=null;
 try{const t=await req.text();if(t.length>7000)return reply({ok:false,error:"PAYLOAD_TOO_LARGE"},413);raw=JSON.parse(t)}catch{return reply({ok:false,error:"INVALID_JSON"},400)}
 let p:ReturnType<typeof clean>;
 try{p=clean(raw)}catch(e){return reply({ok:false,error:String(e?.message||e)},400)}
 const fp=await fingerprint(p),tag="CRV12OP_"+p.operation_id;
 try{
  const prior=await ledgerMatch(p,fp,k);
  if(prior){
   if(prior.operation_id===p.operation_id&&prior.fingerprint!==fp)return reply({ok:false,error:"OPERATION_ID_CONFLICT"},409);
   if(prior.status==="COMMITTED")return await verifiedCommitted(prior,p,true,action==="status");
   if(prior.status==="REVIEW_REQUIRED"&&prior.payload?.integrity_version===2){
    const original={...p,operation_id:prior.operation_id},short=shortLink(prior.trello_url);
    if(short){
     const check=await legacy("manual-cora-preview",withMarker(original),k);
     const existing=check?.duplicate===true&&check?.line?await readback(short,prior.card_id,original,String(check.line)):null;
     if(existing){
      if(action==="preview")return reply({ok:true,preview:true,committed:false,recovery:true,operation_id:prior.operation_id,target:{case:p.case,trello_url:prior.trello_url,line:"Movimento já encontrado no Trello; confirmar somente o registro de controle."}});
      if(action==="status")return reply({ok:true,status:"REVIEW_REQUIRED",recoverable:true,trello_url:prior.trello_url,error_code:prior.error_code});
      // Explicit commit: repair only the control record. Never write this movement to Trello again.
      const q=new URLSearchParams({operation_id:"eq."+prior.operation_id,fingerprint:"eq."+fp,status:"eq.REVIEW_REQUIRED"});
      const rr=await fetch(SB+"/rest/v1/cr_finance_v12_operations?"+q,{method:"PATCH",headers:{...headers(k),prefer:"return=representation"},body:JSON.stringify({status:"COMMITTED",error_code:null,updated_at:new Date().toISOString()}),signal:AbortSignal.timeout(10000)});
      const rows=await rr.json().catch(()=>[]);
      if(rr.ok&&Array.isArray(rows)&&rows.length===1&&rows[0].status==="COMMITTED")return await verifiedCommitted(rows[0],original,true,false);
      const after=await ledgerMatch(original,fp,k);
      if(after?.status==="COMMITTED")return await verifiedCommitted(after,original,true,false);
      return reply({ok:false,error:"LEDGER_RECOVERY_UNCONFIRMED",status:"REVIEW_REQUIRED",trello_url:prior.trello_url},409);
     }
    }
   }
   if(action==="status")return reply({ok:true,status:prior.status,trello_url:prior.trello_url,error_code:prior.error_code});
   return reply({ok:false,error:"OPERATION_NOT_RETRYABLE",status:prior.status,trello_url:prior.trello_url},409);
  }
  if(action==="status")return reply({ok:false,error:"NO_MATCHING_OPERATION"},404);
 }catch(e){return reply({ok:false,error:"LEDGER_OR_VERIFICATION_UNAVAILABLE",detail:String(e?.message||e).slice(0,90)},503)}
 try{
  const tagged=withMarker(p);
  const pre=await legacy("manual-cora-preview",tagged,k);
  if(pre.duplicate)return reply({ok:false,error:"EXISTING_TRELLO_MARKER_REQUIRES_REVIEW"},409);
  const short=shortLink(pre?.target?.trello_url);
  if(!short)throw Error("TRELLO_LINK_UNTRUSTED");
  const target=await card(short);
  if(String(target.desc||"").includes(tag))return reply({ok:false,error:"OPERATION_MARKER_ALREADY_IN_TRELLO"},409);
  if(action==="preview")return reply({ok:true,preview:true,committed:false,target:pre.target,operation_id:p.operation_id});
  const claim=await rpc("cr_finance_v12_claim",{p_operation_id:p.operation_id,p_fingerprint:fp,p_card_id:target.id,p_payload:{case:p.case,direction:p.direction,date:p.date,amount_cents:p.amount_cents,category:p.category,reference:p.reference,integrity_version:2}},k);
  if(claim.ok!==true||claim.claimed!==true){
   const existing=await ledgerMatch(p,fp,k);
   if(existing?.status==="COMMITTED"&&existing.fingerprint===fp)return await verifiedCommitted(existing,p,true,false);
   console.warn(JSON.stringify({event:"FINANCE_CLAIM_BLOCKED",operation_id:p.operation_id,code:claim.error||"OPERATION_ALREADY_CLAIMED"}));
   return reply({ok:false,error:claim.error||"OPERATION_ALREADY_CLAIMED",status:existing?.status||claim.status||null},409);
  }
  try{
   // The preview fixes the exact expected line before attempting a single write.
   const expected=String(pre?.target?.line||"").trim();
   if(!expected)throw Error("TRELLO_PREVIEW_LINE_MISSING");
   let writeError="";
   try{
    const wr=await legacy("manual-cora-commit",tagged,k);
    if(wr.committed!==true)writeError="TRELLO_ACK_NOT_CONFIRMED";
   }catch(e){writeError=String(e?.message||e).slice(0,100)}
   const confirmed=await readback(short,target.id,p,expected);
   if(!confirmed)throw Error(writeError||"TRELLO_MOVEMENT_NOT_CONFIRMED");
   const done=await rpc("cr_finance_v12_finish",{p_operation_id:p.operation_id,p_fingerprint:fp,p_status:"COMMITTED",p_trello_url:confirmed.shortUrl||pre.target?.trello_url||null,p_error_code:null},k);
   if(done.ok!==true)throw Error("LEDGER_FINALIZE_UNCONFIRMED");
   return reply({ok:true,committed:true,duplicate:false,trello_url:confirmed.shortUrl||null,target:pre.target,status:"COMMITTED",marker_hidden:false,integrity:"VERIFIED_MARKER"});
  }catch(e){
   const error=String(e?.message||e).slice(0,100);
   console.warn(JSON.stringify({event:"FINANCE_TRELLO_REVIEW_REQUIRED",operation_id:p.operation_id,card_id:target.id,code:error}));
   // If the final response was lost after finalization, report the verified existing commit.
   try{
    const existing=await ledgerMatch(p,fp,k);
    if(existing?.status==="COMMITTED"&&existing.fingerprint===fp)return await verifiedCommitted(existing,p,true,false);
    await rpc("cr_finance_v12_finish",{p_operation_id:p.operation_id,p_fingerprint:fp,p_status:"REVIEW_REQUIRED",p_trello_url:pre.target?.trello_url||null,p_error_code:error},k);
   }catch{}
   return reply({ok:false,error:"REVIEW_REQUIRED",detail:error,operation_id:p.operation_id,possible_trello_write:true},409);
  }
 }catch(e){
  return reply({ok:false,error:String(e?.message||e).slice(0,120),possible_trello_write:false},502);
 }
});
