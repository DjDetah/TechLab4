import React, { useState, useEffect, createContext, useContext, useRef, useMemo } from 'react';
import {
  LayoutDashboard, Plus, Search, User, LogOut, Moon, Sun,
  ChevronLeft, ChevronRight, X, Phone, Mail, MapPin,
  Camera, Save, Trash2, Clock, CheckCircle, AlertTriangle,
  Package, Truck, Wrench, Users, Activity, Settings, Link,
  Download, ExternalLink, Filter, Calendar, MoreVertical, BrainCircuit, LayoutGrid, Minus, PlusCircle, PlayCircle, PauseCircle, Printer, Nfc, Zap, XCircle, AlertCircle, ArrowUp, ArrowDown, Edit2, Database, Upload, Award, RotateCcw, TrendingUp, TrendingDown, FileText
} from 'lucide-react';
import {
  PieChart, Pie, Cell, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer, LabelList, AreaChart, Area, LineChart, Line, ReferenceLine
} from 'recharts';
import QRCode from "react-qr-code";

// --- FIREBASE IMPORTS ---
import { initializeApp } from "firebase/app";
import {
  doc, getDoc, setDoc, updateDoc, addDoc, collection, getDocs, getFirestore,
  query, orderBy, where, serverTimestamp, arrayUnion, arrayRemove, deleteDoc, writeBatch, increment,
  getCountFromServer, limit as firestoreLimit, startAfter, documentId, Timestamp, and, or
} from "firebase/firestore";
import {
  getAuth, signInWithEmailAndPassword, createUserWithEmailAndPassword, signOut, onAuthStateChanged
} from "firebase/auth";
import { getStorage, ref, uploadBytes, getDownloadURL } from "firebase/storage";
import Papa from 'papaparse'; // V4.8 Maglaser Import
import { jsPDF } from "jspdf";
import { toPng } from "html-to-image";
import { canonicalTag, legacyTagVariants, matchTagCaseInsensitive, uniqueRepairsById } from './repairQueryHelpers.js';
import { buildRepairFieldPatch } from './repairFieldUpdates.js';
import { REPAIR_PAGE_SIZE, normalizedPageSize, repairQueryPlan, localDayWindow, pageLabel } from './repairPagingUtils.js';
import { MOBILE_PAGE_SIZE, mobileIdentities, mergeMobileWorklist } from './repairReadSafety.js';
import { REPAIR_ARCHIVE_PAGE_SIZE, REPAIR_ARCHIVE_MAX_DOCUMENTS, assertRepairArchiveBudget, createRepairArchive, archiveAgeMinutes } from './repairArchiveUtils.js';
import { createCompleteRepairsCsv, createCompleteTimelineCsv, countTimelineEvents } from './repairExportUtils.js';
import { normalizeRepairArchive } from './repairRawExportAdapter.js';
import { createTotalBacklogCsv } from './repairBacklogExport.js';

// --- GLOBAL DATE FORMATTER (V4.7) ---
const formatDateTime = (dateString, showTime = true) => {
  if (!dateString) return '-';

  let d;
  if (dateString.toDate && typeof dateString.toDate === 'function') {
    d = dateString.toDate(); // Handle Firestore Timestamp Native
  } else if (dateString.seconds) {
    d = new Date(dateString.seconds * 1000); // Handle Firestore Timestamp Object literal
  } else {
    d = new Date(dateString);
  }

  if (isNaN(d.getTime())) {
    return typeof dateString === 'string' ? dateString : '-';
  }

  const day = String(d.getDate()).padStart(2, '0');
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const year = d.getFullYear();

  if (!showTime) return `${day}/${month}/${year}`;

  const hours = String(d.getHours()).padStart(2, '0');
  const minutes = String(d.getMinutes()).padStart(2, '0');

  return `${day}/${month}/${year} ${hours}:${minutes}`;
};

// Browser-only CSV download: avoids fragile data: URIs for large reports.
function downloadCsvText(csv, filename) {
  const url = URL.createObjectURL(new Blob([csv], {type: 'text/csv;charset=utf-8'}));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

// --- FIREBASE SETUP ---
const firebaseConfig = {
  apiKey: "AIzaSyB6R3IDtiAlHkdrLSEQnjB3xQbxxLX_5wE",
  authDomain: "techlab-ab141.firebaseapp.com",
  projectId: "techlab-ab141",
  storageBucket: "techlab-ab141.firebasestorage.app",
  messagingSenderId: "50599339374",
  appId: "1:50599339374:web:442d7c8eb23bf610638d7f"
};

// Initialize Firebase
let app, db, auth, storage;
try {
  if (firebaseConfig.apiKey.length > 20) {
    app = initializeApp(firebaseConfig);
    db = getFirestore(app);
    auth = getAuth(app);
    storage = getStorage(app);
  }
} catch (e) {
  console.warn("Firebase not properly configured.", e);
}

// --- CONSTANTS & TYPES ---

const STATUS_FLOW = {
  'Ingresso': { next: 'Diagnosi', color: 'bg-blue-100 text-blue-800' },
  'Diagnosi': { next: 'In Lavorazione', color: 'bg-purple-100 text-purple-800' },
  'In Lavorazione': { next: 'Attesa Parti', color: 'bg-amber-100 text-amber-800' },

  'Staging': { next: 'Riparato', color: 'bg-cyan-100 text-cyan-800' }, // V4.1 Added
  'Attesa Parti': { next: 'In Lavorazione', color: 'bg-orange-100 text-orange-800' },
  'In RMA': { next: 'Rientro RMA', color: 'bg-pink-100 text-pink-800' },
  'Rientro RMA': { next: 'In Lavorazione', color: 'bg-indigo-100 text-indigo-800' },
  'Riparato': { next: 'Spedito', color: 'bg-emerald-100 text-emerald-800' },
  'Reso': { color: 'bg-slate-700 text-white' },
  'Spedito': { color: 'bg-gray-100 text-gray-800' }
};

const ALL_STATUSES = Object.keys(STATUS_FLOW);

const INITIAL_SETTINGS = {
  targetGiornaliero: 0,
  categories: ['Laptop', 'Desktop', 'Server', 'Mobile', 'Tablet'],
  models: ['ThinkPad X1', 'MacBook Pro', 'Dell XPS', 'iPhone 15', 'Galaxy S24'],

  suppliers_inbound: ['TechParts Inc.', 'Global Components', 'ScreenFix'],
  suppliers_outbound: ['Apple Support', 'Dell Service', 'Laboratorio Partner'],
  spareParts: ['Schermo', 'Batteria', 'Tastiera', 'Trackpad', 'Ventola', 'Scheda Madre', 'Altoparlanti', 'Scocca', 'Connettore Ricarica'],
  partCategories: ['General', 'Cavi', 'Elettronica', 'Meccanica', 'Viteria', 'Consumabile'],
  enableLabels: false,
  forceLabelPrint: false,
  enableNFC: false,
  forceNFC: false,
  enableMobileMode: false // V4.2 Mobile Mode is optional/beta
};

// SLA Config moved to state
const AUTO_ASSIGN_RULES = {
  'Laptop': 'Marco (Tech)',
  'Desktop': 'Marco (Tech)',
  'Mobile': 'Luca (Tech)',
  'Tablet': 'Luca (Tech)'
};

class RepairService {
  constructor() {
    this.useFirebase = !!db;
    this.CACHE_KEY = 'techlab_repairs_v2';
  }

  // --- AUTH & USERS ---

  async login(email, password) {
    if (this.useFirebase) return signInWithEmailAndPassword(auth, email, password);
    return { user: { email, uid: 'user-1' } }; // Mock
  }

  async register(email, password) {
    if (this.useFirebase) {
      const cred = await createUserWithEmailAndPassword(auth, email, password);
      // Create user profile
      await setDoc(doc(db, "users", cred.user.uid), {
        email: email,
        role: 'operator', // Default role
        createdAt: serverTimestamp()
      });
      return cred;
    }
    return { user: { email, uid: 'new-user' } };
  }

  async logout() {
    if (this.useFirebase) return signOut(auth);
  }

  async getUserProfile(uid) {
    if (this.useFirebase) {
      const snap = await getDoc(doc(db, "users", uid));
      if (snap.exists()) return snap.data();

      // Auto-create if missing (migration for existing users)
      const newProfile = { email: auth.currentUser?.email, role: 'operator', createdAt: serverTimestamp() };
      await setDoc(doc(db, "users", uid), newProfile);
      return newProfile;
    }
    return { role: 'manager' }; // Mock admin
  }

  async getAllUsers() {
    if (this.useFirebase) {
      const q = query(collection(db, "users"), orderBy("email"));
      const snap = await getDocs(q);
      return snap.docs.map(d => ({ uid: d.id, ...d.data() }));
    }
    return [{ uid: 'user-1', email: 'mock@user.com', role: 'manager' }];
  }

  async updateUserRole(uid, newRole) {
    if (this.useFirebase) {
      await updateDoc(doc(db, "users", uid), { role: newRole });
    }
  }

  async updateUserProfile(uid, data) {
    if (this.useFirebase) {
      await updateDoc(doc(db, "users", uid), data);
    }
  }

  // --- GAMIFICATION (V5.2) ---
  async addXPToTechnician(usernameOrName, amount) {
    if (!this.useFirebase || !usernameOrName) return;
    try {
      const users = await this.getAllUsers();
      const user = users.find(u => u.username === usernameOrName || (u.name && u.name === usernameOrName) || u.email === usernameOrName);
      if (user) {
        await updateDoc(doc(db, "users", user.uid), {
          xp: increment(amount)
        });
      }
    } catch(e) {
      console.error("Failed to add XP", e);
    }
  }

  // --- REPAIRS ---

  repairFromSnapshot(snapshot) {
    const data = snapshot.data();
    return {
      id: snapshot.id,
      ...data,
      dateIn: dateToStr(data.dateIn),
      dateStart: dateToStr(data.dateStart),
      dateOut: dateToStr(data.dateOut),
      datePartsMissing: dateToStr(data.datePartsMissing),
      dateResume: dateToStr(data.dateResume),
      dateRmaReturn: dateToStr(data.dateRmaReturn),
      timeline: Array.isArray(data.timeline) ? data.timeline.map(item => ({ ...item, date: dateToStr(item.date) })) : [],
      rmaInfo: data.rmaInfo ? {
        ...data.rmaInfo,
        dateSent: dateToStr(data.rmaInfo.dateSent)
      } : null
    };
  }

  async getRepairs() {
    // Fail closed in Firebase. This legacy API caused unbounded reads simply
    // by opening Analytics, Mobile or a VideoWall. Offline local mode is unchanged.
    if (this.useFirebase) throw new Error(
      'Scansione completa Firestore disattivata. Usa le query aggregate, le pagine o l\'export amministrativo esplicito.'
    );
    const data = localStorage.getItem(this.CACHE_KEY);
    return data ? JSON.parse(data) : [];
  }

  // The ONLY full repair archive path: manual, capped, counted, cursor-paginated.
  // Never called from mount effects, polling, or navigation.
  async exportRepairArchive({ onProgress = () => {}, shouldCancel = () => false } = {}) {
    if (!this.useFirebase) {
      const repairs = await this.getRepairs();
      return createRepairArchive(repairs);
    }
    const ref = collection(db, 'repairs');
    const initial = (await getCountFromServer(ref)).data().count;
    assertRepairArchiveBudget(initial, REPAIR_ARCHIVE_MAX_DOCUMENTS);

    const repairs = [];
    let cursor = null;
    while (repairs.length < initial) {
      if (shouldCancel()) throw new Error('Esportazione annullata.');
      const parts = [orderBy(documentId()), firestoreLimit(REPAIR_ARCHIVE_PAGE_SIZE)];
      if (cursor) parts.push(startAfter(cursor));
      const page = await getDocs(query(ref, ...parts));
      if (page.empty) throw new Error('Esportazione non completa: archivio cambiato durante la lettura.');
      for (const document of page.docs) repairs.push(this.repairFromSnapshot(document));
      if (repairs.length > initial) throw new Error('Esportazione non consistente: archivio aggiornato durante la lettura.');
      cursor = page.docs[page.docs.length - 1];
      onProgress(repairs.length, initial);
      if (page.size < REPAIR_ARCHIVE_PAGE_SIZE && repairs.length < initial)
        throw new Error('Esportazione interrotta: pagine insufficienti.');
    }
    if (shouldCancel()) throw new Error('Esportazione annullata.');
    const after = (await getCountFromServer(ref)).data().count;
    if (after !== initial) throw new Error('Archivio variato durante il download. Ripetere quando stabile.');
    return createRepairArchive(repairs, initial);
  }

  // Paginazione sul server: mai caricare tutte le repairs per la tabella.
  // pageSize+1 serve solo a determinare se esiste una pagina successiva.
  async getRepairPage({ statusFilter = null, cursor = null, pageSize = REPAIR_PAGE_SIZE,
                        direction = 'desc' } = {}) {
    const size = normalizedPageSize(pageSize);
    const plan = repairQueryPlan(statusFilter, direction);
    if (!this.useFirebase) {
      const all = await this.getRepairs();
      let rows = all;
      if (plan.filter === 'status') rows = rows.filter(r => r.status === plan.status);
      if (plan.filter === 'urgent') rows = rows.filter(r => Boolean(r.priorityClaim));
      if (plan.filter === 'today') {
        const {start,end} = localDayWindow();
        rows = rows.filter(r => {
          if(!r.dateOut)return false;
          const date = new Date(r.dateOut);
          return date >= start && date < end;
        });
      }
      rows = [...rows].sort((a,b)=>{
        const d1 = new Date(a[plan.sortField]||0).getTime();
        const d2 = new Date(b[plan.sortField]||0).getTime();
        return plan.orderDirection === 'asc' ? d1-d2 : d2-d1;
      });
      const offset = cursor?.offset || 0;
      const page = rows.slice(offset,offset + size);
      return {rows:page, cursor:{offset:offset+size},hasNext:offset+size<rows.length};
    }

    const ref = collection(db, 'repairs');
    const clauses=[];
    if(plan.filter==='status') clauses.push(where('status','==',plan.status));
    if(plan.filter==='urgent') clauses.push(where('priorityClaim','==',true));
    if(plan.filter==='today') {
      // Some historical records store dateOut as ISO; recent writes use Timestamp.
      // Cover both types, without downloading the documents to filter in the client.
      const {start,end}=localDayWindow();
      clauses.push(or(
        and(where('dateOut','>=',start.toISOString()),where('dateOut','<',end.toISOString())),
        and(where('dateOut','>=',Timestamp.fromDate(start)),where('dateOut','<',Timestamp.fromDate(end)))
      ));
    }
    clauses.push(orderBy(plan.sortField,plan.orderDirection));
    if(cursor) clauses.push(startAfter(cursor));
    clauses.push(firestoreLimit(size+1));
    const snapshot = await getDocs(query(ref,...clauses));
    const documents = snapshot.docs.slice(0,size);
    return {
      rows: documents.map(d=>this.repairFromSnapshot(d)),
      cursor: documents.length ? documents[documents.length-1] : null,
      hasNext: snapshot.docs.length > size
    };
  }

  // KPI globali: aggregate count() su indici Firestore, senza leggere i documenti.
  // Evitare una query per ogni render: cache 10 minuti nel solo tab.
  async getRepairGlobalCounts(force=false) {
    if (!this.useFirebase) {
      const repairs = await this.getRepairs();
      const {start,end}=localDayWindow();
      const countStatus = status => repairs.filter(r=>r.status===status).length;
      return {
        total:repairs.length, ingresso:countStatus('Ingresso'),
        diagnosi:countStatus('Diagnosi'),processing:countStatus('In Lavorazione'),
        parts:countStatus('Attesa Parti'),completed:countStatus('Riparato'),
        staging:countStatus('Staging'),cancelled:countStatus('Annullato'),
        returned:countStatus('Reso'), urgent:repairs.filter(r=>r.priorityClaim).length,
        today:repairs.filter(r=>r.dateOut&&new Date(r.dateOut)>=start&&new Date(r.dateOut)<end).length,
        checkedAt:new Date().toISOString()
      };
    }
    if(!force && this.repairCountsCache && Date.now()-this.repairCountsCache.at<600000)
      return this.repairCountsCache.value;
    if(this.repairCountsInFlight) return this.repairCountsInFlight;

    const work=(async()=>{
      const ref=collection(db,'repairs');
      const byStatus=name=>query(ref,where('status','==',name));
      const {start,end}=localDayWindow();
      const todayQuery=query(ref,or(
        and(where('dateOut','>=',start.toISOString()),where('dateOut','<',end.toISOString())),
        and(where('dateOut','>=',Timestamp.fromDate(start)),where('dateOut','<',Timestamp.fromDate(end)))
      ));
      const specs=[
        ['total',ref], ['ingresso',byStatus('Ingresso')],
        ['diagnosi',byStatus('Diagnosi')], ['processing',byStatus('In Lavorazione')],
        ['parts',byStatus('Attesa Parti')], ['completed',byStatus('Riparato')],
        ['staging',byStatus('Staging')], ['cancelled',byStatus('Annullato')],
        ['returned',byStatus('Reso')],
        ['urgent',query(ref,where('priorityClaim','==',true))],
        ['today',todayQuery]
      ];
      const numbers=await Promise.all(specs.map(async ([key,q])=>{
        const countSnapshot=await getCountFromServer(q);
        return [key,countSnapshot.data().count];
      }));
      const value={...Object.fromEntries(numbers),checkedAt:new Date().toISOString()};
      this.repairCountsCache={at:Date.now(),value};
      return value;
    })();
    this.repairCountsInFlight=work;
    try{return await work;}finally{this.repairCountsInFlight=null;}
  }

  // Mobile: each lookup is bounded; no full collection scan, no polling.
  // This is a limited operational worklist, NOT a complete backlog.
  async getMobileWorklist(username, email) {
    if (!this.useFirebase) {
      const repairs = await this.getRepairs();
      return mergeMobileWorklist([repairs.filter(r =>
        mobileIdentities(username, email).includes(r.assignedTo) ||
        r.status === 'Ingresso' || r.status === 'In Lavorazione'
      )]).slice(0, MOBILE_PAGE_SIZE);
    }
    const ref = collection(db, 'repairs');
    const queries = [
      query(ref, where('status', '==', 'Ingresso'), firestoreLimit(MOBILE_PAGE_SIZE)),
      query(ref, where('status', '==', 'In Lavorazione'), firestoreLimit(MOBILE_PAGE_SIZE)),
      ...mobileIdentities(username, email).map(identity =>
        query(ref, where('assignedTo', '==', identity), firestoreLimit(MOBILE_PAGE_SIZE)))
    ];
    const groups = await Promise.all(queries.map(async q => {
      const snapshot = await getDocs(q);
      return snapshot.docs.map(d => this.repairFromSnapshot(d));
    }));
    return mergeMobileWorklist(groups);
  }

  async getRepairById(id) {
    if (!id) return null;
    if (this.useFirebase) {
      // One document instead of scanning the whole collection.
      const snapshot = await getDoc(doc(db, "repairs", String(id)));
      return snapshot.exists() ? this.repairFromSnapshot(snapshot) : null;
    }
    const repairs = await this.getRepairs();
    return repairs.find(r => r.id === id) || null;
  }

  async getRepairsByTag(tag) {
    const normalized = canonicalTag(tag);
    if (!normalized) return [];
    if (!this.useFirebase) {
      return (await this.getRepairs()).filter(r => matchTagCaseInsensitive(r, tag));
    }
    // Current and new data use tagNormalized. Legacy records used tag only.
    // Legacy case variants cover uppercase/lowercase/exact, but a historical
    // mixed-case tag requires a one-off backfill of tagNormalized for perfect
    // case-insensitive completeness. Never silently fall back to a full scan.
    const legacy = legacyTagVariants(tag);
    const [indexedSnap, legacySnap] = await Promise.all([
      getDocs(query(collection(db, "repairs"), where("tagNormalized", "==", normalized))),
      getDocs(query(collection(db, "repairs"), where("tag", "in", legacy)))
    ]);
    return uniqueRepairsById([...indexedSnap.docs, ...legacySnap.docs]
      .map(d => this.repairFromSnapshot(d))
      .filter(r => matchTagCaseInsensitive(r, tag)));
  }

  async getRepairsBySerial(serial) {
    const normalized = canonicalTag(serial);
    if(!normalized)return [];
    if(!this.useFirebase){
      return (await this.getRepairs()).filter(r=>canonicalTag(r.serial)===normalized);
    }
    const legacy = legacyTagVariants(serial);
    const ref = collection(db,'repairs');
    const [indexedSnap,legacySnap]=await Promise.all([
      getDocs(query(ref,where('serialNormalized','==',normalized))),
      getDocs(query(ref,where('serial','in',legacy)))
    ]);
    return uniqueRepairsById([...indexedSnap.docs,...legacySnap.docs]
      .map(d=>this.repairFromSnapshot(d))
      .filter(r=>canonicalTag(r.serial)===normalized));
  }

  async addRepair(data) {
    const newRepair = {
      ...data,
      status: 'Ingresso',
      dateIn: new Date().toISOString(), // Fallback for UI immediately
      logs: []
    };
    if (this.useFirebase) {
      // V5.2 Recidivist Penalty logic
      try {
        const tagMatches = await this.getRepairsByTag(data.tag);
        const prevRepairsForTag = tagMatches.filter(r => r.tag === data.tag && r.dateOut && r.assignedTo);
        if (prevRepairsForTag.length > 0) {
          prevRepairsForTag.sort((a, b) => new Date(b.dateOut) - new Date(a.dateOut));
          const lastRepair = prevRepairsForTag[0];
          const outDate = new Date(lastRepair.dateOut);
          const daysDiff = (new Date() - outDate) / (1000 * 3600 * 24);
          if (daysDiff <= 30 && lastRepair.assignedTo) {
             console.log(`Penalty assigned to ${lastRepair.assignedTo} for returning asset ${data.tag}`);
             await this.addXPToTechnician(lastRepair.assignedTo, -5);
          }
        }
      } catch (e) {
        console.error("Penalty check error", e);
      }

      const docRef = await addDoc(collection(db, "repairs"), {
        ...newRepair,
        tagNormalized: canonicalTag(newRepair.tag),
        serialNormalized: canonicalTag(newRepair.serial),
        dateIn: serverTimestamp()
      });
      return { id: docRef.id, ...newRepair };
    }
    // LocalStorage logic omitted for brevity in V2
    return newRepair;
  }

  // Edits to ordinary metadata must never change workflow dates or timeline.
  async updateRepairFields(id, fields) {
    const patch = buildRepairFieldPatch(fields);
    if (this.useFirebase) {
      await updateDoc(doc(db, "repairs", id), {
        ...patch,
        lastUpdate: serverTimestamp()
      });
    }
  }

  async updateStatus(id, newStatus, extraData = {}) {
    const updates = {
      status: newStatus,
      lastUpdate: serverTimestamp(),
      ...extraData
    };

    if (newStatus === 'In Lavorazione') {
      // If resuming from specific states, track resumption, otherwise it's initial start
      // We can check previous status but here we just update if it's not set or overwrite?
      // Let's assume 'dateStart' is initial. We might want 'dateResume' if coming from a pause.
      // For simplicity: if dateStart exists, this is a resume? No, complex.
      // Let's just update 'dateStart' only if undefined, or track 'dateResume' if we can.
      // Current logic: updates.dateStart = serverTimestamp() overrides it every time.
      // Better:
      // if (!current.dateStart) updates.dateStart = ... (requires get)
      // For now, let's just stick to the requested fields:
      // "data in cui viene ripresa la lavorazione dopo il ricevimento parti" implies a specific field.
    }

    // Explicit requested timestamps
    if (newStatus === 'Attesa Parti') updates.datePartsMissing = serverTimestamp();
    if (newStatus === 'In Lavorazione') {
      // We don't know the previous status here easily without a read.
      // Ideally we'd read first or trust the UI to pass 'resuming' flag.
      // Let's rely on simple overwrites for 'dateResume' if we want to track latest resume.
      updates.dateResume = serverTimestamp();
      // Note: this will update on every "In Lavorazione".
      // To only set it if previously "Attesa Parti", we need the previous state.
      // For V2.1 simplicity: we will overwrite 'dateResume' = NOW whenever status becomes In Lavorazione.
      // Initial start also sets 'dateStart'.
      updates.dateStart = serverTimestamp(); // Keep existing behavior for "Start"
    }
    if (newStatus === 'Rientro RMA') updates.dateRmaReturn = serverTimestamp();
    if (newStatus === 'Riparato' || newStatus === 'Spedito') updates.dateOut = serverTimestamp();

    // Timeline tracking for KPI
    updates.timeline = arrayUnion({ status: newStatus, date: new Date().toISOString() });

    if (Object.prototype.hasOwnProperty.call(extraData, 'tag')) {
      updates.tagNormalized = canonicalTag(extraData.tag);
    }
    if (Object.prototype.hasOwnProperty.call(extraData, 'serial')) {
      updates.serialNormalized = canonicalTag(extraData.serial);
    }
    if (this.useFirebase) {
      await updateDoc(doc(db, "repairs", id), updates);
    }
  }

  async updateParts(id, parts) {
    if (this.useFirebase) {
      await updateDoc(doc(db, "repairs", id), { replacedParts: parts });
    }
  }

  async uploadPhoto(repairId, file) {
    if (this.useFirebase) {
      const uploadToBase64 = () => {
        console.warn("Using Base64 Fallback directly...");
        return new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.readAsDataURL(file);
          reader.onload = (event) => {
            const img = new Image();
            img.src = event.target.result;
            img.onload = async () => {
              const canvas = document.createElement('canvas');
              const MAX_WIDTH = 800;
              const scaleSize = MAX_WIDTH / img.width;
              canvas.width = MAX_WIDTH;
              canvas.height = img.height * scaleSize;

              const ctx = canvas.getContext('2d');
              ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

              // Compress to JPEG 0.7 quality to keep size low for Firestore (< 1MB limit)
              const base64Url = canvas.toDataURL('image/jpeg', 0.7);

              try {
                await updateDoc(doc(db, "repairs", repairId), {
                  photos: arrayUnion(base64Url)
                });
                console.log("Base64 upload success");
                resolve(base64Url);
              } catch (writeErr) {
                console.error("Firestore write failed", writeErr);
                reject(writeErr);
              }
            };
          };
          reader.onerror = error => reject(error);
        });
      };

      // Force fallback on localhost to avoid CORS noise
      if (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') {
        return uploadToBase64();
      }

      try {
        // Try Firebase Storage first (Best Practice)
        const storageRef = ref(storage, `repairs/${repairId}/${Date.now()}_${file.name}`);
        await uploadBytes(storageRef, file);
        const url = await getDownloadURL(storageRef);
        await updateDoc(doc(db, "repairs", repairId), {
          photos: arrayUnion(url)
        });
        return url;
      } catch (err) {
        console.warn("Storage upload failed. Falling back to Base64 in Firestore.", err);
        return uploadToBase64();
      }
    }
    // LocalStorage fallback mock
    return "https://via.placeholder.com/150";
  }

  async deletePhoto(repairId, photoUrl) {
    if (this.useFirebase) {
      try {
        await updateDoc(doc(db, "repairs", repairId), {
          photos: arrayRemove(photoUrl)
        });
        return true;
      } catch (err) {
        console.error("Error deleting photo:", err);
        throw err;
      }
    }
    return true; // Mock success
  }

  async getSettings() {
    if (this.useFirebase) {
      const docRef = doc(db, "settings", "lists");
      const snap = await getDoc(docRef);
      if (snap.exists()) return { ...INITIAL_SETTINGS, ...snap.data() };

      // Initialize if missing
      await setDoc(docRef, INITIAL_SETTINGS);
      return INITIAL_SETTINGS;
    }
    const saved = localStorage.getItem('techlab_settings');
    return saved ? JSON.parse(saved) : INITIAL_SETTINGS;
  }

  async updateSettings(newSettings) {
    if (this.useFirebase) {
      const docRef = doc(db, "settings", "lists");
      await setDoc(docRef, newSettings, { merge: true });
    } else {
      localStorage.setItem('techlab_settings', JSON.stringify(newSettings));
    }
  }

  async saveDailySnapshot(snapshotData) {
    if (this.useFirebase) {
      const docRef = doc(db, "daily_snapshots", `snapshot_${snapshotData.date}`);
      await setDoc(docRef, snapshotData, { merge: true });
    } else {
      const saved = JSON.parse(localStorage.getItem('techlab_snapshots') || '{}');
      saved[`snapshot_${snapshotData.date}`] = snapshotData;
      localStorage.setItem('techlab_snapshots', JSON.stringify(saved));
    }
  }

  async getDailySnapshots() {
    if (this.useFirebase) {
      const qSnap = await getDocs(query(collection(db, "daily_snapshots"), orderBy("date", "asc")));
      return qSnap.docs.map(d => d.data());
    } else {
      const saved = JSON.parse(localStorage.getItem('techlab_snapshots') || '{}');
      return Object.values(saved).sort((a, b) => a.date.localeCompare(b.date));
    }
  }

  // --- ADMIN TOOLS ---
  async resetRepairDatabase() {
    if (!this.useFirebase) {
      localStorage.removeItem(this.CACHE_KEY);
      return;
    }
    // Explicitly disabled: the legacy implementation scanned everything and
    // attempted to delete >500 docs in one batch. Requires separate migration plan.
    throw new Error('Reset massivo Firebase sospeso. Eseguire solo una procedura amministrativa validata.');
  }

  // --- MAGLASER IMPORT (V4.8) ---
  async importMaglaserData(file) {
    return new Promise((resolve, reject) => {
      Papa.parse(file, {
        header: true,
        skipEmptyLines: true,
        complete: async (results) => {
          try {
            if (!this.useFirebase) {
              console.warn("Maglaser import only supported with Firebase enabled.");
              resolve({ success: true, count: results.data.length, mock: true });
              return;
            }

            const data = results.data;
            if (data.length === 0) throw new Error("File CSV vuoto o formato non valido.");

            // Diagnostica Colonne
            const firstRowFields = results.meta.fields || Object.keys(data[0] || {});

            // Check delimitatore errato (es. separato da punto e virgola ma letto come unica colonna)
            if (firstRowFields.length === 1 && (firstRowFields[0].includes(';') || firstRowFields[0].includes(','))) {
              throw new Error(`Errore formato: Il file CVS sembra avere un delimitatore non standard o è corrotto. Colonne lette: ${firstRowFields[0]}`);
            }

            // Ricerca dinamica delle chiavi (case-insensitive)
            const findKey = (searchStr) => firstRowFields.find(f => f?.toLowerCase().trim() === searchStr.toLowerCase().trim())
              || firstRowFields.find(f => f?.toLowerCase().includes(searchStr.toLowerCase()));

            const keyTag = findKey('Tag asset') || findKey('asset_tag') || findKey('tag');

            if (!keyTag) {
              throw new Error("Impossibile trovare la colonna 'Tag asset'. Colonne trovate: \n" + firstRowFields.join(' | '));
            }

            const keySerial = findKey('Numero di serie') || findKey('serial_number') || findKey('Serial');
            const keyRecon = findKey('Reconciliation') || findKey('u_reconciliation_serial_number');
            const keyModel = findKey('Item') || findKey('model.u_isgs_item') || findKey('Model');
            const keyDisplay = findKey('Nome visualizzato') || findKey('model.display_name');
            const keyDate = findKey('Data Stato') || findKey('u_status_date') || findKey('Data') || findKey('date');
            const keyScope = findKey('Ambito') || findKey('u_ambito_di_utilizzo');
            const keyProject = findKey('Project') || findKey('u_project') || findKey('Progetto');
            const keySub = findKey('Stato secondario') || findKey('substatus');
            const keyMaint = findKey('Categoria Manutentiva') || findKey('u_isgs_category_maintenance');
            const keyComments = findKey('Commenti') || findKey('comments');

            // Helper for parsing CSV dates (DD/MM/YYYY -> JS Date)
            const parseCSVDate = (dateStr) => {
              if (!dateStr) return null;
              // Isolate date part by stripping time string if present (e.g. 2024-03-01 14:30 -> 2024-03-01)
              const dateOnly = dateStr.trim().split(' ')[0];
              const parts = dateOnly.split(/[\/\-]/);

              if (parts.length === 3) {
                if (parts[0].length === 4) { // YYYY-MM-DD
                  return new Date(`${parts[0]}-${parts[1]}-${parts[2]}T12:00:00Z`);
                }
                if (parts[2].length === 4) { // DD/MM/YYYY format
                  return new Date(`${parts[2]}-${parts[1]}-${parts[0]}T12:00:00Z`);
                }
              }

              const d = new Date(dateStr);
              return isNaN(d.getTime()) ? null : d;
            };

            // 1. Delete existing maglaser collection data
            const q = query(collection(db, "maglaser"));
            const snapshot = await getDocs(q);

            // Delete in batches of 500 (Firestore limit)
            const deleteBatches = [];
            let currentDeleteBatch = writeBatch(db);
            let deleteCount = 0;

            snapshot.docs.forEach((docSnap) => {
              currentDeleteBatch.delete(docSnap.ref);
              deleteCount++;
              if (deleteCount === 500) {
                deleteBatches.push(currentDeleteBatch.commit());
                currentDeleteBatch = writeBatch(db);
                deleteCount = 0;
              }
            });
            if (deleteCount > 0) deleteBatches.push(currentDeleteBatch.commit());
            await Promise.all(deleteBatches);

            // 2. Map and insert new data
            const insertBatches = [];
            let currentInsertBatch = writeBatch(db);
            let insertCount = 0;
            let validRows = 0;

            data.forEach((row) => {
              const tag = (row[keyTag] || '').toString().trim().toUpperCase();
              if (tag && tag !== '-') { // Valid tag required
                const mappedData = {
                  tag: tag,
                  serial: keySerial ? (row[keySerial] || '').toString().trim() : '',
                  reconSerial: keyRecon ? (row[keyRecon] || '').toString().trim() : '',
                  model: keyModel ? (row[keyModel] || '').toString().trim() : '',
                  displayName: keyDisplay ? (row[keyDisplay] || '').toString().trim() : '',
                  statusDate: keyDate ? parseCSVDate((row[keyDate] || '').toString().trim()) : null,
                  scope: keyScope ? (row[keyScope] || '').toString().trim() : '',
                  project: keyProject ? (row[keyProject] || '').toString().trim() : '',
                  subStatus: keySub ? (row[keySub] || '').toString().trim() : '',
                  maintCategory: keyMaint ? (row[keyMaint] || '').toString().trim() : '',
                  comments: keyComments ? (row[keyComments] || '').toString().trim() : '',
                  importedAt: serverTimestamp()
                };

                // Use Tag as Document ID for easy lookup and strictly no duplicates
                const docRef = doc(db, "maglaser", tag);
                currentInsertBatch.set(docRef, mappedData);
                insertCount++;
                validRows++;

                if (insertCount === 500) {
                  insertBatches.push(currentInsertBatch.commit());
                  currentInsertBatch = writeBatch(db);
                  insertCount = 0;
                }
              }
            });

            if (insertCount > 0) insertBatches.push(currentInsertBatch.commit());
            await Promise.all(insertBatches);

            resolve({ success: true, count: validRows });
          } catch (err) {
            console.error("Maglaser Import Error:", err);
            reject(err);
          }
        },
        error: (error) => {
          reject(error);
        }
      });
    });
  }

  // --- HISTORICAL IMPORT (V5.0) ---
  async importHistoricalRepairs(file) {
    return new Promise((resolve, reject) => {
      Papa.parse(file, {
        header: true,
        skipEmptyLines: true,
        complete: async (results) => {
          try {
            if (!this.useFirebase) {
              console.warn("Historical import only supported with Firebase enabled.");
              resolve({ success: true, count: results.data.length, mock: true });
              return;
            }

            const data = results.data;
            if (data.length === 0) throw new Error("File CSV vuoto o formato non valido.");

            // Date Parser (DD/MM/YYYY HH:mm -> ISO String)
            const parseDate = (dateStr) => {
              if (!dateStr || typeof dateStr !== 'string') return null;
              const val = dateStr.trim();
              if (!val) return null;
              const match = val.match(/^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2}))?/);
              if (match) {
                const [_, dd, mm, yyyy, hh = "12", min = "00"] = match;
                return new Date(`${yyyy}-${mm}-${dd}T${hh}:${min}:00Z`).toISOString();
              }
              const d = new Date(val);
              return isNaN(d.getTime()) ? null : d.toISOString();
            };

            const insertBatches = [];
            let currentInsertBatch = writeBatch(db);
            let insertCount = 0;
            let validRows = 0;

            data.forEach((row) => {
              // CSV Keys exactly as generated from KPI export
              const tag = (row['Tag'] || '').trim().toUpperCase();
              if (tag && tag !== '-') {
                const mappedData = {
                  tag: tag,
                  tagNormalized: canonicalTag(tag),
                  serialNormalized: canonicalTag((row['Seriale'] || '').trim()),
                  category: (row['Categoria'] || '').trim(),
                  model: (row['Modello'] || '').trim(),
                  serial: (row['Seriale'] || '').trim(),
                  status: (row['Stato'] || '').trim() || 'Riparato',
                  dateIn: parseDate(row['Data Ingresso']),
                  dateStart: parseDate(row['Data Inizio Lavorazione']),
                  datePartsMissing: parseDate(row['Data Attesa Parti']),
                  dateResume: parseDate(row['Data Ripresa Lavorazione']),
                  dateRmaReturn: parseDate(row['Data Rientro RMA']),
                  dateOut: parseDate(row['Data Chiusura']),
                  faultDeclared: (row['Guasto Dichiarato'] || '').trim(),
                  techNotes: (row['Diagnosi / Note Tecnico'] || '').trim(),
                  assignedTo: (row['Assegnato A'] || '').trim(),
                  
                  // Empty lists/objects for complex types
                  timeline: [],
                  replacedParts: [],
                  rmaInfo: { ticket: '', dateSent: '', notes: '' },
                  
                  // Booleans
                  stagingReturn: false,
                  priorityClaim: false,
                  hasPowerSupply: false
                };

                // Remove undefined/null values safely for Firebase
                Object.keys(mappedData).forEach(k => mappedData[k] === null || mappedData[k] === undefined ? delete mappedData[k] : {});

                // Create a completely new document with auto-generated ID
                const docRef = doc(collection(db, "repairs"));
                currentInsertBatch.set(docRef, mappedData);
                insertCount++;
                validRows++;

                if (insertCount === 500) {
                  insertBatches.push(currentInsertBatch.commit());
                  currentInsertBatch = writeBatch(db);
                  insertCount = 0;
                }
              }
            });

            if (insertCount > 0) insertBatches.push(currentInsertBatch.commit());
            await Promise.all(insertBatches);

            resolve({ success: true, count: validRows });
          } catch (err) {
            console.error("Historical Import Error:", err);
            reject(err);
          }
        },
        error: (error) => {
          reject(error);
        }
      });
    });
  }
}

const service = new RepairService();
const AuthContext = createContext(null);
const NavigationContext = createContext(null);

// --- MAIN COMPONENT ---

// --- HELPER: NFC Writer ---
async function writeNFC(repair) {
  if ('NDEFReader' in window) {
    try {
      const ndef = new new window.NDEFReader();
      await ndef.write({
        records: [{ recordType: "url", data: `https://techlab.app/repair/${repair.id}` }] // In real app, this URL opens the app
      });
      alert("NFC Tag Scritto con successo!");
    } catch (error) {
      console.error(error);
      alert("Errore scrittura NFC: " + error);
    }
  } else {
    alert("Web NFC non supportato su questo browser (Usa Chrome su Android).");
  }
}

// --- COMPONENT: PRINT LABEL ---
function PrintLabel() {
  // Determine the active repair to print.
  // Logic: If 'detail' view is open, print that. 
  // If 'new' view just finished, we might need a global 'lastCreatedRepair' or context.
  // For simplicity V4.2: We rely on the fact that when you click Print in Detail View, 'detail' is active.

  // To access the current repair in the print view, we need either Context or to pass props.
  // Since PrintLabel is at root, let's use a specialized Context or just read from DOM (hacky).
  // Better: Helper Hook or just simple conditional rendering INSIDE RepairDetailView?
  // NO, PrintLabel needs to be outside the scrollable area to print correctly on full page.

  // SOLUTION: Use a global Event or Context store for "PrintTarget".
  // SIMPLER FOR PROTOTYPE: We will expect the user to print *from* the view, 
  // and we will use CSS to HIDE everything else and SHOW the content of the ticket.

  // ACTUALLY: Let's make PrintLabel accept a "ticket" prop if we place it inside views. 
  // But placing it at App Root (line 474) means it needs access to data.

  // REVISED STRATEGY: 
  // We will render the label content HIDDEN always. 
  // But populated with what?
  // Let's create a "PrintContext" or just use local state in App if possible.
  // OR simpler: `window.currentRepairToPrint`.

  const [ticket, setTicket] = useState(null);

  useEffect(() => {
    // Listen for custom event "prepare-print-label"
    const handler = (e) => setTicket(e.detail);
    window.addEventListener('prepare-print-label', handler);
    return () => window.removeEventListener('prepare-print-label', handler);
  }, []);

  // Also try to grab from URL or local storage if provided? 
  // For now, relies on buttons dispatching the event.

  if (!ticket) return null;

  return (
    <div id="print-label" className="hidden print:flex flex-col items-center justify-center fixed inset-0 bg-white z-[9999] p-4 text-black text-center">
      {/* 50x30mm Label Style Approximation */}
      <div className="border-4 border-black p-4 rounded-xl w-[300px] h-[180px] flex items-center gap-4">
        <div className="bg-white p-1">
          <QRCode value={ticket.id} size={96} />
        </div>
        <div className="text-left flex-1 overflow-hidden">
          <h1 className="text-2xl font-black leading-none mb-1">{ticket.tag}</h1>
          <p className="text-[10px] font-mono mb-2">{ticket.id}</p>
          <p className="font-bold text-sm leading-tight truncate">{ticket.model.substring(0, 20)}</p>
          <p className="text-[10px] mt-1">{formatDateTime(new Date().toISOString(), false)}</p>
        </div>
      </div>
      <div className="mt-8 text-xs text-gray-400 print:hidden">Prenota Stampa...</div>
    </div>
  );
}

function PrintVerbale() {
  const [ticket, setTicket] = useState(null);

  useEffect(() => {
    const handler = (e) => setTicket(e.detail);
    window.addEventListener('prepare-print-verbale', handler);
    return () => window.removeEventListener('prepare-print-verbale', handler);
  }, []);

  if (!ticket) return null;

  return (
    <div id="print-verbale" className="hidden print:block fixed inset-0 bg-white z-[9999] p-10 text-black overflow-hidden font-sans">
      {/* Header Verbale */}
      <div className="flex justify-between items-center border-b-2 border-gray-800 pb-6 mb-8">
        <div>
          <h1 className="text-3xl font-black uppercase tracking-widest text-gray-900">Verbale Intervento</h1>
          <p className="text-gray-500 font-bold mt-1">TechLab Tracker</p>
        </div>
        <div className="text-right">
          <p className="text-sm font-bold">Data Stampa: {new Date().toLocaleDateString('it-IT')}</p>
          <p className="text-sm">Rif. Pratica: <span className="font-bold">{ticket.id}</span></p>
          <p className="text-sm">Tag: <span className="font-bold text-indigo-600">{ticket.tag || '-'}</span></p>
        </div>
      </div>

      {/* Dettagli Apparato */}
      <div className="mb-8 border border-gray-300 rounded-lg p-6 bg-gray-50">
        <h2 className="text-lg font-bold uppercase mb-4 text-gray-800 border-b pb-2">Dettagli Apparato</h2>
        <div className="grid grid-cols-2 gap-4">
          <div><span className="text-gray-500 text-sm">Categoria:</span> <p className="font-bold">{ticket.category || '-'}</p></div>
          <div><span className="text-gray-500 text-sm">Modello:</span> <p className="font-bold">{ticket.model || '-'}</p></div>
          <div><span className="text-gray-500 text-sm">Seriale (SN):</span> <p className="font-bold">{ticket.serial || '-'}</p></div>
          <div><span className="text-gray-500 text-sm">Alimentatore:</span> <p className="font-bold">{ticket.hasPowerSupply ? 'Ritirato' : 'Non ritirato'}</p></div>
        </div>
      </div>

      {/* Difetto e Diagnosi */}
      <div className="mb-8">
        <h2 className="text-lg font-bold uppercase mb-4 text-gray-800 border-b pb-2">Segnalazione e Diagnosi</h2>
        <div className="mb-4">
          <span className="text-gray-500 text-sm block mb-1">Guasto Dichiarato:</span>
          <div className="p-4 bg-gray-50 border border-gray-200 rounded min-h-[60px]">{ticket.faultDeclared || '-'}</div>
        </div>
        <div>
          <span className="text-gray-500 text-sm block mb-1">Note Tecnico / Diagnosi:</span>
          <div className="p-4 bg-gray-50 border border-gray-200 rounded min-h-[100px] whitespace-pre-wrap">{ticket.techNotes || '-'}</div>
        </div>
      </div>

      {/* Intervento e Ricambi */}
      <div className="mb-8">
        <h2 className="text-lg font-bold uppercase mb-4 text-gray-800 border-b pb-2">Dettagli Intervento</h2>
        <div className="grid grid-cols-2 gap-4 mb-4">
          <div><span className="text-gray-500 text-sm">Stato Attuale:</span> <p className="font-bold">{ticket.status}</p></div>
          <div><span className="text-gray-500 text-sm">Assegnato A:</span> <p className="font-bold">{ticket.assignedTo || '-'}</p></div>
        </div>
        <div>
          <span className="text-gray-500 text-sm block mb-1">Ricambi Utilizzati:</span>
          <div className="p-4 bg-gray-50 border border-gray-200 rounded min-h-[60px]">
            {ticket.replacedParts && ticket.replacedParts.length > 0 ? ticket.replacedParts.join(', ') : 'Nessun ricambio inserito'}
          </div>
        </div>
      </div>

      {/* Firme */}
      <div className="mt-16 pt-16 border-t border-gray-300 grid grid-cols-2 gap-16">
        <div className="text-center">
          <p className="border-t border-black pt-2 font-bold text-sm">Firma Tecnico</p>
        </div>
        <div className="text-center">
          <p className="border-t border-black pt-2 font-bold text-sm">Firma per Ricevuta / Cliente</p>
        </div>
      </div>
    </div>
  );
}

// Note: Dispatch event before window.print()
// We need to update the onClick handlers above to:
// onClick={() => { window.dispatchEvent(new CustomEvent('prepare-print-label', { detail: repair })); setTimeout(window.print, 100); }}

export default function App() {
  const [user, setUser] = useState(null);
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [darkMode, setDarkMode] = useState(false);

  // Navigation State
  const [view, setView] = useState(() => {
    const v = new URLSearchParams(window.location.search).get('view');
    if (v === 'videowall') return 'videowall';
    if (v === 'videowall2') return 'videowall2';
    if (v === 'videowall3') return 'videowall3';
    return 'table';
  });
  const [sidebarOpen, setSidebarOpen] = useState(false); // Mobile drawer
  const [collapsed, setCollapsed] = useState(false); // Desktop sidebar collapse

  useEffect(() => {
    if (auth) {
      const unsub = onAuthStateChanged(auth, async (u) => {
        if (u) {
          let p = await service.getUserProfile(u.uid);
          setUser(u);
          setProfile(p);
        } else {
          setUser(null);
          setProfile(null);
        }
        setLoading(false);
      });
      return () => unsub();
    } else {
      setLoading(false);
    }
    if (window.matchMedia('(prefers-color-scheme: dark)').matches) setDarkMode(true);
  }, []);

  // SLA Configuration State (Persisted in localStorage)
  const [slaConfig, setSlaConfig] = useState(() => {
    const saved = localStorage.getItem('techlab_sla_config');
    return saved ? JSON.parse(saved) : {
      'Diagnosi': 48, // hours
      'In Lavorazione': 120, // hours (5 days)
      'Attesa Parti': 240 // hours (10 days)
    };
  });

  // Smart Assignment Rules (Persisted)
  const [assignRules, setAssignRules] = useState(() => {
    const saved = localStorage.getItem('techlab_assign_rules');
    return saved ? JSON.parse(saved) : {
      'Laptop': 'Marco (Tech)',
      'Desktop': 'Marco (Tech)',
      'Mobile': 'Luca (Tech)',
      'Tablet': 'Luca (Tech)'
    };
  });

  const updateSLA = (newConfig) => {
    setSlaConfig(newConfig);
    localStorage.setItem('techlab_sla_config', JSON.stringify(newConfig));
  };

  const updateAssignRules = (newRules) => {
    setAssignRules(newRules);
    localStorage.setItem('techlab_assign_rules', JSON.stringify(newRules));
  };

  // Master Data State (Categories, Models, etc.) from DB
  const [masterData, setMasterData] = useState(INITIAL_SETTINGS);

  useEffect(() => {
    service.getSettings().then(setMasterData);
  }, []);

  const updateMasterData = async (newMasterData) => {
    setMasterData(newMasterData);
    await service.updateSettings(newMasterData);
  };

  useEffect(() => {
    if (darkMode) document.documentElement.classList.add('dark');
    else document.documentElement.classList.remove('dark');
  }, [darkMode]);

  if (loading) return <div className="h-screen flex items-center justify-center">Caricamento...</div>;
  if (!user) return <AuthScreen onLogin={() => { }} />;

  return (
    <AuthContext.Provider value={{ user, profile, refreshProfile: async () => setProfile(await service.getUserProfile(user.uid)), logout: () => { service.logout(); } }}>
      <NavigationContext.Provider value={{ view, setView, sidebarOpen, setSidebarOpen, collapsed, setCollapsed }}>
        {view === 'operator' ? (
          <MobileOperatorLayout>
            <OperatorDashboard />
          </MobileOperatorLayout>
        ) : view === 'videowall' || view === 'videowall2' || view === 'videowall3' ? (
          <SuspendedVideoWall />
        ) : (
          <div className="flex h-screen bg-gray-50 text-gray-900 dark:bg-slate-900 dark:text-gray-100 font-sans transition-colors">
            <Sidebar masterData={masterData} />
            <main className="flex-1 overflow-hidden flex flex-col relative w-full">
              <Header darkMode={darkMode} setDarkMode={setDarkMode} />
              <div className="flex-1 overflow-auto p-4 md:p-6">
                <MainContent
                  slaConfig={slaConfig} updateSLA={updateSLA}
                  assignRules={assignRules} updateAssignRules={updateAssignRules}
                  masterData={masterData} updateMasterData={updateMasterData}
                />
              </div>

              {/* V4.2 Print Label Component (Hidden, Visible on Print) */}
              <PrintLabel />
            </main>
          </div>
        )}
      </NavigationContext.Provider>
    </AuthContext.Provider>
  );
}

// --- AUTH SCREEN ---
function AuthScreen() {
  const [isRegister, setIsRegister] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    try {
      isRegister ? await service.register(email, password) : await service.login(email, password);
    } catch (err) {
      setError("Errore: " + err.message);
    }
  };

  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-gray-100 dark:bg-slate-900 p-4">
      <div className="bg-white dark:bg-slate-800 p-8 rounded-2xl shadow-xl w-full max-w-sm border border-gray-100 dark:border-slate-700">
        <h2 className="text-2xl font-bold mb-6 text-center">{isRegister ? 'Registrazione' : 'Accesso'}</h2>
        {error && <div className="bg-red-50 text-red-600 p-3 rounded-lg mb-4 text-sm">{error}</div>}

        <form onSubmit={handleSubmit} className="space-y-4">
          <input type="email" placeholder="Email" className="input" value={email} onChange={e => setEmail(e.target.value)} required />
          <input type="password" placeholder="Password" className="input" value={password} onChange={e => setPassword(e.target.value)} required />
          <button className="w-full py-3 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl">{isRegister ? 'Registrati' : 'Accedi'}</button>
        </form>
        <button onClick={() => setIsRegister(!isRegister)} className="w-full mt-4 text-sm text-indigo-600 hover:underline">
          {isRegister ? 'Hai già un account? Accedi' : 'Crea un account'}
        </button>
      </div>
    </div>
  );
}

// --- APP NAVIGATION ---
function Sidebar({ masterData }) {
  const { logout, profile } = useContext(AuthContext);
  const { view, setView, sidebarOpen, setSidebarOpen, collapsed, setCollapsed } = useContext(NavigationContext);

  return (
    <>
      {/* Mobile Backdrop */}
      <div
        className={`fixed inset-0 bg-black/50 z-20 md:hidden ${sidebarOpen ? 'block' : 'hidden'}`}
        onClick={() => setSidebarOpen(false)}
      />

      <aside className={`fixed md:static inset-y-0 left-0 bg-white dark:bg-slate-800 border-r border-gray-200 dark:border-slate-700 flex flex-col z-30 transition-all duration-300 transform print:hidden
        ${sidebarOpen ? 'translate-x-0 w-64' : '-translate-x-full w-0 md:translate-x-0'}
        ${collapsed ? 'md:w-20' : 'md:w-64'}
      `}>
        <div className={`p-6 flex items-center ${collapsed ? 'justify-center' : 'justify-between'}`}>
          {!collapsed && (
            <div className="flex items-center gap-3 text-indigo-600 font-extrabold text-xl tracking-tight">
              <Wrench className="w-6 h-6" /> TECHLAB
            </div>
          )}
          {collapsed && <Wrench className="w-8 h-8 text-indigo-600" />}

          <button onClick={() => setSidebarOpen(false)} className="md:hidden p-1 rounded hover:bg-gray-100 dark:hover:bg-slate-700"><X size={20} /></button>
        </div>

        {/* Desktop Toggle (Sandwich/Chevron) */}
        <div className="hidden md:flex justify-end px-4 mb-4">
          <button onClick={() => setCollapsed(!collapsed)} className="p-1 text-gray-400 hover:text-gray-600 dark:hover:text-white transition-colors">
            {collapsed ? <ChevronRight size={20} /> : <ChevronLeft size={20} />}
          </button>
        </div>

        <nav className="flex-1 px-2 md:px-4 space-y-1 mt-0">
          {/* V5.2 User Level Bar (HIDDEN PER USER REQUEST UNTIL ANNOUNCEMENT) */}
          {/*
          {!collapsed && profile && (
            <div className="px-2 mb-4 mt-2 animate-fade-in">
              <div className="bg-gradient-to-r from-indigo-50 to-purple-50 dark:from-indigo-900/40 dark:to-purple-900/40 p-3 rounded-xl border border-indigo-100 dark:border-indigo-800/60 shadow-sm relative overflow-hidden group hover:shadow-md transition-shadow">
                <div className="flex justify-between items-end mb-1.5 relative z-10">
                  <span className="text-sm font-black text-indigo-800 dark:text-indigo-300">Level {Math.floor((profile.xp || 0) / 500) + 1}</span>
                  <span className="text-xs font-bold text-indigo-500">{profile.xp || 0} XP</span>
                </div>
                <div className="h-2 w-full bg-indigo-100/50 dark:bg-slate-700/50 rounded-full overflow-hidden relative z-10">
                  <div 
                    className="h-full bg-gradient-to-r from-indigo-400 to-purple-500 rounded-full transition-all duration-1000" 
                    style={{ width: `${((profile.xp || 0) % 500) / 500 * 100}%` }}
                  />
                </div>
                {/* Decoration * /}
                <Award className="absolute -right-3 -bottom-3 text-indigo-500/10 w-16 h-16 transform -rotate-12 group-hover:scale-110 transition-transform" />
              </div>
            </div>
          )}
          */}

          {!collapsed && <h3 className="px-4 text-xs font-bold text-gray-400 uppercase tracking-wider mb-2">Workspace</h3>}
          <NavLink icon={LayoutDashboard} label="Dashboard" viewName="table" current={view} setView={setView} collapsed={collapsed} />
          {/* V4.2 Inventory */}
          <NavLink icon={Package} label="Magazzino" viewName="inventory" current={view} setView={setView} collapsed={collapsed} />
          {/* V4.2 Mobile Mode (Optional) */}
          {(masterData?.enableMobileMode) && (
            <NavLink icon={LayoutGrid} label="Mobile Mode" viewName="operator" current={view} setView={setView} collapsed={collapsed} />
          )}
          {/* <NavLink icon={Truck} label="Logistica" viewName="logistics" current={view} setView={setView} collapsed={collapsed} /> */}

          {(profile?.role === 'manager' || profile?.role === 'head_tech') && (
            <>
              {!collapsed && <h3 className="px-4 text-xs font-bold text-gray-400 uppercase tracking-wider mb-2 mt-6">Admin</h3>}
              <div className={collapsed ? "mt-4 border-t border-gray-100 dark:border-slate-700 pt-4" : ""}>
                <NavLink icon={Users} label="Team" viewName="team" current={view} setView={setView} collapsed={collapsed} />
                <NavLink icon={Activity} label="KPI" viewName="kpi" current={view} setView={setView} collapsed={collapsed} />
                <NavLink icon={Award} label="Leaderboard" viewName="leaderboard" current={view} setView={setView} collapsed={collapsed} />
                <NavLink icon={Settings} label="Impostazioni" viewName="settings" current={view} setView={setView} collapsed={collapsed} />
              </div>
            </>
          )}
        </nav>
        <div className="p-4 border-t border-gray-200 dark:border-slate-700">
          <button onClick={logout} className={`flex items-center gap-3 text-gray-500 hover:text-red-500 transition-colors w-full px-4 py-2 rounded-lg ${collapsed ? 'justify-center' : ''}`} title="Logout">
            <LogOut size={18} /> {!collapsed && 'Logout'}
          </button>
        </div>
      </aside>
    </>
  );
}

function NavLink({ icon: Icon, label, viewName, current, setView, collapsed }) {
  const isActive = current === viewName;
  return (
    <button
      onClick={() => setView(viewName)}
      className={`w-full flex items-center gap-3 px-3 py-3 rounded-xl font-medium transition-colors
        ${isActive ? 'bg-indigo-50 dark:bg-indigo-900/20 text-indigo-600 dark:text-indigo-400' : 'text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-slate-700'}
        ${collapsed ? 'justify-center' : ''}
      `}
      title={collapsed ? label : ''}
    >
      <Icon size={20} /> {!collapsed && label}
    </button>
  );
}

function Header({ setDarkMode, darkMode }) {
  const { user, profile } = useContext(AuthContext);
  const { sidebarOpen, setSidebarOpen } = useContext(NavigationContext);

  return (
    <header className="h-16 border-b border-gray-200 dark:border-slate-700 bg-white/80 dark:bg-slate-800/80 backdrop-blur-sm flex items-center justify-between px-6 sticky top-0 z-10 w-full print:hidden">
      <div className="flex items-center gap-4">
        <button
          onClick={() => setSidebarOpen(!sidebarOpen)}
          className="p-2 -ml-2 rounded-lg hover:bg-gray-100 dark:hover:bg-slate-700 text-gray-600 dark:text-gray-300 md:hidden"
        >
          <MoreVertical className="rotate-90" />
        </button>
        <h1 className="font-bold text-lg text-gray-800 dark:text-white hidden sm:block">Workspace</h1>
      </div>

      <div className="flex items-center gap-4">
        <button onClick={() => setDarkMode(!darkMode)} className="p-2 rounded-full hover:bg-gray-100 dark:hover:bg-slate-700 text-gray-500">
          {darkMode ? <Sun size={20} /> : <Moon size={20} />}
        </button>
        <div className="text-right hidden sm:block">
          <p className="text-sm font-bold text-gray-700 dark:text-gray-200">{profile?.username || user?.email}</p>
          <p className="text-xs text-gray-400 capitalize">{profile?.role || 'Guest'}</p>
        </div>
      </div>
    </header>
  );
}

// --- CONTENT ROUTER ---
const MainContent = ({ slaConfig, updateSLA, assignRules, updateAssignRules, masterData, updateMasterData }) => {
  const { view, setView } = useContext(NavigationContext);
  const [selectedRepair, setSelectedRepair] = useState(null);

  if (view === 'table') return <OperatorTable onAdd={() => setView('new')} onSelect={(r) => { setSelectedRepair(r); setView('detail'); }} slaConfig={slaConfig} masterData={masterData} />;

  // Pass masterData (settings) to views
  if (view === 'new') return <NewRepairForm settings={masterData} onCancel={() => setView('table')} onSuccess={() => setView('table')} assignRules={assignRules} masterData={masterData} />;

  if (view === 'detail') return <RepairDetailView repair={selectedRepair} settings={masterData} onClose={() => { setSelectedRepair(null); setView('table'); }} load={() => { }} masterData={masterData} onUpdateMasterData={updateMasterData} />;

  if (view === 'team') return <TeamManagementView />;
  if (view === 'logistics') return <div className="p-10 text-center text-gray-400">Modulo Logistica in arrivo</div>;
  if (view === 'kpi') return <KPIView masterData={masterData} />;
  if (view === 'leaderboard') return <LeaderboardView />;
  if (view === 'settings') return (
    <SettingsView
      slaConfig={slaConfig} onUpdate={updateSLA}
      assignRules={assignRules} onUpdateRules={updateAssignRules}
      masterData={masterData} onUpdateMasterData={updateMasterData}
    />
  );

  if (view === 'inventory') return <InventoryView masterData={masterData} onUpdateMasterData={updateMasterData} />;

  return null;
};

// --- FEATURES: LEADERBOARD (V5.2) ---
function LeaderboardView() {
  const [users, setUsers] = useState([]);
  
  useEffect(() => {
    service.getAllUsers().then(u => {
      // Sort by XP descending, exclude managers unless they have XP? (Keep all for now)
      const validUsers = u.filter(user => user.role !== 'manager' || user.xp > 0);
      const sorted = validUsers.sort((a,b) => (b.xp || 0) - (a.xp || 0));
      setUsers(sorted);
    });
  }, []);

  return (
    <div className="bg-white dark:bg-slate-800 rounded-xl shadow-lg border border-gray-100 dark:border-slate-700 p-8 max-w-4xl mx-auto animate-fade-in">
      <div className="text-center mb-10">
        <h2 className="text-3xl font-black flex items-center justify-center gap-3 text-indigo-700 dark:text-indigo-400 uppercase tracking-tight">
          <Award size={36} className="text-yellow-500" /> Leaderboard Tecnici
        </h2>
        <p className="text-gray-500 mt-2 font-medium">Classifica globale dei punti (XP) accumulati con le riparazioni</p>
      </div>

      <div className="flex flex-col gap-4 relative">
        {users.length === 0 && <div className="text-center text-gray-400 py-10">Nessun dato XP disponibile.</div>}
        
        {users.map((u, i) => {
          const xp = u.xp || 0;
          const level = Math.floor(xp / 500) + 1;
          const isTop3 = i < 3;
          
          return (
            <div key={u.uid} className={`flex items-center gap-5 p-4 rounded-2xl border transition-transform hover:-translate-y-1 hover:shadow-lg ${isTop3 ? 'bg-gradient-to-r from-yellow-50 to-orange-50 border-yellow-200 dark:from-yellow-900/20 dark:to-orange-900/10 dark:border-yellow-700/50 shadow-sm relative z-10' : 'bg-gray-50 border-gray-100 dark:bg-slate-700/30 dark:border-slate-700/50'}`}>
              <div className={`w-14 h-14 rounded-full flex items-center justify-center font-black text-xl flex-shrink-0 shadow-inner ${i === 0 ? 'bg-gradient-to-tr from-yellow-400 to-yellow-300 text-yellow-900 border-2 border-yellow-200' : i === 1 ? 'bg-gradient-to-tr from-gray-300 to-gray-200 text-gray-700 border-2 border-gray-100' : i === 2 ? 'bg-gradient-to-tr from-orange-400 to-orange-300 text-orange-900 border-2 border-orange-200' : 'bg-white dark:bg-slate-800 text-gray-400 border-2 border-dashed border-gray-200 dark:border-slate-600'}`}>
                #{i+1}
              </div>
              <div className="flex-1 min-w-0">
                <div className="font-black text-xl text-gray-800 dark:text-white truncate">{u.username || u.name || u.email}</div>
                <div className={`text-xs uppercase tracking-wider font-bold mt-1 ${isTop3 ? 'text-orange-600 dark:text-orange-400' : 'text-gray-500'}`}>Livello {level}</div>
              </div>
              <div className="text-right px-4">
                <div className={`text-4xl font-black ${isTop3 ? 'text-transparent bg-clip-text bg-gradient-to-r from-orange-500 to-yellow-500' : 'text-indigo-600 dark:text-indigo-400'}`}>
                  {xp}
                </div>
                <div className="text-xs text-gray-400 font-bold uppercase tracking-widest mt-1">XP Totali</div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// --- FEATURES: TEAM ---
function TeamManagementView() {
  const [users, setUsers] = useState([]);
  const { user: currentUser, profile: currentProfile, refreshProfile } = useContext(AuthContext);

  useEffect(() => {
    service.getAllUsers().then(setUsers);
  }, []);

  const handleRoleChange = async (uid, newRole) => {
    await service.updateUserRole(uid, newRole);
    setUsers(users.map(u => u.uid === uid ? { ...u, role: newRole } : u));
    if (uid === currentUser.uid) refreshProfile();
  };

  const handleUsernameChange = async (uid, newUsername) => {
    await service.updateUserProfile(uid, { username: newUsername });
    setUsers(users.map(u => u.uid === uid ? { ...u, username: newUsername } : u));
    if (uid === currentUser.uid) refreshProfile();
  };

  const canEdit = currentProfile?.role === 'manager' || currentProfile?.role === 'head_tech';

  return (
    <div className="bg-white dark:bg-slate-800 rounded-xl shadow p-6">
      <h2 className="text-xl font-bold mb-6 flex items-center gap-2"><Users /> Gestione Team</h2>
      <div className="overflow-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b dark:border-slate-700 text-gray-400">
              <th className="p-3">Utente (Username / Email)</th>
              <th className="p-3">Ruolo Attuale</th>
              <th className="p-3">Azioni</th>
            </tr>
          </thead>
          <tbody>
            {users.map(u => (
              <tr key={u.uid} className="border-b dark:border-slate-700 last:border-0 hover:bg-gray-50 dark:hover:bg-slate-700/50">
                <td className="p-3">
                  <div className="font-bold text-gray-800 dark:text-gray-200">
                    {canEdit ? (
                      <input
                        type="text"
                        className="bg-transparent border-b border-dashed border-gray-400 focus:border-indigo-500 outline-none w-full"
                        defaultValue={u.username || ''}
                        placeholder={u.email} // Fallback logic visual
                        onBlur={(e) => {
                          const val = e.target.value.trim();
                          if (val !== (u.username || '')) handleUsernameChange(u.uid, val);
                        }}
                      />
                    ) : (
                      u.username || u.email
                    )}
                  </div>
                  <div className="text-xs text-gray-500">{u.email}</div>
                </td>
                <td className="p-3">
                  <UserBadge role={u.role} />
                </td>
                <td className="p-3">
                  <select
                    value={u.role}
                    onChange={(e) => handleRoleChange(u.uid, e.target.value)}
                    disabled={!canEdit || u.uid === currentUser.uid}
                    className="input py-1 text-xs text-gray-900 dark:text-gray-100 bg-white dark:bg-slate-900"
                  >
                    <option value="operator">Tecnico (Operatore)</option>
                    <option value="head_tech">Resp. Operativo</option>
                    <option value="logistics">Resp. Logistico</option>
                    <option value="manager">Manager</option>
                  </select>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// --- FEATURES: SETTINGS ---
function SettingsView({ slaConfig, onUpdate, assignRules, onUpdateRules, masterData, onUpdateMasterData }) {
  const { profile } = useContext(AuthContext);
  const [localConfig, setLocalConfig] = useState(slaConfig);
  const [localRules, setLocalRules] = useState(assignRules);
  const [localMaster, setLocalMaster] = useState(masterData || INITIAL_SETTINGS);
  const [saved, setSaved] = useState(false);
  const [resetConfirm, setResetConfirm] = useState(false);
  const [repairArchive, setRepairArchive] = useState(null); // in-memory only; never localStorage
  const [archiveBusy, setArchiveBusy] = useState(false);
  const [archiveProgress, setArchiveProgress] = useState('');
  const [archiveError, setArchiveError] = useState('');
  const archiveCancelled = useRef(false);


  // Helper for list management
  const updateList = (key, newList) => {
    setLocalMaster(prev => ({ ...prev, [key]: newList }));
  };

  // Helper for master data updates (e.g., checkboxes)
  const handleMasterDataUpdate = (key, value) => {
    setLocalMaster(prev => ({ ...prev, [key]: value }));
  };

  // V4.1: Dynamic Status List from Global Constant
  const statuses = ALL_STATUSES;
  const categories = localMaster.categories || INITIAL_SETTINGS.categories;


  const handleSave = () => {
    onUpdate(localConfig);
    onUpdateRules(localRules);
    onUpdateMasterData(localMaster);
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  };

  const handleExportRepairArchive = async () => {
    if (profile?.role !== 'manager' || archiveBusy) return;
    if (!window.confirm('Esportazione completa: verranno letti una sola volta fino a 6.000 documenti Firestore, in pagine da 200. Questa operazione consuma quota. Procedere?')) return;
    setArchiveBusy(true);
    setArchiveError('');
    setArchiveProgress('Verifica limite e conteggio...');
    archiveCancelled.current = false;
    try {
      const archive = await service.exportRepairArchive({
        onProgress: (done, total) => setArchiveProgress(`${done} / ${total} lavorazioni lette`),
        shouldCancel: () => archiveCancelled.current
      });
      if (archiveCancelled.current) throw new Error('Esportazione annullata.');
      const payload = JSON.stringify(archive, null, 2);
      const blob = new Blob([payload], {type: 'application/json;charset=utf-8'});
      if (blob.size > 30 * 1024 * 1024) throw new Error('File superiore a 30 MB. Richiesto export server dedicato.');
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `techlab_archivio_completo_${archive.generatedAt.slice(0,10)}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      setRepairArchive(archive);
      setArchiveProgress(`Archivio completo: ${archive.recordCount} record, pronto anche per Snapshot.`);
    } catch (err) {
      setArchiveError(err?.message || 'Errore esportazione');
      setArchiveProgress('');
    } finally {
      setArchiveBusy(false);
    }
  };

  const handleCompleteCsvDownload = kind => {
    if (profile?.role !== 'manager' || archiveBusy || !repairArchive) return;
    try {
      const date = repairArchive.generatedAt.slice(0, 10);
      if (kind === 'repairs') {
        downloadCsvText(createCompleteRepairsCsv(repairArchive), 'techlab_lavorazioni_complete_' + date + '.csv');
        setArchiveProgress('CSV lavorazioni completo: ' + repairArchive.recordCount + ' righe, nessuna lettura Firestore.');
      } else if (kind === 'timeline') {
        const count = countTimelineEvents(repairArchive);
        downloadCsvText(createCompleteTimelineCsv(repairArchive), 'techlab_cronologia_completa_' + date + '.csv');
        setArchiveProgress('CSV cronologia completa: ' + count + ' eventi, nessuna lettura Firestore.');
      }
      setArchiveError('');
    } catch (error) {
      setArchiveError(error?.message || 'Impossibile produrre il CSV completo.');
    }
  };

  const handleLoadRepairArchive = async event => {
    const file = event.target.files?.[0];
    if (!file) return;
    setArchiveError('');
    setRepairArchive(null);
    try {
      if (file.size > 30 * 1024 * 1024) throw new Error('File maggiore di 30 MB.');
      const parsed = normalizeRepairArchive(await file.text());
      setRepairArchive(parsed);
      setArchiveProgress(`Archivio importato: ${parsed.recordCount} lavorazioni, acquisito il ${new Date(parsed.generatedAt).toLocaleString('it-IT')}.`);
    } catch (err) {
      setArchiveError(err?.message || 'Errore importazione archivio');
    } finally { event.target.value = ''; }
  };

  const handleSaveSnapshot = async () => {
    if (profile?.role !== 'manager') return;
    if (!repairArchive) {
      alert('Per uno snapshot corretto serve un archivio JSON completo esportato e caricato. Nessuna scansione automatica è consentita.');
      return;
    }
    if (archiveAgeMinutes(repairArchive) > 10 ||
        new Date(repairArchive.generatedAt).toDateString() !== new Date().toDateString()) {
      alert('Archivio non recente (massimo 10 minuti e acquisizione nel giorno corrente). Riesportare prima di salvare uno snapshot.');
      return;
    }
    if (!window.confirm('Salvare lo snapshot calcolato sull\'archivio completo appena esportato? L\'operazione sovrascrive lo snapshot di oggi.')) return;
    try {
      const settings = await service.getSettings();
      const metrics = calculateDailyMetrics(repairArchive.repairs, settings.categoryTargets || {});
      const now = new Date();
      const dateStr = [
        now.getFullYear(), String(now.getMonth()+1).padStart(2,'0'), String(now.getDate()).padStart(2,'0')
      ].join('-');
      const snapshot = {
        date: dateStr,
        timestamp: Date.now(),
        source: {kind:'complete-archive', recordCount:repairArchive.recordCount, generatedAt:repairArchive.generatedAt},
        metrics: {
          ingresso: metrics.ingresso, ingressoOggi: metrics.ingressoOggi,
          inLavorazione: metrics.inLavorazione, attesaParti: metrics.attesaParti,
          attesaPartiOggi: metrics.attesaPartiOggi, stagingTotal: metrics.stagingTotal,
          stagingOggi: metrics.stagingOggi, lavorate: metrics.lavorate,
          completateGlobale: metrics.completateGlobale, backlogGlobale: metrics.backlogGlobale
        },
        categoryPerformances: metrics.categoryPerformances
      };
      await service.saveDailySnapshot(snapshot);
      alert('Snapshot salvato dall\'archivio completo. Dati aggiornati fino al momento dell\'esportazione.');
    } catch (err) {
      console.error(err);
      alert('Errore salvataggio snapshot: ' + (err?.message || 'sconosciuto'));
    }
  };

  const handleExportSnapshotsCSV = async () => {
    try {
      const snapshots = await service.getDailySnapshots();
      if (!snapshots || snapshots.length === 0) {
        alert("Nessun dato storico trovato.");
        return;
      }
      
      const headers = ["Data", "Ingresso", "In Lavorazione", "Attesa Parti", "Staging", "Lavorate", "Completate Globale", "Backlog Globale"];
      const rows = snapshots.map(s => [
        s.date,
        s.metrics.ingresso,
        s.metrics.inLavorazione,
        s.metrics.attesaParti,
        s.metrics.stagingTotal,
        s.metrics.lavorate,
        s.metrics.completateGlobale,
        s.metrics.backlogGlobale
      ]);
      
      const csvContent = [
        headers.join(";"),
        ...rows.map(row => row.join(";"))
      ].join("\n");
      
      const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', `snapshots_${new Date().toISOString().split('T')[0]}.csv`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } catch (err) {
      console.error(err);
      alert("Errore nell'estrazione dei dati CSV.");
    }
  };

  return (
    <div className="max-w-4xl mx-auto bg-white dark:bg-slate-800 rounded-xl shadow p-8">
      <h2 className="text-2xl font-bold mb-6 flex items-center gap-3">
        <Settings className="text-gray-400" /> Impostazioni & Configurazioni
      </h2>

      <div className="space-y-8">

        {/* SECTION 0: TARGET LABORATORIO (Manager Only) */}
        {profile?.role === 'manager' && (
          <div className="space-y-4 mb-8">
            <h3 className="text-lg font-bold flex items-center gap-2"><Activity className="text-indigo-400" /> Target Riparazioni per Categoria</h3>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {localMaster.categories?.map(cat => (
                <div key={cat} className="bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 p-4 rounded-xl flex items-center justify-between gap-4">
                  <div className="flex-1">
                    <p className="font-bold text-gray-800 dark:text-gray-200 truncate">{cat}</p>
                    <p className="text-[10px] text-gray-500">Target Giornaliero (0 = Escluso)</p>
                  </div>
                  <input
                    type="number"
                    className="input w-24 text-center text-lg font-bold py-2 shrink-0"
                    value={localMaster.categoryTargets?.[cat] || 0}
                    onChange={(e) => {
                      const val = parseInt(e.target.value) || 0;
                      handleMasterDataUpdate('categoryTargets', {
                        ...(localMaster.categoryTargets || {}),
                        [cat]: val
                      });
                    }}
                  />
                </div>
              ))}
            </div>
          </div>
        )}

        {/* SECTION 0.4: ARCHIVIO COMPLETO MANUALE, SENZA LETTURE AUTOMATICHE */}
        {profile?.role === 'manager' && (
          <div className="space-y-3 mb-8 border-t pt-8 dark:border-slate-700">
            <h3 className="text-lg font-bold flex items-center gap-2"><Download size={19} /> Archivio completo · esportazione controllata</h3>
            <p className="text-sm text-gray-600 dark:text-slate-300">
              Solo su comando esplicito: conteggio preventivo, pagine da 200 record, massimo 6.000 lavorazioni,
              verifica finale. L'operazione consuma letture Firestore; non viene eseguita all'apertura della pagina.
              Scarica il JSON completo per Analytics e Snapshot. Dal file già acquisito puoi ottenere i CSV delle lavorazioni e della cronologia senza nuove letture Firestore. Le foto rimangono nel JSON, non nei CSV. Evita di condividere dati riservati.
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <button type="button" disabled={archiveBusy} onClick={handleExportRepairArchive}
                className="btn bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white">
                <Download size={18} /> Esporta JSON completo
              </button>
              {archiveBusy && <button type="button" onClick={() => { archiveCancelled.current = true; }}
                className="btn bg-amber-100 text-amber-800">Interrompi dopo questa pagina</button>}
              <label className="btn bg-slate-100 dark:bg-slate-700 cursor-pointer">
                <Upload size={18} /> Carica JSON completo (RAW o applicativo)
                <input type="file" accept=".json,application/json" className="hidden" onChange={handleLoadRepairArchive} />
              </label>
              <button type="button" disabled={archiveBusy || !repairArchive}
                onClick={() => handleCompleteCsvDownload('repairs')}
                className="btn bg-slate-100 dark:bg-slate-700 disabled:opacity-50">
                <Download size={18} /> CSV lavorazioni completo
              </button>
              <button type="button" disabled={archiveBusy || !repairArchive}
                onClick={() => handleCompleteCsvDownload('timeline')}
                className="btn bg-slate-100 dark:bg-slate-700 disabled:opacity-50">
                <Download size={18} /> CSV cronologia completa
              </button>
            </div>
            {archiveProgress && <p className="text-xs text-slate-500" aria-live="polite">{archiveProgress}</p>}
            {archiveError && <p className="text-sm text-red-600" role="alert">{archiveError}</p>}
          </div>
        )}

        {/* SECTION 0.5: SNAPSHOT QUOTIDIANO */}
        {profile?.role === 'manager' && (
          <div className="space-y-4 mb-8 border-t pt-8 dark:border-slate-700">
            <h3 className="text-lg font-bold flex items-center gap-2"><Database className="text-emerald-400" /> Storico e Snapshot</h3>
            <div className="bg-emerald-50 dark:bg-emerald-900/20 p-4 rounded-lg border border-emerald-100 dark:border-emerald-800 flex justify-between items-center gap-4">
              <p className="text-sm text-emerald-800 dark:text-emerald-300 flex-1">
                Salva i KPI dell'archivio completo acquisito oggi (massimo 10 minuti fa). Non vengono letti automaticamente tutti i documenti. Un solo snapshot viene conservato al giorno.
              </p>
              <div className="flex gap-2">
                <button onClick={handleExportSnapshotsCSV} className="btn bg-white border-emerald-200 text-emerald-700 hover:bg-emerald-50 shadow-sm flex gap-2">
                  <Download size={18} /> CSV Storico
                </button>
                <button onClick={handleSaveSnapshot} className="btn bg-emerald-600 hover:bg-emerald-700 text-white shadow-lg flex gap-2">
                  <CheckCircle size={18} /> Salva Snapshot Odierno
                </button>
              </div>
            </div>
          </div>
        )}

        {/* SECTION 1: SLA (Manager Only) */}
        {profile?.role === 'manager' && (
          <div className="space-y-4">
            <h3 className="text-lg font-bold flex items-center gap-2"><Clock className="text-gray-400" /> Soglie SLA (Ore)</h3>
            <div className="bg-indigo-50 dark:bg-indigo-900/20 p-4 rounded-lg border border-indigo-100 dark:border-indigo-800 mb-4">
              <p className="text-sm text-indigo-800 dark:text-indigo-300">
                Imposta il tempo massimo per ogni stato. Oltre questa soglia, la riparazione verrà segnalata in ritardo.
              </p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              {statuses.map(status => (
                <div key={status} className="form-group">
                  <label className="label">{status}</label>
                  <div className="relative">
                    <input
                      type="number"
                      className="input pr-12"
                      value={localConfig[status] || ''}
                      onChange={(e) => setLocalConfig({ ...localConfig, [status]: parseInt(e.target.value) || 0 })}
                      placeholder="0"
                    />
                    <span className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 text-xs font-bold">H</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* SECTION 2: AUTO ASSIGN - REMOVED IN V4.1 */}

        {/* Labels & NFC Settings (V4.2 - Manager Only) */}
        {profile?.role === 'manager' && (
          <div className="mb-8 border-t pt-8 dark:border-slate-700">
            <h3 className="text-lg font-bold text-gray-700 dark:text-gray-300 mb-4 flex items-center gap-2"><Printer size={20} /> Etichette & NFC</h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {/* Labels */}
              <div className="bg-slate-50 dark:bg-slate-800/50 p-4 rounded-xl border border-gray-200 dark:border-slate-700">
                <h4 className="font-bold flex items-center gap-2 mb-3"><Printer size={16} /> Stampa Etichette</h4>
                <div className="space-y-3">
                  <label className="flex items-center gap-3 cursor-pointer">
                    <input type="checkbox" className="toggle toggle-primary"
                      checked={localMaster.enableLabels || false}
                      onChange={(e) => handleMasterDataUpdate('enableLabels', e.target.checked)} />
                    <span>Abilita Generazione Etichette</span>
                  </label>
                  <label className={`flex items-center gap-3 cursor-pointer ${!localMaster.enableLabels && 'opacity-50 pointer-events-none'}`}>
                    <input type="checkbox" className="toggle toggle-warning"
                      checked={localMaster.forceLabelPrint || false}
                      onChange={(e) => handleMasterDataUpdate('forceLabelPrint', e.target.checked)} />
                    <span>Stampa Obbligatoria (Blocca chiusura)</span>
                  </label>
                </div>
              </div>
              {/* Mobile Mode Settings (V4.2) */}
              <div className="bg-slate-50 dark:bg-slate-800/50 p-4 rounded-xl border border-gray-200 dark:border-slate-700 md:col-span-2">
                <h4 className="font-bold flex items-center gap-2 mb-3"><LayoutGrid size={16} /> Mobile Operator Mode (Beta)</h4>
                <div className="space-y-3">
                  <label className="flex items-center gap-3 cursor-pointer">
                    <input type="checkbox" className="toggle toggle-primary"
                      checked={localMaster.enableMobileMode || false}
                      onChange={(e) => handleMasterDataUpdate('enableMobileMode', e.target.checked)} />
                    <span>Abilita Interfaccia Mobile (/operator)</span>
                  </label>
                  <p className="text-xs text-gray-500">
                    Abilita la vista semplificata per operatori e l'uso dello scanner da mobile. Utile per tablet e smartphone.
                  </p>
                </div>
              </div>

              {/* NFC */}
              <div className="bg-slate-50 dark:bg-slate-800/50 p-4 rounded-xl border border-gray-200 dark:border-slate-700">
                <h4 className="font-bold flex items-center gap-2 mb-3"><Nfc size={16} /> Tag NFC</h4>
                <div className="space-y-3">
                  <label className="flex items-center gap-3 cursor-pointer">
                    <input type="checkbox" className="toggle toggle-primary"
                      checked={localMaster.enableNFC || false}
                      onChange={(e) => handleMasterDataUpdate('enableNFC', e.target.checked)} />
                    <span>Abilita Scrittura NFC</span>
                  </label>
                  <label className={`flex items-center gap-3 cursor-pointer ${!localMaster.enableNFC && 'opacity-50 pointer-events-none'}`}>
                    <input type="checkbox" className="toggle toggle-warning"
                      checked={localMaster.forceNFC || false}
                      onChange={(e) => handleMasterDataUpdate('forceNFC', e.target.checked)} />
                    <span>Scrittura Obbligatoria</span>
                  </label>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* SECTION 3: MASTER DATA (Gestione Anagrafiche) */}
        <div className="pt-8 border-t dark:border-slate-700">
          <h3 className="text-lg font-bold mb-4 flex items-center gap-2"><Package className="text-gray-400" /> Gestione Anagrafiche</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-8">

            {/* GENERIC LISTS: CATEGORIES, SUPPLIERS, CUSTOMERS, OS */}
            {['categories', 'suppliers_inbound', 'suppliers_outbound', 'customers', 'os_list'].map(key => (
              <div key={key} className="space-y-2">
                <label className="label capitalize flex justify-between items-center">
                  {key === 'categories' ? 'Categorie' : key === 'suppliers_inbound' ? 'Fornitori Asset (Ingresso)' : key === 'suppliers_outbound' ? 'Laboratori RMA (Esterni)' : key === 'customers' ? 'Clienti' : 'Sistemi Operativi (OS)'}
                  <span className="text-xs text-gray-400 font-normal">{localMaster[key]?.length || 0} elementi</span>
                </label>
                {profile?.role === 'manager' ? (
                  <div className="relative group">
                    <textarea
                      className="input font-mono text-xs h-40 resize-y"
                      value={(localMaster[key] || []).join('\n')}
                      onChange={(e) => updateList(key, e.target.value.split('\n'))}
                      placeholder={`Lista ${key} (uno per riga)`}
                    />
                    <div className="absolute top-2 right-2 opacity-0 group-hover:opacity-100 transition-opacity bg-black/50 text-white text-xs px-2 py-1 rounded pointer-events-none">Bulk Edit</div>
                  </div>
                ) : (
                  <div className="flex gap-2">
                    <input
                      type="text" className="input" placeholder="Aggiungi..."
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && e.target.value.trim()) {
                          updateList(key, [...(localMaster[key] || []), e.target.value.trim()]);
                          e.target.value = '';
                        }
                      }}
                    />
                    <Plus size={20} className="text-gray-400 self-center" />
                  </div>
                )}
              </div>
            ))}

            {/* SPECIAL LIST: MODELS (DEPENDENT ON CATEGORY) */}
            <ModelSettings
              categories={categories}
              models={localMaster.models}
              role={profile?.role}
              onUpdate={(newModels) => setLocalMaster(prev => ({ ...prev, models: newModels }))}
            />

          </div>

          <hr className="my-8 border-gray-200 dark:border-slate-700" />

          {/* Part Category Settings */}
          <h3 className="text-lg font-bold text-gray-700 dark:text-gray-300 mb-4 flex items-center gap-2"><Package /> Categorie Ricambi</h3>
          <PartCategorySettings
            categories={localMaster.partCategories || []}
            onUpdate={(newCats) => {
              setLocalMaster({ ...localMaster, partCategories: newCats });
              setSaved(false);
            }}
          />

          <hr className="my-8 border-gray-200 dark:border-slate-700" />
        </div>

        {/* SECTION 4: MAGLASER IMPORT (V4.8) */}
        {['manager', 'head_tech'].includes(profile?.role) && (
          <div className="pt-8 border-t dark:border-slate-700">
            <h3 className="text-lg font-bold mb-4 flex items-center gap-2"><Database className="text-indigo-400" /> Integrazione Maglaser</h3>
            <div className="bg-indigo-50 dark:bg-indigo-900/10 p-6 rounded-xl border border-indigo-100 dark:border-indigo-900/30">
              <div className="flex justify-between items-center mb-4">
                <div>
                  <h4 className="font-bold text-indigo-900 dark:text-indigo-300">Sincronizzazione Dati Asset</h4>
                  <p className="text-sm text-indigo-700/80 dark:text-indigo-400/80 mt-1">
                    Carica l'export CSV di Maglaser per aggiornare l'elenco degli apparati e i relativi progetti.
                    <br /><strong>Attenzione:</strong> Ogni caricamento sovrascrive completamente l'archivio precedente.
                  </p>
                </div>
                <label className="cursor-pointer px-6 py-3 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-lg transition-colors shadow-sm flex items-center gap-2">
                  <Upload size={18} /> Carica CSV
                  <input type="file" accept=".csv" className="hidden" onChange={async (e) => {
                    const file = e.target.files[0];
                    if (!file) return;
                    if (!confirm("Attenzione: questo sovrascriverà tutti i dati Maglaser precedenti. Procedere?")) return;

                    try {
                      alert("Importazione avviata, attendi la conferma...");
                      const result = await service.importMaglaserData(file);
                      alert(`Importazione completata con successo! ${result.count} record importati.`);
                    } catch (err) {
                      alert(`Errore durante l'importazione: ${err.message}`);
                    }
                    e.target.value = null; // reset input
                  }} />
                </label>
              </div>
            </div>
          </div>
        )}

        {/* SECTION 5: HISTORICAL IMPORT (V5.0) */}
        {profile?.role === 'manager' && (
          <div className="pt-8 border-t dark:border-slate-700">
            <h3 className="text-lg font-bold mb-4 flex items-center gap-2"><Upload className="text-emerald-400" /> Storico Lavorazioni</h3>
            <div className="bg-emerald-50 dark:bg-emerald-900/10 p-6 rounded-xl border border-emerald-100 dark:border-emerald-900/30">
              <div className="flex justify-between items-center mb-4">
                <div>
                  <h4 className="font-bold text-emerald-900 dark:text-emerald-300">Importa Storico da Excel/CSV</h4>
                  <p className="text-sm text-emerald-700/80 dark:text-emerald-400/80 mt-1">
                    Carica il file estrattivo KPI formattato per aggiungere le referenze storiche passate.<br/>
                    <strong>Attenzione:</strong> Questa operazione <span className="underline">aggiunge</span> i ticket, generando nuovi ID. Cerca di non duplicare le ricariche.
                  </p>
                </div>
                <label className="cursor-pointer px-6 py-3 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-lg transition-colors shadow-sm flex items-center gap-2">
                  <Upload size={18} /> Importa Storico
                  <input type="file" accept=".csv" className="hidden" onChange={async (e) => {
                    const file = e.target.files[0];
                    if (!file) return;
                    if (!confirm(`Procedere con l'importazione dei record da "${file.name}"? Questo aggiungerà nuovi dati al database.`)) return;

                    try {
                      alert("Importazione avviata, l'operazione richiede alcuni secondi...");
                      const result = await service.importHistoricalRepairs(file);
                      alert(`Storico caricato con successo! ${result.count} nuovi record riparazioni inseriti.`);
                    } catch (err) {
                      alert(`Errore durante l'importazione: ${err.message}`);
                    }
                    e.target.value = null; // reset input
                  }} />
                </label>
              </div>
            </div>
          </div>
        )}

        {/* SECTION 6: DANGER ZONE (Manager Only) */}
        {profile?.role === 'manager' && (
          <div className="pt-8 border-t border-red-100 dark:border-red-900/30">
            <h3 className="text-lg font-bold text-red-600 mb-4 flex items-center gap-2"><AlertTriangle /> Zona Pericolo</h3>
            <div className="bg-red-50 dark:bg-red-900/10 p-6 rounded-xl border border-red-100 dark:border-red-900/30 flex items-center justify-between">
              <div>
                <h4 className="font-bold text-red-800 dark:text-red-400 text-lg">Reset Totale Database</h4>
                <p className="text-sm text-red-600 dark:text-red-300 mt-1">
                  Questa azione cancellerà <strong>TUTTE</strong> le riparazioni salvate.<br />
                  Gli utenti e le impostazioni non verranno eliminati. Azione IRREVERSIBILE.
                  {service.useFirebase && <span className="block mt-2 font-bold">Reset sospeso su Firebase: la vecchia procedura è massiva e non sicura.</span>}
                </p>
              </div>
              {!resetConfirm ? (
                <button onClick={() => setResetConfirm(true)} disabled={service.useFirebase} title={service.useFirebase ? 'Reset massivo sospeso per sicurezza Firestore' : 'Reset archivio locale'} className="px-6 py-3 bg-white border border-red-200 hover:bg-red-50 disabled:opacity-50 disabled:cursor-not-allowed text-red-700 font-bold rounded-lg transition-colors flex items-center gap-2 shadow-sm">
                  <Trash2 size={18} /> Ripulisci DB
                </button>
              ) : (
                <div className="flex flex-col gap-2 items-end">
                  <span className="text-xs font-bold text-red-600 uppercase tracking-wider">Sei sicuro?</span>
                  <div className="flex gap-2">
                    <button onClick={() => setResetConfirm(false)} className="px-3 py-2 bg-white border border-gray-300 rounded-lg hover:bg-gray-50 text-sm">Annulla</button>
                    <button onClick={async () => { await service.resetRepairDatabase(); alert("Database Ripulito con successo!"); setResetConfirm(false); }} className="px-4 py-2 bg-red-600 hover:bg-red-700 text-white font-bold rounded-lg transition-colors animate-pulse shadow-lg">
                      CONFERMA CANCELLAZIONE
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        <div className="pt-8 border-t dark:border-slate-700 flex items-center justify-end gap-4 sticky bottom-0 bg-white dark:bg-slate-800 pb-4 z-10">
          {saved && <span className="text-green-600 font-bold flex items-center gap-2 animate-pulse"><CheckCircle size={18} /> Salvataggio completato!</span>}
          <button onClick={handleSave} className="px-8 py-3 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl shadow-lg hover:shadow-indigo-500/30 transition-all transform hover:-translate-y-0.5 flex items-center gap-2">
            <Save size={20} /> Salva Configurazioni
          </button>
        </div>
      </div>
    </div>
  );
}

// --- HELPER COMPONENT FOR MODEL SETTINGS ---
function ModelSettings({ categories, models, role, onUpdate }) {
  const [selectedCat, setSelectedCat] = useState(categories?.[0] || '');

  // Effect to ensure selection if categories load later or were empty
  useEffect(() => {
    if (!selectedCat && categories?.length > 0) {
      setSelectedCat(categories[0]);
    }
  }, [categories, selectedCat]);

  // Normalize models to object if it's currently an array (Legacy Migration View)
  const modelsObj = Array.isArray(models) ? { 'Legacy (Non Classificati)': models } : (models || {});

  const updateModelList = (newList) => {
    onUpdate({ ...modelsObj, [selectedCat]: newList });
  };

  const currentList = modelsObj[selectedCat] || [];

  return (
    <div className="space-y-4 border border-indigo-100 dark:border-indigo-900/50 p-4 rounded-xl bg-slate-50 dark:bg-slate-800/50">
      <div className="flex flex-col gap-2">
        <label className="text-sm font-bold text-indigo-600 dark:text-indigo-400 uppercase tracking-wider flex items-center gap-2">
          <LayoutGrid size={16} /> Modelli per Categoria
        </label>
        <select
          value={selectedCat}
          onChange={e => setSelectedCat(e.target.value)}
          className="w-full p-2 border-2 border-indigo-200 dark:border-indigo-700 bg-white dark:bg-slate-900 rounded-lg text-lg font-medium text-gray-700 dark:text-gray-200 focus:ring-2 focus:ring-indigo-500 outline-none transition-all"
        >
          {categories.map(c => <option key={c} value={c}>{c}</option>)}
          {Array.isArray(models) && <option value="Legacy (Non Classificati)">⚠️ Legacy (Non Classificati)</option>}
        </select>
      </div>

      {role === 'manager' ? (
        <div className="relative group">
          <textarea
            className="input font-mono text-xs h-40 resize-y"
            value={currentList.join('\n')}
            onChange={(e) => updateModelList(e.target.value.split('\n'))}
            placeholder={`Modelli per ${selectedCat} (uno per riga)`}
          />
          <div className="absolute top-2 right-2 opacity-0 group-hover:opacity-100 transition-opacity bg-black/50 text-white text-xs px-2 py-1 rounded pointer-events-none">Bulk Edit</div>
        </div>
      ) : (
        <div className="flex gap-2">
          <input
            type="text" className="input" placeholder={`Nuovo modello ${selectedCat}...`}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && e.target.value.trim()) {
                updateModelList([...currentList, e.target.value.trim()]);
                e.target.value = '';
              }
            }}
          />
          <div className="p-2 bg-gray-100 dark:bg-slate-700 rounded"><Plus size={20} className="text-gray-400" /></div>
        </div>
      )}
      <p className="text-xs text-gray-400">
        Gestione modelli specifica per: <span className="font-bold text-indigo-500">{selectedCat}</span>
      </p>
    </div>
  );
}

// --- HELPER FOR PART CATEGORIES ---
function PartCategorySettings({ categories, onUpdate }) {
  const [newCat, setNewCat] = useState('');

  const addCat = () => {
    if (newCat && !categories.includes(newCat)) {
      onUpdate([...categories, newCat]);
      setNewCat('');
    }
  };

  const removeCat = (cat) => {
    onUpdate(categories.filter(c => c !== cat));
  };

  return (
    <div className="space-y-4 border border-indigo-100 dark:border-indigo-900/50 p-4 rounded-xl bg-slate-50 dark:bg-slate-800/50">
      <div className="flex gap-2">
        <input
          type="text"
          value={newCat}
          onChange={(e) => setNewCat(e.target.value)}
          placeholder="Nuova Categoria Ricambio..."
          className="flex-1 input"
        />
        <button onClick={addCat} className="btn btn-primary"><Plus size={18} /></button>
      </div>
      <div className="flex flex-wrap gap-2">
        {(categories || []).map(cat => (
          <span key={cat} className="px-3 py-1 bg-white dark:bg-slate-700 rounded-lg shadow-sm border border-gray-200 dark:border-slate-600 flex items-center gap-2 text-sm">
            {cat}
            <button onClick={() => removeCat(cat)} className="text-red-500 hover:text-red-700"><X size={14} /></button>
          </span>
        ))}
      </div>
    </div>
  );
}

// --- NEW COMPONENT: MISSING PARTS MODAL (V5.1) ---
function MissingPartsModal({ repair, inventory = [], onClose, onConfirm }) {
  // Filter compatible parts
  const isCompatible = (part) => {
    const matchesModel = part.compatibleModels && part.compatibleModels.some(
      m => m.toLowerCase().trim() === (repair.model || '').toLowerCase().trim()
    );

    if (part.compatibleModels && part.compatibleModels.length > 0) {
      // Se ci sono modelli specifici, DEVE matchare
      return matchesModel;
    }

    if (part.compatibleAssetCategory) {
      // Se ha una categoria ma nessun modello, vale per tutta la categoria
      return part.compatibleAssetCategory === repair.category;
    }

    // Se non ha né categoria né modelli, è universale
    return true;
  };

  const compatibleParts = inventory.filter(isCompatible);
  const [selectedParts, setSelectedParts] = useState([]);

  const togglePart = (part) => {
    if (selectedParts.find(p => p.id === part.id)) {
      setSelectedParts(selectedParts.filter(p => p.id !== part.id));
    } else {
      setSelectedParts([...selectedParts, part]);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 animate-fade-in" onClick={onClose}>
      <div className="bg-white dark:bg-slate-800 rounded-xl shadow-2xl max-w-lg w-full max-h-[90vh] flex flex-col overflow-hidden animate-fade-in-up" onClick={e => e.stopPropagation()}>
        <div className="p-6 border-b border-gray-200 dark:border-slate-700 flex justify-between items-center bg-gray-50 dark:bg-slate-900">
          <h2 className="text-xl font-bold flex items-center gap-2 text-gray-800 dark:text-white">
            <Wrench className="text-orange-500" />
            Dichiara Parti Mancanti
          </h2>
          <button onClick={onClose} className="p-2 hover:bg-gray-200 dark:hover:bg-slate-700 rounded-full transition-colors">
            <X size={24} className="text-gray-500" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto flex-1 bg-gray-50 dark:bg-slate-900/50">
          <p className="text-sm text-gray-600 dark:text-gray-400 mb-4">
            Seleziona i ricambi necessari per completare la riparazione del <strong className="text-indigo-600 dark:text-indigo-400">{repair.model}</strong>. 
            Verrà segnalata la carenza al magazzino.
          </p>

          <div className="space-y-2">
            {compatibleParts.length === 0 ? (
              <div className="p-4 bg-orange-50 border border-orange-200 rounded text-orange-700 text-sm">
                Nessun ricambio compatibile trovato per questo modello. Puoi comunque procedere senza specificare le parti.
              </div>
            ) : (
              compatibleParts.map(part => (
                <label key={part.id} className="flex items-center gap-3 p-3 bg-white dark:bg-slate-800 border dark:border-slate-700 rounded-lg cursor-pointer hover:border-indigo-500 transition-colors shadow-sm">
                  <input
                    type="checkbox"
                    className="w-5 h-5 rounded border-gray-300 text-indigo-600 focus:ring-indigo-500"
                    checked={!!selectedParts.find(p => p.id === part.id)}
                    onChange={() => togglePart(part)}
                  />
                  <div className="flex-1">
                    <div className="font-bold text-sm text-gray-800 dark:text-gray-200">{part.name}</div>
                    <div className="text-xs text-gray-400 flex justify-between">
                      <span>{part.category}</span>
                      {part.quantity <= 0 ? <span className="text-red-500 font-bold">Esaurito (0)</span> : <span>Giacenza: {part.quantity}</span>}
                    </div>
                  </div>
                </label>
              ))
            )}
          </div>
        </div>

        <div className="p-6 border-t border-gray-200 dark:border-slate-700 flex justify-end gap-3 bg-white dark:bg-slate-800">
          <button onClick={onClose} className="px-4 py-2 text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-slate-700 rounded-lg transition-colors font-medium">Annulla</button>
          <button 
            onClick={() => onConfirm(selectedParts)}
            className="px-6 py-2 bg-orange-500 hover:bg-orange-600 text-white font-bold rounded-lg shadow-md transition-transform active:scale-95 flex items-center gap-2"
          >
            Sposta in Attesa Parti
          </button>
        </div>
      </div>
    </div>
  );
}

// --- FEATURES: REPAIR DETAIL ---
function RepairDetailView({ repair: initialRepair, onClose, load, masterData, onUpdateMasterData }) {
  const { profile, refreshProfile } = useContext(AuthContext);
  // Use local state for optimistic UI updates
  const [repair, setRepair] = useState(initialRepair);

  // Sync local state when prop updates (e.g. after parent reload)
  useEffect(() => {
    setRepair(initialRepair);
    setTechNotes(initialRepair.techNotes || '');
  }, [initialRepair]);
  const [loading, setLoading] = useState(false); // No longer loading the initial repair
  const [rmaMode, setRmaMode] = useState(false);
  const [rmaForm, setRmaForm] = useState({ serviceName: '', tracking: '', notes: '' });
  // Staging Helper Hook (Moved up)
  const [selectedOS, setSelectedOS] = useState('');
  // Reassign Helper Hook
  const [isReassigning, setIsReassigning] = useState(false);
  const [userList, setUserList] = useState([]);

  // Local state for tech notes editing
  const [techNotes, setTechNotes] = useState('');
  const [showMissingPartsModal, setShowMissingPartsModal] = useState(false);
  
  // V5.2 Gamification state
  const [xpEarned, setXpEarned] = useState(0);
  const [showXpBadge, setShowXpBadge] = useState(false);

  // V4.8 Maglaser state
  const [maglaserData, setMaglaserData] = useState(null);

  // Ref for file input - MUST be defined before early returns
  const fileInputRef = useRef(null);
  const [uploading, setUploading] = useState(false);
  const [viewPhoto, setViewPhoto] = useState(null);

  // Serial Editing State (Moved to top)
  const [isEditingSerial, setIsEditingSerial] = useState(false);
  const [editedSerial, setEditedSerial] = useState(repair.serial || '');

  const [isEditingTag, setIsEditingTag] = useState(false);
  const [editedTag, setEditedTag] = useState(repair.tag || '');

  const handleSaveTag = async () => {
    if (editedTag !== repair.tag) {
      const now = new Date().toLocaleString('it-IT');
      const user = profile?.email || 'Operatore';
      const oldTag = repair.tag || 'vuoto';
      const changeNote = `[${now}]: ${user}, "ha modificato il tag da": ${oldTag} a: ${editedTag}`;
      const updatedNotes = techNotes ? `${techNotes}\n\n${changeNote}` : changeNote;
      
      await service.updateRepairFields(repair.id, { 
        tag: editedTag,
        techNotes: updatedNotes
      });
      setRepair(prev => ({ ...prev, tag: editedTag, techNotes: updatedNotes }));
      setTechNotes(updatedNotes);
    }
    setIsEditingTag(false);
  };

  const handleToggleTemplate = async () => {
    const newTemplate = !repair.template;
    await service.updateRepairFields(repair.id, { template: newTemplate });
    setRepair(prev => ({ ...prev, template: newTemplate }));
  };

  const handleSaveSerial = async () => {
    if (editedSerial !== repair.serial) {
      await service.updateRepairFields(repair.id, { serial: editedSerial });
      setRepair(prev => ({ ...prev, serial: editedSerial }));
    }
    setIsEditingSerial(false);
  };
  // Internal reload to refresh data after actions
  const handleReload = async () => {
    try {
      setLoading(true);
      const fresh = await service.getRepairById(repair.id);
      if (fresh) {
        setRepair(fresh);
        setTechNotes(fresh.techNotes || '');
      }
    } catch (err) {
      console.error("Error reloading repair:", err);
    } finally {
      setLoading(false);
    }
  };

  // Initial load to ensure fresh data
  useEffect(() => { handleReload(); }, []);

  // Fetch Maglaser Data based on Tag
  useEffect(() => {
    const fetchMaglaser = async () => {
      if (!repair?.tag) return;
      try {
        if (service.useFirebase) {
          const docRef = doc(db, "maglaser", repair.tag.toUpperCase());
          const snap = await getDoc(docRef);
          if (snap.exists()) {
            setMaglaserData(snap.data());
          } else {
            setMaglaserData(null);
          }
        }
      } catch (err) {
        console.error("Error fetching Maglaser data:", err);
      }
    };
    fetchMaglaser();
  }, [repair?.tag]);

  // Sync local state when prop updates (e.g. after parent reload)




  // Load users for reassignment only if needed
  useEffect(() => {
    if (isReassigning) {
      service.getAllUsers().then(users => setUserList(users.filter(u => u.role !== 'manager')));
    }
  }, [isReassigning]);

  const handleStatusUpdate = async (newStatus, extra = {}) => {
    // No workflow transition, no new timeline event. Other edits use updateRepairFields.
    if (newStatus === repair.status) return;
    // V4.1 GRAB LOGIC:
    // If starting work ('In Lavorazione') and nobody is assigned, assign to current user.
    if (newStatus === 'In Lavorazione' && !repair.assignedTo) {
      // V4.1: Use Username if available
      extra.assignedTo = profile?.username || profile?.name || profile?.email || 'Tecnico';
    }

    // V5.1 CLAIM DECREMENT
    if (newStatus === 'Riparato' && repair.missingParts && repair.missingParts.length > 0) {
      const currentInventory = masterData?.inventory || [];
      
      const updatedInventory = currentInventory.map(part => {
        const wasMissing = repair.missingParts.find(p => p.partId === part.id);
        if (wasMissing && part.claim > 0) {
          return { ...part, claim: part.claim - 1 };
        }
        return part;
      });
      
      extra.missingParts = null; // Clear the dependency
      await onUpdateMasterData({ ...masterData, inventory: updatedInventory });
    }

    // V5.2 GAMIFICATION XP REWARD
    if (newStatus === 'Riparato' && repair.status !== 'Riparato') {
      const xpReward = repair.priorityClaim ? 100 : 50;
      await service.addXPToTechnician(repair.assignedTo || profile?.username || profile?.name || profile?.email, xpReward);
      setXpEarned(xpReward);
      setShowXpBadge(true); // defined below
      setTimeout(() => refreshProfile(), 500); // Async sync context
    }

    await service.updateStatus(repair.id, newStatus, extra);
    setRmaMode(false);
    handleReload();
  };

  const saveTechNotes = async () => {
    await service.updateRepairFields(repair.id, { techNotes });
    // Optional: toast notification
  };

  const togglePriority = async () => {
    await service.updateRepairFields(repair.id, { priorityClaim: !repair.priorityClaim });
    handleReload();
  };

  if (loading) return <div>Caricamento...</div>;
  if (!repair) return <div>Riparazione non trovata.</div>;

  const baseSteps = ['Ingresso', 'Diagnosi', 'In Lavorazione', 'Staging', 'Attesa Parti', repair.status === 'In RMA' || repair.status === 'Rientro RMA' ? 'In RMA' : null];
  if (repair.status === 'Reso') baseSteps.push('Reso');
  else if (repair.status === 'Annullato') baseSteps.push('Annullato');
  else baseSteps.push('Riparato', 'Spedito');
  const steps = baseSteps.filter(Boolean);
  const currentIdx = steps.indexOf(repair.status === 'Rientro RMA' ? 'In RMA' : repair.status);

  const submitRMA = () => {
    handleStatusUpdate('In RMA', { rmaInfo: { ...rmaForm, dateSent: new Date().toISOString() } });
  };

  const canEditPriority = profile?.role === 'manager' || profile?.role === 'logistics';

  const handleUpload = async (e) => {
    const file = e.target.files[0];
    if (!file) return;

    // Optimistic UI or Loading state could be added here
    const url = await service.uploadPhoto(repair.id, file);
    setRepair(prev => ({ ...prev, photos: [...(prev.photos || []), url] }));
  };

  // Prepare OS List
  const osList = masterData?.os_list || ['Windows 10', 'Windows 11', 'macOS', 'Linux Ubuntu', 'Android', 'iOS'];


  return (
    <div className="flex flex-col h-full bg-white dark:bg-slate-800 rounded-xl shadow-lg border border-gray-200 dark:border-slate-700 overflow-hidden animate-fade-in">
      {/* Hidden File Input */}
      <input
        type="file"
        ref={fileInputRef}
        onChange={handleUpload}
        className="hidden"
        accept="image/*"
      />

      {/* Header */}
      <div className="p-6 border-b border-gray-200 dark:border-slate-700 flex flex-col md:flex-row justify-between items-start md:items-center gap-4 bg-gray-50 dark:bg-slate-700/20">
        <div className="flex items-center gap-4 w-full">
          <button onClick={onClose} className="p-2 hover:bg-gray-200 dark:hover:bg-slate-700 rounded-full shrink-0">
            <ChevronLeft size={24} />
          </button>
          <div className="flex-1 min-w-0">
            <h1 className="text-xl md:text-2xl font-bold flex flex-wrap items-center gap-2 md:gap-3 break-words">
              <span className="truncate">{repair.model}</span>
              <Badge status={repair.status} />
              {repair.priorityClaim && <span className="bg-red-100 text-red-600 text-xs font-bold px-2 py-1 rounded border border-red-200 animate-pulse">URGENTE</span>}
            </h1>
            <div className="text-sm text-gray-500 font-mono flex flex-wrap items-center gap-2 md:gap-4 mt-1">
              {/* TAG with Edit */}
              <div className="flex items-center gap-2">
                {isEditingTag ? (
                  <div className="flex items-center gap-1">
                    <span className="font-bold text-indigo-600">TAG:</span>
                    <input
                      type="text"
                      value={editedTag}
                      onChange={(e) => setEditedTag(e.target.value)}
                      className="w-24 bg-white dark:bg-slate-900 border border-indigo-500 rounded px-1 text-xs py-0.5 outline-none text-indigo-600"
                      autoFocus
                    />
                    <button onClick={handleSaveTag} className="p-1 bg-green-100 text-green-700 rounded hover:bg-green-200"><CheckCircle size={14} /></button>
                    <button onClick={() => { setIsEditingTag(false); setEditedTag(repair.tag || ''); }} className="p-1 bg-red-100 text-red-700 rounded hover:bg-red-200"><X size={14} /></button>
                  </div>
                ) : (
                  <div className="flex items-center gap-2 group">
                    <span className="text-indigo-600 font-bold">TAG: {repair.tag || '-'}</span>
                    <button onClick={() => setIsEditingTag(true)} className="opacity-0 group-hover:opacity-100 p-1 hover:bg-gray-200 dark:hover:bg-slate-700 rounded transition-opacity" title="Modifica TAG">
                      <Edit2 size={12} className="text-gray-400" />
                    </button>
                  </div>
                )}
              </div>

              {/* Serial with Edit */}
              <div className="flex items-center gap-2">
                {isEditingSerial ? (
                  <div className="flex items-center gap-1">
                    <span className="font-bold">SN:</span>
                    <input
                      type="text"
                      value={editedSerial}
                      onChange={(e) => setEditedSerial(e.target.value)}
                      className="w-32 bg-white dark:bg-slate-900 border border-indigo-500 rounded px-1 text-xs py-0.5 outline-none"
                      autoFocus
                    />
                    <button onClick={handleSaveSerial} className="p-1 bg-green-100 text-green-700 rounded hover:bg-green-200"><CheckCircle size={14} /></button>
                    <button onClick={() => { setIsEditingSerial(false); setEditedSerial(repair.serial || ''); }} className="p-1 bg-red-100 text-red-700 rounded hover:bg-red-200"><X size={14} /></button>
                  </div>
                ) : (
                  <div className="flex items-center gap-2 group">
                    <span>SN: {repair.serial || '-'}</span>
                    <button onClick={() => setIsEditingSerial(true)} className="opacity-0 group-hover:opacity-100 p-1 hover:bg-gray-200 dark:hover:bg-slate-700 rounded transition-opacity" title="Modifica Seriale">
                      <Edit2 size={12} className="text-gray-400" />
                    </button>
                  </div>
                )}
              </div>

              <span className="hidden md:inline">{repair.category}</span>
              {repair.hasPowerSupply && (
                <span className="flex items-center gap-1 text-xs font-bold text-amber-600 bg-amber-50 px-2 py-0.5 rounded border border-amber-200 ml-2">
                  <Zap size={10} className="fill-amber-600" /> Alimentatore
                </span>
              )}
            </div>
          </div>
        </div>
        <div className="flex gap-2 w-full md:w-auto">
          {/* V4.2 NFC Button */}
          {masterData?.enableNFC && (
            <button onClick={() => writeNFC(repair)} className="flex justify-center items-center gap-2 px-3 py-2 bg-indigo-100 text-indigo-700 dark:bg-indigo-900/30 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 rounded-lg shadow-sm hover:bg-indigo-200 text-sm font-medium" title="Scrivi su Tag NFC">
              <Nfc size={20} />
            </button>
          )}
          {/* V4.2 Print Label Button */}
          {masterData?.enableLabels && (
            <button onClick={() => { window.dispatchEvent(new CustomEvent('prepare-print-label', { detail: repair })); window.dispatchEvent(new CustomEvent('prepare-print-verbale', { detail: null })); setTimeout(() => window.print(), 100); }} className="flex justify-center items-center gap-2 px-3 py-2 bg-slate-100 text-slate-700 dark:bg-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-600 rounded-lg shadow-sm hover:bg-slate-200 text-sm font-medium" title="Stampa Etichetta">
              <Printer size={20} />
            </button>
          )}
          {/* V5.6 Stampa Verbale Button */}
          <button onClick={() => { window.dispatchEvent(new CustomEvent('prepare-print-verbale', { detail: repair })); window.dispatchEvent(new CustomEvent('prepare-print-label', { detail: null })); setTimeout(() => window.print(), 100); }} className="flex justify-center items-center gap-2 px-3 py-2 bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300 border border-blue-200 dark:border-blue-800 rounded-lg shadow-sm hover:bg-blue-200 text-sm font-medium" title="Stampa Verbale">
            <FileText size={20} /> <span className="hidden md:inline">Verbale</span>
          </button>
          <button onClick={() => fileInputRef.current?.click()} className="flex justify-center items-center gap-2 px-3 py-2 bg-white dark:bg-slate-700 border border-gray-200 dark:border-slate-600 rounded-lg shadow-sm hover:bg-gray-50 text-sm font-medium" title="Salva Foto">
            <Camera size={20} />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 md:p-6 space-y-6 md:space-y-8">
        {/* Timeline Visual (Desktop Only) */}
        <div className="hidden md:flex items-center justify-between px-10 relative">
          <div className="absolute left-10 right-10 top-1/2 h-1 bg-gray-200 dark:bg-slate-700 -z-0" />
          {steps.map((step, idx) => (
            <div key={step} className="relative z-10 flex flex-col items-center gap-2 bg-white dark:bg-slate-800 p-2">
              <div className={`w-4 h-4 rounded-full ${repair.status === step ? 'bg-indigo-600 ring-4 ring-indigo-200' : 'bg-gray-300'}`} />
              <span className="text-xs font-bold text-gray-500">{step}</span>
            </div>
          ))}
        </div>

        {/* Main Content */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <div className="space-y-6">
            {/* Dates - Dynamic Sorted Timeline */}
            <div className="card p-4 bg-gray-50 dark:bg-slate-700/30 rounded-xl">
              <h3 className="text-xs font-bold uppercase text-gray-400 mb-4">Timeline</h3>
              {(() => {
                const events = [
                  { label: "Ingresso", date: repair.dateIn, highlight: true },
                  { label: "Inizio Lavorazione", date: repair.dateStart },
                  { label: "Attesa Parti", date: repair.datePartsMissing, highlight: true },
                  { label: "Ripresa Lavorazione", date: repair.dateResume },
                  { label: "Uscita", date: repair.dateOut },
                ];
                if (repair.rmaInfo) {
                  events.push({ label: "Spedito RMA", date: repair.rmaInfo.dateSent, highlight: true, sub: `Presso: ${repair.rmaInfo.serviceName}` });
                }
                if (repair.dateRmaReturn) {
                  events.push({ label: "Rientro RMA", date: repair.dateRmaReturn });
                }
                // V4.1 Staging
                if (repair.staging && repair.staging.completed) {
                  events.push({ label: "Staging OS", date: repair.staging.date, highlight: true, sub: `OS: ${repair.staging.os}` });
                }
                // V4.1: Assignment History
                if (repair.assignmentHistory) {
                  repair.assignmentHistory.forEach(h => {
                    events.push({ label: `Assegnato a ${h.assignedTo}`, date: h.date, sub: `da ${h.by || 'Sistema'}` });
                  });
                }
                
                // V5.3: Terminal States (Reso, Annullato) from generic timeline array
                if (repair.timeline) {
                  const resoEvent = repair.timeline.find(t => t.status === 'Reso');
                  if (resoEvent) events.push({ label: "Segnato come RESO", date: resoEvent.date, highlight: true });
                  
                  const annullEvent = repair.timeline.find(t => t.status === 'Annullato');
                  if (annullEvent) events.push({ label: "Lavorazione ANNULLATA", date: annullEvent.date, highlight: true });
                }

                const sorted = events
                  .filter(e => e.date && !isNaN(new Date(e.date).getTime()))
                  .sort((a, b) => new Date(a.date) - new Date(b.date));

                if (sorted.length === 0) return <p className="text-sm text-gray-400">Nessuna data registrata.</p>;

                return sorted.map((e, i) => (
                  <div key={i} className="flex flex-col mb-3 last:mb-0">
                    <DateRow label={e.label} date={e.date} highlight={e.highlight} />
                    {e.sub && <span className="text-xs text-gray-500 text-right">{e.sub}</span>}
                  </div>
                ));
              })()}
            </div>

            {/* Customer Notes */}
            <div className="card p-4 border border-gray-100 dark:border-slate-700 rounded-xl">
              <h3 className="text-xs font-bold uppercase text-gray-400 mb-2">Note Ingresso</h3>
              <p className="text-sm text-gray-600 dark:text-gray-300 italic">"{repair.notes || 'Nessuna nota inserita.'}"</p>
            </div>

            {/* V4.8 MAGLASER INTEGRATION PANEL */}
            {maglaserData && (
              <div className="card p-4 border border-indigo-200 dark:border-indigo-900/50 bg-indigo-50/30 dark:bg-indigo-900/10 rounded-xl relative overflow-hidden">
                <div className="absolute top-0 right-0 p-3 opacity-10">
                  <Database size={40} className="text-indigo-600" />
                </div>
                <h3 className="text-xs font-bold uppercase text-indigo-800 dark:text-indigo-300 mb-3 flex items-center gap-2">
                  <Database size={14} /> Dati Maglaser
                </h3>
                <div className="space-y-3 relative z-10">
                  <div className="flex justify-between text-sm">
                    <span className="text-gray-500 dark:text-gray-400">Data Stato</span>
                    <span className="font-bold text-gray-800 dark:text-gray-200 text-right">
                      {maglaserData.statusDate ? formatDateTime(maglaserData.statusDate, false) : '-'}
                    </span>
                  </div>
                  <div className="flex justify-between text-sm">
                    <span className="text-gray-500 dark:text-gray-400">Progetto</span>
                    <span className="font-bold text-gray-800 dark:text-gray-200 text-right">{maglaserData.project || '-'}</span>
                  </div>
                  <div className="flex justify-between text-sm">
                    <span className="text-gray-500 dark:text-gray-400">Ambito</span>
                    <span className="font-bold text-gray-800 dark:text-gray-200 text-right">{maglaserData.scope || '-'}</span>
                  </div>
                  <div className="flex justify-between text-sm">
                    <span className="text-gray-500 dark:text-gray-400">Stato Secondario</span>
                    <span className="font-bold text-gray-800 dark:text-gray-200 text-right">{maglaserData.subStatus || '-'}</span>
                  </div>
                  <div className="flex justify-between text-sm">
                    <span className="text-gray-500 dark:text-gray-400">Categoria Manut.</span>
                    <span className="font-bold text-gray-800 dark:text-gray-200 text-right">{maglaserData.maintCategory || '-'}</span>
                  </div>
                  {(maglaserData.reconSerial || maglaserData.comments) && (
                    <div className="mt-2 pt-2 border-t border-indigo-100 dark:border-indigo-800/30 text-xs text-gray-500">
                      {maglaserData.reconSerial && <p><strong>Recon Serial:</strong> {maglaserData.reconSerial}</p>}
                      {maglaserData.comments && <p className="mt-1 italic">"{maglaserData.comments}"</p>}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* SPARE PARTS MONITOR (V4.2 Linked to Inventory) */}
            {['In Lavorazione', 'Attesa Parti', 'Riparato', 'Spedito'].includes(repair.status) && (
              <div className="card p-4 border border-indigo-100 dark:border-indigo-900/30 bg-indigo-50/50 dark:bg-indigo-900/10 rounded-xl">
                <h3 className="text-xs font-bold uppercase text-indigo-800 dark:text-indigo-300 mb-3 flex items-center gap-2">
                  <Wrench size={14} /> Parti Sostituite
                </h3>
                {(!masterData?.inventory || masterData.inventory.length === 0) ? (
                  <p className="text-xs text-gray-400">Nessun ricambio in magazzino.</p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {/* Inventory List Filtered by Compatibility */}
                    {(masterData?.inventory || [])
                      .filter(p => {
                        // Compatibility Logic
                        // 1. If part has NO compatibleAssetCategory, it is global/universal (or legacy) -> Show it
                        if (!p.compatibleAssetCategory) return true;
                        // 2. If part HAS compatibleAssetCategory, it must match repair.category
                        if (p.compatibleAssetCategory !== repair.category) return false;
                        // 3. If part HAS compatibleModels (not empty), repair.model must be in it
                        if (p.compatibleModels && p.compatibleModels.length > 0 && !p.compatibleModels.includes('Generic')) {
                          return p.compatibleModels.includes(repair.model);
                        }
                        return true;
                      })
                      .map(part => {
                        const usedParts = repair.replacedParts || [];
                        const isUsed = usedParts.includes(part.name);
                        return (
                          <div key={part.name} className="flex items-center justify-between p-3 border border-gray-200 dark:border-slate-700 rounded-lg">
                            <div className="flex items-center gap-3">
                              <input
                                type="checkbox"
                                checked={isUsed}
                                onChange={async (e) => {
                                  const checked = e.target.checked;
                                  let newUsed = checked
                                    ? [...usedParts, part.name]
                                    : usedParts.filter(p => p !== part.name);

                                  // Update Repair
                                  const newRepair = { ...repair, replacedParts: newUsed };
                                  setRepair(newRepair);
                                  await service.updateRepairFields(repair.id, { replacedParts: newUsed });

                                  // Update Inventory Stock
                                  const delta = checked ? -1 : 1; // If checked, quantity decreases; if unchecked, quantity increases
                                  const newInv = masterData.inventory.map(p => {
                                    if (p.id === part.id) { // Use part.id for unique identification
                                      return { ...p, quantity: Math.max(0, parseInt(p.quantity) + delta) };
                                    }
                                    return p;
                                  });
                                  onUpdateMasterData({ ...masterData, inventory: newInv });

                                  handleReload(); // Reload repair
                                }}
                                className="w-5 h-5 text-indigo-600 rounded focus:ring-indigo-500"
                                disabled={!isUsed && part.quantity <= 0} // Disable if not used and quantity is 0
                              />
                              <div>
                                <div className="font-bold text-gray-800 dark:text-gray-200">{part.name}</div>
                                <div className="text-xs text-gray-500">Disp: {part.quantity} (Min: {part.min_quantity})</div>
                                <div className="text-xs text-gray-400 capitalize">{part.category} - {part.compatibleAssetCategory ? `(${part.compatibleAssetCategory})` : 'Univ.'}</div>
                              </div>
                            </div>
                            {/* Badge Stock */}
                            {part.quantity <= part.min_quantity && (
                              <span className="px-2 py-1 bg-red-100 text-red-700 text-xs font-bold rounded">Low Stock</span>
                            )}
                          </div>
                        );
                      })}</div>
                )}
              </div>
            )}

            {/* Priority Toggle for Logistics/Manager */}
            {canEditPriority && (
              <div className={`p-4 rounded-xl border ${repair.status === 'Annullato' ? 'bg-gray-100 border-gray-200 opacity-50' : 'bg-orange-50 dark:bg-orange-900/20 border-orange-200 dark:border-orange-800'}`}>
                <h3 className="text-xs font-bold uppercase text-orange-800 dark:text-orange-300 mb-2">Gestione Priorità</h3>
                <label className={`flex items-center gap-3 ${repair.status === 'Annullato' ? 'cursor-not-allowed' : 'cursor-pointer'}`}>
                  <input
                    type="checkbox"
                    checked={repair.priorityClaim || false}
                    onChange={(e) => {
                      if (repair.status !== 'Annullato') togglePriority(e);
                    }}
                    disabled={repair.status === 'Annullato'}
                    className="w-5 h-5 text-red-600 rounded disabled:text-gray-400"
                  />
                  <span className="font-bold text-sm text-gray-700 dark:text-gray-200">Segnala come URGENTE</span>
                </label>
              </div>
            )}

            {/* Photo Gallery */}
            <div className="card p-4 border border-gray-100 dark:border-slate-700 rounded-xl">
              <h3 className="text-xs font-bold uppercase text-gray-400 mb-2">Galleria Fotografica</h3>
              <div className="grid grid-cols-2 gap-2">
                {repair.photos?.length > 0 ? repair.photos.map((url, i) => (
                  <div key={i} className="relative group">
                    <button onClick={() => setViewPhoto(url)} className="block w-full aspect-square bg-gray-100 rounded-lg overflow-hidden border dark:border-slate-600 hover:opacity-90 transition-opacity">
                      <img src={url} alt={`Foto ${i}`} className="w-full h-full object-cover" />
                    </button>
                    <button
                      onClick={async (e) => {
                        e.stopPropagation();
                        if (confirm('Eliminare questa foto?')) {
                          await service.deletePhoto(repair.id, url);
                          // Update local state to remove photo without reloading/navigating
                          setRepair(prev => ({
                            ...prev,
                            photos: prev.photos.filter(p => p !== url)
                          }));
                          alert("Foto eliminata.");
                        }
                      }}
                      className="absolute top-1 right-1 p-1 bg-red-600/80 text-white rounded-full opacity-0 group-hover:opacity-100 transition-opacity"
                      title="Elimina foto"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                )) : (
                  <div className="col-span-2 text-center py-6 text-gray-400 bg-gray-50 dark:bg-slate-900 rounded border border-dashed dark:border-slate-700">
                    <p className="text-xs">Nessuna foto allegata</p>
                  </div>
                )}
              </div>
            </div>
          </div>

          <div className="md:col-span-2 space-y-6">
            <div className="card p-6 border rounded-xl bg-white dark:bg-slate-800">
              <h3 className="font-bold text-lg mb-4 flex items-center gap-2"><Wrench size={18} /> Dettagli Intervento</h3>

              <div className="flex flex-wrap items-center gap-4 text-sm text-gray-500 mt-1">
                <span className="flex items-center gap-1"><Package size={14} /> {repair.category}</span>
                <span>•</span>
                <span className="flex items-center gap-1"><User size={14} /> {repair.customer || 'Cliente Generico'}</span>
                <span>•</span>
                {repair.status !== 'Diagnosi' && (
                  <span
                    className={`flex items-center gap-1 font-bold bg-indigo-50 px-2 py-0.5 rounded border border-indigo-100 ${(profile?.role === 'manager' || profile?.role === 'head_tech') ? 'cursor-pointer hover:bg-indigo-100 text-indigo-700' : 'text-indigo-600'
                      }`}
                    onClick={() => {
                      if (profile?.role === 'manager' || profile?.role === 'head_tech') {
                        setIsReassigning(true);
                      }
                    }}
                    title={(profile?.role === 'manager' || profile?.role === 'head_tech') ? "Clicca per riassegnare" : "Assegnatario"}
                  >
                    <BrainCircuit size={14} /> {repair.assignedTo || 'Non Assegnato'}
                  </span>
                )}
              </div>
            </div>
            <div className="mb-6">
              <label className="label text-xs uppercase font-bold text-gray-400">Guasto Dichiarato (Cliente)</label>
              <div className="p-3 bg-gray-50 dark:bg-slate-900 rounded-lg text-gray-700 dark:text-gray-300 font-medium">
                {repair.faultDeclared}
              </div>
            </div>

            <div className="mb-6">
              <label className="label text-xs uppercase font-bold text-gray-400 flex justify-between">
                Guasto Riscontrato / Note Tecniche
                <span className="text-indigo-600 cursor-pointer hover:underline" onClick={saveTechNotes}>Salva Note</span>
              </label>
              <textarea
                className="input w-full min-h-[100px] mt-1 font-mono text-sm"
                placeholder="Descrivi l'intervento effettuato, codici ricambi, o diagnosi tecnica..."
                value={techNotes}
                onChange={(e) => setTechNotes(e.target.value)}
                onBlur={saveTechNotes}
              />
            </div>

            {/* ACTIONS */}
            <div className="grid grid-cols-2 gap-4 border-t pt-6 dark:border-slate-700">
              <div className="col-span-2 flex justify-between mb-2 items-center">
                <div className="flex items-center gap-4">
                  <button
                    onClick={handleToggleTemplate}
                    className={`text-xs font-bold px-2 py-1 flex items-center gap-1 transition-colors rounded border ${repair.template ? 'bg-indigo-100 text-indigo-700 border-indigo-300 dark:bg-indigo-900/50 dark:text-indigo-300 dark:border-indigo-700' : 'text-slate-500 hover:text-slate-700 border-transparent hover:bg-slate-100 dark:hover:text-slate-300 dark:hover:bg-slate-800'}`}
                  >
                    <FileText size={14} /> Template
                  </button>
                  <button
                    onClick={() => {
                      if (confirm('Sei sicuro di voler contrassegnare questo asset come RESO (Non riparabile / Ritirato)? L\'operazione fermerà le metriche e non produrrà alcun punteggio XP.')) {
                        handleStatusUpdate('Reso');
                      }
                    }}
                    className="text-xs font-bold text-slate-500 hover:text-slate-700 dark:hover:text-slate-300 hover:underline px-2 py-1 flex items-center gap-1 transition-colors"
                  >
                    <RotateCcw size={14} /> Segna come Reso
                  </button>
                </div>
                
                {(repair.status === 'Ingresso' || repair.status === 'Diagnosi') && (
                  <button
                    onClick={() => {
                      if (confirm('Sei sicuro di voler ANNULLARE questa riparazione?')) {
                        handleStatusUpdate('Annullato');
                      }
                    }}
                    className="text-xs text-red-400 hover:text-red-600 hover:underline px-2 py-1"
                  >
                    Annulla Lavorazione
                  </button>
                )}
              </div>
              {repair.status === 'Ingresso' && <ActionButton label="Avvia Diagnosi" onClick={() => handleStatusUpdate('Diagnosi')} primary />}
              {repair.status === 'Diagnosi' && <ActionButton label="Inizia Lavorazione" onClick={() => handleStatusUpdate('In Lavorazione')} primary />}

              {repair.status === 'In Lavorazione' && (
                <>
                  <ActionButton label="Avvia Staging / OS" onClick={() => handleStatusUpdate('Staging')} className="border-indigo-200 bg-indigo-50 text-indigo-700" />
                  <ActionButton label="Pezzi di Ricambio" onClick={() => setShowMissingPartsModal(true)} />
                  <ActionButton label="Riparazione Completata" onClick={() => handleStatusUpdate('Riparato')} primary className="col-span-2" />
                  <ActionButton label="Spedisci a Service Esterno (RMA)" onClick={() => setRmaMode(true)} className="col-span-2 border-orange-500 text-orange-600" />
                </>
              )}

              {repair.status === 'Staging' && (
                <div className="col-span-2 bg-indigo-50 dark:bg-indigo-900/20 p-4 rounded-xl border border-indigo-200 dark:border-indigo-800">
                  <h4 className="font-bold text-indigo-800 dark:text-indigo-300 mb-3 flex items-center gap-2">
                    <LayoutGrid size={18} /> Installazione Sistema Operativo
                  </h4>
                  <div className="flex gap-4 items-end">
                    <div className="flex-1">
                      <label className="label text-xs">Seleziona OS</label>
                      <select
                        className="input"
                        value={selectedOS}
                        onChange={e => setSelectedOS(e.target.value)}
                      >
                        <option value="">Seleziona...</option>
                        {osList.map(os => <option key={os} value={os}>{os}</option>)}
                      </select>
                    </div>
                    <button
                      disabled={!selectedOS}
                      onClick={async () => {
                        await handleStatusUpdate('Riparato', {
                          staging: { os: selectedOS, date: new Date().toISOString(), completed: true },
                          techNotes: (techNotes + `\n[Staging] Installato OS: ${selectedOS}`).trim()
                        });
                      }}
                      className="px-6 py-3 bg-green-600 text-white font-bold rounded-lg hover:bg-green-700 disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      Conferma & Chiudi Riparazione
                    </button>
                  </div>
                  <div className="mt-3 text-right">
                    <button
                      onClick={() => handleStatusUpdate('In Lavorazione', { staging: null })}
                      className="text-xs text-slate-500 hover:text-indigo-600 hover:underline"
                    >
                      Torna in Lavorazione
                    </button>
                  </div>
                </div>
              )}

              {repair.status === 'Attesa Parti' && (
                <ActionButton label="Riprendi Lavorazione" onClick={() => handleStatusUpdate('In Lavorazione')} primary className="col-span-2" />
              )}
              {repair.status === 'In RMA' && <ActionButton label="Registra Rientro da RMA" onClick={() => handleStatusUpdate('Rientro RMA')} primary />}
              {repair.status === 'Rientro RMA' && <ActionButton label="Riprendi Lavorazione" onClick={() => handleStatusUpdate('In Lavorazione')} />}
              {repair.status === 'Riparato' && canEditPriority && <ActionButton label="Spedisci al Cliente" onClick={() => handleStatusUpdate('Spedito')} primary />}
            </div>
          </div>
        </div>
      </div>


      {/* PHOTO PREVIEW MODAL */}
      {
        viewPhoto && (
          <div className="fixed inset-0 z-50 bg-black/90 flex items-center justify-center p-4 animate-fade-in" onClick={() => setViewPhoto(null)}>
            <button className="absolute top-4 right-4 text-white p-2 hover:bg-white/10 rounded-full" onClick={() => setViewPhoto(null)}><X size={32} /></button>
            <img src={viewPhoto} className="max-w-full max-h-full object-contain rounded shadow-2xl" />
          </div>
        )
      }

      {/* XP CELEBRATION BADGE (V5.2) - HIDDEN PER USER REQUEST */}
      {/*
      {showXpBadge && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 backdrop-blur-sm px-4" onClick={() => setShowXpBadge(false)}>
          <div className="bg-white dark:bg-slate-800 rounded-3xl shadow-2xl p-8 flex flex-col items-center transform animate-bounce-short border-4 border-yellow-400 relative overflow-hidden" onClick={e => e.stopPropagation()}>
            <button className="absolute top-4 right-4 text-gray-400 hover:text-gray-600" onClick={() => setShowXpBadge(false)}>
              <X size={24} />
            </button>
            <div className="bg-gradient-to-br from-yellow-300 to-yellow-500 text-white p-5 rounded-full mb-6 shadow-inner ring-4 ring-yellow-100">
              <Award size={56} className="drop-shadow-md" />
            </div>
            <h2 className="text-3xl font-black text-gray-800 dark:text-white mb-2 text-center uppercase tracking-tight">Ottimo Lavoro!</h2>
            <p className="text-gray-500 dark:text-gray-400 text-center font-medium bg-gray-50 dark:bg-slate-900 px-4 py-2 rounded-lg">Riparazione completata con successo</p>
            <div className="mt-8 mb-2 text-6xl font-black text-transparent bg-clip-text bg-gradient-to-r from-orange-500 to-yellow-400 filter drop-shadow hover:scale-110 transition-transform cursor-default">
              +{xpEarned} <span className="text-3xl">XP</span>
            </div>
            <div className="w-full text-center text-xs font-bold text-gray-400 uppercase tracking-widest mt-4 pt-4 border-t border-dashed border-gray-200 dark:border-slate-700">
              Punti accreditati al profilo
            </div>
          </div>
        </div>
      )}
      */}

      {/* MISSING PARTS MODAL (V5.1) */}
      {showMissingPartsModal && (
        <MissingPartsModal
          repair={repair}
          inventory={masterData?.inventory || []}
          onClose={() => setShowMissingPartsModal(false)}
          onConfirm={async (selectedParts) => {
            setShowMissingPartsModal(false);
            
            const missingPartsSummary = selectedParts.map(p => ({
              partId: p.id,
              name: p.name,
              category: p.category
            }));

            const claimList = missingPartsSummary.map(p => `- ${p.name}`).join('\n');
            const noteUpdate = claimList ? `[Ricambi Richiesti per Attesa Parti]\n${claimList}\n\n` : '';

            // 1. Update Repair
            await handleStatusUpdate('Attesa Parti', {
              missingParts: missingPartsSummary,
              techNotes: (noteUpdate + techNotes).trim()
            });

            // 2. Update Inventory Claims
            if (selectedParts.length > 0) {
              const currentInventory = masterData?.inventory || [];
              const updatedInventory = currentInventory.map(part => {
                if (selectedParts.find(p => p.id === part.id)) {
                  return { ...part, claim: (part.claim || 0) + 1 };
                }
                return part;
              });
              onUpdateMasterData({ ...masterData, inventory: updatedInventory });
            }
          }}
        />
      )}

      {/* REASSIGN MODAL (V4.1) */}
      {
        isReassigning && (
          <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
            <div className="bg-white dark:bg-slate-800 p-6 rounded-xl max-w-sm w-full shadow-2xl animate-fade-in-up">
              <h3 className="text-xl font-bold mb-4 flex items-center gap-2"><Users /> Riassegna Lavorazione</h3>
              <div className="space-y-4">
                <div>
                  <label className="label">Seleziona Nuovo Tecnico</label>
                  <select
                    className="input"
                    onChange={async (e) => {
                      if (!e.target.value) return;
                      if (confirm(`Confermi riassegnazione a ${e.target.value}?`)) {
                        await service.updateRepairFields(repair.id, {
                          assignedTo: e.target.value,
                          assignmentHistory: [
                            ...(repair.assignmentHistory || []),
                            { assignedTo: e.target.value, date: new Date().toISOString(), by: profile.username || profile.email }
                          ]
                        });
                        setIsReassigning(false);
                        handleReload();
                        load();
                      }
                    }}
                    defaultValue=""
                  >
                    <option value="" disabled>Seleziona...</option>
                    {userList.map(u => (
                      <option key={u.uid} value={u.username || u.email}>{u.username || u.email} ({u.role})</option>
                    ))}
                  </select>
                </div>
                <button onClick={() => setIsReassigning(false)} className="w-full py-2 border rounded-lg hover:bg-gray-100 dark:hover:bg-slate-700">Annulla</button>
              </div>
            </div>
          </div>
        )
      }

      {/* RMA MODAL */}
      {
        rmaMode && (
          <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
            <div className="bg-white dark:bg-slate-800 p-6 rounded-xl max-w-md w-full shadow-2xl animate-fade-in-up">
              <h3 className="text-xl font-bold mb-4 flex items-center gap-2"><ExternalLink /> Gestione RMA Esterno</h3>
              <div className="space-y-4">
                <div>
                  <label className="label">Laboratorio Esterno</label>
                  <select className="input" value={rmaForm.serviceName} onChange={e => setRmaForm({ ...rmaForm, serviceName: e.target.value })}>
                    <option value="">Seleziona...</option>
                    {(masterData?.suppliers_outbound || ['Apple Support', 'Dell Service', 'Laboratorio Partner']).map(s => <option key={s} value={s}>{s}</option>)}
                  </select>
                </div>
                <div>
                  <label className="label">Codice Tracking / RMA</label>
                  <input type="text" className="input" placeholder="ES. RMA-2025-998" value={rmaForm.tracking} onChange={e => setRmaForm({ ...rmaForm, tracking: e.target.value })} />
                </div>
                <div>
                  <label className="label">Note Spedizione</label>
                  <textarea className="input" rows={2} value={rmaForm.notes} onChange={e => setRmaForm({ ...rmaForm, notes: e.target.value })}></textarea>
                </div>
                <div className="flex gap-2 pt-2">
                  <button onClick={() => setRmaMode(false)} className="flex-1 py-2 border rounded-lg hover:bg-gray-100">Annulla</button>
                  <button onClick={submitRMA} className="flex-1 py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 font-bold">Conferma Spedizione</button>
                </div>
              </div>
            </div>
          </div>
        )
      }
    </div >
  );
}

// Helpers...
function DateRow({ label, date, highlight }) {
  if (!date) return null;
  return <div className={`flex justify-between text-sm ${highlight ? 'text-indigo-600 font-bold' : 'text-gray-600 dark:text-gray-400'}`}><span>{label}</span><span>{formatDateTime(date, false)}</span></div>;
}
function ActionButton({ label, onClick, primary, className }) {
  return <button onClick={onClick} className={`py-3 rounded-xl font-bold transition-all ${primary ? 'bg-indigo-600 text-white hover:bg-indigo-700' : 'bg-white border border-gray-300 text-gray-700 hover:bg-gray-50'} ${className}`}>{label}</button>;
}
function UserBadge({ role }) {
  const labels = {
    manager: 'Manager',
    head_tech: 'Resp. Operativo',
    logistics: 'Resp. Logistico',
    tech: 'Tecnico'
  };
  return <span className="capitalize">{labels[role] || role}</span>;
}

// Helpers for date
const dateToStr = (d) => d?.toDate?.()?.toISOString() || d;
const Badge = ({ status }) => {
  const config = STATUS_FLOW[status] || STATUS_FLOW['Ingresso'];
  return <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${config.color}`}>{status}</span>;
}

const checkSLA = (repair, config) => {
  if (!config) return false;
  const hours = config[repair.status];
  if (!hours || hours <= 0) return false;

  const limit = hours * 60 * 60 * 1000;

  // Use last timeline entry or lastUpdate
  let startTime = repair.lastUpdate ? new Date(repair.lastUpdate.toDate ? repair.lastUpdate.toDate() : repair.lastUpdate).getTime() : 0;

  if (repair.timeline && repair.timeline.length > 0) {
    const entry = [...repair.timeline].reverse().find(e => e.status === repair.status);
    if (entry) startTime = new Date(entry.date).getTime();
  }

  const elapsed = new Date().getTime() - startTime;
  return elapsed > limit;
};

const StatusCard = ({ label, count, variant, icon: Icon, onClick, isActive }) => {
  const colors = {
    blue: "bg-blue-100 dark:bg-blue-500/20 text-blue-700 dark:text-blue-300",
    indigo: "bg-indigo-100 dark:bg-indigo-500/20 text-indigo-700 dark:text-indigo-300",
    orange: "bg-orange-100 dark:bg-orange-500/20 text-orange-700 dark:text-orange-300",
    emerald: "bg-emerald-100 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300",
    red: "bg-red-100 dark:bg-red-500/20 text-red-700 dark:text-red-300",
    gray: "bg-gray-100 dark:bg-gray-500/20 text-gray-700 dark:text-gray-300"
  };
  const colorClass = colors[variant] || colors.blue;

  return (
    <div
      onClick={onClick}
      className={`bg-white dark:bg-slate-800 p-3 rounded-xl border shadow-sm flex items-center justify-between cursor-pointer transition-all hover:shadow-md active:scale-95
        ${isActive ? 'ring-2 ring-indigo-500 border-indigo-500 dark:border-indigo-400' : 'border-gray-200 dark:border-slate-700'}
      `}
    >
      <div className="min-w-0 flex-1">
        <p className="text-[9px] font-extrabold text-gray-400 uppercase tracking-widest truncate">{label}</p>
        <p className="text-lg font-bold text-gray-800 dark:text-white mt-0 leading-tight">{count}</p>
      </div>
      <div className={`p-2 rounded-lg ${colorClass} shrink-0 ml-2`}>
        <Icon size={20} />
      </div>
    </div>
  );
};

// --- FEATURES: DATA TABLE (Optimized for High Volume) ---

function OperatorTable({ onAdd, onSelect, slaConfig }) {
  const { profile } = useContext(AuthContext);
  const [repairs, setRepairs] = useState([]);
  const [backlogExportBusy, setBacklogExportBusy] = useState(false);
  const [backlogExportMessage, setBacklogExportMessage] = useState('');
  const [backlogExportError, setBacklogExportError] = useState('');
  const backlogExportCancelled = useRef(false);
  const [filter, setFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState(null);
  const [sortConfig, setSortConfig] = useState({key:'dateIn', direction:'desc'});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [countError, setCountError] = useState('');
  const [globalCounts, setGlobalCounts] = useState(null);
  const [countsLoading, setCountsLoading] = useState(true);
  const [pageCursors, setPageCursors] = useState([null]);
  const [hasNext, setHasNext] = useState(false);
  const [nextCursor, setNextCursor] = useState(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [exactType, setExactType] = useState('tag');
  const [exactText, setExactText] = useState('');
  const [exactMatches, setExactMatches] = useState(null);
  const [exactLoading, setExactLoading] = useState(false);
  const [exactError, setExactError] = useState('');

  // Only dateIn is globally sortable with the initial server query.
  // For TODAY, Firestore sorts by dateOut because it filters dateOut.
  const dateDirection = sortConfig.key === 'dateIn' ? sortConfig.direction : 'desc';
  const pageNumber = pageCursors.length;
  const activeCursor = pageCursors[pageCursors.length-1];

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError('');
    setRepairs([]);
    setHasNext(false);
    setNextCursor(null);
    service.getRepairPage({
      statusFilter, cursor:activeCursor,
      pageSize:REPAIR_PAGE_SIZE, direction:dateDirection
    }).then(result=>{
      if(!active)return;
      setRepairs(result.rows);
      setHasNext(result.hasNext);
      setNextCursor(result.cursor);
    }).catch(err=>{
      if(!active)return;
      console.error('Errore caricamento pagina:',err);
      setLoadError(err?.code === 'failed-precondition'
        ? 'Indice Firestore richiesto: creare l\'indice indicato nella console. Nessuna scansione integrale alternativa verra\' avviata.'
        : (err?.message || 'Impossibile caricare la pagina'));
    }).finally(()=>{if(active)setLoading(false);});
    return ()=>{active=false;};
  },[statusFilter,activeCursor,dateDirection,reloadToken]);

  useEffect(()=>{
    let active=true;
    setCountsLoading(true);
    setCountError('');
    service.getRepairGlobalCounts(reloadToken>0).then(counts=>{
      if(active)setGlobalCounts(counts);
    }).catch(err=>{
      if(!active)return;
      console.error('Errore conteggi Firestore:',err);
      setCountError('Conteggi globali temporaneamente non disponibili. Non vengono stimati dalla pagina.');
      setGlobalCounts(null);
    }).finally(()=>{if(active)setCountsLoading(false);});
    return ()=>{active=false;};
  },[reloadToken]);

  const loadData = () => {
    setPageCursors([null]);
    setReloadToken(x=>x+1);
  };

  const chooseStatus = value=>{
    setStatusFilter(previous => previous===value ? null : value);
    setPageCursors([null]);
    setFilter('');
    setExactMatches(null);
    setExactError('');
    setSortConfig({key:'dateIn',direction:'desc'});
  };

  // This is intentionally a page-only search. Full-text global search needs
  // a separate search index, otherwise it would silently omit matching rows.
  const filtered=repairs.filter(r=>{
    const term=filter.toLowerCase().trim();
    if(!term)return true;
    return [
      r.serial,r.model,r.id,r.tag,r.category,r.status,r.faultDeclared,
      r.assignedTo
    ].some(value=>String(value||'').toLowerCase().includes(term));
  });

  const emptyCount={
    total:'—', ingresso:'—', diagnosi:'—', processing:'—', parts:'—',
    completed:'—', staging:'—', urgent:'—',today:'—', returned:'—',cancelled:'—'
  };
  const stats=globalCounts || emptyCount;

  const handleSort = (key) => {
    const direction = sortConfig.key===key && sortConfig.direction==='asc'
      ? 'desc' : 'asc';
    if(key==='dateIn' || (sortConfig.key==='dateIn' && sortConfig.direction==='asc'))
      setPageCursors([null]); // reset when server sort direction changes
    setSortConfig({key,direction});
  };

  const sortedRepairs = useMemo(()=>{
    const items=[...filtered];
    // Firestore has already sorted the page by dateIn/dateOut.
    // For other fields sorting applies ONLY within the loaded page.
    if(sortConfig.key==='dateIn')return items;
    items.sort((a,b)=>{
      let av=a[sortConfig.key]??'';
      let bv=b[sortConfig.key]??'';
      if(typeof av==='string')av=av.toLowerCase();
      if(typeof bv==='string')bv=bv.toLowerCase();
      const sign=av<bv?-1:av>bv?1:0;
      return sortConfig.direction==='asc'?sign:-sign;
    });
    return items;
  },[filtered,sortConfig]);

  const SortIcon=({column})=>{
    if(sortConfig.key!==column)return <MoreVertical size={14} className="opacity-20" />;
    return sortConfig.direction==='asc'
      ? <ArrowUp size={14} className="text-indigo-500" />
      : <ArrowDown size={14} className="text-indigo-500" />;
  };

  const SortHeader=({label,column,className=''})=>(
    <th
      className={`p-4 border-b dark:border-slate-700 cursor-pointer hover:bg-gray-100 dark:hover:bg-slate-800 transition-colors select-none group ${className}`}
      onClick={()=>handleSort(column)}
      title={column==='dateIn'
        ? 'Ordine globale per data ingresso (nel filtro OGGI: data chiusura)'
        : 'Ordinamento della pagina corrente, non dell’intero archivio'}
    >
      <div className="flex items-center gap-2">
        {label}
        <SortIcon column={column} />
      </div>
    </th>
  );

  const previousPage=()=>{
    if(loading || pageCursors.length===1)return;
    setPageCursors(old=>old.slice(0,-1));
  };
  const nextPage=()=>{
    if(loading || !hasNext || !nextCursor)return;
    setPageCursors(old=>[...old,nextCursor]);
  };

  const runExactSearch = async (event) => {
    event?.preventDefault?.();
    const term=exactText.trim();
    if(!term)return;
    setExactLoading(true);setExactMatches(null);setExactError('');
    try {
      let rows;
      if(exactType==='id') {
        const match=await service.getRepairById(term);
        rows=match?[match]:[];
      }else if(exactType==='serial'){
        rows=await service.getRepairsBySerial(term);
      }else{
        rows=await service.getRepairsByTag(term);
      }
      rows.sort((a,b)=>new Date(b.dateIn||0)-new Date(a.dateIn||0));
      setExactMatches(rows);
    }catch(err){
      console.error('Ricerca esatta archivio:',err);
      setExactError(err?.message || 'Ricerca non riuscita');
    }finally{setExactLoading(false);}
  };

  const downloadTotalBacklog = async () => {
    if (profile?.role !== 'manager' || backlogExportBusy) return;
    if (!window.confirm(
      'Scaricare il BACKLOG TOTALE (tutte le lavorazioni non concluse)? ' +
      'Il sistema controllerà il numero totale e leggerà una sola volta fino a 6.000 lavorazioni ' +
      'in pagine da 200: questa operazione consuma quota Firestore. ' +
      'Il CSV contiene dati operativi riservati. Procedere?'
    )) return;
    backlogExportCancelled.current = false;
    setBacklogExportBusy(true);
    setBacklogExportError('');
    setBacklogExportMessage('Controllo archivio e avvio estrazione...');
    try {
      // Manual, capped, counted and paginated: no automatic full scans.
      const source = await service.exportRepairArchive({
        onProgress: (done, total) => setBacklogExportMessage(
          'Lavorazioni lette: ' + done + ' / ' + total
        ),
        shouldCancel: () => backlogExportCancelled.current
      });
      if (backlogExportCancelled.current) throw new Error('Estrazione annullata.');
      const { csv, backlogRecordCount, sourceRecordCount, unknownStatuses } = createTotalBacklogCsv(source);
      if (backlogRecordCount === 0) {
        setBacklogExportMessage('Nessuna lavorazione aperta (' + sourceRecordCount + ' record verificati).');
        return;
      }
      const filenameStamp = source.generatedAt.replace(/\D/g, '').slice(0, 14);
      downloadCsvText(csv, 'techlab_backlog_totale_' + filenameStamp + '.csv');
      const issue = unknownStatuses.length
        ? ' Attenzione: presenti stati non riconosciuti: ' + unknownStatuses.join(', ') + '.'
        : '';
      setBacklogExportMessage(
        'Backlog scaricato: ' + backlogRecordCount +
        ' lavorazioni aperte su ' + sourceRecordCount +
        ' record. Acquisizione: ' + new Date(source.generatedAt).toLocaleString('it-IT') + '.' + issue
      );
    } catch (error) {
      console.error('Download backlog totale non riuscito:', error);
      setBacklogExportError(error?.message || 'Impossibile scaricare il backlog totale.');
      setBacklogExportMessage('');
    } finally {
      setBacklogExportBusy(false);
    }
  };

  const downloadFilteredCSV = () => {
    if (sortedRepairs.length === 0) return alert('Nessun dato da esportare!');

    // Using standard KPI field structure
    const headers = [
      'ID Lavorazione', 'Tag', 'Categoria', 'Modello', 'Seriale',
      'Stato', 'Data Ingresso', 'Data Inizio Lavorazione',
      'Data Inizio Staging', 'Data Attesa Parti', 'Data Ripresa Lavorazione',
      'Data Rientro RMA', 'Data Chiusura', 'Guasto Dichiarato',
      'Rientro da Staging', 'Diagnosi / Note Tecnico', 'Ricambi Utilizzati',
      'Assegnato A', 'Urgente', 'Alimentatore', 'Dettagli RMA (Ticket/Data/Note)',
      'Cronologia Stati (Stato:Data)'
    ];

    const escape = (text) => {
      if (text === null || text === undefined || text === '') return '""';
      const str = String(text).replace(/"/g, '""').replace(/\n/g, ' ');
      return `"${str}"`;
    };

    const rows = sortedRepairs.map(r => {
      const stagingEvent = r.timeline?.find(t => t.status === 'Staging');
      return [
        r.id,
        r.tag,
        r.category || 'Altro',
        r.model,
        r.serial,
        r.status,
        formatDateTime(r.dateIn, true),
        r.dateStart ? formatDateTime(r.dateStart, true) : '',
        stagingEvent ? formatDateTime(stagingEvent.date, true) : '',
        r.datePartsMissing ? formatDateTime(r.datePartsMissing, true) : '',
        r.dateResume ? formatDateTime(r.dateResume, true) : '',
        r.dateRmaReturn ? formatDateTime(r.dateRmaReturn, true) : '',
        r.dateOut ? formatDateTime(r.dateOut, true) : '',
        r.faultDeclared,
        r.stagingReturn ? 'SI' : 'NO',
        r.techNotes || '',
        r.replacedParts ? r.replacedParts.join(', ') : '',
        r.assignedTo || '',
        r.priorityClaim ? 'SI' : 'NO',
        r.hasPowerSupply ? 'SI' : 'NO',
        r.rmaInfo ? `Ticket: ${r.rmaInfo.ticket || '-'} | Data Invio: ${r.rmaInfo.dateSent ? formatDateTime(r.rmaInfo.dateSent, false) : '-'} | Note: ${r.rmaInfo.notes || '-'}` : '',
        r.timeline && r.timeline.length > 0 ? r.timeline.map(t => `${t.status} (${formatDateTime(t.date, true)})`).join(' -> ') : ''
      ].map(escape).join(';');
    });

    const csvContent = '\uFEFF' + [headers.map(escape).join(';'), ...rows].join('\r\n');
    const nowStr = formatDateTime(new Date().toISOString(), true).replace(/[\s/:]/g, '_');
    downloadCsvText(csvContent, 'techlab_dashboard_pagina_' + pageNumber + '_' + nowStr + '.csv');
  };

  return (
    <div className="flex flex-col h-full space-y-4">

      {/* KPI CARDS (V3 Feature) */}
      {/* KPI CARDS (V3 Feature) */}
      {/* KPI CARDS (V3 Feature) */}
      <div className="flex flex-row w-full gap-2 overflow-x-auto pb-1">
        <div className="flex-1 min-w-[100px] max-w-[200px]">
          <StatusCard
            label="In Entrata"
            count={stats.ingresso}
            variant="blue"
            icon={Package}
            isActive={statusFilter === 'Ingresso'}
            onClick={() => chooseStatus('Ingresso')}
          />
        </div>
        <div className="flex-1 min-w-[100px] max-w-[200px]">
          <StatusCard
            label="Diagnosi"
            count={stats.diagnosi}
            variant="purple"
            icon={Activity}
            isActive={statusFilter === 'Diagnosi'}
            onClick={() => chooseStatus('Diagnosi')}
          />
        </div>
        <div className="flex-1 min-w-[100px] max-w-[200px]">
          <StatusCard
            label="In Lavorazione"
            count={stats.processing}
            variant="indigo" // Changed to indigo/amber to match flow or distinct
            icon={Wrench}
            isActive={statusFilter === 'In Lavorazione'}
            onClick={() => chooseStatus('In Lavorazione')}
          />
        </div>
        <div className="flex-1 min-w-[100px] max-w-[200px]">
          <StatusCard
            label="Attesa Parti"
            count={stats.parts}
            variant="orange"
            icon={Clock}
            isActive={statusFilter === 'Attesa Parti'}
            onClick={() => chooseStatus('Attesa Parti')}
          />
        </div>
        <div className="flex-1 min-w-[100px] max-w-[200px]">
          <StatusCard
            label="Rip. Oggi"
            count={stats.today}
            variant="emerald"
            icon={Zap}
            isActive={statusFilter === 'TODAY'}
            onClick={() => chooseStatus('TODAY')}
          />
        </div>
        <div className="flex-1 min-w-[100px] max-w-[200px]">
          <StatusCard
            label="Riparati"
            count={stats.completed}
            variant="emerald"
            icon={CheckCircle}
            isActive={statusFilter === 'Riparato'}
            onClick={() => chooseStatus('Riparato')}
          />
        </div>
        <div className="flex-1 min-w-[100px] max-w-[200px]">
          <StatusCard
            label="Urgenti"
            count={stats.urgent}
            variant="red"
            icon={AlertTriangle}
            isActive={statusFilter === 'URGENT'}
            onClick={() => chooseStatus('URGENT')}
          />
        </div>
        <div className="flex-1 min-w-[100px] max-w-[200px]">
          <StatusCard
            label="Staging"
            count={stats.staging}
            variant="cyan"
            icon={LayoutGrid}
            isActive={statusFilter === 'Staging'}
            onClick={() => chooseStatus('Staging')}
          />
        </div>
        <div className="flex-1 min-w-[100px] max-w-[200px]">
          <StatusCard
            label="Annullati"
            count={stats.cancelled}
            variant="red"
            icon={XCircle}
            isActive={statusFilter === 'Annullato'}
            onClick={() => chooseStatus('Annullato')}
          />
        </div>
        <div className="flex-1 min-w-[100px] max-w-[200px]">
          <StatusCard
            label="Resi"
            count={stats.returned || 0}
            variant="gray"
            icon={RotateCcw}
            isActive={statusFilter === 'Reso'}
            onClick={() => chooseStatus('Reso')}
          />
        </div>
      </div>

      {/* Esiti globali: non derivano dai documenti della singola pagina. */}
      <div className="text-xs text-gray-500 dark:text-gray-400 flex flex-wrap gap-2 items-center">
        <span className="font-semibold text-indigo-700 dark:text-indigo-300">Totale archivio: {stats.total}</span>
        <span>· conteggi server {countsLoading?'in caricamento':globalCounts?.checkedAt
          ? new Date(globalCounts.checkedAt).toLocaleTimeString('it-IT'):'non disponibili'}</span>
        <span>· vista completa (inclusi Reso e Annullato)</span>
        {countError && <span className="text-red-600">{countError}</span>}
      </div>
      {/* ACTION BAR */}
      <div className="flex flex-col md:flex-row justify-between items-center gap-4 bg-white dark:bg-slate-800 p-4 rounded-xl border border-gray-200 dark:border-slate-700 shadow-sm">
        <div className="relative max-w-md w-full">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={18} />
          <input
            type="text"
            placeholder="Cerca soltanto nella pagina caricata..."
            className="w-full pl-10 pr-4 py-2 bg-gray-50 dark:bg-slate-900 border border-gray-200 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none transition-all dark:text-white"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
        </div>
        <div className="flex flex-wrap items-center justify-end gap-3">
          <button onClick={loadData} className="p-2 text-gray-500 hover:bg-gray-100 dark:hover:bg-slate-700 rounded-lg transition-colors" title="Aggiorna">
            <div className="flex items-center gap-2"><div className={`w-2 h-2 rounded-full ${loading ? 'bg-indigo-500 animate-pulse' : 'bg-green-500'}`} /> Reload</div>
          </button>
          <button onClick={downloadFilteredCSV} className="flex items-center gap-2 px-4 py-2 text-sm font-bold bg-emerald-600 text-white rounded-lg shadow-md shadow-emerald-200 dark:shadow-none hover:bg-emerald-700 transition-colors">
            <Download size={18} /> CSV pagina
          </button>
          <button type="button" onClick={downloadTotalBacklog}
            disabled={backlogExportBusy || profile?.role !== 'manager'}
            title={profile?.role !== 'manager' ? 'Riservato al ruolo Manager' : 'Scarica tutte le lavorazioni ancora aperte, senza limitazioni di pagina'}
            className="flex items-center gap-2 px-4 py-2 text-sm font-bold bg-teal-700 text-white rounded-lg shadow-md hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-40 transition-colors">
            <Download size={18} /> {backlogExportBusy ? 'Estrazione...' : 'Scarica backlog totale'}
          </button>
          {backlogExportBusy && <button type="button" onClick={() => { backlogExportCancelled.current = true; }}
            className="px-3 py-2 rounded-lg text-sm font-semibold bg-amber-100 text-amber-900">
            Interrompi
          </button>}
          <button onClick={onAdd} className="flex items-center gap-2 px-4 py-2 text-sm font-bold bg-indigo-600 text-white rounded-lg shadow-md shadow-indigo-200 dark:shadow-none hover:bg-indigo-700 transition-colors">
            <Plus size={18} /> Nuovo Ingresso
          </button>
        </div>
      </div>


      <div className="text-xs text-slate-500 dark:text-slate-400 px-1">
        {pageLabel({page:pageNumber,shown:repairs.length,hasNext})}.
        Ricerca testuale, CSV pagina e ordinamenti diversi dalla data si applicano solo a questa pagina.
        Scarica backlog totale include invece tutte le lavorazioni aperte, indipendentemente da filtri e paginazione;
        richiede il ruolo Manager e una lettura esplicita controllata del database.
      </div>
      {backlogExportMessage && <div role="status" aria-live="polite" className="text-xs text-teal-700 dark:text-teal-300 px-1">{backlogExportMessage}</div>}
      {backlogExportError && <div role="alert" className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg p-3">{backlogExportError}</div>}
      {loadError && (
        <div role="alert" className="bg-red-50 border border-red-200 text-red-700 p-3 rounded-lg text-sm">
          {loadError}
        </div>
      )}
      <form onSubmit={runExactSearch} className="bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-700 rounded-xl p-3 flex gap-3 flex-wrap items-center">
        <strong className="text-sm text-gray-700 dark:text-gray-200">Ricerca esatta nell'intero archivio</strong>
        <select value={exactType} onChange={e=>{setExactType(e.target.value);setExactMatches(null);}}
          className="border rounded-md px-2 py-2 bg-gray-50 dark:bg-slate-900 dark:text-white text-sm">
          <option value="tag">TAG</option>
          <option value="serial">Seriale</option>
          <option value="id">ID lavorazione</option>
        </select>
        <input value={exactText} onChange={e=>setExactText(e.target.value)}
          placeholder="Inserisci il valore esatto (non parziale)"
          className="flex-1 min-w-[180px] border rounded-md px-3 py-2 bg-gray-50 dark:bg-slate-900 dark:text-white text-sm"/>
        <button type="submit" disabled={exactLoading || !exactText.trim()}
          className="bg-indigo-600 text-white px-3 py-2 rounded-md disabled:opacity-40 text-sm">
          {exactLoading?'Ricerca...':'Cerca archivio'}
        </button>
      </form>
      {exactError && <div role="alert" className="p-3 text-sm text-red-700 bg-red-50 border border-red-200 rounded-md">{exactError}</div>}
      {exactMatches !== null && (
        <div className="bg-indigo-50 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-800 p-3 rounded-lg text-sm">
          <div className="font-semibold mb-2">Ricerca globale esatta: {exactMatches.length} corrispondenze</div>
          {exactMatches.length===0 && <p>Nessun risultato esatto. I TAG/seriali storici con maiuscole miste potrebbero richiedere normalizzazione.</p>}
          {exactMatches.slice(0,100).map(item=>(
            <button key={item.id} onClick={()=>onSelect(item)} type="button"
              className="block text-left w-full border-t border-indigo-200 dark:border-indigo-800 p-2 hover:bg-indigo-100 dark:hover:bg-indigo-900/40">
              <strong>{item.tag || item.id}</strong> · {item.serial || '—'} · {item.model || '—'} · {item.status || '—'}
            </button>
          ))}
          {exactMatches.length>100 && <p>Mostrati i primi 100 risultati; affinare il valore cercato.</p>}
        </div>
      )}
      {/* DATA TABLE */}
      <div className="flex-1 bg-white dark:bg-slate-800 rounded-xl border border-gray-200 dark:border-slate-700 shadow-sm overflow-hidden flex flex-col">
        <div className="overflow-auto flex-1">
          <table className="w-full text-left border-collapse">
            <thead className="bg-gray-50 dark:bg-slate-900 sticky top-0 z-10 text-xs font-bold text-gray-500 uppercase tracking-wider shadow-sm">
              <tr>
                <SortHeader label="Tag Asset" column="tag" />
                <SortHeader label="Categoria" column="category" />
                <SortHeader label="Modello" column="model" />
                <SortHeader label="Data Ingresso" column="dateIn" />
                <SortHeader label="Stato" column="status" className="w-24" />
                <SortHeader label="Tecnico" column="assignedTo" />
                <SortHeader label="Priorità" column="priorityClaim" />
                <SortHeader label="Guasto Dichiarato" column="faultDeclared" />
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 dark:divide-slate-700 text-sm">
              {sortedRepairs.map(row => {
                const isSLAbreached = checkSLA(row, slaConfig);
                return (
                  <tr key={row.id} onClick={() => onSelect(row)} className={`hover:bg-gray-50 dark:hover:bg-slate-700/50 cursor-pointer transition-colors group ${isSLAbreached ? 'bg-red-100 dark:bg-red-900/40 border-l-4 border-red-500' : ''}`}>
                    <td className="p-4 relative">
                      <div className="font-bold text-indigo-600 dark:text-indigo-400">{row.tag || '-'}</div>
                      <div className="text-xs text-gray-500 font-mono mt-0.5 flex items-center gap-1">
                        <Package size={10} /> {row.serial || '-'}
                      </div>
                    </td>
                    <td className="p-4 text-xs text-gray-700 dark:text-gray-300">
                      {row.category}
                    </td>
                    <td className="p-4">
                      <div className="font-bold text-xs text-gray-800 dark:text-white">{row.model}</div>
                    </td>
                    <td className="p-4 text-xs text-gray-600 dark:text-gray-400">
                      {row.dateIn ? formatDateTime(row.dateIn) : '-'}
                    </td>
                    <td className="p-4">
                      <div className="flex items-center gap-2">
                        <Badge status={row.status} />
                        {isSLAbreached && <AlertTriangle size={16} className="text-red-600 animate-pulse" title="Ritardo SLA!" />}
                      </div>
                    </td>
                    <td className="p-4 text-xs font-bold text-indigo-600">
                      {row.assignedTo || '-'}
                    </td>
                    <td className="p-4">
                      {row.priorityClaim && <span className="bg-red-100 text-red-600 text-xs font-bold px-2 py-1 rounded border border-red-200 animate-pulse">URGENTE</span>}
                    </td>
                    <td className="p-4">
                      <div className="max-w-[200px] truncate text-gray-600 dark:text-gray-300" title={row.faultDeclared}>{row.faultDeclared}</div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!loading && filtered.length === 0 && (
            <div className="p-10 text-center text-gray-400">
              Nessuna riparazione trovata.
            </div>
          )}
        </div>
        <div className="flex items-center justify-between gap-3 flex-wrap px-4 py-3 border-t border-gray-200 dark:border-slate-700 bg-gray-50 dark:bg-slate-900/40">
          <div className="text-xs text-gray-500">
            {pageLabel({page:pageNumber,shown:repairs.length,hasNext})}
            {filter && ` · ${sortedRepairs.length} corrispondenze nella pagina`}
          </div>
          <div className="flex gap-2">
            <button disabled={loading || pageNumber===1} onClick={previousPage}
              className="px-3 py-2 text-sm rounded-lg border border-gray-300 dark:border-slate-600 disabled:opacity-40">
              <ChevronLeft size={16} className="inline"/> Precedente
            </button>
            <button disabled={loading || !hasNext} onClick={nextPage}
              className="px-3 py-2 text-sm rounded-lg border border-gray-300 dark:border-slate-600 disabled:opacity-40">
              Successiva <ChevronRight size={16} className="inline"/>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// --- FEATURES: INVENTORY (V4.2) ---
function InventoryView({ masterData, onUpdateMasterData }) {
  const [usedPartsArchive, setUsedPartsArchive] = useState(null);
  const [usedPartsError, setUsedPartsError] = useState('');
  const handlePartsArchiveInput = async event => {
    const file = event.target.files?.[0];
    if (!file) return;
    setUsedPartsError('');
    setUsedPartsArchive(null);
    try {
      if (file.size > 30 * 1024 * 1024) throw new Error('File maggiore di 30 MB.');
      const archive = normalizeRepairArchive(await file.text());
      setUsedPartsArchive(archive);
    } catch (err) { setUsedPartsError(err?.message || 'Errore archivio'); }
    finally { event.target.value = ''; }
  };

  // Inventory State
  // Use a derived state for parts to ensure we always write back to masterData
  const parts = masterData?.inventory || [];
  const updateInventory = (newInv) => onUpdateMasterData({ ...masterData, inventory: newInv });

  const [filter, setFilter] = useState('');
  const [showAdd, setShowAdd] = useState(false);
  const [editingId, setEditingId] = useState(null); // Track if editing
  const [newPart, setNewPart] = useState({ name: '', quantity: 0, min_quantity: 5, category: 'General', compatibleAssetCategory: '', compatibleModelsString: '' });

  const handleAddPart = () => {
    if (!newPart.name) return;

    // Parse compatible models string back to array if needed for storage
    const modelsArray = newPart.compatibleModelsString
      ? newPart.compatibleModelsString.split(',').map(s => s.trim()).filter(Boolean)
      : [];

    const partData = {
      ...newPart,
      compatibleModels: modelsArray
    };
    // remove temp string prop
    delete partData.compatibleModelsString;

    if (editingId) {
      // Update existing
      const updated = parts.map(p => p.id === editingId ? { ...partData, id: editingId } : p);
      updateInventory(updated);
      setEditingId(null);
    } else {
      // Add new
      updateInventory([...parts, { ...partData, id: Date.now() }]);
    }

    setNewPart({ name: '', quantity: 0, min_quantity: 5, category: 'General', compatibleAssetCategory: '', compatibleModelsString: '' });
    setShowAdd(false);
  };

  const startEdit = (part) => {
    setNewPart({
      ...part,
      compatibleModelsString: (part.compatibleModels || []).join(', ')
    });
    setEditingId(part.id);
    setShowAdd(true);
  };

  const updateQty = (id, delta) => {
    const newInv = parts.map(p => p.id === id ? { ...p, quantity: Math.max(0, parseInt(p.quantity) + delta) } : p);
    updateInventory(newInv);
  };

  const exportUsedParts = async () => {
    try {
      const repairs = service.useFirebase ? usedPartsArchive?.repairs : await service.getRepairs();
      if (!repairs) throw new Error('Carica prima il JSON completo esportato dal Manager in Impostazioni.');
      const headers = ['ID Lavorazione', 'Nome Ricambio', 'Data Ingresso', 'Modello'];
      const escape = value => '"' + String(value ?? '').replace(/"/g,'""').replace(/\n/g,' ') + '"';
      const csvRows = [];
      repairs.forEach(repair => {
        if (Array.isArray(repair.replacedParts)) repair.replacedParts.forEach(name => {
          csvRows.push([repair.id,name,repair.dateIn,repair.model].map(escape).join(';'));
        });
      });
      const payload = '\uFEFF' + [headers.map(escape).join(';'), ...csvRows].join('\n');
      const url = URL.createObjectURL(new Blob([payload],{type:'text/csv;charset=utf-8'}));
      const link = document.createElement('a');
      link.href = url;
      link.download = `techlab_used_parts_${new Date().toISOString().split('T')[0]}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (err) { setUsedPartsError(err?.message || 'Report non disponibile'); }
  };

  const handleDelete = (id) => {
    if (confirm("Eliminare questo componente?")) {
      updateInventory(parts.filter(p => p.id !== id));
    }
  };

  const filtered = parts.filter(p => p.name.toLowerCase().includes(filter.toLowerCase()));

  return (
    <div className="flex flex-col h-full bg-white dark:bg-slate-800 rounded-xl shadow p-6 animate-fade-in" >
      {usedPartsError && <p className="text-sm text-red-600 mb-3" role="alert">{usedPartsError}</p>}
      {usedPartsArchive && <p className="text-xs text-slate-500 mb-3">Report ricambi da archivio completo offline: {usedPartsArchive.recordCount} lavorazioni, acquisito il {new Date(usedPartsArchive.generatedAt).toLocaleString('it-IT')}.</p>}
      <div className="flex justify-between items-center mb-6">
        <h2 className="text-xl font-bold flex items-center gap-2">
          <Package className="text-indigo-600" /> Gestione Scorte & Ricambi
        </h2>
        <div className="flex gap-2">
          {service.useFirebase && (
            <label className="cursor-pointer px-4 py-2 bg-indigo-100 text-indigo-800 rounded-lg flex items-center gap-2 text-sm font-medium">
              <Upload size={18} /> Importa archivio JSON
              <input type="file" accept=".json,application/json" onChange={handlePartsArchiveInput} className="hidden" />
            </label>
          )}
          <button onClick={exportUsedParts} disabled={service.useFirebase && !usedPartsArchive}
            className="px-4 py-2 bg-slate-100 text-slate-700 hover:bg-slate-200 disabled:opacity-50 dark:bg-slate-700 dark:text-slate-200 rounded-lg flex items-center gap-2 font-medium transition-colors"
            title="Scarica report ricambi dall'archivio completo, senza query massive">
            <Download size={18} /> Export
          </button>
          <button onClick={() => {
            setNewPart({ name: '', quantity: 0, min_quantity: 5, category: 'General', compatibleAssetCategory: '', compatibleModelsString: '' });
            setEditingId(null);
            setShowAdd(true);
          }} className="btn-primary flex items-center gap-2">
            <Plus size={18} /> Aggiungi Parte
          </button>
        </div>
      </div>

      <div className="mb-6 relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={18} />
        <input
          type="text"
          className="input pl-10"
          placeholder="Cerca ricambio..."
          value={filter}
          onChange={e => setFilter(e.target.value)}
        />
      </div>

      <div className="flex-1 overflow-auto rounded-lg border border-gray-100 dark:border-slate-700">
        <table className="w-full text-left text-sm">
          <thead className="bg-gray-50 dark:bg-slate-900 text-gray-500 uppercase text-xs sticky top-0 z-10">
            <tr>
              <th className="p-3">Nome Ricambio</th>
              <th className="p-3">Categoria</th>
              <th className="p-3 text-center">Quantità</th>
              <th className="p-3 text-center">In Attesa (Claim)</th>
              <th className="p-3 text-center">Soglia Minima</th>
              <th className="p-3 text-right">Azioni</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map(part => {
              const isLow = part.quantity <= part.min_quantity;
              return (
                <tr key={part.id} className={`border-b dark:border-slate-700 hover:bg-gray-50 dark:hover:bg-slate-700/50 ${isLow ? 'bg-red-50/50 dark:bg-red-900/10' : ''}`}>
                  <td className="p-3 font-medium flex items-center gap-2 cursor-pointer hover:text-indigo-600" onClick={() => startEdit(part)}>
                    {part.name}
                    {isLow && <span className="text-xs bg-red-100 text-red-600 px-1.5 rounded animate-pulse">LOW</span>}
                    <span className="text-xs text-indigo-400 opacity-0 group-hover:opacity-100 ml-2">(Modifica)</span>
                  </td>
                  <td className="p-3 text-gray-500">{part.category}</td>
                  <td className="p-3 text-center">
                    <div className="flex items-center justify-center gap-2">
                      <button onClick={() => updateQty(part.id, -1)} className="p-1 hover:bg-gray-200 rounded text-gray-500"><Minus size={14} /></button>
                      <span className={`font-bold w-12 text-center ${isLow ? 'text-red-600' : 'text-gray-700 dark:text-gray-200'}`}>{part.quantity}</span>
                      <button onClick={() => updateQty(part.id, 1)} className="p-1 hover:bg-gray-200 rounded text-gray-500"><Plus size={14} /></button>
                    </div>
                  </td>
                  <td className="p-3 text-center">
                    {part.claim > 0 ? (
                      <span className="font-bold text-orange-600 bg-orange-100 dark:bg-orange-900/30 px-2 py-1 rounded">
                        {part.claim}
                      </span>
                    ) : (
                      <span className="text-gray-400">-</span>
                    )}
                  </td>
                  <td className="p-3 text-center text-gray-400">{part.min_quantity}</td>
                  <td className="p-3 text-right">
                    <button onClick={() => handleDelete(part.id)} className="text-red-400 hover:text-red-600 p-2"><Trash2 size={16} /></button>
                  </td>
                </tr>
              );
            })}
            {filtered.length === 0 && <tr><td colSpan="5" className="p-8 text-center text-gray-400">Nessun ricambio trovato.</td></tr>}
          </tbody>
        </table>
      </div>

      {
        showAdd && (
          <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 animate-fade-in">
            <div className="bg-white dark:bg-slate-800 p-0 rounded-2xl w-full max-w-5xl shadow-2xl animate-fade-in-up overflow-hidden flex flex-col md:flex-row h-[85vh] md:h-auto border border-gray-700/50">
              {/* Left Col: Basic Info */}
              <div className="p-8 md:w-1/2 space-y-5 overflow-y-auto">
                <h3 className="font-bold text-xl mb-1 flex items-center gap-2 text-indigo-700 dark:text-indigo-400">
                  {editingId ? <Wrench size={20} /> : <PlusCircle size={20} />}
                  {editingId ? 'Modifica Ricambio' : 'Nuovo Ricambio'}
                </h3>
                <p className="text-xs text-gray-400 mb-4">{editingId ? 'Aggiorna i dettagli dello stock.' : 'Inserisci i dettagli del componente nel magazzino.'}</p>

                {editingId && (
                  <div className="p-3 bg-orange-50 border border-orange-200 rounded-lg text-xs text-orange-800 mb-4">
                    <strong>Attenzione:</strong> Rinominare il ricambio non aggiornerà lo storico delle riparazioni passate.
                  </div>
                )}

                <div className="space-y-4">
                  <div>
                    <label className="label text-xs uppercase tracking-wider text-gray-500 font-bold mb-1">Nome Componente</label>
                    <input type="text" className="input text-base font-bold py-2" autoFocus placeholder="Es. Display OLED 14" value={newPart.name} onChange={e => setNewPart({ ...newPart, name: e.target.value })} />
                  </div>
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <label className="label text-xs uppercase tracking-wider text-gray-500 font-bold mb-1">Quantità Iniziale</label>
                      <input type="number" className="input font-mono text-sm py-2" value={newPart.quantity} onChange={e => setNewPart({ ...newPart, quantity: parseInt(e.target.value) })} />
                    </div>
                    <div>
                      <label className="label text-xs uppercase tracking-wider text-gray-500 font-bold mb-1">Soglia Alert</label>
                      <input type="number" className="input font-mono text-sm text-red-600 py-2" value={newPart.min_quantity} onChange={e => setNewPart({ ...newPart, min_quantity: parseInt(e.target.value) })} />
                    </div>
                  </div>
                  <div>
                    <label className="label text-xs uppercase tracking-wider text-gray-500 font-bold mb-1">Categoria Ricambio</label>
                    <select className="input text-sm py-2" value={newPart.category} onChange={e => setNewPart({ ...newPart, category: e.target.value })}>
                      {(masterData?.partCategories || ['General']).map(c => <option key={c}>{c}</option>)}
                    </select>
                  </div>
                </div>
              </div>

              {/* Right Col: Compatibility */}
              <div className="p-8 md:w-1/2 bg-gray-50 dark:bg-slate-900/50 border-l border-gray-100 dark:border-slate-700 flex flex-col overflow-y-auto">
                <h4 className="text-base font-bold text-gray-700 dark:text-gray-300 mb-4 flex items-center gap-2"><Link size={16} /> Compatibilità Asset</h4>

                <div className="space-y-4 flex-1">
                  <div>
                    <label className="label text-xs uppercase tracking-wider text-gray-500 font-bold mb-1">Categoria Asset Correlata</label>
                    <select className="input text-sm py-2" value={newPart.compatibleAssetCategory} onChange={e => setNewPart({ ...newPart, compatibleAssetCategory: e.target.value, compatibleModelsString: '' })}>
                      <option value="">Universale (Tutti gli asset)</option>
                      {(masterData?.categories || []).map(c => <option key={c}>{c}</option>)}
                    </select>
                    <p className="text-[10px] text-gray-400 mt-1.5">Se "Universale", il ricambio sarà visibile per qualsiasi riparazione.</p>
                  </div>

                  {newPart.compatibleAssetCategory && (
                    <div>
                      <label className="label text-xs uppercase tracking-wider text-gray-500 font-bold mb-1">Modelli Compatibili</label>
                      <div className="border border-gray-200 dark:border-slate-700 rounded-lg max-h-52 overflow-y-auto p-2 bg-white dark:bg-slate-900 shadow-inner">
                        {newPart.compatibleAssetCategory ? (
                          (masterData?.models?.[newPart.compatibleAssetCategory] || []).length > 0 ? (
                            (masterData.models[newPart.compatibleAssetCategory]).map(model => (
                              <label key={model} className="flex items-center gap-2 p-1.5 hover:bg-indigo-50 dark:hover:bg-slate-800 rounded transition-colors cursor-pointer border-b border-transparent hover:border-indigo-100 last:border-0">
                                <input
                                  type="checkbox"
                                  checked={newPart.compatibleModelsString?.split(',').map(s => s.trim()).includes(model)}
                                  onChange={(e) => {
                                    let current = newPart.compatibleModelsString ? newPart.compatibleModelsString.split(',').map(s => s.trim()).filter(Boolean) : [];
                                    if (e.target.checked) {
                                      current.push(model);
                                    } else {
                                      current = current.filter(m => m !== model);
                                    }
                                    setNewPart({ ...newPart, compatibleModelsString: current.join(', ') });
                                  }}
                                  className="w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500 border-gray-300"
                                />
                                <span className="text-xs font-medium text-gray-700 dark:text-gray-300">{model}</span>
                              </label>
                            ))
                          ) : <p className="text-xs text-gray-400 p-2 italic text-center">Nessun modello definito.</p>
                        ) : (
                          <p className="text-xs text-gray-400 p-2 italic text-center">Seleziona una Categoria.</p>
                        )}
                      </div>
                      <p className="text-[10px] text-gray-400 mt-1.5">* Se nessuno selezionato, vale per TUTTI i modelli della categoria.</p>
                    </div>
                  )}
                </div>
                <div className="flex gap-3 pt-6 mt-auto">
                  <button onClick={() => setShowAdd(false)} className="flex-1 py-2.5 text-sm border border-gray-300 dark:border-slate-600 text-gray-600 dark:text-gray-300 rounded-lg hover:bg-gray-100 dark:hover:bg-slate-700 font-bold transition-colors">Annulla</button>
                  <button onClick={handleAddPart} className="flex-1 py-2.5 text-sm bg-indigo-600 text-white rounded-lg font-bold hover:bg-indigo-700 shadow-md shadow-indigo-200 dark:shadow-none transition-transform active:scale-95">
                    {editingId ? 'Salva Modifiche' : 'Salva Ricambio'}
                  </button>
                </div>
              </div>
            </div>
          </div>

        )
      }
    </div >
  );
}



function NewRepairForm({ onCancel, onSuccess, assignRules, masterData }) {
  const settings = masterData || { categories: [], models: [], suppliers: [], customers: [] }; // settings.models can now be Array OR Object
  const [formData, setFormData] = useState({
    tag: '',
    category: settings.categories?.[0] || 'Laptop',
    model: '',
    serial: '',
    supplier: '',
    faultDeclared: '',
    notes: '',
    technician: '',
    hasPowerSupply: false
  });

  const [duplicateAlert, setDuplicateAlert] = useState(null);
  const [duplicateCheckError, setDuplicateCheckError] = useState(false);
  const [confirmedReentryTag, setConfirmedReentryTag] = useState(null);
  const [maglaserData, setMaglaserData] = useState(null); // V4.8 Maglaser Verify

  // Derived state for models based on selected category
  const availableModels = useMemo(() => {
    const rawModels = settings.models || [];
    if (Array.isArray(rawModels)) return rawModels; // Legacy support
    return rawModels[formData.category] || []; // New Structure
  }, [settings.models, formData.category]);

  const handleChange = (e) => {
    const { name, value, type, checked } = e.target;
    setFormData(prev => ({
      ...prev,
      [name]: type === 'checkbox' ? checked : value
    }));
  };

  const handleTagBlur = async (e) => {
    const tag = e.target.value.trim();
    if (!tag) {
      setMaglaserData(null);
      return;
    }

    // 1. Indexed TAG lookup; never load thousands of repairs on blur.
    try {
      const existing = await service.getRepairsByTag(tag);
      setDuplicateCheckError(false);
      if (existing.length > 0 && confirmedReentryTag !== canonicalTag(tag)) {
        const sorted = existing.sort((a, b) => new Date(b.dateIn || 0) - new Date(a.dateIn || 0));
        setDuplicateAlert(sorted[0]);
      } else {
        setDuplicateAlert(null);
      }
    } catch (error) {
      console.error('Controllo TAG non riuscito:', error);
      setDuplicateCheckError(true);
      setDuplicateAlert(null);
      // Fail closed: disable submit rather than bypassing duplicate checks.
    }

    // 2. Check Maglaser Collection (V4.8)
    try {
      if (service.useFirebase) {
        const docRef = doc(db, "maglaser", tag.toUpperCase());
        const snap = await getDoc(docRef);
        if (snap.exists()) {
          setMaglaserData(snap.data());
        } else {
          setMaglaserData(null);
        }
      }
    } catch (err) {
      console.error("Maglaser fetch error:", err);
    }
  };

  const handleDuplicateResolve = (action) => {
    if (action === 'cancel') {
      setFormData(prev => ({ ...prev, tag: '' }));
      setConfirmedReentryTag(null);
    } else {
      setConfirmedReentryTag(canonicalTag(formData.tag));
    }
    setDuplicateAlert(null);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (duplicateCheckError) {
      alert('Verifica TAG non disponibile: il salvataggio e stato sospeso per evitare duplicati. Riprova.');
      return;
    }
    try {
      // Verify again at save time: blur could have been skipped or still be pending.
      const matches = await service.getRepairsByTag(formData.tag);
      if (matches.length && confirmedReentryTag !== canonicalTag(formData.tag)) {
        matches.sort((a,b)=>new Date(b.dateIn||0)-new Date(a.dateIn||0));
        setDuplicateAlert(matches[0]);
        return;
      }
    } catch (error) {
      setDuplicateCheckError(true);
      console.error('Verifica TAG al salvataggio non riuscita:', error);
      alert('Salvataggio sospeso: impossibile verificare il TAG. Riprova.');
      return;
    }

    // V4.1: Auto Assign Removed. Tickets start as Unassigned.
    // const autoAssignee = assignRules[formData.category] || 'Unassigned';

    await service.addRepair({
      ...formData,
      assignedTo: ''
    });
    onSuccess();
  };

  return (
    <div className="flex flex-col h-full bg-white dark:bg-slate-800 rounded-xl shadow-lg border border-gray-200 dark:border-slate-700 overflow-hidden animate-fade-in-up relative">
      {/* DUPLICATE ALERT MODAL */}
      {duplicateAlert && (
        <div className="absolute inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-800 p-6 rounded-2xl shadow-2xl max-w-md w-full border border-orange-200 dark:border-orange-900 animate-bounce-in">
            <div className="flex flex-col items-center text-center gap-4">
              <div className="p-3 bg-orange-100 dark:bg-orange-900/30 rounded-full text-orange-600 dark:text-orange-400">
                <AlertCircle size={48} />
              </div>
              <h3 className="text-xl font-bold text-gray-800 dark:text-white">Cespite già presente!</h3>
              <p className="text-sm text-gray-500 dark:text-gray-400">
                L'asset <strong>{duplicateAlert.tag}</strong> è già stato registrato nel database.
              </p>

              <div className="bg-gray-50 dark:bg-slate-700/50 p-4 rounded-xl w-full text-left space-y-2 border border-gray-100 dark:border-slate-700">
                <div className="flex justify-between">
                  <span className="text-xs font-bold text-gray-400 uppercase">Ultimo Ingresso</span>
                  <span className="font-mono font-bold">{formatDateTime(duplicateAlert.dateIn, false)}</span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-xs font-bold text-gray-400 uppercase">Stato Attuale</span>
                  <Badge status={duplicateAlert.status} />
                </div>
                <div className="flex justify-between">
                  <span className="text-xs font-bold text-gray-400 uppercase">Modello</span>
                  <span className="text-sm">{duplicateAlert.model}</span>
                </div>
              </div>

              <div className="flex gap-3 w-full mt-2">
                <button
                  onClick={() => handleDuplicateResolve('cancel')}
                  className="flex-1 py-3 px-4 bg-gray-100 hover:bg-gray-200 text-gray-700 font-bold rounded-xl transition-colors"
                >
                  Annulla Inserimento
                </button>
                <button
                  onClick={() => handleDuplicateResolve('continue')}
                  className="flex-1 py-3 px-4 bg-orange-500 hover:bg-orange-600 text-white font-bold rounded-xl shadow-lg shadow-orange-200 dark:shadow-none transition-colors"
                >
                  Continua (Rientro)
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <div className="border-b border-gray-200 dark:border-slate-700 p-6 flex justify-between items-center bg-gray-50 dark:bg-slate-900">
        <h2 className="text-xl font-bold text-gray-800 dark:text-white flex items-center gap-3">
          <div className="bg-indigo-600 text-white p-2 rounded-lg"><Plus size={20} /></div>
          Nuova Registrazione Ingresso
        </h2>
        <button onClick={onCancel} className="p-2 hover:bg-gray-200 dark:hover:bg-slate-700 rounded-full transition-colors">
          <X size={24} className="text-gray-500" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-8">
        <form id="new-repair-form" onSubmit={handleSubmit} className="grid grid-cols-1 md:grid-cols-2 gap-8 max-w-5xl mx-auto">
          {/* LEFT COLUMN: ASSET & CUSTOMER */}
          <div className="space-y-8">
            {/* 1. ASSET INFO */}
            <div className="space-y-4">
              <h3 className="text-sm font-bold text-gray-400 uppercase tracking-widest border-b pb-2 mb-4">Informazioni Asset</h3>

              <div className="form-group">
                <label className="label">Tag Asset (Obbligatorio)</label>
                <input
                  type="text"
                  name="tag"
                  required
                  className="input font-mono uppercase focus:ring-orange-500"
                  placeholder="INV-2024-001"
                  value={formData.tag}
                  onChange={handleChange}
                  onBlur={handleTagBlur}
                />
              </div>

              {/* V4.8 Maglaser Verified Card */}
              {maglaserData && (
                <div className="p-3 bg-indigo-50/50 dark:bg-indigo-900/20 border border-indigo-200 dark:border-indigo-800/50 rounded-lg shadow-sm relative overflow-hidden animate-fade-in">
                  <div className="absolute top-0 right-0 p-2 opacity-10">
                    <Database size={30} className="text-indigo-600" />
                  </div>
                  <div className="flex items-center gap-2 mb-2 text-indigo-800 dark:text-indigo-300">
                    <CheckCircle size={16} />
                    <span className="text-xs font-bold uppercase tracking-wider">Asset Verificato: Maglaser</span>
                  </div>
                  <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
                    <div className="flex flex-col">
                      <span className="text-gray-400">Modello Maglaser</span>
                      <span className="font-bold text-gray-700 dark:text-gray-200">{maglaserData.model || '-'}</span>
                    </div>
                    <div className="flex flex-col">
                      <span className="text-gray-400">Data Stato</span>
                      <span className="font-bold text-gray-700 dark:text-gray-200">{maglaserData.statusDate ? formatDateTime(maglaserData.statusDate, false) : '-'}</span>
                    </div>
                    <div className="flex flex-col">
                      <span className="text-gray-400">Ambito</span>
                      <span className="font-bold text-gray-700 dark:text-gray-200">{maglaserData.scope || '-'}</span>
                    </div>
                    <div className="flex flex-col">
                      <span className="text-gray-400">Stato Secondario</span>
                      <span className="font-bold text-gray-700 dark:text-gray-200">{maglaserData.subStatus || '-'}</span>
                    </div>
                  </div>
                </div>
              )}

              <div className="form-group">
                <label className="label">Seriale (S/N)</label>
                <div className="relative">
                  <input type="text" name="serial" value={formData.serial} onChange={handleChange} className="input font-mono pl-10" placeholder="Scansiona o digita..." />
                  <Camera className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={18} />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="form-group">
                  <label className="label">Categoria</label>
                  <select name="category" value={formData.category} onChange={handleChange} className="input">
                    {(settings.categories || []).map(c => <option key={c} value={c}>{c}</option>)}
                  </select>
                </div>
                <div className="form-group">
                  <label className="label">Modello</label>
                  <select name="model" value={formData.model} onChange={handleChange} className="input">
                    <option value="">Seleziona...</option>
                    {availableModels.map(m => <option key={m} value={m}>{m}</option>)}
                  </select>
                </div>
              </div>
            </div>

            {/* 2. CUSTOMER INFO (Moved to Left) */}
            <div className="space-y-4">
              <h3 className="text-sm font-bold text-gray-400 uppercase tracking-widest border-b pb-2 mb-4">Cliente e Mittente</h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="form-group">
                  <label className="label">Fornitore</label>
                  <select name="supplier" value={formData.supplier} onChange={handleChange} className="input">
                    <option value="">Seleziona...</option>
                    {(settings.suppliers_inbound || []).map(s => <option key={s} value={s}>{s}</option>)}
                  </select>
                </div>
                <div className="form-group">
                  <label className="label">Cliente Finale</label>
                  <select name="customer" value={formData.customer} onChange={handleChange} className="input">
                    <option value="">Seleziona...</option>
                    {(settings.customers || []).map(c => <option key={c} value={c}>{c}</option>)}
                  </select>
                </div>
              </div>
            </div>
          </div>

          {/* RIGHT COLUMN: FAULT DETAILS */}
          <div className="space-y-6">
            <h3 className="text-sm font-bold text-gray-400 uppercase tracking-widest border-b pb-2 mb-4">Dettagli Guasto</h3>
            <div className="form-group">
              <label className="label">Difetto Dichiarato</label>
              <textarea name="faultDeclared" required value={formData.faultDeclared} onChange={handleChange} rows={6} className="input" placeholder="Descrivi dettagliatamente il problema segnalato..."></textarea>
            </div>
            <div className="form-group">
              <label className="flex items-center gap-3 p-3 bg-gray-50 dark:bg-slate-700/50 rounded-lg border border-gray-200 dark:border-slate-700 cursor-pointer">
                <input type="checkbox" name="hasPowerSupply" checked={formData.hasPowerSupply} onChange={handleChange} className="w-5 h-5 rounded text-indigo-600 focus:ring-indigo-500" />
                <span className="font-bold text-gray-700 dark:text-gray-200">Alimentatore Incluso</span>
              </label>
            </div>
            <div className="form-group">
              <label className="label">Note Accettazione</label>
              <textarea name="notes" value={formData.notes} onChange={handleChange} rows={4} className="input" placeholder="Eventuali danni estetici, accessori inclusi, etc."></textarea>
            </div>
          </div>
        </form>
      </div>

      <div className="bg-gray-50 dark:bg-slate-900 p-6 border-t border-gray-200 dark:border-slate-700 flex justify-end gap-3">
        <button type="button" onClick={onCancel} className="px-6 py-2 rounded-lg border border-gray-300 dark:border-slate-600 text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-slate-700 font-medium transition-colors">
          Annulla
        </button>
        <button type="submit" form="new-repair-form" className="px-6 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-bold shadow-lg shadow-indigo-200 dark:shadow-none transition-transform active:scale-95">
          Registra Ingresso
        </button>
      </div>
    </div>
  );
}

// --- CUSTOM COMPONENTS ---
const CustomTick = ({ x, y, payload, onClick }) => {
  if (!payload || !payload.value) return null;
  const words = payload.value.split(' ');
  return (
    <g transform={`translate(${x},${y + 15})`} onClick={() => onClick && onClick(payload.value)} style={{ cursor: 'pointer' }}>
      <text x={0} y={0} dy={16} textAnchor="middle" fill="#666" className="text-[10px] hover:font-bold hover:fill-indigo-600 transition-colors">
        {words.map((word, i) => (
          <tspan x={0} dy={i === 0 ? 0 : 12} key={i}>
            {word}
          </tspan>
        ))}
      </text>
    </g>
  );
};

const ClickableTick = ({ x, y, payload, onClick }) => {
  if (!payload || !payload.value) return null;
  return (
    <g transform={`translate(${x},${y})`} onClick={() => onClick && onClick(payload.value)} style={{ cursor: 'pointer' }}>
      <text x={0} y={0} dy={16} textAnchor="middle" fill="#666" className="text-[10px] hover:font-bold hover:fill-indigo-600 transition-colors">
        {payload.value}
      </text>
    </g>
  );
};

// --- REUSABLE: RECIDIVIST COMPARISON MODAL ---
const RecidivistComparisonModal = ({ tag, repairs, onClose }) => {
  if (!tag || !repairs || repairs.length === 0) return null;

  // Filter repairs for this tag and sort by Date In (Newest First)
  const tagRepairs = repairs
    .filter(r => (r.tag || '').toUpperCase() === tag.toUpperCase())
    .sort((a, b) => new Date(b.dateIn || 0) - new Date(a.dateIn || 0));

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 animate-fade-in" onClick={onClose}>
      <div className="bg-white dark:bg-slate-800 rounded-xl shadow-2xl max-w-[95vw] w-full max-h-[90vh] flex flex-col overflow-hidden animate-fade-in-up" onClick={e => e.stopPropagation()}>
        <div className="p-6 border-b border-gray-200 dark:border-slate-700 flex justify-between items-center bg-gray-50 dark:bg-slate-900">
          <h2 className="text-xl font-bold flex items-center gap-2 text-gray-800 dark:text-white">
            <Activity className="text-orange-500" />
            Confronto Storico Asset: <span className="font-mono bg-indigo-100 text-indigo-700 px-2 py-1 rounded border border-indigo-200 text-lg">{tag}</span>
            <span className="text-sm font-normal text-gray-500 ml-2">({tagRepairs.length} interventi trovati)</span>
          </h2>
          <button onClick={onClose} className="p-2 hover:bg-gray-200 dark:hover:bg-slate-700 rounded-full transition-colors">
            <X size={24} className="text-gray-500" />
          </button>
        </div>

        <div className="flex-1 overflow-x-auto p-6 bg-gray-100 dark:bg-slate-900/50">
          <div className="flex gap-6 min-w-max pb-4">
            {tagRepairs.map((repair, index) => (
              <div key={repair.id} className="w-96 bg-white dark:bg-slate-800 rounded-xl shadow-md border border-gray-200 dark:border-slate-700 flex flex-col overflow-hidden relative group hover:border-indigo-400 transition-colors">
                {/* Visual Connector Line */}
                {index < tagRepairs.length - 1 && (
                  <div className="absolute top-1/2 -right-6 w-6 h-0.5 bg-gray-300 dark:bg-slate-600 z-0"></div>
                )}

                <div className="p-4 bg-gray-50 dark:bg-slate-700/30 border-b border-gray-100 dark:border-slate-700 flex justify-between items-start">
                  <div>
                    <div className="text-xs font-bold text-gray-400 uppercase mb-1">Data Ingresso</div>
                    <div className="font-bold text-lg text-indigo-600 dark:text-indigo-400">
                      {formatDateTime(repair.dateIn, false)}
                    </div>
                    <div className="text-xs text-gray-400">{repair.dateIn ? formatDateTime(repair.dateIn).split(' ')[1] : ''}</div>
                  </div>
                  <div className="flex flex-col items-end gap-1">
                    <Badge status={repair.status} />
                    <span className="text-xs font-mono text-gray-400">ID: {repair.id.substring(0, 6)}</span>
                  </div>
                </div>

                <div className="p-4 space-y-4 flex-1 overflow-y-auto max-h-[60vh]">
                  <div>
                    <h4 className="text-xs font-bold text-gray-400 uppercase mb-1">Modello & S/N</h4>
                    <div className="font-medium text-sm">{repair.model}</div>
                    <div className="font-mono text-xs text-gray-500 flex items-center gap-1"><Package size={10} /> {repair.serial || '-'}</div>
                  </div>

                  <div className="bg-red-50 dark:bg-red-900/10 p-3 rounded-lg border border-red-100 dark:border-red-900/30">
                    <h4 className="text-xs font-bold text-red-500 uppercase mb-1 flex items-center gap-1"><AlertTriangle size={12} /> Guasto Dichiarato</h4>
                    <p className="text-sm text-gray-700 dark:text-gray-300 italic">"{repair.faultDeclared}"</p>
                  </div>

                  <div>
                    <h4 className="text-xs font-bold text-gray-400 uppercase mb-1 flex items-center gap-1"><Wrench size={12} /> Diagnosi & Note</h4>
                    <p className="text-sm text-gray-600 dark:text-gray-400 whitespace-pre-wrap leading-relaxed max-h-32 overflow-y-auto border p-2 rounded bg-gray-50 dark:bg-slate-900">
                      {repair.techNotes || <span className="text-gray-400 italic">Nessuna nota tecnica.</span>}
                    </p>
                  </div>

                  <div>
                    <h4 className="text-xs font-bold text-gray-400 uppercase mb-1 flex items-center gap-1"><Package size={12} /> Ricambi Utilizzati</h4>
                    {repair.replacedParts && repair.replacedParts.length > 0 ? (
                      <div className="flex flex-wrap gap-1">
                        {repair.replacedParts.map((p, i) => (
                          <span key={i} className="text-xs bg-indigo-50 text-indigo-700 px-2 py-1 rounded border border-indigo-100">
                            {p}
                          </span>
                        ))}
                      </div>
                    ) : (
                      <span className="text-xs text-gray-400 italic">Nessun ricambio.</span>
                    )}
                  </div>
                </div>

                <div className="p-3 bg-gray-50 dark:bg-slate-700/20 border-t border-gray-100 dark:border-slate-700 flex justify-between items-center text-xs">
                  <div className="flex items-center gap-1 text-gray-500">
                    <User size={12} />
                    <span>{repair.assignedTo || 'Non Assegnato'}</span>
                  </div>
                  {repair.dateOut && (
                    <div className="flex items-center gap-1 text-green-600 font-bold">
                      <CheckCircle size={12} />
                      <span>Chiuso il {formatDateTime(repair.dateOut, false)}</span>
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};

// --- FEATURES: KPI & ANALYTICS ---
function KPIView({ masterData }) {
  const [filters, setFilters] = useState({ status: null, category: null, model: null, dateIn: null, dateOut: null });
  const [raw, setRaw] = useState([]);
  const [selectedRecidivistTag, setSelectedRecidivistTag] = useState(null); // V4.6 Comparison Modal
  const [fullArchiveLoaded, setFullArchiveLoaded] = useState(!service.useFirebase);
  const [archiveInfo, setArchiveInfo] = useState(null);
  const [importError, setImportError] = useState('');
  const [liveCounts, setLiveCounts] = useState(null);
  const [liveCountsError, setLiveCountsError] = useState('');
  const [liveCountsLoading, setLiveCountsLoading] = useState(service.useFirebase);


  // Toggle Filters Helper
  const toggleFilter = (type, value) => {
    // For dates, we might want to toggle off if same value clicked
    // But since bars and labels are separate, standard toggle logic works
    setFilters(prev => ({
      ...prev,
      [type]: prev[type] === value ? null : value
    }));
  };

  const clearFilters = () => setFilters({ status: null, category: null, model: null, dateIn: null, dateOut: null });

  // Live Firebase loads only aggregate counts; full analytics require an
  // explicitly supplied, verified complete archive. Offline local mode unchanged.
  useEffect(() => {
    let active = true;
    if (!service.useFirebase) {
      service.getRepairs().then(rows => { if (active) setRaw(rows); })
        .catch(err => { if (active) setImportError(err?.message || 'Errore lettura offline'); });
    } else {
      service.getRepairGlobalCounts().then(counts => {
        if (active) setLiveCounts(counts);
      }).catch(err => {
        if (active) setLiveCountsError(err?.message || 'Conteggi non disponibili');
      }).finally(() => { if (active) setLiveCountsLoading(false); });
    }
    return () => { active = false; };
  }, []);

  const importCompleteArchive = async event => {
    const file = event.target.files?.[0];
    if (!file) return;
    setImportError('');
    try {
      if (file.size > 30 * 1024 * 1024) throw new Error('Archivio oltre 30 MB.');
      const archive = normalizeRepairArchive(await file.text());
      setRaw(archive.repairs);
      setArchiveInfo(archive);
      setFullArchiveLoaded(true);
      setFilters({status:null,category:null,model:null,dateIn:null,dateOut:null});
    } catch (err) {
      setImportError(err?.message || 'Archivio non valido');
    } finally { event.target.value = ''; }
  };

  // Compute Statistics based on Filters
  const stats = useMemo(() => {
    if (!raw.length) return { statusData: [], bar: [], repairedBar: [], metrics: {}, categoryData: [], modelData: [] };

    // 1. Filter Data
    const data = raw.filter(r => {
      if (filters.status && r.status !== filters.status) return false;
      if (filters.category && (r.category || 'Altro') !== filters.category) return false;
      if (filters.model && (r.model || 'Sconosciuto') !== filters.model) return false;

      // Date Filters (Exact Match on YYYY-MM-DD)
      if (filters.dateIn) {
        if (!r.dateIn || !r.dateIn.startsWith(filters.dateIn)) return false;
      }
      if (filters.dateOut) {
        if (!r.dateOut || !r.dateOut.startsWith(filters.dateOut)) return false;
      }

      return true;
    });

    // 2. Metrics Helpers
    const now = new Date();
    const currentMonth = now.getMonth();
    const currentYear = now.getFullYear();

    const getTime = (d) => {
      if (!d) return 0;
      if (typeof d?.toMillis === 'function') return d.toMillis();
      if (typeof d?.toDate === 'function') return d.toDate().getTime();
      return new Date(d).getTime();
    };

    const getDuration = (r, status) => {
      if (!r.timeline || r.timeline.length === 0) return 0;
      let total = 0;
      r.timeline.forEach((entry, i) => {
        if (entry.status === status) {
          const start = getTime(entry.date);
          const nextEntry = r.timeline[i + 1];
          const end = nextEntry ? getTime(nextEntry.date) : now.getTime();
          total += (end - start);
        }
      });
      return total;
    };

    const getTotalDuration = (r) => {
      if (!r.dateIn) return 0;
      const start = getTime(r.dateIn);
      const end = r.dateOut ? getTime(r.dateOut) : now.getTime();
      return end - start;
    };

    // 3. Status Distribution
    const statusData = ALL_STATUSES.map(s => ({
      name: s,
      count: data.filter(r => r.status === s).length,
      fill: STATUS_FLOW[s]?.color.includes('blue') ? '#3b82f6' :
        STATUS_FLOW[s]?.color.includes('indigo') ? '#6366f1' :
          STATUS_FLOW[s]?.color.includes('orange') ? '#f97316' :
            STATUS_FLOW[s]?.color.includes('emerald') ? '#10b981' :
              STATUS_FLOW[s]?.color.includes('red') ? '#ef4444' : '#6b7280',
      active: filters.status === s
    })).filter(x => x.count > 0 || x.name === filters.status);

    // Date Bars
    const last7 = [...Array(7)].map((_, i) => {
      const d = new Date();
      d.setDate(d.getDate() - i);
      return d.toISOString().split('T')[0];
    }).reverse();

    // Mapping for UI Labels (DD/MM) but keeping full date for filtering
    const bar = last7.map(date => ({
      date: date, // YYYY-MM-DD
      name: date.split('-').slice(1).join('/'), // DD/MM
      count: data.filter(r => r.dateIn && r.dateIn.startsWith(date)).length,
      active: filters.dateIn === date
    }));

    const repairedBar = last7.map(date => ({
      date: date,
      name: date.split('-').slice(1).join('/'),
      count: data.filter(r => r.dateOut && r.dateOut.startsWith(date)).length,
      active: filters.dateOut === date
    }));

    // Metrics (Compare Current Month vs Previous Month based on filtered view)
    const thisMonthData = data.filter(r => {
      const d = new Date(r.dateIn);
      return d.getMonth() === currentMonth && d.getFullYear() === currentYear;
    });

    const prevMonthDate = new Date();
    prevMonthDate.setMonth(currentMonth - 1);
    const prevMonthData = raw.filter(r => {
      // Apply same filters to historical data for fair comparison
      // Note: Applies Status/Category/Model filters, but NOT date filters (comparing time periods)
      const sameFilter = (!filters.status || r.status === filters.status) &&
        (!filters.category || (r.category || 'Altro') === filters.category) &&
        (!filters.model || (r.model || 'Sconosciuto') === filters.model);

      const d = new Date(r.dateIn);
      return sameFilter && d.getMonth() === prevMonthDate.getMonth() && d.getFullYear() === prevMonthDate.getFullYear();
    });

    const calcAvg = (dataset, fn) => {
      if (dataset.length === 0) return 0;
      const sum = dataset.reduce((acc, r) => acc + fn(r), 0);
      return sum / dataset.length;
    };

    const metrics = {
      totalTime: { current: calcAvg(thisMonthData, getTotalDuration), prev: calcAvg(prevMonthData, getTotalDuration) },
      diagnosi: { current: calcAvg(thisMonthData, r => getDuration(r, 'Diagnosi')), prev: calcAvg(prevMonthData, r => getDuration(r, 'Diagnosi')) },
      working: { current: calcAvg(thisMonthData, r => getDuration(r, 'In Lavorazione')), prev: calcAvg(prevMonthData, r => getDuration(r, 'In Lavorazione')) },
      parts: { current: calcAvg(thisMonthData, r => getDuration(r, 'Attesa Parti')), prev: calcAvg(prevMonthData, r => getDuration(r, 'Attesa Parti')) }
    };

    // Category Data
    const categoryCounts = {};
    data.forEach(r => {
      const cat = r.category || 'Altro';
      if (cat) {
        categoryCounts[cat] = (categoryCounts[cat] || 0) + 1;
      }
    });

    const categoryData = Object.keys(categoryCounts)
      .map(cat => ({
        name: cat,
        count: categoryCounts[cat],
        active: filters.category === cat
      }))
      .filter(x => x.count > 0)
      .sort((a, b) => b.count - a.count);

    // Model Data
    const modelCounts = {};
    data.forEach(r => {
      const m = r.model || 'Sconosciuto';
      if (!m.toLowerCase().includes('mockup')) {
        modelCounts[m] = (modelCounts[m] || 0) + 1;
      }
    });
    const modelData = Object.keys(modelCounts).map(m => ({
      name: m,
      count: modelCounts[m],
      active: filters.model === m
    })).sort((a, b) => b.count - a.count);

    // 5. Recidivists (Assets with > 1 entry globally, and AT LEAST 1 in last 30 days)
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
    const thirtyDaysAgoIso = thirtyDaysAgo.toISOString().split('T')[0];

    // Identify which tags have appeared recently
    const tagsInLast30Days = new Set(
      raw.filter(r => r.dateIn >= thirtyDaysAgoIso)
         .map(r => (r.tag || '').toUpperCase().trim())
         .filter(t => t && t !== '-')
    );

    const tagCounts = {};
    // Calculate global history counts for those recent tags
    raw.forEach(r => {
      const tag = (r.tag || '').toUpperCase().trim();
      if (tag && tag !== '-' && tagsInLast30Days.has(tag)) {
        if (!tagCounts[tag]) {
          tagCounts[tag] = { count: 0, models: new Set(), lastDate: r.dateIn, id: r.id };
        }
        tagCounts[tag].count++;
        tagCounts[tag].models.add(r.model);
        if (r.dateIn > tagCounts[tag].lastDate) tagCounts[tag].lastDate = r.dateIn;
      }
    });

    const recidivists = Object.keys(tagCounts)
      .filter(tag => tagCounts[tag].count > 1)
      .map(tag => ({
        tag,
        count: tagCounts[tag].count,
        models: Array.from(tagCounts[tag].models).join(', '),
        lastDate: tagCounts[tag].lastDate
      }))
      .sort((a, b) => b.count - a.count);

    return { statusData, bar, repairedBar, metrics, categoryData, modelData, recidivists };
  }, [raw, filters, masterData]);

  const downloadCSV = () => {
    const headers = [
      'ID Lavorazione', 'Tag', 'Categoria', 'Modello', 'Seriale',
      'Stato', 'Data Ingresso', 'Data Inizio Lavorazione',
      'Data Attesa Parti', 'Data Ripresa Lavorazione',
      'Data Rientro RMA', 'Data Chiusura', 'Guasto Dichiarato',
      'Rientro da Staging', 'Diagnosi / Note Tecnico', 'Ricambi Utilizzati',
      'Assegnato A', 'Urgente', 'Alimentatore', 'Dettagli RMA (Ticket/Data/Note)',
      'Cronologia Stati (Stato:Data)'
    ];

    const escape = (text) => {
      if (text === null || text === undefined || text === '') return '""';
      const str = String(text).replace(/"/g, '""').replace(/\n/g, ' ');
      return `"${str}"`;
    };

    const rows = raw.map(r => [
      r.id,
      r.tag,
      r.category || 'Altro',
      r.model,
      r.serial,
      r.status,
      formatDateTime(r.dateIn, true),
      r.dateStart ? formatDateTime(r.dateStart, true) : '',
      r.datePartsMissing ? formatDateTime(r.datePartsMissing, true) : '',
      r.dateResume ? formatDateTime(r.dateResume, true) : '',
      r.dateRmaReturn ? formatDateTime(r.dateRmaReturn, true) : '',
      r.dateOut ? formatDateTime(r.dateOut, true) : '',
      r.faultDeclared,
      r.stagingReturn ? 'SI' : 'NO',
      r.techNotes || '',
      r.replacedParts ? r.replacedParts.join(', ') : '',
      r.assignedTo || '',
      r.priorityClaim ? 'SI' : 'NO',
      r.hasPowerSupply ? 'SI' : 'NO',
      r.rmaInfo ? `Ticket: ${r.rmaInfo.ticket || '-'} | Data Invio: ${r.rmaInfo.dateSent ? formatDateTime(r.rmaInfo.dateSent, false) : '-'} | Note: ${r.rmaInfo.notes || '-'}` : '',
      r.timeline && r.timeline.length > 0 ? r.timeline.map(t => `${t.status} (${formatDateTime(t.date, true)})`).join(' -> ') : ''
    ].map(escape).join(';'));

    const csvContent = '\uFEFF' + [headers.map(escape).join(';'), ...rows].join('\r\n');
    const nowStr = formatDateTime(new Date().toISOString(), true).replace(/[\s/:]/g, '_');
    downloadCsvText(csvContent, 'techlab_export_' + nowStr + '.csv');
  };

  // No analytics chart or CSV may represent a sample as the full laboratory.
  if (service.useFirebase && !fullArchiveLoaded) {
    const groups = [
      ['Ingresso',liveCounts?.ingresso],['Diagnosi',liveCounts?.diagnosi],
      ['In Lavorazione',liveCounts?.processing],['Attesa Parti',liveCounts?.parts],
      ['Staging',liveCounts?.staging],['Riparato',liveCounts?.completed],
      ['Annullato',liveCounts?.cancelled],['Reso',liveCounts?.returned]
    ];
    const listed = groups.reduce((n, [,v]) => n + (Number(v) || 0), 0);
    return (
      <div className="space-y-5">
        <div className="bg-white dark:bg-slate-800 rounded-xl p-6 shadow-sm">
          <h2 className="text-xl font-bold flex items-center gap-2"><Activity size={20} /> Analytics · modalità senza scansioni massive</h2>
          <p className="text-sm text-slate-500 mt-2">
            I conteggi live vengono dagli indici Firestore e non da un campione di lavorazioni.
            Grafici, tempi medi, categorie, modelli, recidive ed export CSV richiedono un archivio completo JSON
            ottenuto dall'esportazione manuale Manager nelle Impostazioni. Nessun dato viene letto
            automaticamente dall'intera raccolta.
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <label className="cursor-pointer inline-flex items-center gap-2 bg-indigo-600 text-white rounded-lg px-4 py-2 font-bold">
              <Upload size={18} /> Carica archivio completo JSON
              <input className="hidden" type="file" accept=".json,application/json" onChange={importCompleteArchive} />
            </label>
            <span className="text-xs text-slate-500">Il file rimane nel browser, non viene ricaricato su Firestore.</span>
          </div>
          {importError && <p className="text-sm text-red-600 mt-3" role="alert">{importError}</p>}
        </div>
        <div className="bg-white dark:bg-slate-800 rounded-xl p-6 shadow-sm">
          <h3 className="font-semibold mb-3">Conteggi globali live</h3>
          {liveCountsLoading && <p>Caricamento aggregazioni…</p>}
          {liveCountsError && <p className="text-red-600" role="alert">Conteggi non disponibili: {liveCountsError}</p>}
          {liveCounts && (
            <>
              <p className="text-xs text-slate-500 mb-3">Aggiornati alle {new Date(liveCounts.checkedAt).toLocaleString('it-IT')} · cache massima 10 minuti</p>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <div className="border dark:border-slate-700 rounded-lg p-3"><p className="text-xs text-slate-500">Archivio totale</p><p className="text-2xl font-bold">{liveCounts.total}</p></div>
                <div className="border dark:border-slate-700 rounded-lg p-3"><p className="text-xs text-slate-500">Urgenti</p><p className="text-2xl font-bold">{liveCounts.urgent}</p></div>
                <div className="border dark:border-slate-700 rounded-lg p-3"><p className="text-xs text-slate-500">Con data uscita oggi</p><p className="text-2xl font-bold">{liveCounts.today}</p></div>
                <div className="border dark:border-slate-700 rounded-lg p-3"><p className="text-xs text-slate-500">Altri stati</p><p className="text-2xl font-bold">{Math.max(0,liveCounts.total-listed)}</p></div>
                {groups.map(([name,count]) => (
                  <div key={name} className="border dark:border-slate-700 rounded-lg p-3">
                    <p className="text-xs text-slate-500">{name}</p>
                    <p className="text-2xl font-bold">{count}</p>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    );
  }

  const COLORS = ['#0088FE', '#00C49F', '#FFBB28', '#FF8042', '#8884d8', '#82ca9d'];

  // Helper Component for Cards
  const KPICard = ({ label, metric, icon: Icon, color }) => {
    const formatTime = (ms) => {
      if (ms === 0) return '-';
      const days = Math.floor(ms / (1000 * 60 * 60 * 24));
      const hours = Math.floor((ms % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
      return `${days}g ${hours}h`;
    };

    const diff = metric ? ((metric.current - metric.prev) / (metric.prev || 1)) * 100 : 0;
    const isBetter = diff < 0; // Less time is better

    return (
      <div className="bg-white dark:bg-slate-800 p-6 rounded-xl shadow-sm flex flex-col justify-between relative overflow-hidden">
        <div className={`absolute top-0 right-0 p-4 opacity-10 ${color}`}>
          <Icon size={64} />
        </div>
        <div>
          <p className="text-xs font-bold text-gray-400 uppercase tracking-wider mb-1">{label}</p>
          <h3 className="text-2xl font-bold text-gray-800 dark:text-white">
            {metric ? formatTime(metric.current) : '-'}
          </h3>
        </div>
        {metric && metric.prev > 0 && (
          <div className={`mt-4 flex items-center text-xs font-bold ${isBetter ? 'text-green-500' : 'text-red-500'}`}>
            {isBetter ? '↓' : '↑'} {Math.abs(Math.round(diff))}% vs mese prec.
          </div>
        )}
      </div>
    );
  };

  const activeFilterCount = [filters.status, filters.category, filters.model, filters.dateIn, filters.dateOut].filter(Boolean).length;

  return (
    <div className="space-y-6">
      <div className="flex justify-between items-center bg-white dark:bg-slate-800 p-6 rounded-xl shadow-sm">
        <div>
          <h2 className="text-xl font-bold flex items-center gap-2"><Activity /> Analytics & Report</h2>
          {archiveInfo && <p className="text-xs text-amber-600 mt-1">Analisi da archivio completo offline · {archiveInfo.recordCount} record · acquisito il {new Date(archiveInfo.generatedAt).toLocaleString('it-IT')}. I valori non sono live.</p>}
        </div>
        <div className="flex gap-2">
          {activeFilterCount > 0 && (
            <button onClick={clearFilters} className="flex items-center gap-2 px-4 py-2 bg-red-100 text-red-700 rounded-lg hover:bg-red-200 font-bold transition-colors">
              <X size={18} /> Rimuovi Filtri ({activeFilterCount})
            </button>
          )}
          <button onClick={downloadCSV} className="flex items-center gap-2 px-4 py-2 bg-green-600 text-white rounded-lg hover:bg-green-700 font-bold transition-colors">
            <Download size={18} /> Esporta CSV
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        <KPICard label="Tempo Medio Lab" metric={stats.metrics.totalTime} icon={Clock} color="text-blue-500" />
        <KPICard label="Tempo Medio Diagnosi" metric={stats.metrics.diagnosi} icon={Activity} color="text-purple-500" />
        <KPICard label="Tempo In Lavorazione" metric={stats.metrics.working} icon={Wrench} color="text-amber-500" />
        <KPICard label="Tempo Attesa Parti" metric={stats.metrics.parts} icon={Package} color="text-orange-500" />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* Status Distribution */}
        <div className="bg-white dark:bg-slate-800 p-6 rounded-xl shadow-sm h-80 flex flex-col md:col-span-2">
          <h3 className="text-sm font-bold uppercase text-gray-400 mb-4">Distribuzione Stati</h3>
          <div style={{ width: '100%', height: 250 }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={stats.statusData} margin={{ top: 20 }}>
                <XAxis
                  dataKey="name"
                  interval={0}
                  tick={<ClickableTick onClick={(val) => toggleFilter('status', val)} />}
                />
                <YAxis allowDecimals={false} />
                <Bar
                  dataKey="count"
                  fill="#6366f1"
                  radius={[4, 4, 0, 0]}
                  barSize={40}
                  onClick={(data) => toggleFilter('status', data.name)}
                  cursor="pointer"
                >
                  {stats.statusData && stats.statusData.map((entry, index) => (
                    <Cell
                      key={`cell-${index}`}
                      fill={entry.fill}
                      className="cursor-pointer hover:opacity-80 transition-opacity"
                      stroke={filters.status === entry.name ? "#000" : "none"}
                      strokeWidth={filters.status === entry.name ? 2 : 0}
                    />
                  ))}
                  <LabelList dataKey="count" position="top" />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Volume History Card */}
        <div className="bg-white dark:bg-slate-800 p-6 rounded-xl shadow-sm h-96 flex flex-col">
          <h3 className="text-sm font-bold uppercase text-gray-400 mb-4">Volume Ingresso (7 Giorni)</h3>
          <div style={{ width: '100%', height: 250 }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={stats.bar}>
                <XAxis
                  dataKey="name"
                  tick={<ClickableTick onClick={(val) => {
                    // Reverse lookup for date string because tick payload is "DD/MM"
                    const match = stats.bar.find(b => b.name === val);
                    if (match) toggleFilter('dateIn', match.date);
                  }} />}
                />
                <YAxis allowDecimals={false} />
                <Bar
                  dataKey="count"
                  fill="#6366f1"
                  radius={[4, 4, 0, 0]}
                  onClick={(data) => toggleFilter('dateIn', data.date)}
                  cursor="pointer"
                >
                  {stats.bar.map((entry, index) => (
                    <Cell
                      key={`cell-${index}`}
                      fill={entry.active ? "#4f46e5" : "#6366f1"}
                      className="cursor-pointer hover:opacity-80 transition-opacity"
                    />
                  ))}
                  <LabelList dataKey="count" position="top" />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Repaired Volume History */}
        <div className="bg-white dark:bg-slate-800 p-6 rounded-xl shadow-sm h-96 flex flex-col">
          <h3 className="text-sm font-bold uppercase text-gray-400 mb-4">Volume Riparati (7 Giorni)</h3>
          <div style={{ width: '100%', height: 250 }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={stats.repairedBar}>
                <XAxis
                  dataKey="name"
                  tick={<ClickableTick onClick={(val) => {
                    const match = stats.repairedBar.find(b => b.name === val);
                    if (match) toggleFilter('dateOut', match.date);
                  }} />}
                />
                <YAxis allowDecimals={false} />
                <Bar
                  dataKey="count"
                  fill="#10b981"
                  radius={[4, 4, 0, 0]}
                  onClick={(data) => toggleFilter('dateOut', data.date)}
                  cursor="pointer"
                >
                  {stats.repairedBar.map((entry, index) => (
                    <Cell
                      key={`cell-${index}`}
                      fill={entry.active ? "#059669" : "#10b981"}
                      className="cursor-pointer hover:opacity-80 transition-opacity"
                    />
                  ))}
                  <LabelList dataKey="count" position="top" />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Device Categories (Vertical Bar Chart with Labels) */}
        <div className="bg-white dark:bg-slate-800 p-6 rounded-xl shadow-sm h-[450px] flex flex-col md:col-span-2">
          <h3 className="text-sm font-bold uppercase text-gray-400 mb-4">Distribuzione per Categoria</h3>
          <div style={{ width: '100%', height: 350 }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={stats.categoryData} margin={{ top: 20, bottom: 50 }}>
                <XAxis
                  dataKey="name"
                  interval={0}
                  tick={<CustomTick onClick={(val) => toggleFilter('category', val)} />}
                />
                <YAxis allowDecimals={false} />
                <Bar
                  dataKey="count"
                  fill="#8884d8"
                  radius={[4, 4, 0, 0]}
                  barSize={40}
                  onClick={(data) => toggleFilter('category', data.name)}
                  className="cursor-pointer"
                >
                  {stats.categoryData.map((entry, index) => (
                    <Cell
                      key={`cell-${index}`}
                      fill={entry.active ? "#4f46e5" : "#8884d8"}
                      className="cursor-pointer hover:opacity-80 transition-opacity"
                    />
                  ))}
                  <LabelList dataKey="count" position="top" />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Recidivists Table (New V4.6) */}
      <div className="bg-white dark:bg-slate-800 p-6 rounded-xl shadow-sm flex flex-col space-y-4">
        <h3 className="text-sm font-bold uppercase text-gray-400 flex items-center gap-2">
          <AlertTriangle size={16} className="text-orange-500" />
          Recidivi (Asset rientrati negli ultimi 30 giorni con Storico &gt; 1)
        </h3>
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="text-xs text-gray-400 uppercase bg-gray-50 dark:bg-slate-700/50 rounded-lg">
              <tr>
                <th className="p-3">Tag Asset</th>
                <th className="p-3 text-center">Nr. Lavorazioni</th>
                <th className="p-3">Ultimo Ingresso</th>
                <th className="p-3">Modelli Coinvolti</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 dark:divide-slate-700">
              {stats.recidivists && stats.recidivists.map(r => (
                <tr key={r.tag} className="hover:bg-gray-50 dark:hover:bg-slate-700/30 group">
                  <td className="p-3">
                    <button
                      onClick={() => setSelectedRecidivistTag(r.tag)}
                      className="font-bold text-indigo-600 hover:text-indigo-800 hover:underline text-left flex items-center gap-2"
                      title="Confronta Lavorazioni"
                    >
                      {r.tag}
                      <ExternalLink size={12} className="opacity-0 group-hover:opacity-100 transition-opacity" />
                    </button>
                  </td>
                  <td className="p-3 text-center">
                    <span className="font-bold text-orange-600 bg-orange-50 dark:bg-orange-900/20 px-2 py-1 rounded-lg border border-orange-100 dark:border-orange-900">
                      {r.count}
                    </span>
                  </td>
                  <td className="p-3 text-gray-600 dark:text-gray-300">{formatDateTime(r.lastDate, false)}</td>
                  <td className="p-3 text-xs text-gray-500">{r.models}</td>
                </tr>
              ))}
              {stats.recidivists && stats.recidivists.length === 0 && (
                <tr>
                  <td colSpan="4" className="p-8 text-center text-gray-400 italic">
                    Nessun asset recidivo negli ultimi 30 giorni. Ottimo! 🎉
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <RecidivistComparisonModal
        tag={selectedRecidivistTag}
        repairs={raw}
        onClose={() => setSelectedRecidivistTag(null)}
      />

      {/* Models Table */}
      <div className="bg-white dark:bg-slate-800 p-6 rounded-xl shadow-sm flex flex-col md:col-span-2">
        <h3 className="text-sm font-bold uppercase text-gray-400 mb-4">Dettaglio Modelli (Top 10)</h3>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm text-gray-600 dark:text-gray-300">
            <thead className="bg-gray-50 dark:bg-slate-700 text-xs uppercase font-bold">
              <tr>
                <th className="p-3">Modello</th>
                <th className="p-3 text-right">Quantità</th>
                <th className="p-3 text-right">% su Totale</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 dark:divide-slate-700">
              {stats.modelData.slice(0, 10).map((m, i) => (
                <tr
                  key={i}
                  onClick={() => toggleFilter('model', m.name)}
                  className={`cursor-pointer transition-colors ${filters.model === m.name ? 'bg-indigo-50 dark:bg-indigo-900/30' : 'hover:bg-gray-50 dark:hover:bg-slate-700/50'}`}
                >
                  <td className="p-3 font-medium flex items-center gap-2">
                    {filters.model === m.name && <CheckCircle size={14} className="text-indigo-600" />}
                    {m.name}
                  </td>
                  <td className="p-3 text-right font-bold">{m.count}</td>
                  <td className="p-3 text-right text-gray-400">
                    {((m.count / (raw.length || 1)) * 100).toFixed(1)}%
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

// --- FEATURES: MOBILE OPERATOR MODE (V4.2) ---
function MobileOperatorLayout({ children }) {
  const { profile } = useContext(AuthContext);
  const { setView } = useContext(NavigationContext);
  // activeTab logic is now handled by checking 'view' or local state, but for simplicity we keep it visually synced
  // However, since 'view' is global, we might need a dedicated mobile state wrapper or simpler props
  // For this iteration, we use children rendering.

  return (
    <div className="flex flex-col h-screen bg-slate-900 text-white font-sans">
      {/* Mobile Header */}
      <div className="p-4 bg-slate-800 border-b border-slate-700 flex justify-between items-center shadow-lg z-10">
        <div className="flex items-center gap-2 font-bold text-lg text-indigo-400">
          <Wrench size={24} /> TECHLAB <span className="text-xs text-slate-400 font-normal uppercase tracking-wider border border-slate-600 px-1 rounded">Mobile</span>
        </div>
        <div className="flex items-center gap-3">
          <div className="text-right hidden sm:block">
            <div className="text-sm font-bold">{profile?.username}</div>
            <div className="text-[10px] text-slate-400 uppercase">{profile?.role}</div>
          </div>
          <button onClick={() => setView('dashboard')} className="p-2 bg-slate-700 rounded-full hover:bg-slate-600 transition-colors" title="Esci da Mobile Mode">
            <LogOut size={18} />
          </button>
        </div>
      </div>

      {/* Main Mobile Content */}
      <div className="flex-1 overflow-y-auto overflow-x-hidden relative bg-slate-900">
        {children}
      </div>
    </div>
  );
}

function MobileNavButton({ icon: Icon, label, active, onClick, isMain }) {
  if (isMain) {
    return (
      <button onClick={onClick} className="relative -top-6 bg-indigo-600 text-white p-4 rounded-full shadow-lg shadow-indigo-500/50 border-4 border-slate-900 active:scale-95 transition-transform">
        <Icon size={28} />
      </button>
    );
  }
  return (
    <button onClick={onClick} className={`flex flex-col items-center gap-1 p-2 w-16 transition-colors ${active ? 'text-indigo-400' : 'text-slate-400 hover:text-slate-200'}`}>
      <Icon size={24} className={active ? 'animate-bounce-short' : ''} />
      <span className="text-[10px] font-medium">{label}</span>
    </button>
  );
}

// Wrapper to handle internal mobile routing (Dashboard <-> Scan <-> Detail)
function OperatorDashboard() {
  const [mobileView, setMobileView] = useState('home'); // home, scan, detail
  const [selectedTicketId, setSelectedTicketId] = useState(null);
  const [activeTab, setActiveTab] = useState('home');

  const goToTicket = (id) => {
    setSelectedTicketId(id);
    setMobileView('detail');
    setActiveTab('home'); // Detail is part of 'home' flow usually
  };

  const handleNav = (tab) => {
    setActiveTab(tab);
    if (tab === 'home') setMobileView('home');
    if (tab === 'scan') setMobileView('scan');
    if (tab === 'profile') setMobileView('profile');
  };

  return (
    <>
      <div className="h-full pb-20">
        {mobileView === 'home' && <MobileHome onSelectTicket={goToTicket} />}
        {mobileView === 'scan' && <MobileScanner onScan={(id) => goToTicket(id)} />}
        {mobileView === 'detail' && <MobileTicketDetail id={selectedTicketId} onBack={() => setMobileView('home')} />}
        {mobileView === 'profile' && <div className="p-8 text-center text-slate-400">Profilo non implementato.</div>}
      </div>

      {/* Bottom Navigation Bar */}
      <div className="fixed bottom-0 left-0 right-0 h-16 bg-slate-800 border-t border-slate-700 flex justify-around items-center px-2 pb-safe shadow-lg z-20">
        <MobileNavButton icon={LayoutDashboard} label="Home" active={activeTab === 'home'} onClick={() => handleNav('home')} />
        <MobileNavButton icon={Camera} label="Scan" active={activeTab === 'scan'} onClick={() => handleNav('scan')} isMain />
        <MobileNavButton icon={User} label="Profilo" active={activeTab === 'profile'} onClick={() => handleNav('profile')} />
      </div>
    </>
  );
}

function MobileHome({ onSelectTicket }) {
  const [repairs, setRepairs] = useState([]);
  const { user, profile } = useContext(AuthContext);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [searchResult, setSearchResult] = useState(null);
  const [error, setError] = useState('');
  const [counts, setCounts] = useState(null);

  const loadData = async () => {
    setLoading(true);
    setError('');
    try {
      const [worklist, totals] = await Promise.all([
        service.getMobileWorklist(profile?.username || user?.username, user?.email),
        service.getRepairGlobalCounts()
      ]);
      setRepairs(worklist);
      setCounts(totals);
    } catch (err) {
      setError(err?.message || 'Errore caricamento. Nessuna scansione massiva di recupero.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { loadData(); }, [profile?.username, user?.username, user?.email]);

  const findExact = async () => {
    const term = search.trim();
    if (!term) return;
    setLoading(true);
    setError('');
    setSearchResult(null);
    try {
      const byId = await service.getRepairById(term);
      const found = byId ? [byId] : mergeMobileWorklist([
        await service.getRepairsByTag(term),
        await service.getRepairsBySerial(term)
      ]);
      setSearchResult(found);
    } catch (err) {
      setError(err?.message || 'Ricerca fallita. Non viene eseguita una scansione completa.');
    } finally { setLoading(false); }
  };

  const visible = searchResult === null ? repairs.filter(r =>
    [r.tag, r.model, r.serial, r.id].some(field =>
      String(field || '').toLowerCase().includes(search.trim().toLowerCase()))
  ) : searchResult;

  return (
    <div className="p-4 space-y-6">
      <div className="bg-slate-800 p-2 rounded-xl flex flex-wrap items-center gap-2 border border-slate-700 shadow-md">
        <Search className="text-slate-400 ml-2" size={20} />
        <input
          type="text" placeholder="ID, TAG o seriale esatto..."
          aria-label="Ricerca lavorazione" className="bg-transparent text-white flex-1 min-w-32 outline-none placeholder-slate-500"
          value={search} onChange={e => { setSearch(e.target.value); setSearchResult(null); }}
          onKeyDown={e => { if (e.key === 'Enter') findExact(); }}
        />
        {search && <button onClick={() => { setSearch(''); setSearchResult(null); }} aria-label="Azzera ricerca"><X size={18} /></button>}
        <button onClick={findExact} disabled={loading || !search.trim()} className="px-3 py-2 rounded-lg bg-indigo-600 text-xs font-bold disabled:opacity-50">Cerca esatto</button>
        <button onClick={loadData} disabled={loading} className="px-3 py-2 rounded-lg bg-slate-700 text-xs font-bold disabled:opacity-50">Aggiorna</button>
      </div>
      <p className="text-xs text-slate-400">Elenco operativo limitato a {MOBILE_PAGE_SIZE} record per stato o assegnazione, senza lettura dell'intero archivio. Il testo filtra soltanto i risultati caricati; «Cerca esatto» interroga ID/TAG/seriale nel database.</p>
      {error && <div role="alert" className="text-red-300 bg-red-950/30 p-3 rounded-xl">{error}</div>}
      {!search && counts && (
        <div className="bg-gradient-to-r from-indigo-600 to-purple-600 rounded-2xl p-5 text-white">
          <h2 className="font-bold mb-3">Panoramica laboratorio · conteggi globali</h2>
          <div className="grid grid-cols-2 gap-3">
            {[
              ['In lavorazione', counts.processing], ['Ingresso', counts.ingresso],
              ['Annullati', counts.cancelled], ['Riparati oggi', counts.today]
            ].map(([label, value]) =>
              <div key={label} className="bg-black/20 rounded-lg p-3 text-center">
                <div className="text-xl font-bold">{value}</div>
                <div className="text-[10px] uppercase">{label}</div>
              </div>
            )}
          </div>
          <p className="text-xs opacity-80 mt-3">Indicatori complessivi, non conteggi dell'elenco limitato.</p>
        </div>
      )}
      <div>
        <h3 className="font-bold text-slate-400 uppercase tracking-widest text-xs mb-3 ml-1">{searchResult ? 'Risultati ricerca esatta' : 'Elenco operativo · risultati limitati'}</h3>
        <div className="space-y-3">
          {loading ? <div className="text-center p-4 text-slate-500">Caricamento...</div> :
            visible.filter(r => searchResult || !['Annullato','Reso','Riparato','Spedito'].includes(r.status)).map(r => (
              <div key={r.id} onClick={() => onSelectTicket(r.id)}
                className="bg-slate-800 rounded-xl p-4 border border-slate-700 shadow-sm cursor-pointer">
                <div className="flex justify-between items-center mb-2">
                  <Badge status={r.status} />
                  <span className="text-xs font-mono text-slate-500">{r.tag}</span>
                </div>
                <h4 className="font-bold text-lg text-white">{r.model}</h4>
                <p className="text-sm text-slate-400 line-clamp-2">{r.faultDeclared}</p>
                <div className="flex justify-between text-xs text-slate-500 border-t border-slate-700 pt-3 mt-3">
                  <span>{formatDateTime(r.dateIn, false)}</span>
                  <span className="text-indigo-400">Apri →</span>
                </div>
              </div>
            ))
          }
          {!loading && visible.length === 0 && <p className="text-center text-sm text-slate-400 p-8">Nessun risultato nel perimetro caricato.</p>}
        </div>
      </div>
    </div>
  );
}

// NOTE: Requires 'html5-qrcode' package installed
import { Html5QrcodeScanner } from 'html5-qrcode';

function MobileScanner({ onScan }) {
  const scannerRef = useRef(null);

  useEffect(() => {
    // Only init if element exists
    if (!document.getElementById('reader')) return;

    const scanner = new Html5QrcodeScanner(
      "reader",
      { fps: 10, qrbox: { width: 250, height: 250 } },
      /* verbose= */ false
    );

    scanner.render((decodedText) => {
      // Success
      console.log("Scanned:", decodedText);
      // Assuming decodedText is the ID or Tag. 
      // Ideally we resolve Tag -> ID here, but for now passing value.
      // We will pause usage of real scanner to avoid errors if logic needs checks.
      // Creating a "Simulated" wrapper for safety in this strict environment first.

      // Wait, Html5QrcodeScanner is aggressive. We should clear it on success.
      scanner.clear();
      onScan(decodedText);
    }, (error) => {
      // Ignore errors (scanning...)
    });

    scannerRef.current = scanner;

    return () => {
      if (scannerRef.current) {
        scannerRef.current.clear().catch(err => console.error("Failed to clear scanner", err));
      }
    };
  }, []);

  return (
    <div className="p-4 flex flex-col h-full bg-slate-900">
      <h2 className="text-xl font-bold text-white mb-4 text-center">Inquadra QR Code</h2>
      <div className="flex-1 flex items-center justify-center bg-black rounded-2xl overflow-hidden relative">
        <div id="reader" className="w-full h-full max-w-sm"></div>
        {/* Fallback / Simulator if camera fails or permissions denied in this env */}
        <div className="absolute bottom-4 left-0 right-0 p-4">
          <p className="text-center text-xs text-gray-500 mb-2">Simulazione (Dev Mode)</p>
          <div className="flex gap-2 justify-center">
            <button onClick={() => onScan("MOCK-ID-123")} className="px-3 py-1 bg-gray-800 text-xs rounded border border-gray-600">Simula Scan</button>
          </div>
        </div>
      </div>
      <p className="text-center text-slate-400 text-sm mt-4">Posiziona il codice al centro del riquadro</p>
    </div>
  );
}


function MobileTicketDetail({ id, onBack }) {
  const [repair, setRepair] = useState(null);
  const [loading, setLoading] = useState(true);
  const { user } = useContext(AuthContext);

  useEffect(() => {
    service.getRepairById(id).then(r => {
      // Logic to find by TAG if ID failed? 
      // For now assuming ID.
      if (!r) {
        // Targeted TAG fallback; no full repairs scan.
        service.getRepairsByTag(id).then(list => {
          const ordered = [...list].sort((a,b)=>new Date(b.dateIn||0)-new Date(a.dateIn||0));
          setRepair(ordered[0] || null);
          setLoading(false);
        }).catch(err => { console.error('Mobile TAG lookup:',err); setLoading(false); });
      } else {
        setRepair(r);
        setLoading(false);
      }
    });
  }, [id]);

  const updateStatus = async (newStatus) => {
    if (!repair) return;
    setLoading(true);
    await service.updateRepairStatus(repair.id, newStatus, user.displayName, `Stato cambiato da Mobile: ${newStatus}`);
    setRepair({ ...repair, status: newStatus });
    setLoading(false);
  };

  if (loading) return <div className="p-8 text-center text-white">Caricamento...</div>;
  if (!repair) return <div className="p-8 text-center text-white">Riparazione non trovata. <button onClick={onBack} className="text-indigo-400 underline block mt-2">Torna indietro</button></div>;

  const isWorking = repair.status === 'In Lavorazione';

  return (
    <div className="min-h-full bg-slate-900 text-white pb-20">
      {/* Header */}
      <div className="sticky top-0 bg-slate-800 p-4 border-b border-slate-700 z-10 flex items-center gap-3 shadow-md">
        <button onClick={onBack} className="p-2 -ml-2 hover:bg-slate-700 rounded-full"><ChevronLeft size={24} /></button>
        <div className="flex-1">
          <div className="flex items-center gap-2">
            <span className="font-mono text-xs text-indigo-400 bg-indigo-900/30 px-1.5 rounded">{repair.tag}</span>
            <Badge status={repair.status} />
          </div>
          <h2 className="font-bold text-lg leading-tight truncate">{repair.model}</h2>
        </div>
      </div>

      <div className="p-4 space-y-6">
        {/* Main Action Card */}
        <div className="bg-slate-800 rounded-xl p-5 border border-slate-700 shadow-sm">
          <h3 className="text-xs font-bold text-slate-400 uppercase tracking-widest mb-2">Stato Lavorazione</h3>
          <div className="flex gap-3">
            {repair.status === 'Ingresso' && (
              <button onClick={() => updateStatus('In Lavorazione')} className="flex-1 py-3 bg-indigo-600 rounded-xl font-bold flex items-center justify-center gap-2 shadow-lg shadow-indigo-900/20 active:scale-95 transition-all">
                <PlayCircle size={20} /> Prendi in Carico
              </button>
            )}
            {repair.status === 'In Lavorazione' && (
              <>
                <button onClick={() => updateStatus('Attesa Parti')} className="flex-1 py-3 bg-orange-600/20 text-orange-400 border border-orange-600/50 rounded-xl font-bold flex items-center justify-center gap-2">
                  <PauseCircle size={20} /> Attesa
                </button>
                <button onClick={() => updateStatus('Pronto')} className="flex-1 py-3 bg-green-600 text-white rounded-xl font-bold flex items-center justify-center gap-2 shadow-lg shadow-green-900/20">
                  <CheckCircle size={20} /> Completa
                </button>
              </>
            )}
            {repair.status === 'Pronto' && (
              <div className="flex-1 py-3 bg-gray-700 rounded-xl text-center text-gray-400 text-sm">Riparazione Completata</div>
            )}
          </div>
        </div>

        {/* Details */}
        <div className="space-y-4">
          <div>
            <h3 className="text-xs font-bold text-slate-500 uppercase tracking-widest mb-1">Guasto Dichiarato</h3>
            <p className="bg-slate-800/50 p-3 rounded-lg text-sm border border-slate-700/50">{repair.faultDeclared}</p>
          </div>
          <div>
            <h3 className="text-xs font-bold text-slate-500 uppercase tracking-widest mb-1">Note Tecniche</h3>
            <p className="bg-slate-800/50 p-3 rounded-lg text-sm border border-slate-700/50 min-h-[60px]">{repair.techNotes || 'Nessuna nota tecnica.'}</p>
          </div>
        </div>

        {/* Parts Section Shortcut */}
        <div>
          <h3 className="text-xs font-bold text-slate-500 uppercase tracking-widest mb-2">Ricambi Utilizzati</h3>
          <div className="bg-slate-800 rounded-xl p-1">
            {(repair.replacedParts || []).length > 0 ? (
              <ul className="divide-y divide-slate-700">
                {repair.replacedParts.map((p, i) => (
                  <li key={i} className="p-3 text-sm flex items-center gap-2"><div className="w-2 h-2 rounded-full bg-indigo-500"></div>{p}</li>
                ))}
              </ul>
            ) : <p className="p-3 text-center text-sm text-slate-600 italic">Nessun ricambio.</p>}

            <button className="w-full py-3 border-t border-slate-700 text-indigo-400 font-bold text-sm hover:bg-slate-700/50 rounded-b-xl">
              + Aggiungi Ricambio
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// Missing icons import correction if needed: PlayCircle, PauseCircle

// Hotfix emergenza: nessun caricamento repairs per le VideoWall
// anche quando l'utente passa a questa view dal menu interno.
function SuspendedVideoWall() {
  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-8 text-center">
      <div className="max-w-xl">
        <h1 className="text-3xl font-bold mb-4">VideoWall temporaneamente sospesa</h1>
        <p>Le richieste Firestore dei monitor sono disattivate per proteggere le quote.</p>
        <p className="mt-3 text-slate-400">Le funzioni operative del laboratorio rimangono disponibili.</p>
      </div>
    </div>
  );
}

// --- FEATURES: VIDEOWALL (V5.3) ---
function VideoWallView() {
  const [repairs, setRepairs] = useState([]);
  const [time, setTime] = useState(new Date());

  // 0. Auto-Fetch Realtime Data
  useEffect(() => {
    let active = true;
    const fetchData = async () => {
      try {
        const data = await service.getRepairs();
        if (active) setRepairs(data || []);
      } catch (e) {
        console.error("VideoWall Failed to fetch live repairs:", e);
      }
    };
    fetchData(); // run immediately
    const poller = setInterval(fetchData, 15000); // Poll every 15s to keep board alive
    return () => { active = false; clearInterval(poller); };
  }, []);

  const [chartData, setChartData] = useState([]);
  const [activeMetricKey, setActiveMetricKey] = useState('entrata');
  
  const metricsList = [
    { key: 'entrata', label: 'In Entrata', color: '#6366f1', hex: 'rgb(99 102 241)', icon: Package },
    { key: 'lavorazione', label: 'In Lavorazione', color: '#a855f7', hex: 'rgb(168 85 247)', icon: Wrench },
    { key: 'staging', label: 'In Staging', color: '#06b6d4', hex: 'rgb(6 182 212)', icon: LayoutGrid },
    { key: 'attesa', label: 'Attesa Parti', color: '#f97316', hex: 'rgb(249 115 22)', icon: Clock },
    { key: 'riparati', label: 'Riparati Oggi', color: '#10b981', hex: 'rgb(16 185 129)', icon: Zap }
  ];

  // 1. Clock Engine
  useEffect(() => {
    const timer = setInterval(() => setTime(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  // 2. Data Calculation
  const stats = useMemo(() => {
    const todayStr = new Date().toDateString();
    return {
      entrata: repairs.filter(r => r.status === 'Ingresso').length,
      lavorazione: repairs.filter(r => r.status === 'In Lavorazione').length,
      staging: repairs.filter(r => r.status === 'Staging').length,
      attesa: repairs.filter(r => r.status === 'Attesa Parti').length,
      riparati: repairs.filter(r => r.status === 'Riparato' && r.dateOut && new Date(r.dateOut).toDateString() === todayStr).length
    };
  }, [repairs]);

  // NEW: Grouped Repaired Today List
  const repairedTodayList = useMemo(() => {
    const todayStr = new Date().toDateString();
    return repairs.filter(r => r.status === 'Riparato' && r.dateOut && new Date(r.dateOut).toDateString() === todayStr);
  }, [repairs]);
  
  const repairedGroups = useMemo(() => {
    const groups = {};
    repairedTodayList.forEach(r => {
      const cat = r.category || 'Altro';
      const mod = r.model || 'Sconosciuto';
      if (!groups[cat]) groups[cat] = {};
      if (!groups[cat][mod]) groups[cat][mod] = 0;
      groups[cat][mod]++;
    });
    return groups;
  }, [repairedTodayList]);

  // 3. Cron Job (Midnight Snapshot)
  useEffect(() => {
    const cron = setInterval(() => {
      const now = new Date();
      if (now.getHours() === 0 && now.getMinutes() === 0) {
        const isoDate = now.toISOString();
        const localDateStr = isoDate.split('T')[0]; // simple YYYY-MM-DD
        const lastSaved = localStorage.getItem('lastSnapshotDate');
        
        if (lastSaved !== localDateStr && db) {
          // Write to Firestore!
          addDoc(collection(db, "dailySnapshots"), {
            date: localDateStr,
            entrata: stats.entrata,
            lavorazione: stats.lavorazione,
            staging: stats.staging,
            attesa: stats.attesa,
            riparati: stats.riparati,
            timestamp: serverTimestamp()
          }).then(() => {
            console.log("Daily Snapshot Saved:", localDateStr);
            localStorage.setItem('lastSnapshotDate', localDateStr);
            loadChartData();
          }).catch(console.error);
        }
      }
    }, 60000); // Check every minute
    return () => clearInterval(cron);
  }, [stats]);

  // 4. Chart Data Fetcher
  const loadChartData = async () => {
    if (!db) return;
    try {
      const q = query(collection(db, "dailySnapshots"), orderBy("date", "desc"));
      const snap = await getDocs(q);
      const data = snap.docs.map(d => d.data());
      setChartData(data.reverse()); // Chronological left-to-right
    } catch(e) {
      console.error("Failed to load snapshots", e);
    }
  };

  useEffect(() => {
    loadChartData();
  }, []);

  // 5. Chart Rotator
  useEffect(() => {
    const rotator = setInterval(() => {
      setActiveMetricKey(current => {
        const currentIndex = metricsList.findIndex(m => m.key === current);
        const nextIndex = (currentIndex + 1) % metricsList.length;
        return metricsList[nextIndex].key;
      });
    }, 120000); // Rotate every 2 mins
    return () => clearInterval(rotator);
  }, []);

  const activeMetric = metricsList.find(m => m.key === activeMetricKey);

  // --- DEV TOOLS: MOCK DATA INJECTION ---
  const handleInjectMockData = async () => {
    if (!confirm('Vuoi generare 30 giorni di dati storici fittizi?')) return;
    try {
      const batch = writeBatch(db);
      const now = new Date();
      // Generate past 30 days
      for (let i = 30; i >= 1; i--) {
        const d = new Date(now);
        d.setDate(d.getDate() - i);
        const dayStr = d.toISOString().split('T')[0];
        
        // Random pseudo-realistic fluctuations
        const entrata = Math.floor(Math.random() * 20) + 10;
        const lavorazione = Math.floor(Math.random() * 30) + 15;
        const staging = Math.floor(Math.random() * 15) + 5;
        const attesa = Math.floor(Math.random() * 10) + 2;
        const riparati = Math.floor(Math.random() * 25) + 8;
        
        batch.set(doc(collection(db, "dailySnapshots"), dayStr), {
          date: dayStr,
          entrata, lavorazione, staging, attesa, riparati,
          timestamp: serverTimestamp()
        });
      }
      await batch.commit();
      alert("Dati fittizi da 30 giorni generati con successo!");
      window.location.reload();
    } catch(e) {
      console.error(e);
      alert("Errore generazione: " + e.message);
    }
  };

  const handleClearMockData = async () => {
    if (!confirm('⚠️ ATTENZIONE: Vuoi ELIMINARE TUTTI i dati storici giornalieri?')) return;
    try {
      const snap = await getDocs(collection(db, "dailySnapshots"));
      const batch = writeBatch(db);
      snap.docs.forEach(d => batch.delete(d.ref));
      await batch.commit();
      alert("Database storici azzerato completamente!");
      window.location.reload();
    } catch(e) {
      console.error(e);
      alert("Errore: " + e.message);
    }
  };

  // NEW: Calculate Average Durations (V5.4)
  const avgDurations = useMemo(() => {
    if (!repairs || repairs.length === 0) return { entrata: 0, lavorazione: 0, attesa: 0, staging: 0, totale: 0 };
    
    const times = { entrata: [], lavorazione: [], attesa: [], staging: [], totale: [] };
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

    repairs.forEach(r => {
      if (!r.timeline || r.timeline.length === 0) return;
      const lastUpd = r.lastUpdate?.toDate ? r.lastUpdate.toDate() : (r.lastUpdate ? new Date(r.lastUpdate) : new Date(r.dateIn || Date.now()));
      if (lastUpd < thirtyDaysAgo) return;

      if (r.status === 'Riparato' || r.status === 'Spedito') {
        const outEvent = r.timeline.find(t => t.status === 'Riparato' || t.status === 'Spedito');
        if (outEvent && r.dateIn) {
          const dt = new Date(outEvent.date) - new Date(r.dateIn);
          if (dt > 0) times.totale.push(dt);
        }
      }

      const tml = [...r.timeline].sort((a,b) => new Date(a.date) - new Date(b.date));
      
      if (['Ingresso', 'In Lavorazione', 'Attesa Parti', 'Staging'].includes(r.status)) {
        tml.push({ status: 'NOW', date: new Date().toISOString() });
      }

      for (let i = 0; i < tml.length - 1; i++) {
        const current = tml[i];
        const next = tml[i+1];
        const duration = new Date(next.date) - new Date(current.date);
        
        if (duration < 0) continue;
        
        if (current.status === 'Ingresso') times.entrata.push(duration);
        if (current.status === 'In Lavorazione') times.lavorazione.push(duration);
        if (current.status === 'Attesa Parti') times.attesa.push(duration);
        if (current.status === 'Staging') times.staging.push(duration);
      }
    });

    const avg = (arr) => arr.length ? arr.reduce((a,b)=>a+b, 0) / arr.length : 0;
    return {
      entrata: avg(times.entrata),
      lavorazione: avg(times.lavorazione),
      staging: avg(times.staging),
      attesa: avg(times.attesa),
      totale: avg(times.totale)
    };
  }, [repairs]);

  const formatDuration = (ms) => {
    if (!ms || ms === 0) return "-";
    const minutes = Math.floor((ms / (1000 * 60)) % 60);
    const hours = Math.floor((ms / (1000 * 60 * 60)) % 24);
    const days = Math.floor(ms / (1000 * 60 * 60 * 24));
    
    if (days > 0) return `${days}g ${hours}h`;
    if (hours > 0) return `${hours}h ${minutes}m`;
    return `${minutes}m`;
  };

  return (
    <div className="min-h-screen min-w-full bg-slate-950 text-white p-8 font-sans overflow-hidden flex flex-col fixed inset-0 z-50">
      
      {/* DEV BUTTONS */}
      <div className="absolute top-6 right-8 z-[100] flex gap-3">
        <button onClick={handleInjectMockData} className="px-4 py-2 bg-emerald-600/30 hover:bg-emerald-500 border border-emerald-500/50 rounded-xl text-xs font-bold font-mono transition-colors drop-shadow-md">Inject 30-Day Mock</button>
        <button onClick={handleClearMockData} className="px-4 py-2 bg-red-600/30 hover:bg-red-500 border border-red-500/50 rounded-xl text-xs font-bold font-mono transition-colors drop-shadow-md">Clear History</button>
      </div>

      {/* HEADER */}
      <div className="flex justify-between items-center mb-12 px-2">
        <div className="flex items-center gap-6">
          <div className="bg-white/10 p-3 rounded-[2rem] border border-white/10 shadow-[0_0_40px_rgba(255,255,255,0.05)] backdrop-blur-md h-20 xl:h-24 flex items-center justify-center overflow-hidden">
            <img src="/mvs-logo.png" alt="MVS Logo" className="h-full w-auto object-contain" />
          </div>
          <div>
            <h1 className="text-5xl font-black tracking-tighter bg-clip-text text-transparent bg-gradient-to-r from-white to-slate-400 mb-1">TECHLAB</h1>
            <div className="text-indigo-400 font-bold uppercase tracking-[0.4em] text-md">Live Dashboard</div>
          </div>
        </div>
        <div className="text-7xl font-black font-mono tracking-tighter bg-clip-text text-transparent bg-gradient-to-br from-white to-slate-500 drop-shadow-[0_4px_20px_rgba(0,0,0,0.5)]">
          {time.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })}
          <span className="text-4xl text-slate-500 ml-2 animate-pulse">: {time.getSeconds().toString().padStart(2, '0')}</span>
        </div>
      </div>

      {/* CARDS ROW */}
      <div className="grid grid-cols-5 gap-6 xl:gap-8 mb-12 relative z-10 flex-shrink-0">
        {metricsList.map((m) => {
          const isActive = m.key === activeMetricKey;
          const IconComp = m.icon;
          return (
            <div key={m.key} className={`relative overflow-hidden rounded-[2rem] p-6 xl:p-8 backdrop-blur-2xl bg-slate-900/60 border flex flex-col justify-between ${isActive ? 'border-white/40 shadow-[0_0_40px_rgba(255,255,255,0.15)] shadow-white/10' : 'border-white/5'} transition-all duration-1000 min-w-0 h-56 xl:h-64`}>
              <div className="absolute -top-10 -right-10 w-48 h-48 opacity-20 filter blur-[50px] rounded-full transition-colors duration-1000 pointer-events-none" style={{ backgroundColor: m.color }} />
              <h3 className="text-xs sm:text-sm xl:text-base font-bold text-slate-400 mb-2 xl:mb-4 uppercase tracking-widest flex items-center gap-2 relative z-10">
                <IconComp size={24} className={`flex-shrink-0 ${isActive ? 'text-white' : ''}`} style={{ color: isActive ? '#fff' : m.color }} />
                <span className="truncate">{m.label}</span>
              </h3>
              <div className="text-5xl xl:text-7xl leading-none font-black tracking-tighter transition-colors duration-1000 relative z-10 truncate" style={{ color: isActive ? '#fff' : m.color }}>
                {stats[m.key] || 0}
              </div>
              
              {/* MINI CHART (30 Days) */}
              <div className="w-full h-12 xl:h-16 relative z-10 mt-auto pt-4 opacity-70">
                {chartData.length > 0 ? (() => {
                  const pastData = chartData.slice(-30);
                  if (pastData.length === 0) return null;
                  const avg = Math.round(pastData.reduce((acc, curr) => acc + (curr[m.key] || 0), 0) / pastData.length);
                  return (
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={pastData}>
                        <ReferenceLine y={avg} stroke="#ffffff40" strokeDasharray="3 3" />
                        <Line type="monotone" dataKey={m.key} stroke={m.color} strokeWidth={3} dot={false} isAnimationActive={false} />
                      </LineChart>
                    </ResponsiveContainer>
                  );
                })() : null}
              </div>

              {isActive && (
                <div className="absolute bottom-0 left-0 h-1.5 animate-pulse transition-colors duration-1000 z-20" style={{ width: '100%', backgroundColor: m.color }} />
              )}
            </div>
          );
        })}
      </div>

      {/* SECOND ROW: DURATIONS */}
      <div className="grid grid-cols-5 gap-6 xl:gap-8 mb-12 relative z-10 flex-shrink-0">
        {metricsList.map((m) => (
          <div key={`dur-${m.key}`} className="bg-slate-900/40 border border-white/5 rounded-2xl p-4 xl:p-5 flex flex-col justify-center shadow-lg transition-colors duration-1000 group hover:bg-slate-800/60">
            <div className="flex items-center gap-2 mb-2 opacity-50 group-hover:opacity-100 transition-opacity">
              <Clock size={14} className="text-slate-400" />
              <span className="text-[10px] xl:text-xs font-bold uppercase tracking-widest text-slate-400">
                {m.key === 'riparati' ? 'Tempo Medio Riparazione' : `Media ${m.label}`}
              </span>
            </div>
            <div className="text-xl xl:text-2xl font-mono font-bold text-slate-300">
              {formatDuration(avgDurations[m.key === 'riparati' ? 'totale' : m.key])}
            </div>
          </div>
        ))}
      </div>

      {/* BOTTOM SECTION */}
      <div className="flex-1 min-h-0 flex gap-6 xl:gap-8">
        {/* CHART AREA (3/5) */}
        <div className="w-[60%] bg-slate-900/40 backdrop-blur-2xl rounded-[2.5rem] border border-white/5 p-8 xl:p-10 flex flex-col relative overflow-hidden shadow-2xl">
          <h2 className="text-2xl xl:text-3xl font-black text-slate-300 mb-8 flex items-center gap-4 uppercase tracking-tight">
            <Activity className="text-indigo-400 w-8 h-8 flex-shrink-0" />
            <span className="truncate">Storico Trend: <span className="transition-colors duration-1000" style={{ color: activeMetric.color }}>{activeMetric.label}</span></span>
          </h2>
          <div className="flex-1 w-full relative">
            {chartData.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                 <AreaChart data={chartData} margin={{ top: 20, right: 20, left: -20, bottom: 20 }}>
                   <defs>
                     <linearGradient id="colorMetric" x1="0" y1="0" x2="0" y2="1">
                       <stop offset="0%" stopColor={activeMetric.hex} stopOpacity={0.6}/>
                       <stop offset="90%" stopColor={activeMetric.hex} stopOpacity={0.0}/>
                     </linearGradient>
                   </defs>
                   <CartesianGrid strokeDasharray="3 3" stroke="#ffffff08" vertical={false} />
                   <XAxis dataKey="date" stroke="#475569" tick={{ fill: '#64748b', fontSize: 16, fontWeight: '500' }} tickMargin={20} axisLine={false} tickLine={false} tickFormatter={(val) => {
                      const d = new Date(val);
                      return `${d.getDate().toString().padStart(2, '0')}/${(d.getMonth()+1).toString().padStart(2, '0')}`;
                   }} />
                   <YAxis stroke="#475569" tick={{ fill: '#cbd5e1', fontSize: 20, fontWeight: '900' }} axisLine={false} tickLine={false} />
                   <Tooltip 
                     contentStyle={{ backgroundColor: '#0f172a', borderColor: '#334155', color: '#fff', borderRadius: '1rem', padding: '1.5rem', boxShadow: '0 10px 25px -5px rgba(0, 0, 0, 0.5)' }}
                     itemStyle={{ fontSize: '1.25rem', fontWeight: 'bold' }}
                     labelStyle={{ color: '#94a3b8', marginBottom: '0.5rem', fontWeight: 'bold' }}
                   />
                   <Area type="monotone" dataKey={activeMetricKey} stroke={activeMetric.hex} strokeWidth={6} fillOpacity={1} fill="url(#colorMetric)" animationDuration={1500} />
                 </AreaChart>
              </ResponsiveContainer>
            ) : (
              <div className="absolute inset-0 flex items-center justify-center text-slate-600 font-bold text-2xl flex-col gap-6 text-center px-20">
                <Database size={64} className="opacity-50 text-indigo-500/50" />
                <p>Nessun dato storico giornaliero presente nel database.</p>
                <p className="text-lg text-slate-500 font-normal">Il Kiosk "fotograferà" i numeri in background allo scoccare della mezzanotte (00:00). Lascia il pannello in esecuzione.</p>
              </div>
            )}
          </div>
        </div>

        {/* REPAIRED TODAY LIST AREA (2/5) */}
        <div className="w-[40%] bg-slate-900/40 backdrop-blur-2xl rounded-[2.5rem] border border-white/5 p-8 xl:p-10 flex flex-col relative overflow-hidden shadow-2xl">
          <h2 className="text-2xl xl:text-3xl font-black text-slate-300 mb-8 flex items-center gap-4 uppercase tracking-tight">
            <Zap className="text-emerald-400 w-8 h-8 flex-shrink-0" /> 
            <span className="truncate">Riparati Oggi</span>
            <span className="ml-auto text-emerald-400 bg-emerald-400/10 px-4 py-1 rounded-xl text-2xl">{repairedTodayList.length}</span>
          </h2>
          
          <div className="flex-1 overflow-y-auto pr-3 custom-scrollbar space-y-4">
            {Object.entries(repairedGroups).length > 0 ? (
              Object.entries(repairedGroups).sort(([a],[b]) => a.localeCompare(b)).map(([cat, models]) => (
                <div key={cat} className="animate-fade-in">
                  <h3 className="text-sm xl:text-base font-bold text-slate-500 mb-2 border-b border-slate-700/50 pb-1.5 uppercase tracking-widest">{cat}</h3>
                  <ul className="space-y-1.5">
                    {Object.entries(models).sort(([a],[b]) => a.localeCompare(b)).map(([mod, count]) => (
                      <li key={mod} className="flex justify-between items-center gap-2 xl:gap-3 text-xs xl:text-sm font-bold text-slate-200 bg-slate-800/60 p-2.5 xl:p-3 rounded-xl border border-slate-700/50 shadow-inner leading-tight">
                        <span className="break-words flex-1 min-w-0">{mod}</span>
                        <span className="text-emerald-400 bg-emerald-400/10 px-2.5 py-1 rounded-lg border border-emerald-500/20 flex-shrink-0 text-xs xl:text-sm">x {count}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))
            ) : (
              <div className="h-full flex flex-col items-center justify-center text-slate-600 font-bold text-xl gap-6 text-center">
                 <Package size={64} className="opacity-30 text-emerald-500/30" />
                 <p>Nessun apparato riparato oggi.</p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

// --- SHARED UI COMPONENTS FOR VIDEOWALLS ---
const LabCard = ({ title, value, icon: Icon, colorClass, valueClass = "text-8xl", titleClass = "text-xl text-slate-300", className = "" }) => (
  <div className={`bg-slate-800 rounded-2xl p-6 border shadow-lg flex flex-col justify-between h-full relative overflow-hidden ${colorClass} ${className}`}>
    <div className="flex justify-between items-start relative z-10">
      <h3 className={`${titleClass} font-bold uppercase tracking-wider`}>{title}</h3>
      <div className="p-3 rounded-full bg-slate-900/50 backdrop-blur-sm">
        <Icon size={32} />
      </div>
    </div>
    <div className="mt-8 relative z-10 flex-1 flex items-end">
      <span className={`${valueClass} font-black leading-none drop-shadow-md`}>{value}</span>
    </div>
    {/* Subtle background glow */}
    <div className="absolute -bottom-10 -right-10 opacity-10 pointer-events-none">
      <Icon size={200} />
    </div>
  </div>
);



const CategoryGridPerformanceCard = ({ categoryPerformances, className = "" }) => {
  // Sort descending by target
  const sortedPerformances = [...(categoryPerformances || [])].sort((a, b) => b.target - a.target);

  return (
    <div className={`bg-slate-800 rounded-2xl p-6 border border-emerald-500/50 shadow-[0_0_50px_rgba(16,185,129,0.1)] flex flex-col h-full relative overflow-hidden ${className}`}>
      <div className="flex justify-between items-start relative z-10 mb-4 border-b border-slate-700 pb-2">
        <h3 className="text-xl font-bold uppercase tracking-wider text-emerald-400">Performance Categorie</h3>
        <Activity size={24} className="text-emerald-400" />
      </div>
      
      {!sortedPerformances || sortedPerformances.length === 0 ? (
        <div className="flex-1 flex items-center justify-center relative z-10">
          <p className="text-slate-500 italic">Nessun target configurato</p>
        </div>
      ) : (
        <div className="flex flex-col gap-4 flex-1 content-start overflow-y-auto pr-2 custom-scrollbar relative z-10">
          {sortedPerformances.map(perf => {
            const isPositive = perf.scostamento > 0;
            const isNegative = perf.scostamento < 0;
            let color = "text-blue-400";
            let bg = "bg-blue-900/10 border-blue-500/30 w-full";
            let icon = <Activity size={24} className={color} />;
            
            if (isPositive) {
              color = "text-emerald-400";
              bg = "bg-emerald-900/20 border-emerald-500/50 shadow-[0_0_15px_rgba(16,185,129,0.15)] w-full";
              icon = <TrendingUp size={24} className={color} />;
            } else if (isNegative) {
              color = "text-orange-400";
              bg = "bg-orange-900/20 border-orange-500/50 shadow-[0_0_15px_rgba(249,115,22,0.15)] w-full";
              icon = <TrendingDown size={24} className={color} />;
            }

            return (
              <div key={perf.category} className={`rounded-xl p-5 border flex flex-col justify-between ${bg} gap-3 shrink-0`}>
                 <div className="flex justify-between items-center">
                   <span className="text-lg font-black uppercase tracking-widest text-slate-200">{perf.category}</span>
                   {icon}
                 </div>
                 <div className="flex justify-between items-end pt-3 border-t border-white/5">
                    <div className="flex flex-col items-center flex-1">
                      <span className="text-[10px] font-bold uppercase tracking-widest text-slate-400 mb-1">Completate</span>
                      <span className="text-4xl font-black text-slate-100">{perf.completate}</span>
                    </div>
                    <div className="flex flex-col items-center flex-1 border-l border-white/5">
                      <span className="text-[10px] font-bold uppercase tracking-widest text-slate-400 mb-1">Target</span>
                      <span className="text-4xl font-black text-slate-500">{perf.target}</span>
                    </div>
                    <div className="flex flex-col items-center flex-1 border-l border-white/5">
                      <span className="text-[10px] font-bold uppercase tracking-widest text-slate-400 mb-1">Scostamento</span>
                      <span className={`text-4xl font-black drop-shadow-lg ${color}`}>
                        {perf.scostamento > 0 ? `+${perf.scostamento}` : perf.scostamento}
                      </span>
                    </div>
                 </div>
              </div>
            );
          })}
        </div>
      )}

      <div className="absolute -bottom-20 -left-10 opacity-[0.03] pointer-events-none text-emerald-500">
        <CheckCircle size={400} />
      </div>
    </div>
  );
};

const BacklogVsCompletedChart = ({ snapshots }) => {
  if (!snapshots || snapshots.length === 0) {
    return (
      <div className="bg-slate-800 rounded-2xl p-4 border border-slate-700 flex flex-col h-full items-center justify-center">
        <Database size={32} className="text-slate-600 mb-2" />
        <p className="text-slate-500 uppercase tracking-widest text-xs font-bold">Nessun dato storico</p>
      </div>
    );
  }
  
  const data = snapshots.map(s => {
    const dateLabel = s.date.split('-').slice(1).join('/');
    return {
      name: dateLabel,
      Backlog: s.metrics.backlogGlobale || 0,
      Completate: s.metrics.completateGlobale || 0
    };
  });

  return (
    <div className="bg-slate-800 rounded-2xl p-4 border border-slate-700 flex flex-col h-full w-full relative overflow-hidden">
      <h3 className="text-xs font-bold uppercase tracking-widest text-slate-400 mb-2 border-b border-slate-700 pb-1">Trend Globale (Backlog vs Completate)</h3>
      <div className="flex-1 min-h-0 pt-2">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={data} margin={{ top: 5, right: 5, left: -25, bottom: 0 }}>
            <defs>
              <linearGradient id="colorBacklog" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="#a855f7" stopOpacity={0.4}/>
                <stop offset="95%" stopColor="#a855f7" stopOpacity={0}/>
              </linearGradient>
              <linearGradient id="colorCompletate" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="#10b981" stopOpacity={0.4}/>
                <stop offset="95%" stopColor="#10b981" stopOpacity={0}/>
              </linearGradient>
            </defs>
            <CartesianGrid strokeDasharray="3 3" stroke="#334155" vertical={false} />
            <XAxis dataKey="name" stroke="#64748b" fontSize={10} tickLine={false} axisLine={false} />
            <YAxis stroke="#64748b" fontSize={10} tickLine={false} axisLine={false} />
            <Tooltip contentStyle={{ backgroundColor: '#1e293b', border: '1px solid #334155', borderRadius: '8px', color: '#f8fafc' }} />
            <Legend iconType="circle" wrapperStyle={{ fontSize: '10px' }} />
            <Area type="monotone" dataKey="Backlog" stroke="#a855f7" strokeWidth={3} fillOpacity={1} fill="url(#colorBacklog)" />
            <Area type="monotone" dataKey="Completate" stroke="#10b981" strokeWidth={3} fillOpacity={1} fill="url(#colorCompletate)" />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
};

const CategoryTrendChart = ({ snapshots, categories = [] }) => {
  const [selectedCat, setSelectedCat] = useState("");

  useEffect(() => {
    if (categories && categories.length > 0 && !selectedCat) {
      const defaultCat = categories.find(c => c.toUpperCase() === "PC PORTATILI") || categories[0];
      setSelectedCat(defaultCat);
    }
  }, [categories, selectedCat]);

  if (!snapshots || snapshots.length === 0) {
    return (
      <div className="bg-slate-800 rounded-2xl p-4 border border-slate-700 flex flex-col h-full items-center justify-center">
        <Activity size={32} className="text-slate-600 mb-2" />
        <p className="text-slate-500 uppercase tracking-widest text-xs font-bold">Nessun dato storico</p>
      </div>
    );
  }

  const data = snapshots.map(s => {
    const dateLabel = s.date.split('-').slice(1).join('/');
    const catPerf = s.categoryPerformances?.find(c => c.category === selectedCat);
    return {
      name: dateLabel,
      Completate: catPerf ? catPerf.completate : 0,
      Target: catPerf ? catPerf.target : 0
    };
  });

  return (
    <div className="bg-slate-800 rounded-2xl p-4 border border-slate-700 flex flex-col h-full w-full relative overflow-hidden">
      <div className="flex justify-between items-center mb-2 border-b border-slate-700 pb-1">
        <h3 className="text-xs font-bold uppercase tracking-widest text-slate-400">Trend Performance Categoria</h3>
        <select 
          className="bg-slate-900 border border-slate-600 text-slate-300 rounded px-2 py-0.5 text-xs outline-none"
          value={selectedCat}
          onChange={(e) => setSelectedCat(e.target.value)}
        >
          {categories.map(c => <option key={c} value={c}>{c}</option>)}
        </select>
      </div>
      <div className="flex-1 min-h-0 pt-2">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 5, right: 5, left: -25, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#334155" vertical={false} />
            <XAxis dataKey="name" stroke="#64748b" fontSize={10} tickLine={false} axisLine={false} />
            <YAxis stroke="#64748b" fontSize={10} tickLine={false} axisLine={false} />
            <Tooltip contentStyle={{ backgroundColor: '#1e293b', border: '1px solid #334155', borderRadius: '8px', color: '#f8fafc' }} />
            <Legend iconType="circle" wrapperStyle={{ fontSize: '10px' }} />
            <Line type="monotone" dataKey="Completate" stroke="#10b981" strokeWidth={3} dot={{ r: 3, fill: '#10b981', strokeWidth: 0 }} activeDot={{ r: 5 }} />
            <Line type="step" dataKey="Target" stroke="#cbd5e1" strokeWidth={2} strokeDasharray="4 4" dot={false} activeDot={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
};

const RepairedTodayCard = ({ repairs, className="", title="Riparati Oggi" }) => {
  const repairedTodayList = useMemo(() => {
    const todayStr = new Date().toDateString();
    return repairs.filter(r => (r.status === 'Riparato' || r.status === 'Spedito') && r.dateOut && new Date(r.dateOut).toDateString() === todayStr);
  }, [repairs]);

  const repairedGroups = useMemo(() => {
    const groups = {};
    repairedTodayList.forEach(r => {
      const cat = r.category || 'Altro';
      groups[cat] = (groups[cat] || 0) + 1;
    });
    return groups;
  }, [repairedTodayList]);

  return (
    <div className={`bg-slate-800 rounded-2xl p-6 border shadow-lg flex flex-col h-full relative overflow-hidden border-emerald-500/30 ${className}`}>
      <div className="flex justify-between items-center relative z-10 mb-6">
        <h3 className="text-3xl font-black uppercase tracking-wider flex items-center gap-4 text-emerald-400">
          <Zap size={32} /> 
          {title}
        </h3>
        <span className="text-emerald-400 bg-emerald-400/10 px-4 py-1.5 rounded-xl text-3xl font-bold">{repairedTodayList.length}</span>
      </div>
      
      <div className="flex-1 flex flex-col justify-center space-y-4 relative z-10">
        {Object.entries(repairedGroups).length > 0 ? (
          <div className="grid gap-4">
            {Object.entries(repairedGroups).sort(([a],[b]) => a.localeCompare(b)).map(([cat, count]) => (
              <div key={cat} className="flex justify-between items-center gap-4 bg-slate-900/60 p-5 rounded-2xl border border-slate-700/50 shadow-inner animate-fade-in">
                <span className="text-xl font-black uppercase tracking-widest text-slate-300 truncate">{cat}</span>
                <span className="text-emerald-400 bg-emerald-400/10 px-5 py-2 rounded-xl border border-emerald-500/20 text-2xl font-black shrink-0">
                  x {count}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center text-slate-600 font-bold text-xl gap-6 text-center">
             <Package size={64} className="opacity-30 text-emerald-500/30" />
             <p>Nessun apparato completato oggi.</p>
          </div>
        )}
      </div>
      {/* Subtle background glow */}
      <div className="absolute -bottom-20 -right-10 opacity-[0.03] pointer-events-none text-emerald-500">
        <Zap size={400} />
      </div>
    </div>
  );
};

export const calculateDailyMetrics = (repairs, categoryTargets = {}) => {
  const todayStr = new Date().toDateString();
  
  // Base metrics
  const ingresso = repairs.filter(r => r.status === 'Ingresso').length;
  const ingressoOggi = repairs.filter(r => r.dateIn && new Date(r.dateIn).toDateString() === todayStr).length;
  const inLavorazione = repairs.filter(r => r.status === 'In Lavorazione').length;
  const attesaParti = repairs.filter(r => r.status === 'Attesa Parti').length;
  const attesaPartiOggi = repairs.filter(r => r.status === 'Attesa Parti' && r.datePartsMissing && new Date(r.datePartsMissing).toDateString() === todayStr).length;
  
  const stagingTotal = repairs.filter(r => r.status === 'Staging').length;
  const stagingOggi = repairs.filter(r => {
    if (r.status !== 'Staging') return false;
    const stagingEvent = r.timeline?.find(t => t.status === 'Staging');
    return stagingEvent && new Date(stagingEvent.date).toDateString() === todayStr;
  }).length;
  
  const lavorate = repairs.filter(r => r.dateStart && new Date(r.dateStart).toDateString() === todayStr).length;
  
  const completateList = repairs.filter(r => (r.status === 'Riparato' || r.status === 'Spedito') && r.dateOut && new Date(r.dateOut).toDateString() === todayStr);
  const completateGlobale = completateList.length;

  const categoryPerformances = [];
  Object.entries(categoryTargets).forEach(([cat, target]) => {
    if (target > 0) {
      const completateCat = completateList.filter(r => r.category === cat).length;
      categoryPerformances.push({
        category: cat,
        completate: completateCat,
        target,
        scostamento: completateCat - target
      });
    }
  });

  const backlogGlobale = ingresso + inLavorazione + attesaParti + stagingTotal;

  return {
    ingresso,
    ingressoOggi,
    inLavorazione,
    attesaParti,
    attesaPartiOggi,
    stagingTotal,
    stagingOggi,
    lavorate,
    completateGlobale,
    categoryPerformances,
    backlogGlobale
  };
};

// --- NEW V5.8: BACKLOG REPORT PDF TEMPLATE ---
const BacklogReportTemplate = React.forwardRef(({ repairs = [], snapshots = [], stats = {}, categoryTargets = {}, categories = [] }, ref) => {
  const todayStrISO = new Date().toISOString().split('T')[0];
  const sortedSnaps = useMemo(() => [...(snapshots || [])].sort((a,b) => a.date.localeCompare(b.date)), [snapshots]);
  
  // Yesterday's snapshot (T-1)
  const yesterdaySnap = useMemo(() => {
    return sortedSnaps.slice().reverse().find(s => s.date < todayStrISO) || sortedSnaps[sortedSnaps.length - 1] || null;
  }, [sortedSnaps, todayStrISO]);

  // 7 days ago snapshot (T-7)
  const sevenDaysAgoSnap = useMemo(() => {
    const d = new Date();
    d.setDate(d.getDate() - 7);
    const targetStr = d.toISOString().split('T')[0];
    return sortedSnaps.find(s => s.date <= targetStr) || sortedSnaps[0] || null;
  }, [sortedSnaps]);

  // Helper for delta calculation
  const calcDelta = (currentVal, oldVal, isBadWhenGrowing = true) => {
    const diff = currentVal - (oldVal || 0);
    const pct = oldVal ? ((diff / oldVal) * 100).toFixed(1).replace('.', ',') : '0,0';
    let sign = '';
    if (diff > 0) sign = '↗ +';
    else if (diff < 0) sign = '↘ ';
    else sign = '';
    
    let colorClass = 'text-slate-500 font-bold';
    if (diff !== 0) {
      if (isBadWhenGrowing) {
        colorClass = diff > 0 ? 'text-red-600 font-bold' : 'text-green-600 font-bold';
      } else {
        colorClass = diff > 0 ? 'text-green-600 font-bold' : 'text-red-600 font-bold';
      }
    }
    return { diff, pct, sign, colorClass, text: `${sign}${diff} (${pct}%)` };
  };

  // KPI 1: Backlog Totale
  const backlogToday = stats.backlogGlobale || 0;
  const backlogYesterday = yesterdaySnap?.metrics?.backlogGlobale ?? (yesterdaySnap?.metrics?.ingresso + yesterdaySnap?.metrics?.inLavorazione + yesterdaySnap?.metrics?.stagingTotal + yesterdaySnap?.metrics?.attesaParti) ?? 0;
  const backlogDelta = calcDelta(backlogToday, backlogYesterday, true);
  const backlog7Delta = calcDelta(backlogToday, sevenDaysAgoSnap?.metrics?.backlogGlobale ?? 0, true);

  // KPI 2: Attesa Parti
  const attesaToday = stats.attesaParti || 0;
  const attesaYesterday = yesterdaySnap?.metrics?.attesaParti ?? 0;
  const attesaDelta = calcDelta(attesaToday, attesaYesterday, true);
  const attesa7Delta = calcDelta(attesaToday, sevenDaysAgoSnap?.metrics?.attesaParti ?? 0, true);

  // KPI 3: Completate Oggi
  const completateToday = stats.completateGlobale || 0;
  const completateYesterday = yesterdaySnap?.metrics?.completateGlobale ?? 0;
  const completateDelta = calcDelta(completateToday, completateYesterday, false);
  
  // Total Target
  const totalTarget = useMemo(() => {
    return Object.values(categoryTargets).reduce((acc, val) => acc + Number(val || 0), 0) || 25;
  }, [categoryTargets]);

  // Status badge rule for Completate Oggi
  const getCompletateBadge = (val, target) => {
    const scostamento = val - target;
    if (scostamento >= 0) return { label: 'OK', bg: 'bg-green-600' };
    if (scostamento >= -10) return { label: 'ATTENZIONE', bg: 'bg-orange-500' };
    return { label: 'CRITICO', bg: 'bg-red-600' };
  };
  const completateBadge = getCompletateBadge(completateToday, totalTarget);

  // Status badge rule for Backlog / Attesa
  const getBacklogBadge = (diffIeri, diff7) => {
    if (diffIeri > 0 && diff7 > 0) return { label: 'CRITICO', bg: 'bg-red-600' };
    if (diffIeri > 0 || diff7 > 0) return { label: 'ATTENZIONE', bg: 'bg-orange-500' };
    return { label: 'OK', bg: 'bg-green-600' };
  };
  const backlogBadge = getBacklogBadge(backlogDelta.diff, backlog7Delta.diff);
  const attesaBadge = getBacklogBadge(attesaDelta.diff, attesa7Delta.diff);

  // Focus PC Portatili
  const pcPerfToday = useMemo(() => {
    return stats.categoryPerformances?.find(c => c.category.toUpperCase() === 'PC PORTATILI') || { completate: 0, target: categoryTargets['PC Portatili'] || categoryTargets['PC PORTATILI'] || 25 };
  }, [stats.categoryPerformances, categoryTargets]);
  
  const pcCompletate = pcPerfToday.completate || 0;
  const pcTarget = pcPerfToday.target || 25;
  const pcDeltaVal = pcCompletate - pcTarget;
  
  const pcYesterdayPerf = yesterdaySnap?.categoryPerformances?.find(c => c.category.toUpperCase() === 'PC PORTATILI');
  const pcDeltaIeri = calcDelta(pcCompletate, pcYesterdayPerf?.completate ?? 0, false);
  
  const pcBadge = getCompletateBadge(pcCompletate, pcTarget);

  // Distribuzione Backlog Table Rows
  const ingressoToday = stats.ingresso || 0;
  const ingressoIeri = yesterdaySnap?.metrics?.ingresso ?? 0;
  const ingresso7 = sevenDaysAgoSnap?.metrics?.ingresso ?? 0;
  const ingressoDeltaIeri = calcDelta(ingressoToday, ingressoIeri, true);
  const ingressoDelta7 = calcDelta(ingressoToday, ingresso7, true);

  const preinstallToday = stats.stagingTotal || 0;
  const preinstallIeri = yesterdaySnap?.metrics?.stagingTotal ?? 0;
  const preinstall7 = sevenDaysAgoSnap?.metrics?.stagingTotal ?? 0;
  const preinstallDeltaIeri = calcDelta(preinstallToday, preinstallIeri, true);
  const preinstallDelta7 = calcDelta(preinstallToday, preinstall7, true);

  const inLavToday = stats.inLavorazione || 0;
  const inLavIeri = yesterdaySnap?.metrics?.inLavorazione ?? 0;
  const inLav7 = sevenDaysAgoSnap?.metrics?.inLavorazione ?? 0;
  const inLavDeltaIeri = calcDelta(inLavToday, inLavIeri, true);
  const inLavDelta7 = calcDelta(inLavToday, inLav7, true);

  // Sparkline data generator (last 7 snapshots + today)
  const getSparklineData = (key) => {
    const last7 = sortedSnaps.slice(-7);
    const pts = last7.map(s => ({
      val: s.metrics?.[key] ?? 0
    }));
    let todayVal = 0;
    if (key === 'attesaParti') todayVal = attesaToday;
    if (key === 'ingresso') todayVal = ingressoToday;
    if (key === 'stagingTotal') todayVal = preinstallToday;
    if (key === 'inLavorazione') todayVal = inLavToday;
    if (key === 'backlogGlobale') todayVal = backlogToday;
    pts.push({ val: todayVal });
    return pts;
  };

  // Trend Chart Data (PC Portatili over last 14 snapshots)
  const lineChartData = useMemo(() => {
    const last14 = sortedSnaps.slice(-14);
    const pts = last14.map(s => {
      const dateLabel = s.date.split('-').slice(1).join('/');
      const catPerf = s.categoryPerformances?.find(c => c.category.toUpperCase() === 'PC PORTATILI');
      return {
        name: dateLabel,
        Completate: catPerf ? catPerf.completate : (s.metrics?.completateGlobale || 0),
        Target: catPerf ? catPerf.target : pcTarget
      };
    });
    const todayDateStr = new Date().toLocaleDateString('it-IT', { day: '2-digit', month: '2-digit' });
    pts.push({
      name: todayDateStr,
      Completate: pcCompletate,
      Target: pcTarget
    });
    return pts;
  }, [sortedSnaps, pcCompletate, pcTarget]);


  const formattedReportDate = new Date().toLocaleDateString('it-IT', { day: '2-digit', month: 'long', year: 'numeric' });

  return (
    <div ref={ref} className="w-[794px] min-h-[1123px] bg-white text-slate-800 p-8 font-sans box-border select-none relative flex flex-col justify-between" style={{ width: '794px', minHeight: '1123px' }}>
      <div>
        {/* HEADER */}
        <div className="flex justify-between items-start border-b-2 border-blue-600 pb-4 mb-6">
          <div>
            <h1 className="text-3xl font-black text-slate-900 tracking-tight uppercase leading-none mb-1">REPORT BACKLOG LABORATORIO</h1>
            <div className="text-slate-600 font-bold text-sm">Aggiornamento del <span className="text-blue-600">{formattedReportDate}</span></div>
          </div>
          <div className="flex flex-col items-end">
            <img src="/mvs-logo.png" alt="MVS Logo" className="h-14 w-auto object-contain mb-1" />
            <span className="text-[10px] italic font-semibold text-amber-500 tracking-wider">Getting Better</span>
          </div>
        </div>

        {/* SECTION 1: PANORAMICA GENERALE */}
        <div className="mb-6">
          <h2 className="text-blue-900 font-black text-sm uppercase tracking-wider text-center mb-3">PANORAMICA GENERALE</h2>
          <div className="grid grid-cols-3 gap-4">
            {/* CARD 1: BACKLOG TOTALE */}
            <div className="border border-slate-200 rounded-2xl p-4 flex flex-col items-center justify-between bg-slate-50/30 shadow-sm relative overflow-hidden">
              <span className="text-slate-700 font-bold text-xs uppercase tracking-wider text-center mb-2">BACKLOG TOTALE</span>
              <div className="flex items-center gap-3 my-2">
                <Package className="text-blue-500 shrink-0" size={36} />
                <span className="text-5xl font-black text-blue-600 tracking-tight">{backlogToday}</span>
              </div>
              <div className="text-xs font-medium text-slate-500 mb-3">
                Trend (vs ieri): <span className={backlogDelta.colorClass}>{backlogDelta.text}</span>
              </div>
              <div className={`${backlogBadge.bg} text-white font-black text-[11px] px-5 py-1 rounded-full uppercase tracking-wider shadow-sm`}>
                {backlogBadge.label}
              </div>
            </div>

            {/* CARD 2: ATTESA PARTI */}
            <div className="border border-slate-200 rounded-2xl p-4 flex flex-col items-center justify-between bg-slate-50/30 shadow-sm relative overflow-hidden">
              <span className="text-slate-700 font-bold text-xs uppercase tracking-wider text-center mb-2">ATTESA PARTI</span>
              <div className="flex items-center gap-3 my-2">
                <Clock className="text-orange-500 shrink-0" size={36} />
                <span className="text-5xl font-black text-orange-500 tracking-tight">{attesaToday}</span>
              </div>
              <div className="text-xs font-medium text-slate-500 mb-3">
                Trend (vs ieri): <span className={attesaDelta.colorClass}>{attesaDelta.text}</span>
              </div>
              <div className={`${attesaBadge.bg} text-white font-black text-[11px] px-5 py-1 rounded-full uppercase tracking-wider shadow-sm`}>
                {attesaBadge.label}
              </div>
            </div>

            {/* CARD 3: COMPLETATE OGGI */}
            <div className="border border-slate-200 rounded-2xl p-4 flex flex-col items-center justify-between bg-slate-50/30 shadow-sm relative overflow-hidden">
              <span className="text-slate-700 font-bold text-xs uppercase tracking-wider text-center mb-2">COMPLETATE OGGI</span>
              <div className="flex items-center gap-3 my-2">
                <CheckCircle className="text-green-600 shrink-0" size={36} />
                <span className="text-5xl font-black text-green-600 tracking-tight">{completateToday}</span>
              </div>
              <div className="text-slate-500 text-xs text-center font-medium my-1 border-b border-slate-200 pb-1 w-full">
                Target giornaliero: <span className="font-bold text-slate-700">{totalTarget}</span>
              </div>
              <div className="text-xs font-medium text-slate-500 mb-3">
                Trend (vs ieri): <span className={completateDelta.colorClass}>{completateDelta.text}</span>
              </div>
              <div className={`${completateBadge.bg} text-white font-black text-[11px] px-5 py-1 rounded-full uppercase tracking-wider shadow-sm`}>
                {completateBadge.label}
              </div>
            </div>
          </div>
        </div>

        {/* SECTION 2: FOCUS PC PORTATILI */}
        <div className="mb-6">
          <div className="border-2 border-red-500 rounded-2xl p-5 relative bg-white shadow-sm mt-3">
            <span className="absolute -top-3 left-1/2 -translate-x-1/2 bg-white px-4 text-blue-900 font-black text-sm uppercase tracking-wider">
              FOCUS: PC PORTATILI
            </span>
            <div className="grid grid-cols-4 gap-4 pt-1 items-center">
              <div className="flex flex-col items-center justify-center border-r border-slate-100">
                <span className="text-xs uppercase font-bold text-slate-600 mb-1">COMPLETATE</span>
                <span className="text-4xl font-black text-slate-800">{pcCompletate}</span>
                <span className="text-[11px] text-slate-500 mt-1">Trend: <span className={pcDeltaIeri.colorClass}>{pcDeltaIeri.text}</span></span>
              </div>
              <div className="flex flex-col items-center justify-center border-r border-slate-100">
                <span className="text-xs uppercase font-bold text-slate-600 mb-1">TARGET</span>
                <span className="text-4xl font-black text-blue-600">{pcTarget}</span>
                <span className="text-[11px] text-slate-500 mt-1">Target giornaliero</span>
              </div>
              <div className="flex flex-col items-center justify-center border-r border-slate-100">
                <span className="text-xs uppercase font-bold text-slate-600 mb-1">DELTA</span>
                <span className={`text-4xl font-black ${pcDeltaVal >= 0 ? 'text-green-600' : 'text-red-600'}`}>
                  {pcDeltaVal > 0 ? `+${pcDeltaVal}` : pcDeltaVal}
                </span>
                <span className="text-[11px] text-slate-500 mt-1">Scostamento dal target</span>
              </div>
              <div className="flex flex-col items-center justify-center">
                <span className="text-xs uppercase font-bold text-slate-600 mb-1">STATO</span>
                <div className={`w-7 h-7 rounded-full mb-1 ${pcBadge.label === 'OK' ? 'bg-green-600' : pcBadge.label === 'ATTENZIONE' ? 'bg-orange-500' : 'bg-red-600'}`}></div>
                <span className={`font-black text-xs uppercase ${pcBadge.label === 'OK' ? 'text-green-600' : pcBadge.label === 'ATTENZIONE' ? 'text-orange-500' : 'text-red-600'}`}>
                  {pcBadge.label}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* SECTION 3: DISTRIBUZIONE BACKLOG */}
        <div className="mb-6">
          <h2 className="text-blue-900 font-black text-sm uppercase tracking-wider text-center mb-3">DISTRIBUZIONE BACKLOG</h2>
          <div className="border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="bg-blue-50/60 text-blue-900 uppercase font-bold border-b-2 border-blue-200">
                  <th className="py-2.5 px-4">CATEGORIA</th>
                  <th className="py-2.5 px-3 text-center">VALORE OGGI</th>
                  <th className="py-2.5 px-3 text-center">TREND (ULTIMI 7 GIORNI)</th>
                  <th className="py-2.5 px-3 text-center">VARIAZIONE vs IERI</th>
                  <th className="py-2.5 px-3 text-center">VARIAZIONE vs 7 GIORNI FA</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium">
                {/* Attesa Parti */}
                <tr className="hover:bg-slate-50/50">
                  <td className="py-2 px-4 flex items-center gap-2 font-bold text-slate-700">
                    <Clock size={16} className="text-orange-500 shrink-0" /> Attesa Parti
                  </td>
                  <td className="py-2 px-3 text-center font-black text-sm text-orange-500">{attesaToday}</td>
                  <td className="py-1 px-3 text-center">
                    <div className="w-[100px] h-[26px] mx-auto">
                      <AreaChart width={100} height={26} data={getSparklineData('attesaParti')} margin={{ top: 2, right: 2, left: 2, bottom: 2 }}>
                        <Area type="monotone" dataKey="val" stroke="#f97316" fill="#ffedd5" strokeWidth={2} />
                      </AreaChart>
                    </div>
                  </td>
                  <td className={`py-2 px-3 text-center ${attesaDelta.colorClass}`}>{attesaDelta.text}</td>
                  <td className={`py-2 px-3 text-center ${attesa7Delta.colorClass}`}>{attesa7Delta.text}</td>
                </tr>

                {/* Ingresso */}
                <tr className="hover:bg-slate-50/50">
                  <td className="py-2 px-4 flex items-center gap-2 font-bold text-slate-700">
                    <Package size={16} className="text-blue-500 shrink-0" /> Ingresso
                  </td>
                  <td className="py-2 px-3 text-center font-black text-sm text-blue-600">{ingressoToday}</td>
                  <td className="py-1 px-3 text-center">
                    <div className="w-[100px] h-[26px] mx-auto">
                      <AreaChart width={100} height={26} data={getSparklineData('ingresso')} margin={{ top: 2, right: 2, left: 2, bottom: 2 }}>
                        <Area type="monotone" dataKey="val" stroke="#3b82f6" fill="#dbeafe" strokeWidth={2} />
                      </AreaChart>
                    </div>
                  </td>
                  <td className={`py-2 px-3 text-center ${ingressoDeltaIeri.colorClass}`}>{ingressoDeltaIeri.text}</td>
                  <td className={`py-2 px-3 text-center ${ingressoDelta7.colorClass}`}>{ingressoDelta7.text}</td>
                </tr>

                {/* Preinstall */}
                <tr className="hover:bg-slate-50/50">
                  <td className="py-2 px-4 flex items-center gap-2 font-bold text-slate-700">
                    <LayoutGrid size={16} className="text-purple-500 shrink-0" /> Preinstall
                  </td>
                  <td className="py-2 px-3 text-center font-black text-sm text-purple-600">{preinstallToday}</td>
                  <td className="py-1 px-3 text-center">
                    <div className="w-[100px] h-[26px] mx-auto">
                      <AreaChart width={100} height={26} data={getSparklineData('stagingTotal')} margin={{ top: 2, right: 2, left: 2, bottom: 2 }}>
                        <Area type="monotone" dataKey="val" stroke="#a855f7" fill="#f3e8ff" strokeWidth={2} />
                      </AreaChart>
                    </div>
                  </td>
                  <td className={`py-2 px-3 text-center ${preinstallDeltaIeri.colorClass}`}>{preinstallDeltaIeri.text}</td>
                  <td className={`py-2 px-3 text-center ${preinstallDelta7.colorClass}`}>{preinstallDelta7.text}</td>
                </tr>

                {/* In Lavorazione */}
                <tr className="hover:bg-slate-50/50">
                  <td className="py-2 px-4 flex items-center gap-2 font-bold text-slate-700">
                    <Wrench size={16} className="text-emerald-500 shrink-0" /> In Lavorazione
                  </td>
                  <td className="py-2 px-3 text-center font-black text-sm text-emerald-600">{inLavToday}</td>
                  <td className="py-1 px-3 text-center">
                    <div className="w-[100px] h-[26px] mx-auto">
                      <AreaChart width={100} height={26} data={getSparklineData('inLavorazione')} margin={{ top: 2, right: 2, left: 2, bottom: 2 }}>
                        <Area type="monotone" dataKey="val" stroke="#10b981" fill="#d1fae5" strokeWidth={2} />
                      </AreaChart>
                    </div>
                  </td>
                  <td className={`py-2 px-3 text-center ${inLavDeltaIeri.colorClass}`}>{inLavDeltaIeri.text}</td>
                  <td className={`py-2 px-3 text-center ${inLavDelta7.colorClass}`}>{inLavDelta7.text}</td>
                </tr>

                {/* TOTALE BACKLOG */}
                <tr className="bg-blue-50/40 font-black border-t-2 border-blue-200">
                  <td className="py-2.5 px-4 text-slate-800 uppercase">TOTALE BACKLOG</td>
                  <td className="py-2.5 px-3 text-center text-base text-blue-700">{backlogToday}</td>
                  <td className="py-1 px-3 text-center">
                    <div className="w-[100px] h-[26px] mx-auto">
                      <AreaChart width={100} height={26} data={getSparklineData('backlogGlobale')} margin={{ top: 2, right: 2, left: 2, bottom: 2 }}>
                        <Area type="monotone" dataKey="val" stroke="#1d4ed8" fill="#bfdbfe" strokeWidth={2} />
                      </AreaChart>
                    </div>
                  </td>
                  <td className={`py-2.5 px-3 text-center ${backlogDelta.colorClass}`}>{backlogDelta.text}</td>
                  <td className={`py-2.5 px-3 text-center ${backlog7Delta.colorClass}`}>{backlog7Delta.text}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        {/* SECTION 4: TREND COMPLETATE PC PORTATILI vs TARGET */}
        <div className="mb-4">
          <h2 className="text-blue-900 font-black text-sm uppercase tracking-wider text-center mb-1">
            TREND COMPLETATE PC PORTATILI vs TARGET
          </h2>
          <div className="flex justify-center items-center gap-6 text-[11px] font-bold text-slate-600 mb-2">
            <span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded-full bg-blue-600 inline-block"></span> Completate</span>
            <span className="flex items-center gap-1.5"><span className="w-6 h-[2px] border-b-2 border-dashed border-slate-400 inline-block"></span> Target Giornaliero ({pcTarget})</span>
          </div>
          <div className="w-full h-[140px] bg-slate-50/50 rounded-2xl border border-slate-200 p-2">
            <LineChart width={730} height={140} data={lineChartData} margin={{ top: 5, right: 10, left: -25, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
              <XAxis dataKey="name" stroke="#64748b" fontSize={10} tickLine={false} axisLine={false} />
              <YAxis stroke="#64748b" fontSize={10} tickLine={false} axisLine={false} />
              <Line type="monotone" dataKey="Completate" stroke="#2563eb" strokeWidth={2.5} dot={{ r: 3, fill: '#2563eb', strokeWidth: 0 }} />
              <Line type="step" dataKey="Target" stroke="#94a3b8" strokeWidth={2} strokeDasharray="4 4" dot={false} />
            </LineChart>
          </div>
        </div>
      </div>

      {/* FOOTER */}
      <div className="text-center text-slate-400 text-xs border-t border-slate-200 pt-3 flex items-center justify-center gap-2 font-semibold">
        <Award size={14} className="text-blue-500" /> MVS TechLab Daily Report
      </div>
    </div>
  );
});

// --- FEATURES: VIDEOWALL LAB (V5.5) ---
function VideoWallLabView() {
  const [repairs, setRepairs] = useState([]);
  const [categoryTargets, setCategoryTargets] = useState({});
  const [categories, setCategories] = useState([]);
  const [snapshots, setSnapshots] = useState([]);
  const [time, setTime] = useState(new Date());
  const [generatingPdf, setGeneratingPdf] = useState(false);
  const reportTemplateRef = useRef(null);

  useEffect(() => {
    let active = true;
    const fetchData = async () => {
      try {
        const [data, settings, snapData] = await Promise.all([
          service.getRepairs(),
          service.getSettings(),
          service.getDailySnapshots()
        ]);
        if (active) {
          setRepairs(data || []);
          setCategoryTargets(settings.categoryTargets || {});
          setCategories(settings.categories || []);
          setSnapshots(snapData || []);
        }
      } catch (e) {
        console.error("VideoWallLab Failed to fetch data:", e);
      }
    };
    fetchData(); // run immediately
    const poller = setInterval(fetchData, 15 * 60 * 1000); // 15 mins
    return () => { active = false; clearInterval(poller); };
  }, []);

  useEffect(() => {
    const timer = setInterval(() => setTime(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  const stats = useMemo(() => calculateDailyMetrics(repairs, categoryTargets), [repairs, categoryTargets]);

  const formattedDate = time.toLocaleDateString('it-IT', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' });
  const timeString = time.toLocaleTimeString();

  const handleLogoClickAndDownload = async () => {
    if (generatingPdf || !reportTemplateRef.current) return;
    try {
      setGeneratingPdf(true);
      
      // 1. Salva automaticamente lo snapshot odierno in Firestore / localStorage
      const dateStr = new Date().toISOString().split('T')[0];
      const snapshotData = {
        date: dateStr,
        timestamp: Date.now(),
        metrics: {
          ingresso: stats.ingresso,
          ingressoOggi: stats.ingressoOggi,
          inLavorazione: stats.inLavorazione,
          attesaParti: stats.attesaParti,
          attesaPartiOggi: stats.attesaPartiOggi,
          stagingTotal: stats.stagingTotal,
          stagingOggi: stats.stagingOggi,
          lavorate: stats.lavorate,
          completateGlobale: stats.completateGlobale,
          backlogGlobale: stats.backlogGlobale
        },
        categoryPerformances: stats.categoryPerformances
      };
      await service.saveDailySnapshot(snapshotData);
      setSnapshots(prev => {
        const filtered = prev.filter(s => s.date !== dateStr);
        return [...filtered, snapshotData];
      });
      console.log("Snapshot odierno salvato automaticamente all'avvio del download report!");

      // 2. Genera il binario del PDF in memoria e triggera il download locale diretto nel browser (emula Content-Disposition: attachment)
      const dataUrl = await toPng(reportTemplateRef.current, {
        quality: 0.98,
        pixelRatio: 2,
        backgroundColor: '#ffffff'
      });
      
      const pdf = new jsPDF({
        orientation: 'portrait',
        unit: 'mm',
        format: 'a4'
      });
      
      const pdfWidth = pdf.internal.pageSize.getWidth();
      const pdfHeight = pdf.internal.pageSize.getHeight();
      
      pdf.addImage(dataUrl, 'PNG', 0, 0, pdfWidth, pdfHeight);
      
      const fileName = `MVS_TechLab_Daily_Report_${dateStr}.pdf`;
      
      // Salva il file come allegato binario scaricato direttamente dal browser
      pdf.save(fileName);
    } catch (error) {
      console.error("Errore durante il download del PDF:", error);
      alert("Si è verificato un errore durante la generazione del PDF. Controlla la console.");
    } finally {
      setGeneratingPdf(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-900 text-white p-6 font-sans overflow-hidden flex flex-col">
      {/* HEADER */}
      <div className="flex justify-between items-center mb-8 px-2">
        <div className="flex items-center gap-6">
          <div 
            onClick={handleLogoClickAndDownload}
            className={`bg-white/10 p-3 rounded-[2rem] border border-white/10 shadow-[0_0_40px_rgba(255,255,255,0.05)] backdrop-blur-md h-20 xl:h-24 flex items-center justify-center overflow-hidden cursor-pointer hover:bg-white/20 hover:scale-105 transition-all group relative ${generatingPdf ? 'pointer-events-none opacity-80' : ''}`}
            title="Clicca per scaricare direttamente il Report PDF odierno"
          >
            <img src="/mvs-logo.png" alt="MVS Logo" className="h-full w-auto object-contain" />
            <div className="absolute inset-0 bg-blue-500/30 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity rounded-[2rem]">
              {generatingPdf ? (
                <Activity size={28} className="text-white animate-spin" />
              ) : (
                <Download size={28} className="text-white animate-bounce" />
              )}
            </div>
          </div>
          <div>
            <h1 className="text-5xl font-black tracking-tighter bg-clip-text text-transparent bg-gradient-to-r from-white to-slate-400 mb-1">TECHLAB</h1>
            <div className="text-indigo-400 font-bold uppercase tracking-[0.4em] text-md">Live Dashboard</div>
          </div>
        </div>
        <div className="flex flex-col items-end">
          <div className="text-xl text-slate-400 capitalize font-mono mb-1 tracking-wide">{formattedDate}</div>
          <div className="text-7xl font-black font-mono tracking-tighter bg-clip-text text-transparent bg-gradient-to-br from-white to-slate-500 drop-shadow-[0_4px_20px_rgba(0,0,0,0.5)] leading-none">
            {time.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })}
            <span className="text-4xl text-slate-500 ml-2 animate-pulse">: {time.getSeconds().toString().padStart(2, '0')}</span>
          </div>
        </div>
      </div>

      <div className="flex-1 flex flex-col gap-6">
        {/* ROW 1: 7 CARDS */}
        <div className="grid grid-cols-7 gap-6 flex-1 min-h-0">
          <LabCard title="Ingresso" value={stats.ingresso} icon={Package} colorClass="border-orange-500/50 text-orange-400" valueClass="text-6xl xl:text-7xl" />
          <LabCard title="Lavorate" value={stats.lavorate} icon={PlayCircle} colorClass="border-slate-500/50 text-slate-400" valueClass="text-6xl xl:text-7xl" />
          <LabCard title="In Lavorazione" value={stats.inLavorazione} icon={Wrench} colorClass="border-indigo-500/50 text-indigo-400" valueClass="text-6xl xl:text-7xl" />
          <LabCard title="Preinstallazione" value={stats.stagingTotal} icon={LayoutGrid} colorClass="border-cyan-500/50 text-cyan-400" valueClass="text-6xl xl:text-7xl" />
          <LabCard title="Attesa Parti" value={stats.attesaParti} icon={Clock} colorClass="border-blue-500/50 text-blue-400" valueClass="text-6xl xl:text-7xl" />
          <LabCard title="Completate" value={stats.completateGlobale} icon={CheckCircle} colorClass="border-emerald-500/50 text-emerald-400" valueClass="text-6xl xl:text-7xl" />
          <LabCard title="Backlog Lab" value={stats.backlogGlobale} icon={Database} colorClass="border-purple-500/50 text-purple-400" valueClass="text-6xl xl:text-7xl" />
        </div>

        {/* ROW 2: 50/50 SPLIT */}
        <div className="grid grid-cols-2 gap-6 flex-[1.2] min-h-0">
          <CategoryGridPerformanceCard categoryPerformances={stats.categoryPerformances} />
          <div className="flex flex-col gap-6 h-full min-h-0">
            <div className="flex-1 min-h-0">
              <BacklogVsCompletedChart snapshots={snapshots} />
            </div>
            <div className="flex-1 min-h-0">
              <CategoryTrendChart snapshots={snapshots} categories={categories} />
            </div>
          </div>
        </div>
      </div>

      {/* HIDDEN / OFFSCREEN REPORT TEMPLATE FOR CAPTURE */}
      <div style={{ position: 'absolute', left: '-9999px', top: 0, zIndex: -1000, pointerEvents: 'none' }}>
        <BacklogReportTemplate
          ref={reportTemplateRef}
          repairs={repairs}
          snapshots={snapshots}
          stats={stats}
          categoryTargets={categoryTargets}
          categories={categories}
        />
      </div>
    </div>
  );
}

// --- FEATURES: VIDEOWALL LAB 3 (V5.6) ---
function VideoWall3View() {
  const [repairs, setRepairs] = useState([]);
  const [categoryTargets, setCategoryTargets] = useState({});
  const [time, setTime] = useState(new Date());

  useEffect(() => {
    let active = true;
    const fetchData = async () => {
      try {
        const [data, settings] = await Promise.all([
          service.getRepairs(),
          service.getSettings()
        ]);
        if (active) {
          setRepairs(data || []);
          setCategoryTargets(settings.categoryTargets || {});
        }
      } catch (e) {
        console.error("VideoWall3 Failed to fetch data:", e);
      }
    };
    fetchData(); // run immediately
    const poller = setInterval(fetchData, 15 * 60 * 1000); // 15 mins
    return () => { active = false; clearInterval(poller); };
  }, []);

  useEffect(() => {
    const timer = setInterval(() => setTime(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  const stats = useMemo(() => calculateDailyMetrics(repairs, categoryTargets), [repairs, categoryTargets]);

  const formattedDate = time.toLocaleDateString('it-IT', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' });
  const timeString = time.toLocaleTimeString();

  return (
    <div className="min-h-screen bg-slate-900 text-white p-6 font-sans overflow-hidden flex flex-col justify-center">
      {/* HEADER */}
      <div className="flex justify-between items-center mb-8 px-2">
        <div className="flex items-center gap-6">
          <div className="bg-white/10 p-3 rounded-[2rem] border border-white/10 shadow-[0_0_40px_rgba(255,255,255,0.05)] backdrop-blur-md h-20 xl:h-24 flex items-center justify-center overflow-hidden">
            <img src="/mvs-logo.png" alt="MVS Logo" className="h-full w-auto object-contain" />
          </div>
          <div>
            <h1 className="text-5xl font-black tracking-tighter bg-clip-text text-transparent bg-gradient-to-r from-white to-slate-400 mb-1">TECHLAB</h1>
            <div className="text-indigo-400 font-bold uppercase tracking-[0.4em] text-md">Live Dashboard</div>
          </div>
        </div>
        <div className="flex flex-col items-end">
          <div className="text-xl text-slate-400 capitalize font-mono mb-1 tracking-wide">{formattedDate}</div>
          <div className="text-7xl font-black font-mono tracking-tighter bg-clip-text text-transparent bg-gradient-to-br from-white to-slate-500 drop-shadow-[0_4px_20px_rgba(0,0,0,0.5)] leading-none">
            {time.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })}
            <span className="text-4xl text-slate-500 ml-2 animate-pulse">: {time.getSeconds().toString().padStart(2, '0')}</span>
          </div>
        </div>
      </div>

      <div className="flex-1 flex flex-col gap-6">
        {/* ROW 1: 6 CARDS */}
        <div className="grid grid-cols-6 gap-6 flex-1 min-h-0">
          <LabCard title="In Entrata" value={stats.ingressoOggi} icon={Package} colorClass="border-orange-500/50 text-orange-400" valueClass="text-6xl xl:text-7xl" />
          <LabCard title="Lavorazioni" value={stats.lavorate} icon={PlayCircle} colorClass="border-slate-500/50 text-slate-400" valueClass="text-6xl xl:text-7xl" />
          <LabCard title="In Corso" value={stats.inLavorazione} icon={Wrench} colorClass="border-indigo-500/50 text-indigo-400" valueClass="text-6xl xl:text-7xl" />
          <LabCard title="Staging" value={stats.stagingOggi} icon={LayoutGrid} colorClass="border-cyan-500/50 text-cyan-400" valueClass="text-6xl xl:text-7xl" />
          <LabCard title="Attesa Parte" value={stats.attesaPartiOggi} icon={Clock} colorClass="border-blue-500/50 text-blue-400" valueClass="text-6xl xl:text-7xl" />
          <LabCard title="Completate" value={stats.completateGlobale} icon={CheckCircle} colorClass="border-emerald-500/50 text-emerald-400" valueClass="text-6xl xl:text-7xl" />
        </div>

        {/* ROW 2: 2 CARDS */}
        <div className="grid grid-cols-2 gap-6 flex-[1.2] min-h-0">
          <CategoryGridPerformanceCard categoryPerformances={stats.categoryPerformances} />
          <RepairedTodayCard repairs={repairs} title="Pronti da evadere" />
        </div>
      </div>
    </div>
  );
}
