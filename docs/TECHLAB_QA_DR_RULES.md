# TechLab — branch QA per le decisioni DR (29/11/2026)

Branch: `test/techlab-workflow-dr` (base `fix/complete-exports-step3`).
**Solo collaudo. Non effettuare merge in main o deploy su produzione.**

## Isolamento dati, obbligatorio

Questa branch rimuove deliberatamente la configurazione del progetto operativo `techlab-ab141`.
Senza le variabili `VITE_QA_FIREBASE_*` la pagina mostra un blocco di configurazione e NON consente login/scritture.
Il codice rifiuta esplicitamente `VITE_QA_FIREBASE_PROJECT_ID=techlab-ab141`.

Per il collaudo completo occorre creare/configurare **un progetto Firebase di test distinto** con Auth, Firestore e Storage separati, utenti e regole di sicurezza autorizzate. Non usare dati personali reali.
Vite/Vercel preview devono ricevere tutte le seguenti variabili:

```
VITE_QA_FIREBASE_API_KEY=
VITE_QA_FIREBASE_AUTH_DOMAIN=
VITE_QA_FIREBASE_PROJECT_ID=
VITE_QA_FIREBASE_STORAGE_BUCKET=
VITE_QA_FIREBASE_MESSAGING_SENDER_ID=
VITE_QA_FIREBASE_APP_ID=
```

In Firestore QA, le nuove transizioni registrano eventi nella sottocollezione `repairs/{id}/audit`; il progetto QA deve avere regole che consentano gli eventi agli utenti autorizzati e vietino accessi non autorizzati.

## Primo incremento implementato

- DR-01/03/04: date di inizio/ripresa/completamento aggiornate solo nelle transizioni pertinenti.
- DR-07: transizioni idempotenti mediante transazione Firestore, con audit separato e timestamp server nella sottocollezione. Il vecchio array `timeline` rimane una copia di compatibilità basata sull'orologio client: **non ancora fonte autorevole**.
- DR-08/10: Reso e Annullato richiedono motivazione; Riparato è terminale e non può essere riaperto.
- DR-09: la spedizione diventa evento logistico con `dateShipped`, senza modificare `status=Riparato` né `dateOut`.
- DR-13: il form impedisce di proseguire se trova una lavorazione attiva dello stesso TAG, con collegamento alla scheda. Il solo controllo UI non garantisce ancora unicità concorrente: **vincolo backend ancora da implementare**.
- DR-14/15: prime validazioni preliminari su differenza di seriale e TAG. Il controllo finale atomico lato backend e l'audit delle deroghe sono **da implementare**.
- DR-11/12/16/17: funzioni pure per disponibilità dei pronti, durata in ore di calendario e segnalazione di timeline incoerenti, con test automatici; collegamento ai KPI live **da implementare**.
- DR-18: rettifiche su schede concluse devono ancora ricevere policy, reason/audit e verifica autorizzazioni completa.
- DR-05/06: mantenimento degli ultimi timestamp; aggregazione per singolo ciclo RMA e attesa parti nella UI ancora **da implementare**.

## Test

`npm ci` poi `npm run build` (esegue `test:offline` prima della build Vite), e prova manuale su Firebase QA.
Nessuna parte del codice o test deve scrivere sul progetto operativo.

## Limitazioni e gate

Le transizioni Firestore controllate nel browser sono una prima prova, **non sicurezza definitiva lato server**. Validare regole Firestore/servizi backend e permessi prima di qualsiasi rollout. Le regole approvate sono nel documento TechLab 2.0 v1.2; non considerare un'implementazione parziale equivalente a 18 DR collaudate.
