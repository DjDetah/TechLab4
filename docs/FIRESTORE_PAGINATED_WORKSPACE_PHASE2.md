# TechLab4 — Fase 2: workspace paginato e KPI server-side

Branch: `perf/firestore-paginated-workspace`, basato su `perf/firestore-targeted-reads`.
**Non è una release per produzione.** La quota Firestore rimane critica e le VideoWall della produzione sono disattivate.

## Cosa è stato implementato

- Tabella operativa: `getRepairPage` con cursore `startAfter`, ordine server `dateIn` e `limit(26)` per visualizzare 25 risultati e sapere se esiste una pagina successiva.
- Filtri da card Stato, Urgenti e Rip. Oggi: query lato Firestore, non filtri applicati a un campione.
- KPI globali: 11 query aggregate `getCountFromServer` su indici Firestore (totale, otto stati, urgenti, chiuse oggi). Non vengono derivati dai 25 record.
- Aggiornamento solo esplicito; conteggi in cache in memoria per massimo 10 minuti; nessun polling.
- Ricerca esatta globale per ID, TAG, seriale su query mirate. Non effettua query mentre si digita.
- Ricerca testuale parziale e ordinamenti diversi dalla data applicati SOLO ai record della pagina corrente, con spiegazione visibile.
- Esportazione rinominata **CSV pagina** per evitare file parziali presentati come archivio completo.
- Nessuna modifica o migrazione ai documenti Firestore esistenti. I nuovi record / future modifiche seriale valorizzano `serialNormalized` oltre a `tagNormalized`.
- Test puri offline aggiunti ed eseguiti nella build Vercel con `npm run test:offline`, nessuna connessione Firebase.

## Differenze UX da approvare

1. La vista predefinita mostra **tutti gli stati**, inclusi Reso e Annullato: serve per evitare filtri client-side che perderebbero righe e per non ricorrere a scansioni complete. La vista lo dichiara chiaramente.
2. La ricerca parziale non cerca più in tutto l'archivio: cerca solo nei 25 record caricati. La ricerca esatta globale è separata.
3. L'ordinamento globale è supportato per data ingresso. Per gli altri campi ordina solo la pagina corrente, e l'interfaccia lo specifica.
4. CSV: esporta esclusivamente i risultati visualizzati nella pagina; un export completo richiede un servizio dedicato o processo batch.
5. `Rip. Oggi` filtra sulla data chiusura: query OR copre date salvate come Firestore Timestamp e come stringa ISO. La compatibilità con eventuali date storiche non ISO va verificata sui dati reali dopo ripristino della quota.

## Indici Firestore da predisporre dopo analisi e prima del rilascio

Alcune query `where` con `orderBy` richiedono indici compositi:
- `repairs`: `status ASC`, `dateIn DESC`
- `repairs`: `status ASC`, `dateIn ASC`
- `repairs`: `priorityClaim ASC`, `dateIn DESC`
- `repairs`: `priorityClaim ASC`, `dateIn ASC`

Questa è una proposta da validare nella console Firestore. Nessun indice è stato creato o modificato automaticamente. Il filtro Oggi usa indici singoli su `dateOut` e una query OR che va verificata sulla configurazione corrente. **Se manca un indice, la pagina mostra un errore e NON effettua fallback su getRepairs().**

## Quota e costo

Le pagine leggono al massimo **26 documenti per richiesta**, più l'eventuale addebito di letture agli indici. Non è zero: conto pagina e conteggi sono richieste al database. Le query `count()` leggono indici e sono fatturate a blocchi (orientativamente una lettura ogni 1.000 voci di indice scandite, secondo pricing Firestore). Le query `count()` non restituiscono i documenti. Non è stata misurata la quota reale.

## Rischi e verifiche aperte

- I documenti storici con TAG/seriali a maiuscole miste, senza i nuovi campi normalizzati, possono sfuggire alle ricerche esatte (già noto nella Fase 1). Serve audit e backfill controllato prima di affidarsi totalmente al controllo duplicati.
- Le query composte potrebbero richiedere indici mancanti o essere bloccate dalle Security Rules del database.
- La query ordinata per `dateIn` non restituisce documenti privi di quel campo, come la vecchia tabella.
- KPI `Rip. Oggi` dipende dalla normalizzazione dei tipi data. Non certificato ancora sui dati reali.
- L'aggiornamento della tabella è su richiesta, non live: un nuovo ingresso di un altro operatore si vedrà dopo Aggiorna o riapertura.
- `KPIView`, `MobileHome`, report amministrativi e alcuni export continuano a usare `getRepairs()`. **Non riattivarli per prova**, finché non sono ottimizzati.
- Il campo `serialNormalized` non è stato scritto su dati preesistenti e non abbiamo eseguito migrazioni.
- Il comportamento della tabella con dati reali e gli indici non è collaudato.

## Piano di verifica prima del merge

1. Confermare quote risaldate su Firebase; assegnare budget letture ai test.
2. Preparare indici richiesti e controllare le regole Firestore, senza modificarle alla cieca.
3. Con dati di prova o test autorizzato, verificare pagine successive, precedenti, filtro, stati, ordinamenti, ricerca esatta e CSV pagina.
4. Confrontare i KPI aggregati con una baseline affidabile, inclusi dati storici con timestamp e stringhe.
5. Testare inserimento, modifica TAG/seriale, duplicati e ricerca mobile su storico reale.
6. Misurare consumi prima/dopo in console Firebase.
7. Validare la privacy del repository pubblico e il percorso di autenticazione.
8. Completare ottimizzazione KPIView e MobileHome prima di dichiarare TechLab sostenibile a regime.

Il branch e la relativa PR sono in bozza, nessun merge su `main`. Testare l'app soltanto dopo il via libera alla riattivazione controllata.
