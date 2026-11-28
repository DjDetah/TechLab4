# TechLab4 — Fase 1 risparmio letture Firestore (sviluppo offline)

**Obiettivo:** eliminare scansioni integrali nei percorsi operativi ad alta frequenza, senza cambiare KPI globali e senza interrogare il database durante lo sviluppo.

## Correzioni implementate
1. `getRepairById`: `getDoc(doc(db, 'repairs', id))` al posto di `getRepairs()`, quindi una lettura per record anziché migliaia.
2. `addRepair`: controllo dei rientri/penalizzazioni cercando solo i documenti col TAG, senza scansionare l'archivio.
3. `NewRepairForm.handleTagBlur`: controllo TAG tramite query indicizzate, senza `getRepairs()`. Se Firestore non risponde, il salvataggio viene bloccato anziché saltare la verifica dei duplicati.
4. `MobileTicketDetail`: ricerca per ID e fallback TAG mirati, evitando `getRepairs()` in seguito a scansione.
5. I nuovi documenti hanno `tagNormalized` (maiuscolo, senza spazi esterni). Anche le modifiche TAG e le future importazioni storiche popolano questo campo.
6. Funzione unica `repairFromSnapshot` per mantenere invariata la conversione dei campi data.

## Avvertenza sulla correttezza della ricerca
I documenti **preesistenti** possono non avere `tagNormalized`. La query legacy cerca TAG esatto, maiuscolo e minuscolo; **non è garantita** la copertura di tutte le possibili stringhe a maiuscole/minuscole miste, che la vecchia scansione integrale intercettava.
**Prima di pubblicare**: verificare in modo affidabile la distribuzione dei TAG storici e pianificare un backfill controllato, testato su backup e con contabilizzazione scritture. In assenza di copertura verificata, NON utilizzare questo branch per convalidare definitivamente la prevenzione dei duplicati.
Un backfill non è stato eseguito (quota quasi esaurita).

## Letture massive ancora presenti
- `OperatorTable`: apre tutto l'archivio per tabella, filtri client-side e KPI.
- `KPIView`: acquisisce tutte le riparazioni.
- `MobileHome`: acquisisce tutte le riparazioni prima di filtrare.
- Export storico e snapshot amministrativi: recuperano l'intero archivio su richiesta.
- Le 3 VideoWall sono temporaneamente disattivate in `main`: non riattivarle.
- Esistono ulteriori query complete nelle routine di import/reset, intenzionali e riservate.

## Fase 2 da progettare (non ancora implementata)
- Query con `limit` + `startAfter` e paginazione reale nei flussi operativi.
- Ricerca esatta per ID / TAG / seriale via indici dedicati e normalizzati, preservando vecchi dati.
- KPI aggregati e conteggi completi separati dall'elenco, con aggiornamento affidabile lato backend (non solo cache browser).
- Separazione operatività, storico e dati di reporting; quota per accesso/ciclo test misurabile.

## Test autorizzati ora
- Build Vercel / test puri Node: **nessun accesso Firestore**.
- Non aprire la preview in un browser autenticato e non eseguire richieste finché non rientra la quota.
- Testare con mock dei dati e verificare le query previste dal sorgente.

## Controlli prima del rilascio
1. Test e simulazione della ricerca su documenti storici con TAG misti.
2. Recupero singola lavorazione per ID e nessuna query integrale su `repairs`.
3. Salvataggio nuovo apparato, doppioni e rientri; controllo non bypassabile.
4. Importazione storica, cambio TAG, scansione mobile.
5. Confronto KPI e dati operativi.
6. Letture misurate nella console Firebase dopo il ripristino quota; non sul database con 49k/50k letture.
7. Validazione Firestore Security Rules.
8. Nessun merge su `main` senza approvazione.

Branch: `perf/firestore-targeted-reads`. Main / produzione invariata.
