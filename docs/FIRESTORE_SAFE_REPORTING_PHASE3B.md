# TechLab4 — Fase 3B: KPI/Analytics, Snapshot ed export senza scansioni automatiche

Branch: `perf/firestore-safe-reporting`; base: `perf/firestore-safe-kpi-mobile` (Fase 3A).
**DRAFT / NON PROD / non effettuare test Firestore fino a ripristino quota e budget approvato.**

## Decisione architetturale

Un `count()` può fornire conteggi corretti, ma NON fornisce timeline, tempi medi, recidive, modelli e categorie. Una pagina di 25 righe non può rappresentare 4.000+ lavorazioni. Perciò:

1. **Analytics live**: mostra solo conteggi globali server-side (`getCountFromServer` ereditati dalla Fase 2), con data/ora e indicazione esplicita del loro perimetro. Non presenta grafici ottenuti da pagine parziali.
2. **Analytics dettagliata offline**: import esplicito di un **archivio JSON completo v1**. Lo stato del report distingue la data di acquisizione da dati live. Le visualizzazioni storiche/tempi/recidive/CSV si calcolano sull'intero contenuto importato, non sul database.
3. **Snapshot manuale**: si calcola solo da un archivio completo in memoria importato/esportato nel giorno corrente e da non più di 10 minuti. Si conservano tutti i vecchi campi (compresi trend categorie, timeline per staging) e si registra la provenienza. Non è un processo automatico continuo.
4. **Report utilizzo ricambi CSV**: elaborato localmente da archivio JSON completo importato. Nessuna lettura Firestore all'apertura del magazzino o al click su CSV.
5. **Legacy `getRepairs()` in Firebase**: ora **fail closed**. In modalità locale il comportamento precedente continua. Le VideoWall sono già sospese a livello router e le loro funzioni legacy restano non operative. Il reset massivo Firebase è sospeso: prima faceva scansione completa e cancellazione in un unico batch non adatto a oltre 500 documenti.

## Esportazione completa: solo Manager, su click esplicito

In Impostazioni il Manager può avviare l'esportazione **solo dopo conferma**. Algoritmo:
- Query aggregata per numero totale di documenti di `repairs` prima di leggere i documenti.
- **Rifiuto anticipato** se totale > **6.000**.
- Lettura `orderBy(documentId())` e `limit(200)` con cursore `startAfter`; include anche documenti senza `dateIn`.
- Progresso in UI e pulsante per interrompere tra le pagine.
- Verifica del numero effettivo di documenti e secondo conteggio finale; in caso di mismatch **nessun file scaricato**.
- File JSON versione `techlab-repairs-archive-v1`, massimo **30 MiB** (file più grandi sono rifiutati).
- Output creato esclusivamente nel browser come Blob, senza localStorage, senza upload ad altri servizi.

### Limiti espliciti

- Il conteggio iniziale/finale **non garantisce una snapshot atomica**: documenti modificati mentre si esporta possono non risultare coerenti anche con totale invariato. Eseguire la procedura in un momento stabile; per backup certificato serve un processo server-side con garanzie più forti.
- Un archivio con 6.000 record consuma letture per ~6.000 documenti **più gli eventuali costi di indici e aggregazioni**. Non è una soluzione a costo zero e non va lanciata più volte quotidianamente.
- Il controllo ruolo in frontend è soltanto UX. L'autorizzazione reale dipende da Auth + Security Rules, da verificare; nessuna modifica alle Rules.
- Archivio potenzialmente sensibile: proteggere il file scaricato e cancellarlo secondo le procedure aziendali.
- Le funzioni con storico completo dipendono da un archivio aggiornato manualmente. Per una dashboard live dettagliata e davvero sostenibile serviranno **aggregazioni incrementalmente materializzate**, con disegno di schema e validazione.
- Analisi esatta dei vecchi TAG/seriali con casing misto, definizione della data di uscita e indici della Fase 2 restano da collaudare.
- Report `daily_snapshots` resta una lettura separata dello storico snapshot su click; nessun polling. Maglaser importa una collezione separata non inclusa nell'ottimizzazione di `repairs`.
- Senza snapshot recente la UI blocca il salvataggio; non inventa KPI assenti. I vecchi snapshot già salvati restano intatti.

## Verifiche prima di ogni eventuale merge

1. `npm run test:offline` + `npm run build`, senza Firebase.
2. Import JSON corretto, corrotto, oltre soglia, duplicate ID, data anomala: il programma deve rifiutare i file non validi.
3. Analytics: no `getRepairs()` in Firebase; live counts non convertiti in serie temporali; CSV solo da archivio importato.
4. Snapshot: bloccato senza file, file scaduto o appartenente al giorno precedente; una volta valido calcola gli stessi risultati di `calculateDailyMetrics` sul campione completo noto.
5. Ricambi: CSV senza query, senza omissioni di record, anche su righe senza ricambi.
6. Manager export: query prima/dopo, stop, limite 6k, batch 200, differenze di conteggio, errore indici/regole, obbligo di download completo; test Firebase **solo con quota ripristinata e autorizzazione**.
7. Browser con ruoli e file reali: test obbligatori per accessibilità, correttezza e privacy. CI offline non li sostituisce.
8. Controllare la quota al minuto e leggere da console eventuali errori negli indici con budget esplicito, senza toccare produzione. Niente merge automatico.

## Fase successiva (non inclusa in questa PR)

- Progetto del read model KPI (giornaliero/stato/categoria/modello) aggiornato incrementalmente e schema per tempi di attraversamento e recidive.
- Snapshot e report automatici su read model verificato, senza lettura di tutte le repairs.
- Export storico affidabile da backend/pipeline (più di 6.000 record, concurrency, consistenza, streaming); valutare nel percorso di migrazione dell'infrastruttura TechLab.
- Riprogettazione VideoWall sulla nuova fonte con aggiornamento lento, cache e limiti, solo dopo prova dei costi.
