import React, { useCallback, useEffect, useRef, useState } from 'react';
import { collection, onSnapshot } from 'firebase/firestore';
import { ArrowLeft, Database, RefreshCw, ShieldCheck, AlertTriangle, PauseCircle, Radio } from 'lucide-react';

// Memoria del TAB, non localStorage / IndexedDB: niente dati aziendali a riposo.
// Viene cancellata sul logout da App.jsx (clearAnalyticsSession).
let sessionDataset = null;
export function clearAnalyticsSession() { sessionDataset = null; }

const allowed = new Set(['manager', 'head_tech']);
const itClock = new Intl.DateTimeFormat('en-GB', {
  timeZone:'Europe/Rome', year:'numeric',month:'2-digit',day:'2-digit',
  hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'
});

function rawDate(value) {
  if (!value) return null;
  if (typeof value.toDate === 'function') return value.toDate();
  if (value instanceof Date) return value;
  if (typeof value.seconds === 'number') return new Date(value.seconds * 1000);
  if (typeof value === 'number') return new Date(value);
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

// Allinea i campi data alla visualizzazione Excel in ora italiana.
// E' una rappresentazione "wall-clock" per il motore storico della dashboard,
// non va mai riscritta in Firestore.
function reportDate(value) {
  const d = rawDate(value);
  if (!d) return null;
  const parts = Object.fromEntries(itClock.formatToParts(d).map(p => [p.type, p.value]));
  return parts.year+'-'+parts.month+'-'+parts.day+'T'+parts.hour+':'+parts.minute+':'+parts.second+'Z';
}

function portable(value, depth=0) {
  if (value === null || value === undefined || depth > 12) return null;
  if (typeof value?.toDate === 'function' || value instanceof Date) return reportDate(value);
  if (Array.isArray(value)) return value.slice(0, 10000).map(x => portable(x, depth + 1));
  if (typeof value === 'object') {
    const result = {};
    for (const [key, val] of Object.entries(value)) {
      if (key === 'photos' || key === 'photo' || key === 'base64') continue;
      result[key] = portable(val, depth + 1);
    }
    return result;
  }
  return value;
}

function normalizeDoc(docSnap) {
  const d = docSnap.data();
  return {
    id: docSnap.id,
    tag: d.tag || '', category: d.category || 'Non indicato', model: d.model || '',
    serial: d.serial || '', status: d.status || 'Non indicato',
    assignee: d.assignedTo || '', supplier: d.supplier || '', customer: d.customer || '',
    fault: d.faultDeclared || '', notes: d.notes || '', techNotes: d.techNotes || '',
    legacyTechnician: d.technician || '',
    dateIn: reportDate(d.dateIn), dateStart: reportDate(d.dateStart),
    datePartsMissing: reportDate(d.datePartsMissing), dateResume: reportDate(d.dateResume),
    dateRmaReturn: reportDate(d.dateRmaReturn), dateOut: reportDate(d.dateOut),
    lastUpdate: reportDate(d.lastUpdate),
    createdDB: reportDate(docSnap.createTime), updatedDB: reportDate(docSnap.updateTime),
    hasPowerSupply: d.hasPowerSupply ?? null, urgent: d.priorityClaim ?? null,
    usedParts: portable(d.replacedParts) || [], missingParts: portable(d.missingParts) || [],
    rma: portable(d.rmaInfo), staging: portable(d.staging),
    assignments: portable(d.assignments) || [], timeline: portable(d.timeline) || [],
    logs: portable(d.logs) || []
  };
}


const smallButton = {
  display:'inline-flex',alignItems:'center',gap:8,padding:'11px 15px',
  borderRadius:10,border:'1px solid #d1d9e6',fontWeight:650,cursor:'pointer'
};

const analyticsStates = {
  idle: 'Non collegato', connecting:'Connessione Firestore in corso',
  live:'Live attivo', cached:'Dati locali in cache; attendere il server',
  paused:'Live sospeso; dati in memoria', excel:'Modalità Excel caricata',
  error:'Errore sincronizzazione'
};

export default function AnalyticsView({db,user,profile,onBack}) {
  const frame = useRef(null);
  const unsubRef = useRef(null);
  const generationRef = useRef(0);
  const dataMapRef = useRef(new Map());
  const [loaded,setLoaded] = useState(()=>
    sessionDataset?.uid===user?.uid ? sessionDataset : null
  );
  const [info,setInfo] = useState(()=>
    sessionDataset?.uid===user?.uid
      ? {count:sessionDataset.records.length,snapshot:sessionDataset.snapshot}
      : null
  );
  const [mode,setMode] = useState('idle');
  const [loading,setLoading] = useState(false);
  const [error,setError] = useState('');

  const deliver = useCallback((data)=>{
    if(!data || !frame.current?.contentWindow) return;
    frame.current.contentWindow.postMessage({
      type:'techlab-analytics-records-v1',
      records:data.records,snapshot:data.snapshot,
      label:'TechLab · Firestore (sincronizzazione)'
    },window.location.origin);
  },[]);

  const deliverDelta = useCallback((changes,snapshot)=>{
    if(!frame.current?.contentWindow || !changes.length) return;
    frame.current.contentWindow.postMessage({
      type:'techlab-analytics-delta-v1',changes,snapshot,
      label:'TechLab · Firestore (aggiornamenti incrementali)'
    },window.location.origin);
  },[]);

  const detach = useCallback(()=>{
    generationRef.current++;
    if(unsubRef.current) unsubRef.current();
    unsubRef.current=null;
    dataMapRef.current=new Map();
  },[]);

  // Quando la schermata viene chiusa non rimangono listener in background.
  useEffect(()=>()=>{detach();},[detach]);

  // Se si importa un Excel nella dashboard, non sovrascriviamo l'analisi
  // alla successiva modifica Firestore: la sottoscrizione live viene sospesa.
  useEffect(()=>{
    const onMessage = event=>{
      if(event.origin!==window.location.origin ||
         event.source!==frame.current?.contentWindow) return;
      if(event.data?.type==='techlab-analytics-request-full-v1'){
        deliver(sessionDataset?.uid===user?.uid?sessionDataset:null);
        return;
      }
      if(event.data?.type!=='techlab-analytics-imported-excel-v1')return;
      detach();
      sessionDataset=null;
      setLoaded(null);setInfo(null);setLoading(false);setMode('excel');setError('');
    };
    window.addEventListener('message',onMessage);
    return ()=>window.removeEventListener('message',onMessage);
  },[detach,deliver,user?.uid]);

  const stopLive=()=>{
    detach();
    setLoading(false);
    setMode(info?'paused':'idle');
  };

  const startLive=()=>{
    if(!db || !user?.uid || unsubRef.current || loading || !allowed.has(profile?.role))return;
    const prev=sessionDataset?.uid===user.uid?sessionDataset:null;
    const warning=prev
      ? 'Riattivare Live? Firestore eseguirà una nuova query iniziale su tutta la collection repairs; le riconnessioni possono ripetere la lettura.'
      : 'Attivare la sincronizzazione? Firestore leggerà inizialmente tutta la collection repairs (circa 4.400 documenti), poi aggiornerà le sole lavorazioni modificate. Le riconnessioni possono comportare nuove letture.';
    if(!window.confirm(warning))return;

    setLoading(true);setMode('connecting');setError('');
    const generation=++generationRef.current;
    let first=true;
    const datasetMap=new Map();
    dataMapRef.current=datasetMap;

    try {
      const unsub=onSnapshot(
        collection(db,'repairs'),
        {includeMetadataChanges:true},
        snapshot=>{
          if(generationRef.current!==generation)return;
          if(first && snapshot.empty && snapshot.metadata.fromCache) {
            setMode('cached');setLoading(false);return;
          }
          if(first && snapshot.empty) {
            detach();
            setError('Firestore non ha restituito lavorazioni. Verificare permessi e progetto.');
            setMode('error');setLoading(false);return;
          }
          const timestamp=new Date().toISOString();
          if(first){
            for(const docSnap of snapshot.docs)datasetMap.set(docSnap.id,normalizeDoc(docSnap));
            first=false;
            const next={uid:user.uid,records:[...datasetMap.values()],snapshot:timestamp};
            sessionDataset=next;
            setLoaded(next);
            setInfo({count:next.records.length,snapshot:timestamp});
            deliver(next);
          }else{
            const delta=snapshot.docChanges().map(change=>{
              const id=change.doc.id;
              if(change.type==='removed'){
                datasetMap.delete(id);
                return {type:'removed',id};
              }
              const rec=normalizeDoc(change.doc);
              datasetMap.set(id,rec);
              return {type:change.type,id,record:rec};
            });
            if(delta.length){
              const next={uid:user.uid,records:[...datasetMap.values()],snapshot:timestamp};
              sessionDataset=next;
              setInfo({count:next.records.length,snapshot:timestamp});
              deliverDelta(delta,timestamp);
            }
          }
          setMode(snapshot.metadata.fromCache?'cached':'live');
          setLoading(false);
        },
        err=>{
          if(generationRef.current!==generation)return;
          unsubRef.current=null;
          const msg=err?.code==='resource-exhausted'
            ? 'Quota Firestore esaurita: fermata la sincronizzazione. Non ripetere il collegamento prima del ripristino della quota.'
            : (err?.message||'Connessione Firestore interrotta');
          setError(msg);setLoading(false);setMode('error');
        }
      );
      unsubRef.current=unsub;
    }catch(err){
      setError(err?.message||'Impossibile attivare Live.');
      setLoading(false);setMode('error');
    }
  };

  if(!allowed.has(profile?.role))return (
    <main style={{padding:30,fontFamily:'sans-serif',color:'#22334e'}}>
      <h2>Accesso non consentito</h2>
      <p>TechLab Analytics è riservato a Manager e Head Tech. I permessi devono essere verificati anche nelle regole Firestore.</p>
      <button onClick={onBack} style={smallButton}>Torna a TechLab</button>
    </main>
  );

  return <div style={{minHeight:'100vh',background:'#f3f6fb',fontFamily:'Inter,system-ui,sans-serif'}}>
    <div style={{padding:'13px 24px',display:'flex',gap:12,flexWrap:'wrap',alignItems:'center',justifyContent:'space-between',background:'#fff',borderBottom:'1px solid #e1e6ef'}}>
      <div style={{display:'flex',gap:14,alignItems:'center'}}>
        <button onClick={onBack} style={smallButton}><ArrowLeft size={17}/> Torna a TechLab</button>
        <div>
          <div style={{display:'flex',alignItems:'center',gap:7,fontWeight:800,color:'#1c2940'}}><Database size={18}/> TechLab Analytics v1.2</div>
          <div style={{fontSize:12,color:'#687990'}}>Area riservata · listener incrementale attivabile su richiesta</div>
        </div>
      </div>
      <div style={{display:'flex',gap:12,alignItems:'center',flexWrap:'wrap'}}>
        <span role="status" style={{fontSize:12,fontWeight:600,color:mode==='live'?'#047857':mode==='error'?'#b91c1c':'#6b7280'}}>
          {analyticsStates[mode]||mode}
        </span>
        {info&&<span style={{fontSize:12,color:'#4d657b'}}>
          {info.count.toLocaleString('it-IT')} lavorazioni · dati {new Date(info.snapshot).toLocaleString('it-IT')}
        </span>}
        {mode==='live'||mode==='cached'||mode==='connecting'?
          <button disabled={false} onClick={stopLive}
            style={{...smallButton,background:'#fff7ed',color:'#9a3412'}}>
            <PauseCircle size={16}/> Sospendi Live
          </button>
          :<button disabled={loading} onClick={startLive}
            style={{...smallButton,background:'#0d9488',color:'white',borderColor:'transparent'}}>
            {loading?<RefreshCw size={16}/>:<Radio size={16}/>} {info?'Riattiva Live':'Attiva Live da TechLab'}
          </button>}
      </div>
    </div>
    {error&&<div role="alert" style={{margin:'12px 24px',padding:12,border:'1px solid #efb7b7',borderRadius:9,background:'#fff3f3',color:'#973737',display:'flex',gap:9}}><AlertTriangle size={18}/>{error}</div>}
    <div style={{padding:'10px 24px 0',display:'flex',alignItems:'center',gap:8,color:'#61768a',fontSize:12}}>
      <ShieldCheck size={15}/> Nessuna lettura all'apertura. Attivando Live: lettura iniziale completa, poi aggiornamenti dei documenti modificati. Dati in memoria della sessione.
    </div>
    <iframe
      ref={frame} title="Report TechLab Analytics"
      src="/analytics/index.html"
      onLoad={()=>deliver(sessionDataset?.uid===user?.uid?sessionDataset:loaded)}
      style={{border:0,width:'100%',height:'calc(100vh - 118px)',minHeight:760,display:'block'}}
    />
  </div>;
}
