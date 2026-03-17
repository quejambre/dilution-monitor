import { useState, useRef, useCallback } from "react";

const DILUTION = new Set(["S-1","S-1/A","S-3","S-3/A","424B1","424B3","424B4","424B5","POS AM","POSASR","S-11","S-11/A"]);
const OFFERING = new Set(["424B1","424B3","424B4","424B5"]);
const FORM_CLR = {"S-1":"#7c3aed","S-1/A":"#7c3aed","S-3":"#d97706","S-3/A":"#d97706","424B1":"#dc2626","424B3":"#dc2626","424B4":"#dc2626","424B5":"#dc2626","POS AM":"#ea580c","POSASR":"#ea580c","8-K":"#2563eb","10-K":"#059669","10-Q":"#059669","SC 13G":"#6b7280","SC 13D":"#475569"};

const RL  = n => ["LOW","MEDIUM","HIGH"][Math.min(n,2)]??"LOW";
const RBG = n => ["#dcfce7","#fef9c3","#fee2e2"][Math.min(n,2)]??"#dcfce7";
const RFC = n => ["#166534","#854d0e","#991b1b"][Math.min(n,2)]??"#166534";

function calcRisk(filings) {
  const cutoff = new Date(); cutoff.setFullYear(cutoff.getFullYear()-1);
  const recent = filings.filter(f => new Date(f.date) >= cutoff);
  const dilFil = recent.filter(f => DILUTION.has(f.form));
  const ofFil  = recent.filter(f => OFFERING.has(f.form));
  const allForms = new Set(filings.map(f => f.form));
  const desc = f => (f.description||"").toLowerCase();
  const s = n => n===0?0:n<=2?1:2;
  return {
    scores:{
      overall:   Math.max(s(dilFil.length), s(ofFil.length)),
      offering:  s(ofFil.length),
      dilution:  s(dilFil.length),
      frequency: s(Math.floor(recent.length/4)),
      cashNeed:  ofFil.length>2?2:ofFil.length>0?1:0,
    },
    offering:{
      hasShelf:      allForms.has("S-3")||allForms.has("S-3/A")||allForms.has("POSASR"),
      hasATM:        ofFil.length>0||filings.some(f=>/(at.the.market|atm offering)/i.test(desc(f))),
      hasEquityLine: filings.some(f=>/(equity line|eloc|committed equity)/i.test(desc(f))),
      pendingS3:     allForms.has("S-3")&&!allForms.has("POSASR"),
      hasS1:         allForms.has("S-1"),
    }
  };
}

const Badge = ({label,n}) => (
  <div style={{textAlign:"center"}}>
    <div style={{fontSize:9,color:"#6b7280",textTransform:"uppercase",letterSpacing:.7,marginBottom:4,fontWeight:600}}>{label}</div>
    <span style={{background:RBG(n),color:RFC(n),padding:"3px 8px",borderRadius:12,fontSize:10,fontWeight:700,border:`1px solid ${RFC(n)}44`}}>{RL(n)}</span>
  </div>
);

const FRow = ({f}) => {
  const c = FORM_CLR[f.form]||"#6b7280";
  return (
    <div style={{display:"flex",gap:8,padding:"9px 14px",borderBottom:"1px solid #f3f4f6",alignItems:"flex-start"}}>
      <span style={{background:`${c}18`,color:c,borderRadius:4,padding:"2px 7px",fontSize:10,fontWeight:700,whiteSpace:"nowrap",marginTop:1,minWidth:44,textAlign:"center"}}>{f.form}</span>
      <div style={{flex:1,minWidth:0}}>
        <div style={{fontSize:12,color:"#111827",overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{f.description||f.form}</div>
        <div style={{fontSize:10,color:"#9ca3af",marginTop:2}}>{f.date}</div>
      </div>
      {DILUTION.has(f.form)&&<span style={{fontSize:8,background:"#fef2f2",color:"#991b1b",padding:"2px 5px",borderRadius:8,fontWeight:700,whiteSpace:"nowrap",border:"1px solid #fecaca"}}>DIL</span>}
    </div>
  );
};

// Calls Anthropic API with web_search to fetch SEC data
async function fetchSecData(ticker) {
  const prompt = `Search SEC EDGAR for the company with ticker symbol "${ticker}".

Go to https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&company=${ticker}&CIK=&type=&dateb=&owner=include&count=10&search_text=&action=getcompany and also search for "${ticker} SEC EDGAR filings site:sec.gov".

Return ONLY a valid JSON object (no markdown, no explanation) with this exact structure:
{
  "found": true,
  "name": "Full company name",
  "ticker": "${ticker}",
  "cik": "CIK number as string",
  "sic": "SIC description",
  "exchange": "Exchange name or OTC",
  "filings": [
    {"form": "S-1", "date": "2024-03-15", "description": "Registration statement"},
    ...
  ]
}

Include as many recent filings as you can find (at least 20 if available), covering: S-1, S-1/A, S-3, S-3/A, 424B1, 424B3, 424B4, 424B5, 8-K, 10-K, 10-Q, POS AM, POSASR, SC 13G, SC 13D.
Dates must be in YYYY-MM-DD format.
If ticker not found, return: {"found": false, "name": "", "ticker": "${ticker}", "cik": "", "sic": "", "exchange": "", "filings": []}`;

  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {"Content-Type":"application/json"},
    body: JSON.stringify({
      model: "claude-sonnet-4-20250514",
      max_tokens: 4000,
      tools: [{"type":"web_search_20250305","name":"web_search"}],
      messages: [{role:"user", content: prompt}]
    })
  });
  if(!res.ok) throw new Error("Error conectando con la API.");
  const data = await res.json();
  // Extract text from content blocks
  const text = (data.content||[]).filter(b=>b.type==="text").map(b=>b.text).join("");
  const clean = text.replace(/```json|```/g,"").trim();
  // Find JSON in response
  const jsonMatch = clean.match(/\{[\s\S]*\}/);
  if(!jsonMatch) throw new Error("No se pudo parsear la respuesta.");
  return JSON.parse(jsonMatch[0]);
}

export default function App() {
  const [input,setInput]       = useState("");
  const [co,setCo]             = useState(null);
  const [filings,setFilings]   = useState([]);
  const [risk,setRisk]         = useState(null);
  const [loading,setLoading]   = useState(false);
  const [loadMsg,setLoadMsg]   = useState("");
  const [err,setErr]           = useState("");
  const [tab,setTab]           = useState("filings");
  const [msgs,setMsgs]         = useState([{role:"assistant",content:"👋 Introduce un ticker para comenzar.\n\nUso IA + búsqueda web para obtener datos reales de SEC EDGAR.\n\nEjemplos: ATPC · BNAI · MEGL · SNTG · GROK"}]);
  const [chatIn,setChatIn]     = useState("");
  const [chatBusy,setChatBusy] = useState(false);
  const chatEnd = useRef(null);

  const doSearch = useCallback(async () => {
    const t = input.trim().toUpperCase(); if(!t) return;
    setLoading(true); setErr(""); setCo(null); setFilings([]); setRisk(null);
    setLoadMsg("Buscando en SEC EDGAR…");
    try {
      setTimeout(()=>setLoadMsg("Analizando filings recientes…"), 3000);
      setTimeout(()=>setLoadMsg("Calculando riesgo de dilución…"), 7000);

      const d = await fetchSecData(t);
      if(!d.found || !d.filings?.length) throw new Error(`No se encontró "${t}" en SEC EDGAR. Verifica que el ticker sea correcto.`);

      const fl = d.filings;
      const r  = calcRisk(fl);
      setCo({name:d.name, cik:d.cik, ticker:d.ticker||t, sic:d.sic, exchange:d.exchange});
      setFilings(fl); setRisk(r);
      setMsgs([{role:"assistant",content:`✅ **${d.name}** (${d.ticker||t}) cargado.\n\n📊 ${fl.length} filings encontrados.\n⚠️ Riesgo global: **${RL(r.scores.overall)}**\n💧 Dilution-related: **${fl.filter(f=>DILUTION.has(f.form)).length}** filings\n\n¿Qué quieres saber sobre su riesgo de dilución?`}]);
    } catch(e) { setErr(e.message); }
    finally { setLoading(false); setLoadMsg(""); }
  }, [input]);

  const sendChat = useCallback(async () => {
    if(!chatIn.trim()||chatBusy) return;
    const uMsg = {role:"user",content:chatIn.trim()};
    const hist = [...msgs, uMsg];
    setMsgs(hist); setChatIn(""); setChatBusy(true);

    const dilFil = filings.filter(f=>DILUTION.has(f.form));
    const ctx = co
      ? `Company: ${co.name} (${co.ticker}), CIK:${co.cik}, SIC:${co.sic||"?"}, Exchange:${co.exchange||"OTC"}
Risk — Overall:${RL(risk?.scores?.overall)} Offering:${RL(risk?.scores?.offering)} Dilution:${RL(risk?.scores?.dilution)} Freq:${RL(risk?.scores?.frequency)} Cash:${RL(risk?.scores?.cashNeed)}
Flags — Shelf:${risk?.offering?.hasShelf?"YES":"No"} ATM:${risk?.offering?.hasATM?"YES":"No"} ELOC:${risk?.offering?.hasEquityLine?"YES":"No"} PendS3:${risk?.offering?.pendingS3?"YES":"No"} S1:${risk?.offering?.hasS1?"YES":"No"}
Total: ${filings.length} | Dilution-related: ${dilFil.length}
Filings:\n${filings.slice(0,30).map(f=>`${f.date}|${f.form}|${f.description}`).join("\n")}`
      : "No company loaded.";

    try {
      const r = await fetch("https://api.anthropic.com/v1/messages",{
        method:"POST", headers:{"Content-Type":"application/json"},
        body:JSON.stringify({
          model:"claude-sonnet-4-20250514", max_tokens:1000,
          system:`You are an expert small-cap stock analyst specializing in SEC dilution risk. Be direct, concise, use trader language. Respond in the same language as the user.\n\nContext:\n${ctx}`,
          messages: hist.map(m=>({role:m.role,content:m.content}))
        })
      });
      const d = await r.json();
      setMsgs(p=>[...p,{role:"assistant",content:d.content?.[0]?.text||"Sin respuesta."}]);
    } catch {
      setMsgs(p=>[...p,{role:"assistant",content:"Error al conectar. Inténtalo de nuevo."}]);
    } finally {
      setChatBusy(false);
      setTimeout(()=>chatEnd.current?.scrollIntoView({behavior:"smooth"}),100);
    }
  },[chatIn,chatBusy,msgs,co,filings,risk]);

  const dilFil   = filings.filter(f=>DILUTION.has(f.form));
  const byForm   = filings.reduce((a,f)=>{a[f.form]=(a[f.form]||0)+1;return a;},{});
  const topForms = Object.entries(byForm).sort((a,b)=>b[1]-a[1]).slice(0,9);

  return (
    <div style={{fontFamily:"-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif",height:"100vh",display:"flex",flexDirection:"column",background:"#f8fafc",color:"#111827",fontSize:13}}>

      {/* Header */}
      <div style={{background:"white",borderBottom:"1px solid #e5e7eb",padding:"10px 18px",display:"flex",alignItems:"center",gap:14,flexShrink:0,boxShadow:"0 1px 3px #0000000a"}}>
        <div style={{fontWeight:800,fontSize:16,letterSpacing:-.3,whiteSpace:"nowrap",display:"flex",alignItems:"center",gap:6}}>
          <span style={{background:"#2563eb",color:"white",borderRadius:6,padding:"3px 8px",fontSize:12,fontWeight:800}}>SEC</span>
          <span>Dilution<span style={{color:"#2563eb"}}>Monitor</span></span>
        </div>
        <div style={{display:"flex",gap:8,flex:1,maxWidth:440}}>
          <input value={input} onChange={e=>setInput(e.target.value.toUpperCase())}
            onKeyDown={e=>e.key==="Enter"&&doSearch()}
            placeholder="Ticker (ATPC, BNAI, MEGL…)"
            style={{flex:1,padding:"8px 12px",border:"1px solid #d1d5db",borderRadius:8,fontSize:13,outline:"none",background:"#f9fafb",fontFamily:"inherit"}}/>
          <button onClick={doSearch} disabled={loading}
            style={{padding:"8px 18px",background:loading?"#93c5fd":"#2563eb",color:"white",border:"none",borderRadius:8,fontWeight:700,cursor:loading?"wait":"pointer",fontSize:13}}>
            {loading?"…":"Analizar"}
          </button>
        </div>
        {co&&<div style={{fontSize:11,color:"#9ca3af",whiteSpace:"nowrap"}}>CIK {co.cik} · SEC</div>}
      </div>

      {/* Body */}
      <div style={{flex:1,display:"flex",overflow:"hidden"}}>

        {/* Left */}
        <div style={{width:272,background:"white",borderRight:"1px solid #e5e7eb",display:"flex",flexDirection:"column",overflow:"hidden",flexShrink:0}}>
          {!co&&!loading&&(
            <div style={{padding:24,textAlign:"center",marginTop:36}}>
              <div style={{fontSize:40,marginBottom:12}}>📋</div>
              <div style={{fontSize:13,lineHeight:1.7,color:"#6b7280",marginBottom:20}}>Análisis de riesgo de dilución con datos reales de SEC EDGAR</div>
              <div style={{display:"flex",flexWrap:"wrap",gap:6,justifyContent:"center",marginBottom:16}}>
                {["ATPC","BNAI","MEGL","SNTG"].map(t=>(
                  <button key={t} onClick={()=>setInput(t)}
                    style={{padding:"4px 12px",border:"1px solid #e5e7eb",borderRadius:20,fontSize:11,cursor:"pointer",background:"#f9fafb",color:"#374151",fontWeight:600}}>{t}</button>
                ))}
              </div>
              {err&&<div style={{padding:10,background:"#fee2e2",color:"#991b1b",borderRadius:8,fontSize:12,textAlign:"left",lineHeight:1.5}}>{err}</div>}
            </div>
          )}
          {loading&&(
            <div style={{padding:24,textAlign:"center",marginTop:50}}>
              <div style={{fontSize:36,marginBottom:10}}>🔍</div>
              <div style={{fontSize:13,color:"#374151",fontWeight:600}}>{loadMsg}</div>
              <div style={{fontSize:11,color:"#9ca3af",marginTop:8}}>Buscando en SEC EDGAR con IA…</div>
              <div style={{marginTop:16,height:3,background:"#e5e7eb",borderRadius:4,overflow:"hidden"}}>
                <div style={{height:"100%",background:"#2563eb",borderRadius:4,animation:"slide 1.5s ease-in-out infinite",width:"40%"}}/>
              </div>
              <style>{`@keyframes slide{0%{transform:translateX(-100%)}100%{transform:translateX(350%)}}`}</style>
            </div>
          )}
          {co&&risk&&(
            <div style={{overflowY:"auto",flex:1}}>
              <div style={{padding:"14px 14px 12px",borderBottom:"1px solid #f0f0f0",background:"#fafafa"}}>
                <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start",marginBottom:4}}>
                  <span style={{fontWeight:900,fontSize:22,color:"#111827",letterSpacing:-.5}}>{co.ticker}</span>
                  <span style={{background:RBG(risk.scores.overall),color:RFC(risk.scores.overall),padding:"3px 10px",borderRadius:14,fontSize:10,fontWeight:800,border:`1px solid ${RFC(risk.scores.overall)}33`}}>RISK: {RL(risk.scores.overall)}</span>
                </div>
                <div style={{fontSize:11,color:"#374151",fontWeight:600,marginBottom:2,lineHeight:1.4}}>{co.name}</div>
                {co.sic&&<div style={{fontSize:10,color:"#9ca3af"}}>{co.sic}</div>}
                {co.exchange&&<div style={{fontSize:10,color:"#9ca3af"}}>{co.exchange}</div>}
              </div>

              <div style={{padding:"12px 14px",borderBottom:"1px solid #f0f0f0"}}>
                <div style={{fontSize:10,color:"#9ca3af",textTransform:"uppercase",letterSpacing:.8,fontWeight:600,marginBottom:10}}>Risk Metrics</div>
                <div style={{display:"grid",gridTemplateColumns:"1fr 1fr 1fr",gap:10}}>
                  <Badge label="Overall"   n={risk.scores.overall}/>
                  <Badge label="Offering"  n={risk.scores.offering}/>
                  <Badge label="Dilution"  n={risk.scores.dilution}/>
                  <Badge label="Frequency" n={risk.scores.frequency}/>
                  <Badge label="Cash Need" n={risk.scores.cashNeed}/>
                </div>
              </div>

              <div style={{padding:"12px 14px",borderBottom:"1px solid #f0f0f0"}}>
                <div style={{fontSize:10,color:"#9ca3af",textTransform:"uppercase",letterSpacing:.8,fontWeight:600,marginBottom:10}}>Offering Ability</div>
                {[
                  ["Shelf Registration (S-3)", risk.offering.hasShelf],
                  ["ATM Offering",             risk.offering.hasATM],
                  ["Equity Line / ELOC",       risk.offering.hasEquityLine],
                  ["Pending S-3",              risk.offering.pendingS3],
                  ["S-1 Registration",         risk.offering.hasS1],
                ].map(([lbl,has])=>(
                  <div key={lbl} style={{display:"flex",alignItems:"center",gap:7,marginBottom:7,fontSize:11}}>
                    <span style={{color:has?"#dc2626":"#10b981",fontWeight:800,fontSize:14,lineHeight:1}}>{has?"✓":"✗"}</span>
                    <span style={{color:has?"#111827":"#9ca3af",fontWeight:has?500:400}}>{!has&&"No "}{lbl}</span>
                  </div>
                ))}
              </div>

              <div style={{padding:"12px 14px"}}>
                <div style={{fontSize:10,color:"#9ca3af",textTransform:"uppercase",letterSpacing:.8,fontWeight:600,marginBottom:10}}>Stats</div>
                {[
                  ["Total filings",    filings.length],
                  ["Dilution-related", dilFil.length],
                  ["424B Offerings",   filings.filter(f=>OFFERING.has(f.form)).length],
                  ["8-K Events",       filings.filter(f=>f.form==="8-K").length],
                ].map(([lbl,val])=>(
                  <div key={lbl} style={{display:"flex",justifyContent:"space-between",marginBottom:7,fontSize:12}}>
                    <span style={{color:"#6b7280"}}>{lbl}</span>
                    <span style={{fontWeight:700,color:"#111827"}}>{val}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Right */}
        <div style={{flex:1,display:"flex",flexDirection:"column",overflow:"hidden"}}>
          <div style={{background:"white",borderBottom:"1px solid #e5e7eb",display:"flex",padding:"0 16px",flexShrink:0}}>
            {[["filings","📄 Filings"],["dashboard","📊 Dashboard"],["chat","🤖 AI Chat"]].map(([id,lbl])=>(
              <button key={id} onClick={()=>setTab(id)} style={{padding:"11px 16px",border:"none",background:"none",borderBottom:tab===id?"2px solid #2563eb":"2px solid transparent",color:tab===id?"#2563eb":"#6b7280",fontWeight:tab===id?700:400,cursor:"pointer",fontSize:13,fontFamily:"inherit"}}>{lbl}</button>
            ))}
          </div>

          {tab==="filings"&&(
            <div style={{flex:1,overflowY:"auto",padding:18}}>
              {!co
                ?<div style={{textAlign:"center",color:"#9ca3af",marginTop:70,fontSize:14}}>Busca un ticker para ver sus filings SEC</div>
                :<>
                  <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:14}}>
                    <h2 style={{margin:0,fontSize:15,fontWeight:700}}>SEC Filings — {co.name}</h2>
                    <a href={`https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=${co.cik}&type=&dateb=&owner=include&count=40`} target="_blank" rel="noreferrer" style={{fontSize:12,color:"#2563eb",textDecoration:"none",fontWeight:500}}>Ver en EDGAR ↗</a>
                  </div>
                  <div style={{background:"white",border:"1px solid #e5e7eb",borderRadius:10,overflow:"hidden"}}>
                    {filings.map((f,i)=><FRow key={i} f={f}/>)}
                  </div>
                </>}
            </div>
          )}

          {tab==="dashboard"&&(
            <div style={{flex:1,overflowY:"auto",padding:18}}>
              {!co
                ?<div style={{textAlign:"center",color:"#9ca3af",marginTop:70,fontSize:14}}>Busca un ticker para ver el dashboard</div>
                :<>
                  <h2 style={{margin:"0 0 14px",fontSize:15,fontWeight:700}}>Dashboard — {co.ticker}</h2>
                  <div style={{display:"grid",gridTemplateColumns:"repeat(3,1fr)",gap:11,marginBottom:16}}>
                    {[
                      ["🎯 Overall Risk",  RL(risk.scores.overall),   risk.scores.overall],
                      ["📢 Offering Risk", RL(risk.scores.offering),  risk.scores.offering],
                      ["💧 Dilution Risk", RL(risk.scores.dilution),  risk.scores.dilution],
                      ["📅 Frequency",     RL(risk.scores.frequency), risk.scores.frequency],
                      ["💰 Cash Need",     RL(risk.scores.cashNeed),  risk.scores.cashNeed],
                      ["📑 Total Filings", filings.length,            -1],
                    ].map(([lbl,val,sc])=>(
                      <div key={lbl} style={{background:"white",borderRadius:10,padding:14,border:"1px solid #e5e7eb"}}>
                        <div style={{fontSize:11,color:"#6b7280",marginBottom:7}}>{lbl}</div>
                        <div style={{fontSize:22,fontWeight:900,color:sc>=0?RFC(sc):"#111827"}}>{val}</div>
                        {sc>=0&&<div style={{marginTop:6,height:4,borderRadius:4,background:"#f3f4f6"}}><div style={{width:sc===0?"25%":sc===1?"60%":"92%",height:"100%",borderRadius:4,background:RFC(sc)}}/></div>}
                      </div>
                    ))}
                  </div>
                  <div style={{background:"white",borderRadius:10,border:"1px solid #e5e7eb",padding:16,marginBottom:13}}>
                    <div style={{fontWeight:700,fontSize:13,marginBottom:14}}>Filing Type Breakdown</div>
                    {topForms.map(([form,cnt])=>(
                      <div key={form} style={{display:"flex",alignItems:"center",gap:9,marginBottom:9}}>
                        <span style={{width:64,fontSize:10,fontWeight:700,color:FORM_CLR[form]||"#6b7280"}}>{form}</span>
                        <div style={{flex:1,background:"#f3f4f6",borderRadius:4,height:8}}>
                          <div style={{width:`${(cnt/filings.length)*100}%`,background:FORM_CLR[form]||"#94a3b8",height:"100%",borderRadius:4}}/>
                        </div>
                        <span style={{fontSize:12,color:"#374151",width:24,textAlign:"right",fontWeight:600}}>{cnt}</span>
                      </div>
                    ))}
                  </div>
                  <div style={{background:"white",borderRadius:10,border:"1px solid #e5e7eb",overflow:"hidden"}}>
                    <div style={{padding:"12px 14px",borderBottom:"1px solid #f0f0f0",fontWeight:700,fontSize:13,display:"flex",gap:8,alignItems:"center"}}>
                      ⚠️ Dilution Filings
                      <span style={{background:"#fee2e2",color:"#991b1b",borderRadius:12,padding:"2px 8px",fontSize:11,fontWeight:700}}>{dilFil.length}</span>
                    </div>
                    {dilFil.length===0
                      ?<div style={{padding:16,fontSize:13,color:"#10b981",fontWeight:600}}>✅ Sin filings de dilución</div>
                      :dilFil.map((f,i)=><FRow key={i} f={f}/>)}
                  </div>
                </>}
            </div>
          )}

          {tab==="chat"&&(
            <div style={{flex:1,display:"flex",flexDirection:"column",overflow:"hidden"}}>
              <div style={{flex:1,overflowY:"auto",padding:"16px 18px",display:"flex",flexDirection:"column",gap:10}}>
                {msgs.map((m,i)=>(
                  <div key={i} style={{alignSelf:m.role==="user"?"flex-end":"flex-start",maxWidth:"78%",background:m.role==="user"?"#2563eb":"white",color:m.role==="user"?"white":"#374151",borderRadius:m.role==="user"?"16px 16px 3px 16px":"16px 16px 16px 3px",padding:"10px 14px",fontSize:13,lineHeight:1.6,border:m.role==="assistant"?"1px solid #e5e7eb":"none",whiteSpace:"pre-wrap",boxShadow:"0 1px 3px #0000000a"}}>
                    {m.content}
                  </div>
                ))}
                {chatBusy&&<div style={{alignSelf:"flex-start",background:"white",border:"1px solid #e5e7eb",borderRadius:"16px 16px 16px 3px",padding:"10px 14px",fontSize:13,color:"#9ca3af"}}>Analizando…</div>}
                <div ref={chatEnd}/>
              </div>
              <div style={{padding:"12px 18px",background:"white",borderTop:"1px solid #e5e7eb",display:"flex",gap:8}}>
                <input value={chatIn} onChange={e=>setChatIn(e.target.value)}
                  onKeyDown={e=>e.key==="Enter"&&!e.shiftKey&&sendChat()}
                  placeholder="¿Tiene shelf? ¿Riesgo de dilución? ¿ATM offering?…"
                  style={{flex:1,padding:"9px 14px",border:"1px solid #d1d5db",borderRadius:24,fontSize:13,outline:"none",fontFamily:"inherit",background:"#f9fafb"}}/>
                <button onClick={sendChat} disabled={chatBusy||!chatIn.trim()}
                  style={{padding:"9px 18px",background:"#2563eb",color:"white",border:"none",borderRadius:24,fontWeight:700,cursor:"pointer",fontSize:13,opacity:chatBusy||!chatIn.trim()?0.4:1}}>
                  Enviar
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
