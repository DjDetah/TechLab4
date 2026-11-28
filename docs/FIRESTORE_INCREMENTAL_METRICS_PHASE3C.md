# TechLab4 — Fase 3C: motore incrementale dei KPI (prototipo offline)

Branch: perf/firestore-safe-reporting (PR #9). Non si collega a Firestore: nessun nuovo dato, Security Rule, Function o deploy in produzione.

## Obiettivo
Smettere di leggere tutte le lavorazioni per ricostruire i grafici storici ad ogni apertura. La strategia è aggiornare soltanto i contatori realmente modificati quando cambia una lavorazione. Il prototipo in src/repairMetricProjection.js proietta una lavorazione, calcola le differenze e protegge dai trigger duplicati/fuori ordine. Non salva nulla nel database: manca volutamente il writer di produzione.

## Metriche v1
- total, stato, categoria, modello, urgent: distribuzioni correnti, includendo stati non coperti dai vecchi count().
- backlog|legacy: Ingresso, In Lavorazione, Attesa Parti e Staging, per mantenere l'attuale semantica del report.
- backlog|operational: legacy + Diagnosi, In RMA e Rientro RMA, indicatore più completo da validare con il responsabile.
- day|YYYY-MM-DD|entered, enteredCategory, completed, completedCategory: ingressi e completamenti per giornata Europe/Rome.
- month|YYYY-MM|entered/completed e completedDurationCount/completedDurationMs: media durata delle completate del mese (somma/dimensione).
- quality: segnali per campi data mancanti, stati sconosciuti e durate non coerenti.

NOTA: la media v1 considera le completate nel mese; la vecchia Analytics calcolava anche durate di interventi ancora aperti entrati nel mese. È una diversa definizione e non deve essere spacciata per lo stesso KPI. La recidività richiede un read model separato per TAG normalizzato e non è inclusa.

## Idempotenza e garanzie richieste
1. Un ledger privato per repairs/{id}: {schema, version, projection}. Deve contenere la proiezione dell'ultima versione conteggiata, non dati personali.
2. Versione da updateTime autorevole Firestore con precisione nanosecondi. Mai l'orologio del client. Dopo ogni evento ricostruire la proiezione corrente e applicare delta rispetto al ledger. Una cancellazione sottrae tutti i contributi precedenti.
3. Writer attendibile: aggiornare ledger e contatori in una transazione atomica; duplicati no-op e vecchi eventi ignorati. Controllare contention, retry, dead-letter, monitoraggio, backup e riconciliazione.
4. Bucket in documenti piccoli; distribuire/shardizzare quelli più scritti se la frequenza porta a contese. Nessuna scrittura del client ai bucket.
5. Ingresso/uscita in calendario italiano (CET/CEST). Lo stato Spedito attualmente sovrascrive dateOut: se serve data riparazione immutabile, introdurre un campo distinto in una fase successiva.

## Percorsi alternativi da valutare
A. Trigger Firestore mediante Cloud Functions: intercetta tutte le scritture, inclusi cambi foto/ricambi e cancellazioni; migliore copertura, ma richiede piano Blaze e possibili costi. NON attivare senza approvazione.
B. Worker locale aziendale MVS: nessun nuovo hosting cloud, ma il corrente codice non valorizza sempre lastUpdate; il polling incrementale perderebbe modifiche e cancellazioni. Serve change-log affidabile o una revisione completa di ogni percorso di scrittura, oltre al recupero dei guasti.

Il motore puro evita per ora la scelta del writer. Le aggregazioni read-time count() possono già essere economiche ma consumano letture sugli indici; l'aggregazione write-time riduce la lettura dei pannelli aggiungendo scritture per evento. Misurare il saldo reale prima di attivare.

## Baseline e backfill
- Un'estrazione completa una tantum, autorizzata e con quota sufficiente, per costruire la baseline; non ripetere scansioni per il dashboard.
- Confronto esatto dei totali e degli stati con la fonte attendibile, identificazione di date/stati errati e TAG legacy.
- Barriera di consistenza fra backfill e attivazione eventi (blocco temporaneo scritture oppure replay certificato).
- Pannelli di sola lettura su nuovi bucket soltanto dopo validazione della baseline e test dei costi.
- Se perdita di eventi o ritardo non recuperato: marcare il KPI non affidabile, non mostrare numeri stimati come certi.

## Test e guardrail
I test sono esclusivamente offline (11 casi): DST, stati, ingressi, completate, retrodatazioni, importi dei delta, duplicati, fuori ordine, cancellazioni e dati incompleti. Integrati nel comando npm run test:offline.

Nessun client ottiene nuove autorizzazioni; nessuna modifica dati, migrazione o Cloud Function. VideoWall resta sospesa. Per il vincolo Vercel Hobby 100 deploy/giorno, ogni fase viene preparata e testata fuori da Vercel e pubblicata su GitHub con un solo commit di aggiornamento. Non eseguire merger in main senza l'ok del responsabile.
