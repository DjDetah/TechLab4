# TechLab4 — Fase 3A: Mobile a letture limitate (bozza)

Base: `perf/firestore-paginated-workspace` (PR #7). Branch: `perf/firestore-safe-kpi-mobile`.

## Obiettivo e perimetro

Sostituire la scansione completa di `repairs` all'apertura della home Mobile con una worklist di query indicizzate e limitate. Nessun accesso a Firestore è stato effettuato per la verifica di questa modifica.

## Modifiche

- `RepairService.getMobileWorklist(username, email)` esegue due query di stato (Ingresso e In Lavorazione) e massimo due query `assignedTo` per identità note. Ogni query ha `limit(25)`, mai `getRepairs()` in modalità Firebase.
- I risultati delle query sono deduplicati per ID e ordinati localmente per `lastUpdate` / `dateIn`. **Non sono necessariamente gli ultimi 25 del laboratorio**: manca un ordinamento server-side apposito, volutamente evitato per non richiedere ora indici compositi.
- KPI Mobile da `getRepairGlobalCounts()`: conteggi globali, non derivati dalla worklist limitata. Su Firebase usa le aggregation query già introdotte nella fase 2.
- Il campo ricerca consente ricerca testuale locale sulla worklist; il pulsante **Cerca esatto** esegue lookup mirati ID / TAG / seriale.
- Nessuna ricerca avviata a ogni battuta, nessun polling. Aggiornamento manuale.
- Test offline puri della normalizzazione identità, deduplica, ordinamento e dimensione configurata.

## Limiti / NON produzione-ready

- L'elenco Mobile è **incompleto per definizione**. `assignedTo` potrebbe avere valori diversi da username/email (es. displayName), da validare con esempi reali senza scansioni massive.
- La ricerca esatta su documenti legacy TAG/seriale con casing misto può non essere completa finché non avviene l'audit/backfill dei campi normalizzati.
- Le card KPI hanno un perimetro globale esplicitato. Occorre verificare su dati reali corrispondenza fra stati e definizioni aziendali.
- I componenti KPIView/Analytics, export di ricambi, snapshot manuale e varie VideoWall mantengono `getRepairs()`, che legge tutta la collezione. **Non aprire questi moduli in Firebase** finché non saranno riprogettati o disattivati con una protezione esplicita.
- Per trasformare la worklist limitata in elenco operativo completo occorrono paginazione, filtri lato server e indici verificati; non presentare 25 righe come totale.
- Non sono stati effettuati test sul database, deploy in produzione, merge, migrazioni, scritture o modifiche alle Security Rules.

## Gate per Fase 3B

1. Disegnare Analytics/KPI con aggregation mirate e serie storiche materializzate affidabili. Tempi medi, recidive, distribuzioni categorie/modelli e CSV completo non possono essere ricostruiti fedelmente dai primi 25 record.
2. Progettare un export amministrativo esplicito, completo e paginato con limiti, monitoraggio costi e conferma utente; non simulare l'archivio completo con un CSV pagina.
3. Eliminare o proteggere TUTTI i chiamanti residui di `getRepairs()` prima del rilascio; in particolare snapshot, used-parts export, KPIView, VideoWall.
4. Eseguire build/test offline e audit query senza Firebase; poi test reali autorizzati a budget e verifica indici, con quote ripristinate.
5. Restare in Draft. Vietato merge di questa PR su main senza approvazione esplicita.
