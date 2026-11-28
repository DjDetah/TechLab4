import React, { useCallback, useEffect, useRef, useState } from 'react';
import { collection, getDocs } from 'firebase/firestore';
import { ArrowLeft, Database, RefreshCw, ShieldCheck, AlertTriangle } from 'lucide-react';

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
  display:'inline-flex', alignItems:'center', gap:8, padding:'11px 15px',
  borderRadius:10, border:'1px solid #d1d9e6', fontWeight:650, cursor:'pointer'
};

export default function AnalyticsView({ db, user, profile, onBack }) {
  const frame = useRef(null);
  const [loaded, setLoaded] = useState(
    () => sessionDataset?.uid === user?.uid ? sessionDataset : null
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const deliver = useCallback((data) => {
    if (!data || !frame.current?.contentWindow) return;
    frame.current.contentWindow.postMessage({
      type:'techlab-analytics-records-v1',
      records:data.records, snapshot:data.snapshot,
      label:'TechLab · Firestore (acquisizione manuale)'
    }, window.location.origin);
  }, []);

  useEffect(() => { if (loaded) deliver(loaded); }, [loaded, deliver]);

  const getData = async () => {
    if (!db || !user?.uid || loading) return;
    if (!allowed.has(profile?.role)) return;
    const prev = sessionDataset?.uid === user.uid ? sessionDataset : null;
    const recent = prev && Date.now()-new Date(prev.snapshot).getTime() < 60*60*1000;
    const question = recent
      ? 'Hai gia caricato i dati in questa sessione. Una nuova lettura completa consumera altre letture Firestore. Continuare?'
      : 'TechLab Analytics leggera una volta l\'intera collection repairs (circa 4.400 documenti, senza polling automatico). Le letture consumano quota Firestore. Continuare?';
    if (!window.confirm(question)) return;
    setLoading(true); setError('');
    try {
      // Nessun polling, nessun onSnapshot, nessun retry automatico su 429.
      // Prima release: acquisizione completa esplicita. Cache solo nel tab.
      // In seguito: sostituire con snapshot centralizzato / delta robusto.
      const result = await getDocs(collection(db, 'repairs'));
      const ids = new Set();
      const records = result.docs.map(d => {
        if (ids.has(d.id)) throw new Error('ID duplicato: '+d.id);
        ids.add(d.id);
        return normalizeDoc(d);
      });
      if (records.length===0) throw new Error('Nessun documento restituito: verificare autorizzazioni e contenuto database.');
      const dataset = { uid:user.uid, snapshot:new Date().toISOString(), records };
      sessionDataset = dataset;
      setLoaded(dataset);
    } catch (err) {
      const message = err?.code === 'resource-exhausted'
        ? 'Quota Firestore esaurita (RESOURCE_EXHAUSTED). Non ripetere la richiesta: usare il file Excel o attendere il ripristino della quota.'
        : (err?.message || 'Errore durante il caricamento da Firestore.');
      setError(message);
    } finally { setLoading(false); }
  };

  if (!allowed.has(profile?.role)) return (
    <main style={{padding:30,fontFamily:'sans-serif',color:'#22334e'}}>
      <h2>Accesso non consentito</h2>
      <p>TechLab Analytics è riservato a Manager e Head Tech. I permessi devono essere verificati anche nelle regole Firestore.</p>
      <button onClick={onBack} style={smallButton}>Torna a TechLab</button>
    </main>
  );

  return (
    <div style={{minHeight:'100vh',background:'#f3f6fb',fontFamily:'Inter,system-ui,sans-serif'}}>
      <div style={{padding:'13px 24px',display:'flex',gap:12,flexWrap:'wrap',alignItems:'center',justifyContent:'space-between',background:'#fff',borderBottom:'1px solid #e1e6ef'}}>
        <div style={{display:'flex',gap:14,alignItems:'center'}}>
          <button onClick={onBack} style={smallButton}><ArrowLeft size={17}/> Torna a TechLab</button>
          <div>
            <div style={{display:'flex',alignItems:'center',gap:7,fontWeight:800,color:'#1c2940'}}><Database size={18}/> TechLab Analytics v1.1</div>
            <div style={{fontSize:12,color:'#687990'}}>Area riservata · letture su richiesta · nessun aggiornamento automatico</div>
          </div>
        </div>
        <div style={{display:'flex',gap:12,alignItems:'center',flexWrap:'wrap'}}>
          {loaded && <span style={{fontSize:12,color:'#4d657b'}}>{loaded.records.length.toLocaleString('it-IT')} lavorazioni · acquisizione {new Date(loaded.snapshot).toLocaleString('it-IT')}</span>}
          <button disabled={loading} onClick={getData}
            style={{...smallButton,background:loading?'#e5ecec':'#0d9488',color:loading?'#385454':'white',borderColor:'transparent',opacity:loading?.6:1}}>
            <RefreshCw size={16}/> {loading?'Lettura in corso…':loaded?'Aggiorna da TechLab':'Carica dati da TechLab'}
          </button>
        </div>
      </div>
      {error && <div role="alert" style={{margin:'12px 24px',padding:12,border:'1px solid #efb7b7',borderRadius:9,background:'#fff3f3',color:'#973737',display:'flex',gap:9}}><AlertTriangle size={18}/> {error}</div>}
      <div style={{padding:'10px 24px 0',display:'flex',alignItems:'center',gap:8,color:'#61768a',fontSize:12}}>
        <ShieldCheck size={15}/> Dati solo in memoria nella sessione corrente; nessuna copia nel repository, nessuna lettura Firestore all'apertura della pagina. L'import Excel rimane disponibile come alternativa.
      </div>
      <iframe
        ref={frame} title="Report TechLab Analytics"
        src="/analytics/index.html"
        onLoad={() => deliver(loaded || (sessionDataset?.uid===user?.uid?sessionDataset:null))}
        style={{border:0,width:'100%',height:'calc(100vh - 118px)',minHeight:760,display:'block'}}
      />
    </div>
  );
}
